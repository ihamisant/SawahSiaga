/*
 * SawahSiaga — Contoh Gateway LoRa SX1276 (Ra-02, 433 MHz) -> WiFi -> API SawahSiaga
 * Gunakan jika lokasi sawah tidak terjangkau WiFi:
 *   Node Sawah (ESP32-S3 + LoRa) --> 433 MHz --> Gateway di Rumah/Pos (ESP32 + LoRa + WiFi) --> Web SawahSiaga
 */

#include <SPI.h>
#include <LoRa.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>

const char* WIFI_SSID     = "NAMA_WIFI_RUMAH";
const char* WIFI_PASSWORD = "PASSWORD_WIFI_RUMAH";
const char* API_BASE_URL  = "https://DOMAIN-SAWAHSIAGA-ANDA.vercel.app";
const char* API_KEY       = "GANTI_DENGAN_API_KEY_RAHASIA_ANDA";

#define LORA_SCK  18
#define LORA_MISO 19
#define LORA_MOSI 23
#define LORA_CS   5
#define LORA_RST  14
#define LORA_DIO0 26

float extractVal(const String& msg, const char* key) {
  int idx = msg.indexOf(String(key) + "=");
  if (idx < 0) return 0;
  int start = idx + strlen(key) + 1;
  int end = msg.indexOf(',', start);
  if (end < 0) end = msg.length();
  return msg.substring(start, end).toFloat();
}

void setup() {
  Serial.begin(115200);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) delay(300);

  SPI.begin(LORA_SCK, LORA_MISO, LORA_MOSI, LORA_CS);
  LoRa.setPins(LORA_CS, LORA_RST, LORA_DIO0);
  if (!LoRa.begin(433E6)) {
    Serial.println("LoRa Gateway gagal start!");
    while (1);
  }
  LoRa.setSyncWord(0x34);
  Serial.println("LoRa Gateway 433MHz siap menerima paket...");
}

void loop() {
  int pkt = LoRa.parsePacket();
  if (!pkt) return;

  String msg = "";
  while (LoRa.available()) msg += (char)LoRa.read();
  int rssi = LoRa.packetRssi();
  float snr = LoRa.packetSnr();
  Serial.printf("[LoRa] %s | RSSI=%d SNR=%.1f\n", msg.c_str(), rssi, snr);

  float w = extractVal(msg, "W");
  float h = extractVal(msg, "H");
  float t = extractVal(msg, "T");
  float s = extractVal(msg, "S");
  int   p = (int)extractVal(msg, "P");
  float b = extractVal(msg, "B");

  if (WiFi.status() == WL_CONNECTED) {
    WiFiClientSecure client;
    client.setInsecure();
    HTTPClient http;
    http.begin(client, String(API_BASE_URL) + "/api/telemetry?deviceId=sawahsiaga-01");
    http.addHeader("Content-Type", "application/json");
    http.addHeader("x-api-key", API_KEY);
    String body = String("{\"deviceId\":\"sawahsiaga-01\",\"sensors\":{") +
      "\"water\":{\"levelCm\":" + String(w, 1) + "}," +
      "\"air\":{\"humidityPct\":" + String(h, 1) + ",\"temperatureC\":" + String(t, 1) + "}," +
      "\"soil\":{\"moisturePct\":" + String(s, 1) + "}," +
      "\"pest\":{\"pirMotion\":" + (p ? "true" : "false") + "}}," +
      "\"comms\":{\"link\":\"lora\",\"lora\":{\"enabled\":true,\"freqMhz\":433.0,\"rssi\":" + String(rssi) + ",\"snr\":" + String(snr, 1) + "}}," +
      "\"power\":{\"batteryVolt\":" + String(b, 2) + "}}";
    http.POST(body);
    http.end();
  }
}
