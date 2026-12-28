// SawahSiaga — Konektor IoT Nyata (Demo, HTTP REST API, MQTT over WebSocket, Firebase RTDB)
(function () {
  let simTimer = null;
  let pollTimer = null;
  let mqttClient = null;
  let tickCount = 0;

  function stopAll() {
    if (simTimer) {
      clearInterval(simTimer);
      simTimer = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (mqttClient) {
      try {
        mqttClient.end(true);
      } catch {}
      mqttClient = null;
    }
  }

  function getRestBase() {
    const raw = (window.SAWAH_STATE.state.settings.restBaseUrl || "").trim();
    return raw ? raw.replace(/\/+$/, "") : "";
  }

  function getHeaders() {
    const h = { "Content-Type": "application/json" };
    const key = (window.SAWAH_STATE.state.settings.apiKey || "").trim();
    if (key) h["x-api-key"] = key;
    return h;
  }

  // ===== 1. SIMULASI REALISTIS (DEMO MODE) =====
  function startDemo(onUpdate) {
    const st = window.SAWAH_STATE.state;
    st.connectionStatus = "demo";
    simTimer = setInterval(() => {
      tickCount++;
      const t = st.telemetry;
      const cfg = st.settings;

      // Fluktuasi kecil alami
      const drift = (amp) => (Math.random() - 0.5) * amp;
      let waterLvl = t.sensors.water.levelCm + drift(0.35);
      if (t.actuators.pump) waterLvl += 0.45;
      waterLvl = Math.max(2, Math.min(30, Number(waterLvl.toFixed(1))));
      t.sensors.water.levelCm = waterLvl;
      t.sensors.water.distanceCm = Number((cfg.waterSensorHeightCm - waterLvl).toFixed(1));
      t.sensors.water.sensorHeightCm = cfg.waterSensorHeightCm;

      t.sensors.air.humidityPct = Math.max(42, Math.min(96, Number((t.sensors.air.humidityPct + drift(0.9)).toFixed(1))));
      t.sensors.air.temperatureC = Math.max(22, Math.min(37, Number((t.sensors.air.temperatureC + drift(0.3)).toFixed(1))));
      t.sensors.air.lightPct = Math.max(2, Math.min(98, Math.round(t.sensors.air.lightPct + drift(2.5))));
      t.sensors.air.ldrRaw = Math.round((t.sensors.air.lightPct / 100) * 4095);

      let soilPct = t.sensors.soil.moisturePct + drift(0.8);
      if (t.actuators.pump) soilPct += 0.7;
      soilPct = Math.max(15, Math.min(95, Number(soilPct.toFixed(1))));
      t.sensors.soil.moisturePct = soilPct;
      t.sensors.soil.rawAdc = Math.round(cfg.soilAirAdc - (soilPct / 100) * (cfg.soilAirAdc - cfg.soilWaterAdc));

      // Auto-mode logika sederhana sama seperti firmware ESP32-S3
      if (t.actuators.autoMode) {
        if (waterLvl < cfg.waterDryCm || soilPct < cfg.soilDryPct) {
          if (!t.actuators.pump) {
            t.actuators.pump = true;
            window.SAWAH_STATE.addEvent("water", "Mode Otomatis: Pompa DC 5V (Relay CH1) diaktifkan karena air/tanah kering.");
          }
        } else if (waterLvl >= cfg.waterDryCm + 4 && soilPct >= cfg.soilDryPct + 8 && t.actuators.pump) {
          t.actuators.pump = false;
          window.SAWAH_STATE.addEvent("water", "Mode Otomatis: Pompa DC 5V dimatikan (kondisi sudah optimal).");
        }
      }

      // Reset flag gerak PIR setelah beberapa detik agar terasa nyata
      if (t.sensors.pest.pirMotion && tickCount % 4 === 0) {
        t.sensors.pest.pirMotion = false;
        if (t.actuators.autoMode) {
          t.actuators.ultrasonicBuzzer = false;
          t.actuators.strobe = false;
          t.actuators.siren = false;
        }
      }

      // Daya & Jaringan
      const charging = t.sensors.air.lightPct > 22;
      t.power.charging = charging;
      t.power.source = charging ? "solar" : "battery";
      t.power.solarVolt = charging ? Number((12.8 + (t.sensors.air.lightPct / 100) * 3.1).toFixed(1)) : 0.4;
      t.power.solarWatt = charging ? Number(((t.sensors.air.lightPct / 100) * 8.6).toFixed(1)) : 0.0;
      t.power.batteryVolt = Math.max(10.2, Math.min(12.55, Number((t.power.batteryVolt + (charging ? 0.01 : -0.01)).toFixed(2))));
      t.power.batteryPct = Math.max(5, Math.min(100, Math.round(((t.power.batteryVolt - 9.6) / (12.6 - 9.6)) * 100)));

      t.comms.wifiRssi = Math.round(-62 + drift(4));
      t.comms.lora.rssi = Math.round(-79 + drift(5));
      t.comms.lora.snr = Number((8.5 + drift(0.8)).toFixed(1));
      t.comms.lora.packets += 1;
      t.system.chipTempC = Number((40.5 + drift(1.1)).toFixed(1));
      t.uptimeSec += 4;
      st.lastPacketAt = new Date().toISOString();

      if (tickCount % 3 === 0) {
        window.SAWAH_STATE.pushHistoryFromTelemetry(t);
      }
      onUpdate();
    }, 4000);
  }

  // ===== 2. HTTP REST API (Vercel / Cloudflare Workers / Server Sendiri) =====
  function startRest(onUpdate) {
    const st = window.SAWAH_STATE.state;
    const base = getRestBase();
    const deviceId = encodeURIComponent(st.settings.deviceId || "sawahsiaga-01");
    st.connectionStatus = "connecting";

    async function poll() {
      try {
        const res = await fetch(`${base}/api/telemetry?deviceId=${deviceId}`, { headers: getHeaders() });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.latest) {
          window.SAWAH_STATE.mergeIncomingTelemetry(json.latest);
          st.connectionStatus = json.online === false ? "offline" : "live";
        } else {
          st.connectionStatus = "offline";
        }

        // Ambil galeri kamera ESP32-CAM
        const camRes = await fetch(`${base}/api/camera?deviceId=${deviceId}`, { headers: getHeaders() }).catch(() => null);
        if (camRes && camRes.ok) {
          const camJson = await camRes.json();
          if (Array.isArray(camJson.photos) && camJson.photos.length) {
            st.photos = camJson.photos;
          }
        }
      } catch {
        st.connectionStatus = "offline";
      }
      onUpdate();
    }

    poll();
    const intervalMs = Math.max(2, Number(st.settings.pollIntervalSec || 5)) * 1000;
    pollTimer = setInterval(poll, intervalMs);
  }

  // ===== 3. FIREBASE REALTIME DATABASE (REST Polling — cocok GitHub Pages!) =====
  function startFirebase(onUpdate) {
    const st = window.SAWAH_STATE.state;
    const dbUrl = (st.settings.firebaseDbUrl || "").trim().replace(/\/+$/, "");
    if (!dbUrl) {
      st.connectionStatus = "offline";
      onUpdate();
      return;
    }
    const dev = encodeURIComponent(st.settings.deviceId || "sawahsiaga-01");
    const auth = st.settings.firebaseAuth ? `?auth=${encodeURIComponent(st.settings.firebaseAuth)}` : "";
    st.connectionStatus = "connecting";

    async function poll() {
      try {
        const res = await fetch(`${dbUrl}/sawahsiaga/${dev}/latest.json${auth}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (data) {
          window.SAWAH_STATE.mergeIncomingTelemetry(data);
          st.connectionStatus = "live";
        } else {
          st.connectionStatus = "offline";
        }
      } catch {
        st.connectionStatus = "offline";
      }
      onUpdate();
    }

    poll();
    pollTimer = setInterval(poll, Math.max(2, Number(st.settings.pollIntervalSec || 5)) * 1000);
  }

  // ===== 4. MQTT OVER WEBSOCKETS (EMQX / HiveMQ) =====
  function loadMqttScript() {
    return new Promise((resolve, reject) => {
      if (window.mqtt) return resolve(window.mqtt);
      const s = document.createElement("script");
      s.src = "https://unpkg.com/mqtt@5.10.3/dist/mqtt.min.js";
      s.onload = () => resolve(window.mqtt);
      s.onerror = () => reject(new Error("Gagal memuat library MQTT.js"));
      document.head.appendChild(s);
    });
  }

  async function startMqtt(onUpdate) {
    const st = window.SAWAH_STATE.state;
    st.connectionStatus = "connecting";
    onUpdate();
    try {
      const mqtt = await loadMqttScript();
      const broker = st.settings.mqttBrokerUrl || "wss://broker.emqx.io:8084/mqtt";
      const prefix = (st.settings.mqttTopicPrefix || `sawahsiaga/${st.settings.deviceId}`).replace(/\/+$/, "");

      mqttClient = mqtt.connect(broker, {
        clientId: `sawahsiaga-web-${Math.random().toString(16).slice(2, 8)}`,
        clean: true,
        reconnectPeriod: 4000,
      });

      mqttClient.on("connect", () => {
        st.connectionStatus = "live";
        mqttClient.subscribe(`${prefix}/telemetry`);
        mqttClient.subscribe(`${prefix}/camera`);
        window.SAWAH_STATE.addEvent("ok", `Terhubung ke MQTT broker (${prefix}/telemetry).`);
        onUpdate();
      });

      mqttClient.on("message", (topic, message) => {
        try {
          const data = JSON.parse(message.toString());
          if (topic.endsWith("/telemetry")) {
            window.SAWAH_STATE.mergeIncomingTelemetry(data);
          } else if (topic.endsWith("/camera") && data.image) {
            st.photos.unshift({
              id: `cam-${Date.now()}`,
              capturedAt: data.capturedAt || new Date().toISOString(),
              trigger: data.trigger || "pir",
              label: data.label || "ESP32-CAM via MQTT",
              savedToSd: data.savedToSd !== false,
              filename: data.filename || `IMG_${Date.now()}.JPG`,
              image: data.image.startsWith("data:") ? data.image : `data:image/jpeg;base64,${data.image}`,
            });
            st.photos = st.photos.slice(0, 12);
          }
          onUpdate();
        } catch {}
      });

      mqttClient.on("error", () => {
        st.connectionStatus = "offline";
        onUpdate();
      });
    } catch {
      st.connectionStatus = "offline";
      window.SAWAH_STATE.addEvent("warn", "Tidak dapat memuat MQTT over WebSocket. Periksa koneksi internet.");
      onUpdate();
    }
  }

  // ===== Kirim Perintah Kontrol Aktuator ke Alat IoT =====
  async function sendCommand(patch) {
    const st = window.SAWAH_STATE.state;
    // Update UI state optimistically
    Object.assign(st.telemetry.actuators, patch);
    if (patch.capturePhoto) {
      // Pada mode simulasi, buat frame kamera baru
      if (st.settings.mode === "demo") {
        const isNight = st.telemetry.sensors.air.lightPct < st.settings.nightLightThresholdPct;
        st.photos.unshift({
          id: `sim-${Date.now()}`,
          capturedAt: new Date().toISOString(),
          trigger: "manual",
          label: "Foto Manual Dashboard (Simulasi)",
          savedToSd: true,
          filename: `IMG_${new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14)}.JPG`,
          image: window.SAWAH_STATE.createSimCameraSvg("ESP32-CAM OV2640", "MANUAL CAPTURE", st.telemetry.sensors.pest.pirMotion, isNight),
        });
        st.photos = st.photos.slice(0, 12);
      }
    }

    const mode = st.settings.mode;
    if (mode === "demo") return { ok: true, mode: "demo" };

    if (mode === "rest") {
      try {
        const base = getRestBase();
        const res = await fetch(`${base}/api/command?deviceId=${encodeURIComponent(st.settings.deviceId)}`, {
          method: "POST",
          headers: getHeaders(),
          body: JSON.stringify(patch),
        });
        return { ok: res.ok, status: res.status };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    }

    if (mode === "firebase") {
      try {
        const dbUrl = (st.settings.firebaseDbUrl || "").trim().replace(/\/+$/, "");
        const auth = st.settings.firebaseAuth ? `?auth=${encodeURIComponent(st.settings.firebaseAuth)}` : "";
        const res = await fetch(`${dbUrl}/sawahsiaga/${encodeURIComponent(st.settings.deviceId)}/commands.json${auth}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...patch, updatedAt: new Date().toISOString() }),
        });
        return { ok: res.ok };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    }

    if (mode === "mqtt" && mqttClient && mqttClient.connected) {
      const prefix = (st.settings.mqttTopicPrefix || `sawahsiaga/${st.settings.deviceId}`).replace(/\/+$/, "");
      mqttClient.publish(`${prefix}/command`, JSON.stringify({ ...patch, updatedAt: new Date().toISOString() }));
      return { ok: true, mode: "mqtt" };
    }

    return { ok: false, error: "Perangkat belum terhubung" };
  }

  function start(onUpdate) {
    stopAll();
    const mode = window.SAWAH_STATE.state.settings.mode;
    if (mode === "rest") startRest(onUpdate);
    else if (mode === "firebase") startFirebase(onUpdate);
    else if (mode === "mqtt") startMqtt(onUpdate);
    else startDemo(onUpdate);
  }

  function triggerSimulatedPest() {
    const st = window.SAWAH_STATE.state;
    const t = st.telemetry;
    const isNight = t.sensors.air.lightPct < st.settings.nightLightThresholdPct;
    t.sensors.pest.pirMotion = true;
    t.sensors.pest.motionCountToday += 1;
    t.sensors.pest.lastMotionAt = new Date().toISOString();
    t.sensors.pest.label = isNight ? "Hama Malam (Tikus / Burung Hantu)" : "Burung Pipit di Pematang";

    if (t.actuators.autoMode) {
      t.actuators.ultrasonicBuzzer = true;
      t.actuators.strobe = isNight;
      t.actuators.siren = true;
      t.actuators.servoSweep = true;
      window.SAWAH_STATE.addEvent(
        "pest",
        `SIMULASI HAMA: PIR aktif! Buzzer ${t.actuators.ultrasonicFreqKhz}kHz, Sirene 110dB${isNight ? ", LED Strobe" : ""} & Servo MG996R menyala.`
      );
    } else {
      window.SAWAH_STATE.addEvent("pest", "SIMULASI HAMA: PIR HC-SR501 terpicu (mode otomatis nonaktif).");
    }

    st.photos.unshift({
      id: `sim-pest-${Date.now()}`,
      capturedAt: new Date().toISOString(),
      trigger: "pir",
      label: isNight ? "Deteksi Hama Malam (Simulasi)" : "Deteksi Burung di Sawah (Simulasi)",
      savedToSd: true,
      filename: `PEST_${new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14)}.JPG`,
      image: window.SAWAH_STATE.createSimCameraSvg("ESP32-CAM OV2640", "ALARM PIR", true, isNight),
    });
    st.photos = st.photos.slice(0, 12);
    window.SAWAH_STATE.pushHistoryFromTelemetry(t);
  }

  window.SAWAH_IOT = {
    start,
    stopAll,
    sendCommand,
    triggerSimulatedPest,
  };
})();
