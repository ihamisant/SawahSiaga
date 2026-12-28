/*
 * SawahSiaga — Firmware Kamera ESP32-CAM (OV2640 + MicroSD)
 * Fitur:
 *   1. Simpan otomatis foto JPEG ke MicroSD saat PIR aktif atau diminta dashboard
 *   2. Encode base64 dan unggah ke API POST /api/camera SawahSiaga
 *   3. Cek perintah "capturePhoto" dari GET /api/command?ackCapture=1
 *
 * Board Arduino IDE: AI Thinker ESP32-CAM
 */

#include "esp_camera.h"
#include "FS.h"
#include "SD_MMC.h"
#include "mbedtls/base64.h"
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>

const char* WIFI_SSID     = "NAMA_WIFI_ANDA";
const char* WIFI_PASSWORD = "PASSWORD_WIFI_ANDA";
const char* API_BASE_URL  = "https://DOMAIN-SAWAHSIAGA-ANDA.vercel.app";
const char* DEVICE_ID     = "sawahsiaga-01";
const char* API_KEY       = "GANTI_DENGAN_API_KEY_RAHASIA_ANDA";

// Pin kamera AI-Thinker ESP32-CAM (OV2640)
#define PWDN_GPIO_NUM     32
#define RESET_GPIO_NUM    -1
#define XCLK_GPIO_NUM      0
#define SIOD_GPIO_NUM     26
#define SIOC_GPIO_NUM     27
#define Y9_GPIO_NUM       35
#define Y8_GPIO_NUM       34
#define Y7_GPIO_NUM       39
#define Y6_GPIO_NUM       36
#define Y5_GPIO_NUM       21
#define Y4_GPIO_NUM       19
#define Y3_GPIO_NUM       18
#define Y2_GPIO_NUM        5
#define VSYNC_GPIO_NUM    25
#define HREF_GPIO_NUM     23
#define PCLK_GPIO_NUM     22

#define PIN_PIR_TRIGGER   13 // Hubungkan ke output PIR (opsional) atau biarkan polling API

bool sdReady = false;
unsigned long lastPollMs = 0;
unsigned long lastScheduleMs = 0;
uint32_t imgCounter = 0;

bool initCamera() {
  camera_config_t c;
  c.ledc_channel = LEDC_CHANNEL_0;
  c.ledc_timer   = LEDC_TIMER_0;
  c.pin_d0 = Y2_GPIO_NUM; c.pin_d1 = Y3_GPIO_NUM; c.pin_d2 = Y4_GPIO_NUM; c.pin_d3 = Y5_GPIO_NUM;
  c.pin_d4 = Y6_GPIO_NUM; c.pin_d5 = Y7_GPIO_NUM; c.pin_d6 = Y8_GPIO_NUM; c.pin_d7 = Y9_GPIO_NUM;
  c.pin_xclk = XCLK_GPIO_NUM; c.pin_pclk = PCLK_GPIO_NUM;
  c.pin_vsync = VSYNC_GPIO_NUM; c.pin_href = HREF_GPIO_NUM;
  c.pin_sccb_sda = SIOD_GPIO_NUM; c.pin_sccb_scl = SIOC_GPIO_NUM;
  c.pin_pwdn = PWDN_GPIO_NUM; c.pin_reset = RESET_GPIO_NUM;
  c.xclk_freq_hz = 20000000;
  c.pixel_format = PIXFORMAT_JPEG;
  c.frame_size   = FRAMESIZE_VGA; // 640x480 ringan & cepat diunggah lewat koneksi sawah
  c.jpeg_quality = 14;
  c.fb_count     = 1;
  return esp_camera_init(&c) == ESP_OK;
}

String encodeBase64(const uint8_t* buf, size_t len) {
  size_t outLen = 0;
  mbedtls_base64_encode(NULL, 0, &outLen, buf, len);
  unsigned char* out = (unsigned char*)malloc(outLen + 1);
  if (!out) return "";
  mbedtls_base64_encode(out, outLen, &outLen, buf, len);
  out[outLen] = '\0';
  String res = String((char*)out);
  free(out);
  return res;
}

void captureAndUpload(const char* trigger, const char* label) {
  camera_fb_t* fb = esp_camera_fb_get();
  if (!fb) {
    Serial.println("[CAM] Gagal mengambil frame!");
    return;
  }

  imgCounter++;
  String filename = "/IMG_" + String(millis()) + "_" + String(imgCounter) + ".JPG";
  if (sdReady) {
    File file = SD_MMC.open(filename, FILE_WRITE);
    if (file) {
      file.write(fb->buf, fb->len);
      file.close();
      Serial.println("[SD] Tersimpan: " + filename);
    }
  }

  if (WiFi.status() == WL_CONNECTED) {
    String b64 = encodeBase64(fb->buf, fb->len);
    esp_camera_fb_return(fb);
    if (b64.length() > 0) {
      WiFiClientSecure client;
      client.setInsecure();
      HTTPClient http;
      String url = String(API_BASE_URL) + "/api/camera?deviceId=" + DEVICE_ID;
      http.begin(client, url);
      http.addHeader("Content-Type", "application/json");
      http.addHeader("x-api-key", API_KEY);

      String body = "{\"trigger\":\"" + String(trigger) +
                    "\",\"label\":\"" + String(label) +
                    "\",\"savedToSd\":" + (sdReady ? "true" : "false") +
                    ",\"filename\":\"" + filename.substring(1) +
                    "\",\"image\":\"data:image/jpeg;base64," + b64 + "\"}";
      int code = http.POST(body);
      Serial.printf("[CAM] Upload -> HTTP %d\n", code);
      http.end();
    }
  } else {
    esp_camera_fb_return(fb);
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_PIR_TRIGGER, INPUT);
  if (!initCamera()) {
    Serial.println("[CAM] Init gagal!");
  }
  sdReady = SD_MMC.begin("/sdcard", true);
  Serial.println(sdReady ? "[SD] MicroSD siap." : "[SD] MicroSD tidak terdeteksi.");

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) {
    delay(400);
    Serial.print(".");
  }
  Serial.println("\n[WIFI] ESP32-CAM terhubung!");
}

void loop() {
  // 1) Trigger lokal PIR
  if (digitalRead(PIN_PIR_TRIGGER) == HIGH) {
    captureAndUpload("pir", "Deteksi Gerak PIR (ESP32-CAM)");
    delay(10000); // Cooldown 10 detik
  }

  // 2) Polling perintah manual "Ambil Foto Sekarang" dari dashboard
  if (millis() - lastPollMs >= 6000) {
    lastPollMs = millis();
    if (WiFi.status() == WL_CONNECTED) {
      WiFiClientSecure client;
      client.setInsecure();
      HTTPClient http;
      String url = String(API_BASE_URL) + "/api/command?deviceId=" + DEVICE_ID + "&ackCapture=1";
      http.begin(client, url);
      if (http.GET() == 200) {
        StaticJsonDocument<512> doc;
        if (!deserializeJson(doc, http.getString())) {
          if (doc["commands"]["capturePhoto"] == true) {
            captureAndUpload("manual", "Foto Manual dari Dashboard SawahSiaga");
          }
        }
      }
      http.end();
    }
  }

  // 3) Jadwal foto rutin setiap 15 menit
  if (millis() - lastScheduleMs >= 900000UL) {
    lastScheduleMs = millis();
    captureAndUpload("schedule", "Pantauan Rutin 15 Menit");
  }
}
