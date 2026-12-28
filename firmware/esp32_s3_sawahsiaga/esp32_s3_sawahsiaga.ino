/*
 * SawahSiaga — Firmware Utama ESP32-S3 WROOM N16R8 (16MB Flash, 8MB OPI PSRAM)
 * Hardware:
 *   Input  : PIR HC-SR501, LDR, Capacitive Soil v1.2, HC-SR04/JSN-SR04T, DHT11, Baterai 3S ADC
 *   Output : Buzzer Piezo Ultrasonik (20–45 kHz), Servo MG996R, Relay 4CH (Pompa, Sirene, Strobe, Aux)
 *   Komm   : WiFi HTTPS (ke API SawahSiaga) + LoRa SX1276 Ra-02 (433 MHz) + GSM SIM800L v2 (SMS darurat)
 *
 * Library Arduino IDE yang diperlukan:
 *   - DHT sensor library (Adafruit)
 *   - ArduinoJson (v6/v7)
 *   - ESP32Servo
 *   - LoRa (Sandeep Mistry)
 *
 * Board Arduino IDE: ESP32S3 Dev Module | Flash: 16MB | PSRAM: OPI PSRAM
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <SPI.h>
#include <LoRa.h>
#include <DHT.h>
#include <ESP32Servo.h>
#include <ArduinoJson.h>

// ===================== KONFIGURASI JARINGAN & API =====================
const char* WIFI_SSID     = "NAMA_WIFI_ANDA";
const char* WIFI_PASSWORD = "PASSWORD_WIFI_ANDA";
const char* API_BASE_URL  = "https://DOMAIN-SAWAHSIAGA-ANDA.vercel.app";
const char* DEVICE_ID     = "sawahsiaga-01";
const char* API_KEY       = "GANTI_DENGAN_API_KEY_RAHASIA_ANDA";
const char* ALERT_PHONE   = "+6281234567890";

// ===================== PEMETAAN PIN ESP32-S3 N16R8 =====================
// 6 Input (Kamera ESP32-CAM berjalan terpisah sebagai node foto/MicroSD)
#define PIN_PIR         4
#define PIN_LDR         5   // ADC1_CH4
#define PIN_SOIL        6   // ADC1_CH5 (Capacitive Soil Moisture v1.2)
#define PIN_TRIG        7   // HC-SR04 / JSN-SR04T
#define PIN_ECHO        8   // WAJIB lewat pembagi tegangan 1kΩ + 2kΩ (5V -> 3.3V)!
#define PIN_DHT         9   // Tambah pull-up 10kΩ jika DHT11 bukan modul PCB
#define PIN_VBAT_ADC    10  // ADC1_CH9 (divider aman max 3.1V @ 12.6V)

// 5 Output (Aktuator)
#define PIN_BUZZER      15  // Piezo ultrasonik 20–45 kHz (LEDC PWM)
#define PIN_SERVO       16  // MG996R (daya eksternal 5V LM2596 #1 + 1000µF!)
#define PIN_RELAY_PUMP  38  // CH1: Pompa air mini DC 5V (Active LOW)
#define PIN_RELAY_SIREN 39  // CH2: Sirene mini 110dB 12V (Active LOW)
#define PIN_RELAY_STROBE 40 // CH3: Lampu LED Strobe 1W (Active LOW)
#define PIN_RELAY_AUX   41  // CH4: Cadangan (Active LOW)

// LoRa SX1276 (Ra-02, 433 MHz) — WAJIB suplai 3.3V!
#define LORA_SCK        12
#define LORA_MISO       13
#define LORA_MOSI       11
#define LORA_CS         14
#define LORA_RST        21
#define LORA_DIO0       47

// GSM SIM800L v2 (daya 4.0–4.2V LM2596 #2 + kapasitor 1000µF/16V!)
#define SIM_RX_PIN      44
#define SIM_TX_PIN      43

// ===================== KALIBRASI SENSOR =====================
const float SENSOR_HEIGHT_CM = 60.0;   // Jarak sensor ultrasonik dari dasar sawah
const float WATER_DRY_CM     = 5.0;
const float WATER_FLOOD_CM   = 25.0;
const int   SOIL_AIR_ADC     = 3350;   // Nilai ADC di udara kering
const int   SOIL_WATER_ADC   = 1420;   // Nilai ADC di dalam air
const float SOIL_DRY_PCT     = 35.0;
const int   NIGHT_LDR_PCT    = 28;
const float VBAT_DIVIDER_MUL = 5.0;    // Rasio divider mis. (4kΩ + 1kΩ) / 1kΩ = 5.0

// ===================== OBJEK & STATE =====================
DHT dht(PIN_DHT, DHT11);
Servo scareServo;
HardwareSerial simSerial(1);

bool autoMode = true;
bool pumpOn = false, sirenOn = false, strobeOn = false, relay4On = false;
bool buzzerOn = false, servoSweep = false;
int  buzzerFreqKhz = 32;
int  servoAngle = 90;
bool loraReady = false;
uint32_t loraPackets = 0;
uint32_t motionCountToday = 0;
uint32_t smsCountToday = 0;
unsigned long lastSendMs = 0;
unsigned long lastSweepMs = 0;
unsigned long lastSmsMs = 0;
bool lastPirState = false;
int sweepDir = 1;

void setRelay(int pin, bool on) {
  // Modul relay optocoupler umumnya Active LOW
  digitalWrite(pin, on ? LOW : HIGH);
}

void applyActuators() {
  setRelay(PIN_RELAY_PUMP, pumpOn);
  setRelay(PIN_RELAY_SIREN, sirenOn);
  setRelay(PIN_RELAY_STROBE, strobeOn);
  setRelay(PIN_RELAY_AUX, relay4On);

  if (buzzerOn) {
    uint32_t hz = (uint32_t)constrain(buzzerFreqKhz, 20, 45) * 1000UL;
    // ESP32 Arduino Core 3.x (untuk Core 2.x ganti dengan ledcSetup + ledcAttachPin)
    ledcAttach(PIN_BUZZER, hz, 8);
    ledcWrite(PIN_BUZZER, 128);
  } else {
    ledcWrite(PIN_BUZZER, 0);
  }
  scareServo.write(constrain(servoAngle, 0, 180));
}

float readDistanceCm() {
  digitalWrite(PIN_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);
  long dur = pulseIn(PIN_ECHO, HIGH, 30000);
  if (dur <= 0) return -1;
  return (dur * 0.0343f) / 2.0f;
}

float readBatteryVolt() {
  int raw = analogRead(PIN_VBAT_ADC);
  float vPin = (raw / 4095.0f) * 3.3f;
  return vPin * VBAT_DIVIDER_MUL;
}

int batteryPercent(float v) {
  int pct = (int)(((v - 9.6f) / (12.6f - 9.6f)) * 100.0f);
  return constrain(pct, 0, 100);
}

void sendSmsAlert(const String& msg) {
  if (millis() - lastSmsMs < 180000UL) return; // Cooldown 3 menit agar pulsa hemat
  lastSmsMs = millis();
  simSerial.println("AT+CMGF=1");
  delay(250);
  simSerial.print("AT+CMGS=\"");
  simSerial.print(ALERT_PHONE);
  simSerial.println("\"");
  delay(350);
  simSerial.print(msg);
  simSerial.write(26); // CTRL+Z
  delay(500);
  smsCountToday++;
}

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Menghubungkan WiFi");
  int tries = 0;
  while (WiFi.status() != WL_CONNECTED && tries < 25) {
    delay(400);
    Serial.print(".");
    tries++;
  }
  Serial.println(WiFi.status() == WL_CONNECTED ? " TERHUBUNG!" : " GAGAL (akan memakai LoRa/SIM800L)");
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_PIR, INPUT);
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  pinMode(PIN_RELAY_PUMP, OUTPUT);
  pinMode(PIN_RELAY_SIREN, OUTPUT);
  pinMode(PIN_RELAY_STROBE, OUTPUT);
  pinMode(PIN_RELAY_AUX, OUTPUT);

  applyActuators();
  dht.begin();
  scareServo.attach(PIN_SERVO, 500, 2400);
  scareServo.write(servoAngle);

  simSerial.begin(9600, SERIAL_8N1, SIM_RX_PIN, SIM_TX_PIN);
  connectWifi();

  // Inisialisasi LoRa SX1276 Ra-02 (433 MHz)
  SPI.begin(LORA_SCK, LORA_MISO, LORA_MOSI, LORA_CS);
  LoRa.setPins(LORA_CS, LORA_RST, LORA_DIO0);
  if (LoRa.begin(433E6)) {
    LoRa.setSpreadingFactor(7);
    LoRa.setSyncWord(0x34);
    loraReady = true;
    Serial.println("LoRa 433MHz SIAP.");
  } else {
    Serial.println("LoRa tidak terdeteksi.");
  }
}

void sendTelemetry(float distCm, float waterLvlCm, float hum, float temp, int ldrRaw, int lightPct,
                   int soilRaw, float soilPct, bool pirNow, float vBat, int bPct) {
  StaticJsonDocument<768> doc;
  doc["deviceId"] = DEVICE_ID;
  doc["uptimeSec"] = millis() / 1000;

  JsonObject sensors = doc.createNestedObject("sensors");
  JsonObject water = sensors.createNestedObject("water");
  water["distanceCm"] = distCm;
  water["levelCm"] = waterLvlCm;
  water["sensorHeightCm"] = SENSOR_HEIGHT_CM;

  JsonObject air = sensors.createNestedObject("air");
  air["humidityPct"] = hum;
  air["temperatureC"] = temp;
  air["ldrRaw"] = ldrRaw;
  air["lightPct"] = lightPct;

  JsonObject soil = sensors.createNestedObject("soil");
  soil["rawAdc"] = soilRaw;
  soil["moisturePct"] = soilPct;

  JsonObject pest = sensors.createNestedObject("pest");
  pest["pirMotion"] = pirNow;
  pest["motionCountToday"] = motionCountToday;
  pest["label"] = pirNow ? "Gerakan Hama Terdeteksi" : "Aman";

  JsonObject act = doc.createNestedObject("actuators");
  act["pump"] = pumpOn;
  act["siren"] = sirenOn;
  act["strobe"] = strobeOn;
  act["relay4"] = relay4On;
  act["ultrasonicBuzzer"] = buzzerOn;
  act["ultrasonicFreqKhz"] = buzzerFreqKhz;
  act["servoAngle"] = servoAngle;
  act["servoSweep"] = servoSweep;
  act["autoMode"] = autoMode;

  JsonObject comms = doc.createNestedObject("comms");
  comms["link"] = (WiFi.status() == WL_CONNECTED) ? "wifi" : (loraReady ? "lora" : "gsm");
  comms["wifiRssi"] = (WiFi.status() == WL_CONNECTED) ? WiFi.RSSI() : 0;
  JsonObject lora = comms.createNestedObject("lora");
  lora["enabled"] = loraReady;
  lora["freqMhz"] = 433.0;
  lora["packets"] = loraPackets;
  JsonObject gsm = comms.createNestedObject("gsm");
  gsm["enabled"] = true;
  gsm["smsCountToday"] = smsCountToday;

  JsonObject power = doc.createNestedObject("power");
  power["batteryVolt"] = vBat;
  power["batteryPct"] = bPct;
  power["charging"] = (lightPct > 25);
  power["source"] = (lightPct > 25) ? "solar" : "battery";

  String payload;
  serializeJson(doc, payload);

  // 1) Kirim ke API SawahSiaga via WiFi HTTPS
  if (WiFi.status() == WL_CONNECTED) {
    WiFiClientSecure client;
    client.setInsecure(); // Untuk pengujian cepat; gunakan root CA untuk produksi ketat
    HTTPClient http;
    String url = String(API_BASE_URL) + "/api/telemetry?deviceId=" + DEVICE_ID;
    http.begin(client, url);
    http.addHeader("Content-Type", "application/json");
    http.addHeader("x-api-key", API_KEY);
    int code = http.POST(payload);
    if (code == 200) {
      String resp = http.getString();
      StaticJsonDocument<512> rdoc;
      if (!deserializeJson(rdoc, resp) && rdoc.containsKey("commands")) {
        JsonObject cmd = rdoc["commands"];
        if (cmd.containsKey("autoMode")) autoMode = cmd["autoMode"];
        if (cmd.containsKey("pump")) pumpOn = cmd["pump"];
        if (cmd.containsKey("siren")) sirenOn = cmd["siren"];
        if (cmd.containsKey("strobe")) strobeOn = cmd["strobe"];
        if (cmd.containsKey("relay4")) relay4On = cmd["relay4"];
        if (cmd.containsKey("ultrasonicBuzzer")) buzzerOn = cmd["ultrasonicBuzzer"];
        if (cmd.containsKey("ultrasonicFreqKhz")) buzzerFreqKhz = cmd["ultrasonicFreqKhz"];
        if (cmd.containsKey("servoAngle")) servoAngle = cmd["servoAngle"];
        if (cmd.containsKey("servoSweep")) servoSweep = cmd["servoSweep"];
        applyActuators();
      }
    }
    Serial.printf("[HTTP] POST telemetry -> %d\n", code);
    http.end();
  }

  // 2) Broadcast ringkas lewat LoRa 433MHz (cadangan jarak jauh)
  if (loraReady) {
    LoRa.beginPacket();
    LoRa.printf("%s,W=%.1f,H=%.1f,T=%.1f,S=%.1f,P=%d,B=%.2f",
                DEVICE_ID, waterLvlCm, hum, temp, soilPct, pirNow ? 1 : 0, vBat);
    LoRa.endPacket();
    loraPackets++;
  }
}

void loop() {
  // Gerakan ayun servo MG996R jika mode sweep aktif
  if (servoSweep && millis() - lastSweepMs > 45) {
    lastSweepMs = millis();
    servoAngle += sweepDir * 5;
    if (servoAngle >= 165) { servoAngle = 165; sweepDir = -1; }
    if (servoAngle <= 15)  { servoAngle = 15;  sweepDir = 1;  }
    scareServo.write(servoAngle);
  }

  // Pantau PIR HC-SR501 secara responsif
  bool pirNow = digitalRead(PIN_PIR) == HIGH;
  int ldrRaw = analogRead(PIN_LDR);
  int lightPct = constrain(map(ldrRaw, 0, 4095, 0, 100), 0, 100);

  if (pirNow && !lastPirState) {
    motionCountToday++;
    Serial.println("[ALERT] Gerakan PIR terdeteksi!");
    if (autoMode) {
      buzzerOn = true;
      sirenOn = true;
      strobeOn = (lightPct < NIGHT_LDR_PCT);
      servoSweep = true;
      applyActuators();
    }
    sendSmsAlert("SawahSiaga ALERT: Gerakan hama terdeteksi di petak " + String(DEVICE_ID));
  }
  lastPirState = pirNow;

  // Siklus pembacaan & pengiriman setiap 5 detik
  if (millis() - lastSendMs >= 5000) {
    lastSendMs = millis();
    connectWifi();

    float distCm = readDistanceCm();
    if (distCm < 0) distCm = SENSOR_HEIGHT_CM - 12.0;
    float waterLvlCm = max(0.0f, SENSOR_HEIGHT_CM - distCm);

    float hum = dht.readHumidity();
    float temp = dht.readTemperature();
    if (isnan(hum)) hum = 0;
    if (isnan(temp)) temp = 0;

    int soilRaw = analogRead(PIN_SOIL);
    float soilPct = constrain(((float)(SOIL_AIR_ADC - soilRaw) / (SOIL_AIR_ADC - SOIL_WATER_ADC)) * 100.0f, 0.0f, 100.0f);

    float vBat = readBatteryVolt();
    int bPct = batteryPercent(vBat);

    if (autoMode) {
      if (waterLvlCm < WATER_DRY_CM || soilPct < SOIL_DRY_PCT) pumpOn = true;
      else if (waterLvlCm >= WATER_DRY_CM + 4.0 && soilPct >= SOIL_DRY_PCT + 8.0) pumpOn = false;

      if (!pirNow) {
        buzzerOn = false;
        sirenOn = false;
        strobeOn = false;
        servoSweep = false;
      }
      applyActuators();

      if (waterLvlCm > WATER_FLOOD_CM) {
        sendSmsAlert("SawahSiaga BANJIR: Tinggi air " + String(waterLvlCm, 1) + " cm!");
      }
    }

    sendTelemetry(distCm, waterLvlCm, hum, temp, ldrRaw, lightPct, soilRaw, soilPct, pirNow, vBat, bPct);
  }
}
