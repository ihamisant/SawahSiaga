# SawahSiaga — Web Pemantauan Sawah & Pengusir Hama IoT

Aplikasi web publik siap pakai untuk **SawahSiaga** yang mencakup **4 pilar pemantauan utama** dan terhubung langsung ke perangkat IoT berbasis **ESP32-S3 WROOM N16R8** & **ESP32-CAM OV2640**:

1. **Pemantauan Ketinggian Air** (`HC-SR04` / `JSN-SR04T waterproof`) — visualisasi level air, ambang kering/optimal/banjir, dan irigasi pompa otomatis.
2. **Pemantauan Kelembapan Udara** (`DHT11` + `LDR`) — kelembapan `%RH`, suhu `°C`, estimasi VPD & titik embun (risiko jamur), serta deteksi siang/malam.
3. **Pemantauan Kelembapan Tanah** (`Capacitive Soil Moisture v1.2`) — `%` + pembacaan raw ADC dengan kalibrasi udara kering & air langsung dari UI.
4. **Pemantauan Hama** (`PIR HC-SR501` + `ESP32-CAM OV2640 + MicroSD`) — deteksi gerak, grafik per jam, galeri snapshot kamera, dan kontrol pengusir hama aktif (Buzzer Piezo Ultrasonik 20–45 kHz, Sirene 110dB 12V, LED Strobe 1W, Servo MG996R).

## Struktur Proyek

```text
sawahsiaga/
├── index.html                        # Aplikasi web utama (siap hosting publik)
├── assets/
│   ├── css/styles.css                # Tema terang/gelap responsif desktop & HP
│   └── js/                           # State, grafik SVG, konektor IoT, UI & firmware viewer
├── api/                              # Serverless API (Vercel Functions)
│   ├── telemetry.js                  # POST/GET data sensor
│   ├── command.js                    # POST/GET perintah kontrol aktuator
│   ├── camera.js                     # POST/GET foto ESP32-CAM (base64 JPEG)
│   └── health.js                     # Cek status API
├── cloudflare-worker/                # Alternatif backend gratis 24/7 (Cloudflare Workers + KV)
├── firmware/
│   ├── esp32_s3_sawahsiaga/          # Firmware utama ESP32-S3 N16R8
│   ├── esp32_cam_sawahsiaga/         # Firmware ESP32-CAM OV2640 + MicroSD
│   └── lora_gateway_example/         # Gateway LoRa Ra-02 433MHz -> WiFi -> API
├── data/sample-payload.json          # Contoh kontrak JSON untuk pengujian
├── vercel.json                       # Konfigurasi deploy Vercel
├── netlify.toml                      # Konfigurasi deploy Netlify
└── _headers                          # Header keamanan Cloudflare Pages/Netlify
```

## Cara Mempublikasikan ke Internet (Gratis)

### Opsi A — Vercel (Paling Mudah + Sudah Termasuk Backend `/api/*`)
1. Upload folder `sawahsiaga/` ke repositori **GitHub**.
2. Buka [vercel.com](https://vercel.com), klik **Add New Project**, pilih repo tersebut, lalu klik **Deploy**.
3. (Opsional untuk penyimpanan permanen) Tambahkan **Upstash Redis** dari tab *Storage / Marketplace* Vercel — env `UPSTASH_REDIS_REST_URL` & `UPSTASH_REDIS_REST_TOKEN` otomatis terdeteksi oleh `/api/*`.
4. (Disarankan) Tambahkan env `SAWAHSIAGA_API_KEY` agar hanya alat IoT Anda yang bisa mengirim data & foto.

### Opsi B — Cloudflare Pages + Cloudflare Workers KV (Gratis & Sangat Stabil)
1. Upload folder `sawahsiaga/` ke Cloudflare Pages (untuk tampilan web).
2. Di folder `cloudflare-worker/`, jalankan:
   ```bash
   npx wrangler kv namespace create SAWAHSIAGA_KV
   npx wrangler secret put SAWAHSIAGA_API_KEY
   npx wrangler deploy
   ```
3. Masukkan URL Worker (contoh `https://sawahsiaga-api.akun.workers.dev`) ke menu **Koneksi & Pengaturan → Mode HTTP REST API** pada web.

### Opsi C — GitHub Pages / Netlify + Firebase Realtime Database atau MQTT
- Deploy file statis ke GitHub Pages atau Netlify.
- Di web buka **Koneksi & Pengaturan**, pilih **Firebase RTDB** atau **MQTT over WebSocket** (`wss://broker.emqx.io:8084/mqtt`).

## Cara Menguji Endpoint API (Saat Sudah Online)

```bash
curl -X POST "https://DOMAIN-ANDA.vercel.app/api/telemetry?deviceId=sawahsiaga-01" \
  -H "Content-Type: application/json" \
  -H "x-api-key: API_KEY_ANDA" \
  -d @data/sample-payload.json
```

## Catatan Keselamatan Rangkaian IoT (PENTING)
1. **Pembagi Tegangan Echo Ultrasonik:** `HC-SR04 / JSN-SR04T` mengeluarkan sinyal `5V`. Wajib pasang pembagi tegangan **1kΩ & 2kΩ** menuju GPIO 8 ESP32-S3 (`±3.33V`).
2. **Tegangan Baterai 3S (max 12.6V):** Jangan gunakan 1kΩ/2kΩ tunggal langsung ke ADC 3.3V! Gunakan rasio pembagi minimal **1:4 / 1:5** (misalnya seri 4×1kΩ terhadap 1kΩ → maks `2.52V` di 12.6V).
3. **LoRa SX1276 (Ra-02, 433 MHz):** Bekerja **wajib di 3.3V** dan selalu pasang antena sebelum transmisi.
4. **SIM800L v2 & Servo MG996R:** Berikan rail Buck Converter **LM2596 terpisah** (`4.0–4.2V` untuk SIM800L, `5.0V` untuk MG996R) + **kapasitor elektrolit 1000µF/16V** sedekat mungkin ke VCC–GND masing-masing. Satukan semua GND (*common ground*).
5. **Dioda Flyback 1N4007:** Pasang paralel terbalik (garis katoda ke kutub `+`) di terminal **Pompa Air DC 5V** dan **Sirene 12V**.
6. **Resistor Pull-up 10kΩ:** Pasang antara `VCC` dan `DATA` DHT11 jika Anda memakai sensor DHT11 mentah (bukan versi modul PCB).
