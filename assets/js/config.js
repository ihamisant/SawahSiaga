// SawahSiaga — Konfigurasi Hardware, Ambang Batas, dan Pemetaan Pin ESP32-S3
window.SAWAH_CONFIG = {
  appName: "SawahSiaga",
  version: "1.0.0",
  defaultDeviceId: "sawahsiaga-01",
  defaultSettings: {
    mode: "rest", // Default siap publik: "rest" | "demo" | "mqtt" | "firebase"
    deviceId: "sawahsiaga-01",
    apiKey: "",
    restBaseUrl: "", // Kosong = gunakan origin saat ini (/api/telemetry, /api/command, /api/camera)
    pollIntervalSec: 5,
    mqttBrokerUrl: "wss://broker.emqx.io:8084/mqtt",
    mqttTopicPrefix: "sawahsiaga/sawahsiaga-01",
    firebaseDbUrl: "", // Contoh: https://proyek-anda-default-rtdb.asia-southeast1.firebasedatabase.app
    firebaseAuth: "",
    alertPhone: "+6281234567890",
    // Kalibrasi Sensor
    waterSensorHeightCm: 60, // Jarak sensor ultrasonik dari dasar sawah
    waterDryCm: 5,
    waterOptimalMaxCm: 18,
    waterFloodCm: 25,
    soilAirAdc: 3350, // Raw ADC sensor kapasitif di udara kering
    soilWaterAdc: 1420, // Raw ADC sensor kapasitif tercelup air
    soilDryPct: 35,
    soilOptimalMaxPct: 78,
    airHumidityHighPct: 85,
    nightLightThresholdPct: 28,
    ultrasonicDefaultKhz: 32,
  },

  pinout: [
    { group: "Input", component: "PIR HC-SR501", pin: "GPIO 4", protocol: "Digital IN (3.3V)", notes: "Trigger deteksi gerak hama (burung/tikus)" },
    { group: "Input", component: "Sensor Cahaya LDR", pin: "GPIO 5 (ADC1_CH4)", protocol: "Analog ADC", notes: "Pembagi tegangan 10kΩ; deteksi siang/malam untuk strobe" },
    { group: "Input", component: "Capacitive Soil Moisture v1.2", pin: "GPIO 6 (ADC1_CH5)", protocol: "Analog ADC", notes: "Suplai 3.3V agar output aman (0–3.0V)" },
    { group: "Input", component: "Ultrasonik HC-SR04 / JSN-SR04T", pin: "TRIG: GPIO 7 | ECHO: GPIO 8", protocol: "Digital 5V→3.3V", notes: "WAJIB pembagi tegangan 1kΩ & 2kΩ pada jalur ECHO!" },
    { group: "Input", component: "DHT11 (Suhu & Kelembapan Udara)", pin: "GPIO 9", protocol: "One-Wire Digital", notes: "Tambah resistor pull-up 10kΩ jika versi sensor non-modul" },
    { group: "Input", component: "Baterai 3S Monitor (ADC)", pin: "GPIO 10 (ADC1_CH9)", protocol: "Analog Divider", notes: "Gunakan pembagi tegangan aman max ≤ 3.1V di 12.6V (mis. 4×1kΩ : 1kΩ)" },
    { group: "Input", component: "ESP32-CAM (OV2640 + MicroSD)", pin: "UART2 / WiFi HTTP", protocol: "GPIO 17/18 atau WiFi", notes: "Terpisah sebagai node kamera; dipicu sinyal PIR atau /api/command" },
    { group: "Output", component: "Buzzer Piezo Ultrasonik (20–45 kHz)", pin: "GPIO 15 (LEDC PWM)", protocol: "PWM 20–45 kHz", notes: "Gunakan driver transistor/MOSFET jika arus piezo tinggi" },
    { group: "Output", component: "Motor Servo MG996R", pin: "GPIO 16 (PWM 50 Hz)", protocol: "PWM 5V Eksternal", notes: "Daya dari LM2596 #1 (5V 3A) + kapasitor 1000µF/16V, GND disatukan" },
    { group: "Output", component: "Relay CH1 — Pompa Air Mini DC 5V", pin: "GPIO 38", protocol: "Active LOW (Opto)", notes: "Pasang dioda flyback 1N4007 paralel terbalik di terminal pompa" },
    { group: "Output", component: "Relay CH2 — Sirene Mini 110dB 12V", pin: "GPIO 39", protocol: "Active LOW (Opto)", notes: "Pasang dioda flyback 1N4007 paralel terbalik di terminal sirene" },
    { group: "Output", component: "Relay CH3 — Lampu LED Strobe 1W", pin: "GPIO 40", protocol: "Active LOW (Opto)", notes: "Otomatis aktif malam hari (LDR) saat PIR mendeteksi hama" },
    { group: "Output", component: "Relay CH4 — Cadangan / Ekspansi", pin: "GPIO 41", protocol: "Active LOW (Opto)", notes: "Untuk katup solenoid / lampu penerangan tambahan" },
    { group: "Komunikasi", component: "LoRa SX1276 (Ra-02, 433 MHz)", pin: "SCK:12 MISO:13 MOSI:11 CS:14 RST:21 DIO0:47", protocol: "SPI 3.3V", notes: "WAJIB 3.3V (bukan 5V!) & pasang antena sebelum transmisi" },
    { group: "Komunikasi", component: "GSM SIM800L v2", pin: "TX: GPIO 43 | RX: GPIO 44 (atau Serial1 17/18)", protocol: "UART 9600 bps", notes: "Daya 4.0–4.2V dari LM2596 #2 + kapasitor 1000µF/16V dekat VCC" },
  ],

  bom: [
    { cat: "Otak Utama", name: "ESP32-S3 WROOM N16R8 (16MB Flash, 8MB OPI PSRAM)", qty: "1x", spec: "Mikrokontroler utama, WiFi/BLE, dual-core 240MHz" },
    { cat: "Input (6)", name: "Sensor gerak PIR HC-SR501", qty: "1x", spec: "Deteksi burung/tikus di pematang sawah" },
    { cat: "Input (6)", name: "Sensor cahaya LDR (analog)", qty: "1x", spec: "Deteksi siang/malam & intensitas cahaya matahari" },
    { cat: "Input (6)", name: "Capacitive Soil Moisture v1.2", qty: "1x", spec: "Anti korosi untuk tanah sawah lembap" },
    { cat: "Input (6)", name: "Ultrasonik HC-SR04 / JSN-SR04T waterproof", qty: "1x", spec: "JSN-SR04T disarankan untuk luar ruang/sawah" },
    { cat: "Input (6)", name: "Sensor suhu & kelembapan udara DHT11", qty: "1x", spec: "Monitoring iklim mikro & risiko jamur" },
    { cat: "Input (6)", name: "Kamera ESP32-CAM (OV2640 + MicroSD)", qty: "1x", spec: "Dokumentasi visual hama & backup MicroSD lokal" },
    { cat: "Output (5)", name: "Buzzer piezo ultrasonik (20–45 kHz)", qty: "1x", spec: "Pengusir hama berbasis frekuensi ultrasonik" },
    { cat: "Output (5)", name: "Sirene mini 110dB 12V (wired horn)", qty: "1x", spec: "Peringatan keras hama besar / darurat" },
    { cat: "Output (5)", name: "Motor servo MG996R (metal gear)", qty: "1x", spec: "Penggerak penghalau / arah kamera" },
    { cat: "Output (5)", name: "Lampu LED strobe 1W", qty: "1x", spec: "Kilatan visual pengusir hama malam hari" },
    { cat: "Output (5)", name: "Pompa air mini DC 5V + selang", qty: "1x", spec: "Irigasi otomatis saat air/tanah kering" },
    { cat: "Driver", name: "Modul relay 5V 4-channel (optocoupler)", qty: "1x", spec: "Isolasi aman untuk pompa, sirene, strobe & ekspansi" },
    { cat: "Komunikasi (2)", name: "Modul LoRa SX1276 (Ra-02, 433 MHz) + antena eksternal", qty: "1x", spec: "Telemetri jarak jauh sawah tanpa sinyal WiFi" },
    { cat: "Komunikasi (2)", name: "Modul GSM SIM800L v2 + kartu SIM aktif", qty: "1x", spec: "SMS peringatan darurat & backup komunikasi" },
    { cat: "Daya & Pengaman", name: "Panel surya 12V (5W atau 10W)", qty: "1x", spec: "Pembangkit energi mandiri di area sawah" },
    { cat: "Daya & Pengaman", name: "Solar Charge Controller PWM 12V / XL4015 CC/CV", qty: "1x", spec: "Regulasi pengisian baterai dari panel surya" },
    { cat: "Daya & Pengaman", name: "3× Baterai Li-Ion 18650 (seri) + holder 3S + BMS 3S 20A", qty: "1 set", spec: "Pack 11.1V nominal (9.0V–12.6V) terproteksi BMS" },
    { cat: "Daya & Pengaman", name: "Adaptor 12V 3A + soket DC jack female", qty: "1 set", spec: "Sumber daya pengujian / cadangan indoor" },
    { cat: "Daya & Pengaman", name: "Buck converter LM2596", qty: "3x", spec: "#1: 5V Servo/Relay, #2: 4.1V SIM800L, #3: 5V Pompa/ESP32" },
    { cat: "Daya & Pengaman", name: "Kapasitor elektrolit 1000µF/16V", qty: "2x+", spec: "Buffer lonjakan arus SIM800L & MG996R" },
    { cat: "Daya & Pengaman", name: "Resistor 1kΩ & 2kΩ (pembagi tegangan)", qty: "1 set", spec: "Proteksi Echo HC-SR04 5V→3.3V & divider ADC" },
    { cat: "Daya & Pengaman", name: "Dioda flyback 1N4007", qty: "2x+", spec: "Redam lonjakan tegangan balik pompa & sirene" },
    { cat: "Daya & Pengaman", name: "Resistor pull-up 10kΩ", qty: "1x+", spec: "Wajib jika DHT11 bukan versi modul PCB" },
  ],
};
