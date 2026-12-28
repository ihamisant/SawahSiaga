// SawahSiaga — Manajemen State, Persistensi localStorage, Riwayat & Log Peringatan
(function () {
  const SETTINGS_KEY = "sawahsiaga_settings_v2";
  const BOM_KEY = "sawahsiaga_bom_v1";
  const MAX_HISTORY = 48;

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Abaikan jika kuota penuh
    }
  }

  // Generator SVG realistis untuk preview simulasi ESP32-CAM (saat kamera fisik belum terhubung)
  function createSimCameraSvg(title, subtitle, hasPest, isNight) {
    const sky = isNight ? "#0b1726" : "#7dd3fc";
    const sky2 = isNight ? "#162a3a" : "#e0f2fe";
    const paddy1 = isNight ? "#143826" : "#15803d";
    const paddy2 = isNight ? "#1b4d32" : "#22c55e";
    const water = isNight ? "#0f2d3e" : "#38bdf8";
    const pestOverlay = hasPest
      ? `<g>
          <rect x="260" y="138" width="128" height="84" rx="8" fill="none" stroke="#f43f5e" stroke-width="3" stroke-dasharray="8 5"/>
          <rect x="260" y="114" width="128" height="22" rx="4" fill="#e11d48"/>
          <text x="268" y="129" fill="#fff" font-size="11" font-family="monospace" font-weight="bold">PIR GERAK! 94%</text>
          <path d="M294 185 q18 -20 32 -6 q16 -14 34 6 q-14 6 -28 2 q-14 14 -38 -2 z" fill="#1f2937"/>
          <circle cx="348" cy="178" r="2.5" fill="#fff"/>
        </g>`
      : `<g>
          <rect x="22" y="218" width="150" height="22" rx="5" fill="rgba(5,150,105,0.85)"/>
          <text x="32" y="233" fill="#ecfdf5" font-size="11" font-family="monospace" font-weight="bold">AREA AMAN • TIDAK ADA HAMA</text>
        </g>`;

    const sunMoon = isNight
      ? `<circle cx="498" cy="52" r="18" fill="#e2e8f0" opacity="0.85"/>`
      : `<circle cx="498" cy="52" r="24" fill="#fde047" opacity="0.92"/>`;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 375">
      <defs>
        <linearGradient id="gSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${sky}"/>
          <stop offset="100%" stop-color="${sky2}"/>
        </linearGradient>
      </defs>
      <rect width="600" height="375" fill="url(#gSky)"/>
      ${sunMoon}
      <path d="M0 165 Q120 130 240 155 T480 140 T600 155 L600 375 L0 375 Z" fill="${paddy1}"/>
      <path d="M0 215 Q160 190 300 210 T600 205 L600 375 L0 375 Z" fill="${paddy2}"/>
      <path d="M0 295 Q180 280 340 298 T600 290 L600 375 L0 375 Z" fill="${water}" opacity="0.58"/>
      <g stroke="${isNight ? "#0d261a" : "#166534"}" stroke-width="2" opacity="0.55">
        <path d="M55 260 l-8 -28 M62 260 l6 -34 M120 268 l-10 -32 M128 268 l5 -36 M185 264 l-7 -30 M250 272 l8 -34 M420 266 l-8 -30 M478 270 l7 -34 M540 264 l-9 -28"/>
      </g>
      <g stroke="rgba(255,255,255,0.22)" stroke-width="1">
        <line x1="0" y1="187" x2="600" y2="187"/>
        <line x1="300" y1="0" x2="300" y2="375"/>
      </g>
      ${pestOverlay}
      <text x="580" y="356" text-anchor="end" fill="rgba(255,255,255,0.8)" font-size="11" font-family="monospace">${title} • ${subtitle}</text>
    </svg>`;
    return "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg);
  }

  function seedHistory() {
    const now = Date.now();
    const list = [];
    for (let i = 23; i >= 0; i--) {
      const t = new Date(now - i * 3600 * 1000);
      const hour = t.getHours();
      const daylight = Math.max(0, Math.sin(((hour - 6) / 12) * Math.PI));
      const temp = Number((25.2 + daylight * 6.8 + (Math.sin(i * 1.3) * 0.6)).toFixed(1));
      const hum = Number((88 - daylight * 19 + (Math.cos(i * 0.9) * 2.5)).toFixed(1));
      const waterLevel = Number((12.4 + Math.sin(i * 0.45) * 3.1).toFixed(1));
      const soilPct = Number((66 + Math.cos(i * 0.4) * 9 - daylight * 4).toFixed(1));
      const lightPct = Math.round(daylight * 88 + (daylight > 0 ? 8 : 2));
      const pestHits = (hour >= 5 && hour <= 8) || (hour >= 16 && hour <= 20) ? (i % 3 === 0 ? 2 : 1) : 0;

      list.push({
        timestamp: t.toISOString(),
        waterLevelCm: waterLevel,
        waterDistanceCm: Number((60 - waterLevel).toFixed(1)),
        airHumidityPct: hum,
        airTempC: temp,
        lightPct,
        soilPct,
        soilAdc: Math.round(3350 - (soilPct / 100) * (3350 - 1420)),
        pestHits,
        batteryVolt: Number((11.35 + daylight * 0.85).toFixed(2)),
        solarWatt: Number((daylight * 7.8).toFixed(1)),
      });
    }
    return list;
  }

  const savedSettings = loadJson(SETTINGS_KEY, {});
  const initialSettings = { ...window.SAWAH_CONFIG.defaultSettings, ...savedSettings };
  const isDemoMode = initialSettings.mode === "demo";
  const initialHistory = isDemoMode ? seedHistory() : [];
  const lastPoint = isDemoMode
    ? initialHistory[initialHistory.length - 1]
    : {
        waterDistanceCm: 0,
        waterLevelCm: 0,
        airHumidityPct: 0,
        airTempC: 0,
        lightPct: 0,
        soilPct: 0,
        soilAdc: 0,
        batteryVolt: 0,
        solarWatt: 0,
      };

  const state = {
    settings: initialSettings,
    connectionStatus: initialSettings.mode === "demo" ? "demo" : "connecting", // "demo" | "live" | "connecting" | "offline"
    lastPacketAt: null,
    activeView: "home",
    activeFirmwareTab: "esp32s3",
    bomChecked: loadJson(BOM_KEY, {}),
    telemetry: {
      deviceId: initialSettings.deviceId,
      uptimeSec: 18432,
      sensors: {
        water: {
          distanceCm: lastPoint.waterDistanceCm,
          levelCm: lastPoint.waterLevelCm,
          sensorHeightCm: initialSettings.waterSensorHeightCm,
        },
        air: {
          humidityPct: lastPoint.airHumidityPct,
          temperatureC: lastPoint.airTempC,
          lightPct: lastPoint.lightPct,
          ldrRaw: Math.round((lastPoint.lightPct / 100) * 4095),
        },
        soil: {
          moisturePct: lastPoint.soilPct,
          rawAdc: lastPoint.soilAdc,
        },
        pest: {
          pirMotion: false,
          motionCountToday: 7,
          lastMotionAt: new Date(Date.now() - 28 * 60000).toISOString(),
          label: "Aktivitas Ringan (Pematang Timur)",
        },
      },
      actuators: {
        pump: false,
        siren: false,
        strobe: false,
        relay4: false,
        ultrasonicBuzzer: false,
        ultrasonicFreqKhz: initialSettings.ultrasonicDefaultKhz,
        servoAngle: 90,
        servoSweep: false,
        autoMode: true,
      },
      comms: {
        link: "wifi",
        wifiRssi: -62,
        lora: { enabled: true, freqMhz: 433.0, rssi: -79, snr: 8.6, packets: 348 },
        gsm: { enabled: true, signalCsq: 22, operator: "Telkomsel", simActive: true, smsCountToday: 1 },
      },
      power: {
        batteryVolt: lastPoint.batteryVolt,
        batteryPct: 78,
        solarVolt: lastPoint.lightPct > 20 ? 14.3 : 0.4,
        solarWatt: lastPoint.solarWatt,
        charging: lastPoint.lightPct > 20,
        source: lastPoint.lightPct > 20 ? "solar" : "battery",
      },
      system: {
        board: "ESP32-S3 WROOM N16R8",
        flashMb: 16,
        psramMb: 8,
        chipTempC: 40.8,
        freeHeapKb: 224,
        sdCardReady: true,
        sdFreeMb: 14120,
      },
    },
    history: initialHistory,
    photos: isDemoMode
      ? [
          {
            id: "sim-1",
            capturedAt: new Date(Date.now() - 28 * 60000).toISOString(),
            trigger: "pir",
            label: "Deteksi Burung Pipit (Simulasi)",
            savedToSd: true,
            filename: "IMG_20261225_2115.JPG",
            image: createSimCameraSvg("ESP32-CAM OV2640", "SIMULASI PIR", true, false),
          },
          {
            id: "sim-2",
            capturedAt: new Date(Date.now() - 2 * 3600000).toISOString(),
            trigger: "schedule",
            label: "Pantauan Rutin Petak Utama",
            savedToSd: true,
            filename: "IMG_20261225_1943.JPG",
            image: createSimCameraSvg("ESP32-CAM OV2640", "JADWAL RUTIN", false, false),
          },
          {
            id: "sim-3",
            capturedAt: new Date(Date.now() - 5 * 3600000).toISOString(),
            trigger: "pir",
            label: "Pemeriksaan Malam + LED Strobe",
            savedToSd: true,
            filename: "IMG_20261225_1643.JPG",
            image: createSimCameraSvg("ESP32-CAM OV2640", "MODE MALAM", false, true),
          },
        ]
      : [],
    events: isDemoMode
      ? [
          { type: "pest", text: "PIR HC-SR501 mendeteksi gerakan di pematang timur — foto disimpan ke MicroSD.", at: new Date(Date.now() - 28 * 60000).toISOString() },
          { type: "water", text: "Ketinggian air stabil di kisaran optimal (12–15 cm).", at: new Date(Date.now() - 54 * 60000).toISOString() },
          { type: "warn", text: "Kelembapan udara pagi sempat menyentuh 87% (pantau risiko jamur).", at: new Date(Date.now() - 120 * 60000).toISOString() },
          { type: "ok", text: "Paket LoRa Ra-02 (433 MHz) & status GSM SIM800L normal.", at: new Date(Date.now() - 180 * 60000).toISOString() },
        ]
      : [{ type: "ok", text: "Sistem SawahSiaga aktif dan siap menerima data dari alat IoT.", at: new Date().toISOString() }],
  };

  function addEvent(type, text) {
    state.events.unshift({ type, text, at: new Date().toISOString() });
    if (state.events.length > 40) state.events.length = 40;
  }

  function pushHistoryFromTelemetry(t) {
    state.history.push({
      timestamp: t.timestamp || new Date().toISOString(),
      waterLevelCm: Number(t.sensors.water.levelCm),
      waterDistanceCm: Number(t.sensors.water.distanceCm),
      airHumidityPct: Number(t.sensors.air.humidityPct),
      airTempC: Number(t.sensors.air.temperatureC),
      lightPct: Number(t.sensors.air.lightPct),
      soilPct: Number(t.sensors.soil.moisturePct),
      soilAdc: Number(t.sensors.soil.rawAdc),
      pestHits: t.sensors.pest.pirMotion ? 1 : 0,
      batteryVolt: Number(t.power.batteryVolt),
      solarWatt: Number(t.power.solarWatt),
    });
    if (state.history.length > MAX_HISTORY) {
      state.history = state.history.slice(state.history.length - MAX_HISTORY);
    }
  }

  function saveSettings(patch) {
    state.settings = { ...state.settings, ...patch };
    saveJson(SETTINGS_KEY, state.settings);
  }

  function toggleBom(index, checked) {
    state.bomChecked[index] = checked;
    saveJson(BOM_KEY, state.bomChecked);
  }

  function mergeIncomingTelemetry(payload) {
    if (!payload || typeof payload !== "object") return;
    const t = state.telemetry;
    const s = payload.sensors || {};
    const cfg = state.settings;

    if (payload.deviceId) t.deviceId = payload.deviceId;
    if (typeof payload.uptimeSec === "number") t.uptimeSec = payload.uptimeSec;

    if (s.water) {
      const h = Number(s.water.sensorHeightCm || cfg.waterSensorHeightCm);
      const dist = typeof s.water.distanceCm === "number" ? s.water.distanceCm : t.sensors.water.distanceCm;
      const lvl = typeof s.water.levelCm === "number" ? s.water.levelCm : Math.max(0, Number((h - dist).toFixed(1)));
      t.sensors.water = { distanceCm: Number(dist.toFixed(1)), levelCm: Number(lvl.toFixed(1)), sensorHeightCm: h };
    }
    if (s.air) {
      if (typeof s.air.humidityPct === "number") t.sensors.air.humidityPct = Number(s.air.humidityPct.toFixed(1));
      if (typeof s.air.temperatureC === "number") t.sensors.air.temperatureC = Number(s.air.temperatureC.toFixed(1));
      if (typeof s.air.lightPct === "number") t.sensors.air.lightPct = Math.round(s.air.lightPct);
      if (typeof s.air.ldrRaw === "number") t.sensors.air.ldrRaw = Math.round(s.air.ldrRaw);
    }
    if (s.soil) {
      const raw = typeof s.soil.rawAdc === "number" ? s.soil.rawAdc : t.sensors.soil.rawAdc;
      let pct = s.soil.moisturePct;
      if (typeof pct !== "number" && typeof s.soil.rawAdc === "number") {
        pct = ((cfg.soilAirAdc - raw) / (cfg.soilAirAdc - cfg.soilWaterAdc)) * 100;
        pct = Math.max(0, Math.min(100, pct));
      }
      t.sensors.soil = {
        rawAdc: Math.round(raw),
        moisturePct: Number((typeof pct === "number" ? pct : t.sensors.soil.moisturePct).toFixed(1)),
      };
    }
    if (s.pest) {
      const prevMotion = t.sensors.pest.pirMotion;
      if (typeof s.pest.pirMotion === "boolean") t.sensors.pest.pirMotion = s.pest.pirMotion;
      if (typeof s.pest.motionCountToday === "number") t.sensors.pest.motionCountToday = s.pest.motionCountToday;
      if (s.pest.lastMotionAt) t.sensors.pest.lastMotionAt = s.pest.lastMotionAt;
      if (s.pest.label) t.sensors.pest.label = s.pest.label;
      if (!prevMotion && t.sensors.pest.pirMotion) {
        addEvent("pest", `Gerakan hama terdeteksi oleh PIR HC-SR501! (${t.sensors.pest.label})`);
      }
    }

    if (payload.actuators) t.actuators = { ...t.actuators, ...payload.actuators };
    if (payload.comms) {
      t.comms = {
        ...t.comms,
        ...payload.comms,
        lora: { ...t.comms.lora, ...(payload.comms.lora || {}) },
        gsm: { ...t.comms.gsm, ...(payload.comms.gsm || {}) },
      };
    }
    if (payload.power) t.power = { ...t.power, ...payload.power };
    if (payload.system) t.system = { ...t.system, ...payload.system };

    state.lastPacketAt = payload.receivedAt || new Date().toISOString();
    pushHistoryFromTelemetry(t);
  }

  window.SAWAH_STATE = {
    state,
    addEvent,
    saveSettings,
    toggleBom,
    mergeIncomingTelemetry,
    pushHistoryFromTelemetry,
    createSimCameraSvg,
    resetDemo() {
      const h = seedHistory();
      state.history = h;
      const last = h[h.length - 1];
      state.telemetry.sensors.water.levelCm = last.waterLevelCm;
      state.telemetry.sensors.water.distanceCm = last.waterDistanceCm;
      state.telemetry.sensors.air.humidityPct = last.airHumidityPct;
      state.telemetry.sensors.air.temperatureC = last.airTempC;
      state.telemetry.sensors.air.lightPct = last.lightPct;
      state.telemetry.sensors.air.ldrRaw = Math.round((last.lightPct / 100) * 4095);
      state.telemetry.sensors.soil.moisturePct = last.soilPct;
      state.telemetry.sensors.soil.rawAdc = last.soilAdc;
      state.telemetry.sensors.pest.pirMotion = false;
      state.telemetry.sensors.pest.motionCountToday = 7;
      state.telemetry.sensors.pest.lastMotionAt = new Date(Date.now() - 28 * 60000).toISOString();
      state.telemetry.sensors.pest.label = "Aktivitas Ringan (Pematang Timur)";
      state.telemetry.power.batteryVolt = last.batteryVolt;
      state.telemetry.power.batteryPct = 78;
      state.telemetry.power.solarWatt = last.solarWatt;
      state.telemetry.power.solarVolt = last.lightPct > 20 ? 14.3 : 0.4;
      state.telemetry.power.charging = last.lightPct > 20;
      state.telemetry.comms.lora.rssi = -79;
      state.telemetry.comms.gsm.signalCsq = 22;
      state.photos = [
        {
          id: "sim-1",
          capturedAt: new Date(Date.now() - 28 * 60000).toISOString(),
          trigger: "pir",
          label: "Deteksi Burung Pipit (Simulasi)",
          savedToSd: true,
          filename: "IMG_20261225_2115.JPG",
          image: createSimCameraSvg("ESP32-CAM OV2640", "SIMULASI PIR", true, false),
        },
        {
          id: "sim-2",
          capturedAt: new Date(Date.now() - 2 * 3600000).toISOString(),
          trigger: "schedule",
          label: "Pantauan Rutin Petak Utama",
          savedToSd: true,
          filename: "IMG_20261225_1943.JPG",
          image: createSimCameraSvg("ESP32-CAM OV2640", "JADWAL RUTIN", false, false),
        },
        {
          id: "sim-3",
          capturedAt: new Date(Date.now() - 5 * 3600000).toISOString(),
          trigger: "pir",
          label: "Pemeriksaan Malam + LED Strobe",
          savedToSd: true,
          filename: "IMG_20261225_1643.JPG",
          image: createSimCameraSvg("ESP32-CAM OV2640", "MODE MALAM", false, true),
        },
      ];
      state.lastPacketAt = new Date().toISOString();
      addEvent("ok", "Mode Demo aktif: data simulasi & riwayat siap dipantau.");
    },
  };
})();
