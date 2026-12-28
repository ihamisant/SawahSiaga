// SawahSiaga — Kontroler UI sesuai referensi dosen + IoT Live ESP32-S3
(function () {
  const { state } = window.SAWAH_STATE;
  const { renderLineChart, renderBarChart } = window.SAWAH_CHARTS;

  const USERS_KEY = "sawahsiaga_users_v3";
  const SESSION_KEY = "sawahsiaga_session_v3";
  const DEVICES_KEY = "sawahsiaga_devices_v1";

  const DEFAULT_ADMIN = {
    email: "admin@sawahsiaga.id",
    username: "admin",
    fullName: "Admin SawahSiaga",
    role: "admin",
    passwordHash: btoa("sawahsiaga2026"),
  };

  const ACT_LABELS = {
    pump: "Pompa Air Sawah",
    ultrasonicBuzzer: "Suara Pengusir Hama",
    siren: "Sirine Peringatan Keras",
    strobe: "Lampu Kilat Malam",
    servoSweep: "Penggerak Penghalau",
  };

  const THEME_KEY = "sawahsiaga_theme_v4";
  let lahanRange = "24h";
  let hamaRange = "24h";
  let lastUpdateTimer = null;

  const VIEW_SUBTITLES = {
    home: "Beranda",
    lahan: "Daftar Lahan",
    peringatan: "Peringatan",
    hama: "Pantau Hama",
    perangkat: "Perangkat",
    profil: "Profil Saya",
    detail: "Detail Lahan",
    settings: "Pengaturan",
  };

  const EMPTY_CAM_SVG =
    "data:image/svg+xml;charset=UTF-8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 375"><rect width="600" height="375" fill="#0d1d14"/><text x="300" y="178" text-anchor="middle" fill="#cbd5e1" font-family="sans-serif" font-size="18" font-weight="700">Menunggu Foto ESP32-CAM</text><text x="300" y="206" text-anchor="middle" fill="#708f7c" font-family="monospace" font-size="12">OV2640 + MicroSD</text></svg>`
    );

  let activeDetailChart = "water";
  let activeSetTab = "conn";
  let selectedDeviceCode = null;
  let iotStarted = false;

  const el = (id) => document.getElementById(id);

  function loadUsers() {
    try {
      const raw = localStorage.getItem(USERS_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return { [DEFAULT_ADMIN.email]: DEFAULT_ADMIN, admin: DEFAULT_ADMIN, ...parsed };
    } catch {
      return { [DEFAULT_ADMIN.email]: DEFAULT_ADMIN, admin: DEFAULT_ADMIN };
    }
  }

  function saveUsers(users) {
    try { localStorage.setItem(USERS_KEY, JSON.stringify(users)); } catch {}
  }

  function getSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function setSession(user) {
    localStorage.setItem(SESSION_KEY, JSON.stringify(user));
  }

  function isAdmin() {
    const u = getSession();
    return Boolean(u && (u.role === "admin" || u.username === "admin" || u.email === "admin@sawahsiaga.id"));
  }

  function loadDevices() {
    try {
      const raw = localStorage.getItem(DEVICES_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function saveDevices(list) {
    try { localStorage.setItem(DEVICES_KEY, JSON.stringify(list)); } catch {}
  }

  function showToast(msg, isDanger = false) {
    const wrap = el("toastWrap");
    if (!wrap) return;
    const d = document.createElement("div");
    d.className = `toast ${isDanger ? "danger" : ""}`;
    d.textContent = msg;
    wrap.appendChild(d);
    setTimeout(() => d.remove(), 3200);
  }

  function fmtTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "—" : d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  }

  function fmtAgo(iso) {
    if (!iso) return "Belum ada data";
    const diff = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
    if (diff < 1) return "Baru saja";
    if (diff < 60) return `${diff} menit lalu`;
    const h = Math.floor(diff / 60);
    return `${h} jam lalu`;
  }

  function hasLiveData() {
    return state.settings.mode === "demo" || Boolean(state.lastPacketAt);
  }

  function getWaterAlert() {
    if (!hasLiveData()) return null;
    const lvl = state.telemetry.sensors.water.levelCm;
    const cfg = state.settings;
    if (lvl < cfg.waterDryCm) {
      return { title: "AIR TERLALU RENDAH", label: "WASPADA", levelCm: lvl, at: state.lastPacketAt };
    }
    if (lvl > cfg.waterFloodCm) {
      return { title: "AIR TERLALU TINGGI", label: "WASPADA", levelCm: lvl, at: state.lastPacketAt };
    }
    return null;
  }

  function getPestAlertCount() {
    if (!hasLiveData()) return 0;
    return state.telemetry.sensors.pest.pirMotion ? 1 : state.photos.filter((p) => p.trigger === "pir").length;
  }

  async function callAuthApi(payload) {
    if (window.location.protocol === "file:") return { fallback: true };
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.status === 404 || res.status === 405) return { fallback: true };
      const data = await res.json().catch(() => null);
      if (!data) return { fallback: true };
      return { ok: res.ok, data };
    } catch {
      return { fallback: true };
    }
  }

  let forgotStep = 1;
  let localResetState = null;

  function switchAuthTab(tab) {
    const isReg = tab === "register";
    const isForgot = tab === "forgot";
    document.querySelectorAll("[data-auth-tab]").forEach((b) => {
      b.classList.toggle("active", !isForgot && b.dataset.authTab === (isReg ? "register" : "login"));
    });
    el("loginForm").style.display = isReg || isForgot ? "none" : "block";
    el("registerForm").style.display = isReg ? "block" : "none";
    el("forgotForm").style.display = isForgot ? "block" : "none";
    el("loginError").style.display = "none";
    el("regError").style.display = "none";
    el("forgotError").style.display = "none";
    if (isForgot) {
      forgotStep = 1;
      el("forgotStep2").style.display = "none";
      el("forgotEmail").readOnly = false;
      el("forgotCode").value = "";
      el("forgotNewPass").value = "";
      el("forgotNewPass2").value = "";
      el("btnForgotSubmit").textContent = "Kirim kode reset";
      el("topbarSub").textContent = "Lupa Sandi";
    } else {
      el("topbarSub").textContent = isReg ? "Daftar" : "Masuk";
    }
  }

  function applyRoleVisibility() {
    const admin = isAdmin();
    document.querySelectorAll("[data-admin-only]").forEach((n) => {
      n.style.display = admin ? "" : "none";
    });
    if (!admin && state.activeView === "settings") switchView("home");
  }

  function showAuth() {
    el("appRoot").style.display = "none";
    el("authScreen").style.display = "grid";
    el("btnLogout").style.display = "none";
    el("btnNotifBell").style.display = "none";
    el("btnHeaderProfile").style.display = "none";
    el("btnMobileMenu").style.display = "none";
    switchAuthTab("login");
  }

  function showApp() {
    el("authScreen").style.display = "none";
    el("appRoot").style.display = "grid";
    el("btnLogout").style.display = "inline-flex";
    el("btnNotifBell").style.display = "inline-flex";
    el("btnHeaderProfile").style.display = "inline-flex";
    el("btnMobileMenu").style.display = "";
    applyRoleVisibility();
    fillSettingsForm();
    if (!state.activeView || state.activeView === "overview") state.activeView = "home";
    switchView(state.activeView);
    if (!iotStarted) {
      iotStarted = true;
      window.SAWAH_IOT.start(renderAll);
    }
  }

  function switchView(viewId) {
    const allowed = isAdmin()
      ? ["home", "lahan", "peringatan", "hama", "perangkat", "profil", "detail", "settings"]
      : ["home", "lahan", "peringatan", "hama", "perangkat", "profil", "detail"];
    const target = allowed.includes(viewId) ? viewId : "home";
    state.activeView = target;

    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${target}`));
    document.querySelectorAll(".side-link").forEach((b) => {
      const match = target === "detail" ? b.dataset.view === "lahan" : b.dataset.view === target;
      b.classList.toggle("active", match);
    });
    el("topbarSub").textContent = VIEW_SUBTITLES[target] || "Beranda";
    el("sidebar").classList.remove("open");
    el("sidebarBackdrop").classList.remove("open");

    if (target === "settings") switchSettingsTab(activeSetTab);
    renderAll();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function switchSettingsTab(tab) {
    activeSetTab = ["conn", "schema", "account"].includes(tab) ? tab : "conn";
    document.querySelectorAll("[data-set-tab]").forEach((b) => b.classList.toggle("active", b.dataset.setTab === activeSetTab));
    document.querySelectorAll(".set-panel").forEach((p) => p.classList.toggle("active", p.id === `setPanel-${activeSetTab}`));
    if (activeSetTab === "schema") {
      window.SAWAH_FIRMWARE.renderPinout(el("pinoutContainer"));
      window.SAWAH_FIRMWARE.renderBom(el("bomContainer"));
      window.SAWAH_FIRMWARE.renderCodePanel(el("fwCodeContainer"), state.activeFirmwareTab, showToast);
    }
    if (activeSetTab === "account") {
      const u = getSession();
      el("newUsername").value = u ? u.email || u.username : "admin@sawahsiaga.id";
    }
  }

  function openAddDeviceModal() {
    el("devCodeInput").value = "";
    el("devNameInput").value = "";
    el("addDeviceModal").style.display = "grid";
  }

  function closeAddDeviceModal() {
    el("addDeviceModal").style.display = "none";
  }

  function renderLandCardsHtml(devices) {
    if (!devices.length) {
      return `
        <div class="empty-state">
          <div class="empty-ico">📡</div>
          <div class="empty-desc">Belum ada alat terhubung</div>
        </div>
        <button class="btn-solid full" data-open-add="1">Tambah perangkat</button>`;
    }

    const live = hasLiveData();
    const wAlert = getWaterAlert();
    const t = state.telemetry;

    return devices
      .map((dev) => {
        const matchedLive = live && (dev.code === t.deviceId || devices.length === 1);
        const statusCls = !matchedLive ? "warn" : wAlert || t.sensors.pest.pirMotion ? "warn" : "ok";
        const statusText = !matchedLive ? "MENUNGGU ALAT" : wAlert || t.sensors.pest.pirMotion ? "WASPADA" : "AMAN";
        const waterText = matchedLive ? `${t.sensors.water.levelCm.toFixed(1)} cm` : "Belum ada data";
        const updatedText = matchedLive ? fmtAgo(state.lastPacketAt) : fmtAgo(dev.addedAt);
        return `
          <div class="land-card">
            <div class="land-title">${dev.name}</div>
            <span class="status-pill ${statusCls}">Status: ${statusText}</span>
            <div class="card-meta">
              Ketinggian air: ${waterText}<br/>
              Diperbarui: ${updatedText}
            </div>
            <button class="btn-outline full" data-open-detail="${dev.code}">Lihat detail</button>
          </div>`;
      })
      .join("");
  }

  function bindDynamicCardButtons(container) {
    container.querySelectorAll("[data-open-add]").forEach((btn) => {
      btn.addEventListener("click", openAddDeviceModal);
    });
    container.querySelectorAll("[data-open-detail]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedDeviceCode = btn.dataset.openDetail;
        switchView("detail");
      });
    });
  }

  function fmtSecondsAgo(iso) {
    if (!iso) return "belum ada data";
    const sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (sec < 60) return `${sec} detik lalu`;
    const m = Math.floor(sec / 60);
    if (m < 60) return `${m} menit lalu`;
    return `${Math.floor(m / 60)} jam lalu`;
  }

  function applyTheme(theme) {
    const t = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", t);
    localStorage.setItem(THEME_KEY, t);
    const btn = el("btnThemeToggle");
    if (btn) btn.textContent = t === "light" ? "🌙 Gelap" : "☀️ Terang";
  }

  function filterHistoryByRange(history, range) {
    if (!history || !history.length) return [];
    const now = Date.now();
    const limitMs =
      range === "1h" ? 3600 * 1000 : range === "7d" ? 7 * 24 * 3600 * 1000 : 24 * 3600 * 1000;
    const filtered = history.filter((pt) => {
      const ts = new Date(pt.timestamp).getTime();
      return !Number.isNaN(ts) && now - ts <= limitMs;
    });
    if (filtered.length >= 2) return filtered;
    if (range === "1h") return history.slice(-4);
    return history;
  }

  function toggleDemoMode() {
    const isDemo = state.settings.mode === "demo";
    if (isDemo) {
      window.SAWAH_STATE.saveSettings({ mode: "rest" });
      state.history = [];
      state.photos = [];
      state.lastPacketAt = null;
      window.SAWAH_IOT.start(renderAll);
      showToast("Mode Demo dimatikan. Kembali ke mode Live IoT.");
    } else {
      window.SAWAH_STATE.saveSettings({ mode: "demo" });
      window.SAWAH_STATE.resetDemo();
      state.lastPacketAt = new Date().toISOString();
      window.SAWAH_IOT.start(renderAll);
      showToast("Mode Demo aktif! Menampilkan contoh data & grafik.");
    }
    renderAll();
  }

  function updateLiveStatusHeader() {
    const badge = el("homeOnlineBadge");
    const lastEl = el("homeLastUpdate");
    if (!badge || !lastEl) return;
    const isDemo = state.settings.mode === "demo";
    const online = !isDemo && state.connectionStatus === "live" && Boolean(state.lastPacketAt);
    if (isDemo) {
      badge.textContent = "● Mode Demo";
      badge.className = "conn-badge demo";
      lastEl.textContent = `Update terakhir: ${fmtSecondsAgo(state.lastPacketAt || new Date().toISOString())}`;
    } else if (online) {
      badge.textContent = "● Online";
      badge.className = "conn-badge online";
      lastEl.textContent = `Update terakhir: ${fmtSecondsAgo(state.lastPacketAt)}`;
    } else {
      badge.textContent = "● Offline";
      badge.className = "conn-badge offline";
      lastEl.textContent = state.lastPacketAt
        ? `Update terakhir: ${fmtSecondsAgo(state.lastPacketAt)}`
        : "Update terakhir: belum ada data";
    }
  }

  function renderAll() {
    const user = getSession();
    const devices = loadDevices();
    const live = hasLiveData();
    const t = state.telemetry;
    const wAlert = getWaterAlert();
    const pestAlerts = getPestAlertCount();
    const totalAlerts = (wAlert ? 1 : 0) + (t.sensors.pest.pirMotion ? 1 : 0);

    // Header alert badge & user chip
    const badge = el("headerAlertBadge");
    if (badge) {
      if (totalAlerts > 0) {
        badge.style.display = "grid";
        badge.textContent = String(totalAlerts);
      } else {
        badge.style.display = "none";
      }
    }
    const uName = user?.fullName || user?.username || "Akun";
    if (el("headerUserName")) el("headerUserName").textContent = uName.split(/\s+/)[0];
    if (el("headerAvatar")) {
      el("headerAvatar").textContent = (uName[0] || "A").toUpperCase();
    }

    // 1. BERANDA
    if (state.activeView === "home") {
      el("homeGreeting").innerHTML = `Halo, <strong>${user?.fullName || user?.username || "Pengguna"}</strong> 👋`;
      updateLiveStatusHeader();
      const isDemo = state.settings.mode === "demo";
      const demoBtn = el("btnHomeDemo");
      if (demoBtn) {
        demoBtn.classList.toggle("active", isDemo);
        demoBtn.textContent = isDemo ? "⏹ Matikan Mode Demo" : "🧪 Aktifkan Mode Demo";
      }

      const safeLands = devices.length && live && !wAlert && !t.sensors.pest.pirMotion ? devices.length : 0;
      el("sumSafeLands").textContent = `${safeLands} lahan`;
      el("sumAlertCount").textContent = `${totalAlerts} peringatan`;
      el("sumAlertCount").className = `summary-value ${totalAlerts > 0 ? "danger" : "ok"}`;

      // 4 KPI Mini Cards (bahasa awam + warna jelas: Hijau Aman, Kuning Waspada, Merah Bahaya)
      const cfg = state.settings;
      if (live) {
        const wStatus =
          t.sensors.water.levelCm > cfg.waterFloodCm
            ? { label: "Bahaya", pill: "danger", card: "st-danger", sub: "Air terlalu tinggi, cek pembuangan!" }
            : t.sensors.water.levelCm < cfg.waterDryCm
            ? { label: "Waspada", pill: "warn", card: "st-warn", sub: "Air mulai surut, nyalakan pompa" }
            : { label: "Aman", pill: "ok", card: "st-ok", sub: "Tinggi air sawah ideal" };
        el("homeWaterCard").className = `kpi-mini ${wStatus.card}`;
        el("homeWaterVal").innerHTML = `${t.sensors.water.levelCm.toFixed(1)} <small>cm</small>`;
        el("homeWaterBadge").textContent = wStatus.label;
        el("homeWaterBadge").className = `status-pill mini ${wStatus.pill}`;
        el("homeWaterSub").textContent = wStatus.sub;

        const aStatus =
          t.sensors.air.humidityPct >= cfg.airHumidityHighPct
            ? { label: "Waspada", pill: "warn", card: "st-warn", risk: "Risiko jamur tinggi" }
            : t.sensors.air.humidityPct < 45
            ? { label: "Waspada", pill: "warn", card: "st-warn", risk: "Udara terlalu kering" }
            : { label: "Aman", pill: "ok", card: "st-ok", risk: "Risiko jamur rendah" };
        el("homeAirCard").className = `kpi-mini ${aStatus.card}`;
        el("homeAirVal").innerHTML = `${t.sensors.air.humidityPct.toFixed(1)} <small>%RH</small>`;
        el("homeAirBadge").textContent = aStatus.label;
        el("homeAirBadge").className = `status-pill mini ${aStatus.pill}`;
        el("homeAirSub").textContent = `Suhu ${t.sensors.air.temperatureC.toFixed(1)}°C • ${aStatus.risk}`;

        const sStatus =
          t.sensors.soil.moisturePct < cfg.soilDryPct - 10
            ? { label: "Bahaya", pill: "danger", card: "st-danger", sub: "Tanah sangat kering!" }
            : t.sensors.soil.moisturePct < cfg.soilDryPct
            ? { label: "Waspada", pill: "warn", card: "st-warn", sub: "Tanah mulai kering" }
            : { label: "Aman", pill: "ok", card: "st-ok", sub: `Lembap baik • Pompa ${t.actuators.pump ? "ON" : "OFF"}` };
        el("homeSoilCard").className = `kpi-mini ${sStatus.card}`;
        el("homeSoilVal").innerHTML = `${t.sensors.soil.moisturePct.toFixed(1)} <small>%</small>`;
        el("homeSoilBadge").textContent = sStatus.label;
        el("homeSoilBadge").className = `status-pill mini ${sStatus.pill}`;
        el("homeSoilSub").textContent = sStatus.sub;

        const pDanger = t.sensors.pest.pirMotion;
        el("homePestCard").className = `kpi-mini ${pDanger ? "st-danger" : "st-ok"}`;
        el("homePestVal").innerHTML = pDanger ? "AKTIF" : `${t.sensors.pest.motionCountToday} <small>kejadian</small>`;
        el("homePestBadge").textContent = pDanger ? "Bahaya" : "Aman";
        el("homePestBadge").className = `status-pill mini ${pDanger ? "danger" : "ok"}`;
        el("homePestSub").textContent = pDanger ? "Gerakan hama terdeteksi!" : "Sawah aman dari hama";
      } else {
        ["homeWaterCard", "homeAirCard", "homeSoilCard", "homePestCard"].forEach((id) => {
          el(id).className = "kpi-mini st-warn";
        });
        el("homeWaterVal").innerHTML = `— <small>cm</small>`;
        el("homeWaterBadge").textContent = "Menunggu";
        el("homeWaterBadge").className = "status-pill mini warn";
        el("homeWaterSub").textContent = "Menunggu pembacaan air";

        el("homeAirVal").innerHTML = `— <small>%RH</small>`;
        el("homeAirBadge").textContent = "Menunggu";
        el("homeAirBadge").className = "status-pill mini warn";
        el("homeAirSub").textContent = "Suhu — • Cahaya —";

        el("homeSoilVal").innerHTML = `— <small>%</small>`;
        el("homeSoilBadge").textContent = "Menunggu";
        el("homeSoilBadge").className = "status-pill mini warn";
        el("homeSoilSub").textContent = `Pompa air: ${t.actuators.pump ? "Menyala" : "Standby"}`;

        el("homePestVal").innerHTML = "—";
        el("homePestBadge").textContent = "Menunggu";
        el("homePestBadge").className = "status-pill mini warn";
        el("homePestSub").textContent = "Belum ada gerakan terdeteksi";
      }

      // Kontrol cepat Pompa Air & Mode Otomatis
      el("homePumpSwitch").checked = t.actuators.pump;
      el("homePumpSub").textContent = t.actuators.pump ? "Relay CH1 • Sedang menyala" : "Relay CH1 • Sedang mati";
      el("homeAutoSwitch").checked = t.actuators.autoMode;
      el("homeAutoSub").textContent = t.actuators.autoMode
        ? "Aktif: pompa & pengusir hama bekerja otomatis"
        : "Manual: kontrol alat sepenuhnya dari tombol";

      // Beranda sengaja ringkas (detail grafik & kamera ada di menu masing-masing)
      const homeList = el("homeLandsList");
      homeList.innerHTML = renderLandCardsHtml(devices);
      bindDynamicCardButtons(homeList);

      const latestWrap = el("homeLatestAlertWrap");
      if (wAlert) {
        latestWrap.style.display = "block";
        el("homeLatestAlertCard").innerHTML = `
          <div style="font-weight:700;margin-bottom:3px">${wAlert.title}</div>
          <div class="card-meta" style="margin-bottom:4px">${devices[0]?.name || t.deviceId} · ${fmtTime(wAlert.at)}</div>
          <button class="alert-link" data-go-alert="1">Buka peringatan →</button>`;
        el("homeLatestAlertCard").querySelector("[data-go-alert]").addEventListener("click", () => switchView("peringatan"));
      } else {
        latestWrap.style.display = "none";
      }
    }

    // 2. LAHAN
    if (state.activeView === "lahan") {
      const cfg = state.settings;
      const isDemo = state.settings.mode === "demo";
      const demoBtn = el("btnLahanDemo");
      if (demoBtn) {
        demoBtn.classList.toggle("active", isDemo);
        demoBtn.textContent = isDemo ? "⏹ Matikan Demo" : "🧪 Mode Demo";
      }
      const hist = filterHistoryByRange(state.history, lahanRange);
      el("lahanLead").style.display = devices.length ? "block" : "none";
      const lahanList = el("lahanList");
      lahanList.innerHTML = renderLandCardsHtml(devices);
      if (devices.length) {
        lahanList.innerHTML += `<button class="btn-solid full mt-8" data-open-add="1">Tambah perangkat</button>`;
      }
      bindDynamicCardButtons(lahanList);

      renderLineChart(
        el("chartLahanWater"),
        hist,
        [{ key: "waterLevelCm", label: "Status air sawah", color: "#38bdf8", unit: " cm" }],
        {
          min: 0,
          max: Math.max(30, cfg.waterFloodCm + 5),
          thresholds: [
            { value: cfg.waterDryCm, color: "#f5b14c", label: `Kering (${cfg.waterDryCm}cm)` },
            { value: cfg.waterFloodCm, color: "#f28b82", label: `Banjir (${cfg.waterFloodCm}cm)` },
          ],
        }
      );
      renderLineChart(
        el("chartLahanAir"),
        hist,
        [
          { key: "airHumidityPct", label: "Kelembapan (%RH)", color: "#4ade80", unit: "%" },
          { key: "airTempC", label: "Suhu (°C)", color: "#f28b82", unit: "°C", axis: "right", dashed: true },
        ],
        { min: 30, max: 100, rightAxis: true, rMin: 18, rMax: 42 }
      );
      renderLineChart(
        el("chartLahanSoil"),
        hist,
        [{ key: "soilPct", label: "Kondisi tanah", color: "#f5b14c", unit: "%" }],
        {
          min: 0,
          max: 100,
          thresholds: [{ value: cfg.soilDryPct, color: "#f28b82", label: `Kering (${cfg.soilDryPct}%)` }],
        }
      );
    }

    // 3. PERINGATAN
    if (state.activeView === "peringatan") {
      el("alertWaterHeading").textContent = `Peringatan ketinggian air (${wAlert ? 1 : 0})`;
      if (wAlert) {
        el("alertWaterList").innerHTML = `
          <div class="panel-card">
            <div style="font-weight:800;margin-bottom:6px">${wAlert.title}</div>
            <div class="card-meta">
              ${devices[0]?.name || t.deviceId}<br/>
              Pembacaan terakhir: ${fmtTime(wAlert.at)}<br/>
              Ketinggian air: ${wAlert.levelCm.toFixed(1)} cm
            </div>
            <button class="btn-solid full" data-open-detail="${devices[0]?.code || t.deviceId}">Lihat detail lahan</button>
          </div>`;
        bindDynamicCardButtons(el("alertWaterList"));
      } else {
        el("alertWaterList").innerHTML = `
          <div class="empty-state">
            <div class="empty-ico">✅</div>
            <div class="empty-desc">Tidak ada peringatan ketinggian air.</div>
          </div>`;
      }

      if (live) {
        el("alertSensorSummary").innerHTML = `
          <div class="panel-card">
            <div class="card-meta" style="margin-bottom:0">
              Ketinggian air: <strong>${t.sensors.water.levelCm.toFixed(1)} cm</strong> •
              Kelembapan udara: <strong>${t.sensors.air.humidityPct.toFixed(1)}%</strong> •
              Suhu: <strong>${t.sensors.air.temperatureC.toFixed(1)}°C</strong> •
              Kelembapan tanah: <strong>${t.sensors.soil.moisturePct.toFixed(1)}%</strong>
            </div>
          </div>`;
      } else {
        el("alertSensorSummary").innerHTML = `<div class="empty-state"><div class="empty-desc">Belum ada data sensor.</div></div>`;
      }

      el("alertPestHeading").textContent = `Pemantauan hama (${pestAlerts})`;
      el("alertPestList").innerHTML =
        pestAlerts > 0
          ? `<div class="panel-card"><div class="card-meta" style="margin-bottom:0">Terdeteksi ${pestAlerts} kejadian hama. Buka menu <strong>Hama</strong> untuk melihat foto ESP32-CAM.</div></div>`
          : `<div class="empty-state"><div class="empty-desc">Belum ada laporan hama.</div></div>`;
    }

    // 4. HAMA (Kamera ESP32-CAM + PIR + Pengusir + Grafik + Galeri)
    if (state.activeView === "hama") {
      const latest = state.photos[0];
      el("hamaCamImg").src = latest ? latest.image : EMPTY_CAM_SVG;
      el("hamaCamMeta").textContent = latest ? `${latest.label} • ${fmtTime(latest.capturedAt)}` : "Menunggu unggahan dari ESP32-CAM";

      const pirBadge = el("hamaPirBadge");
      if (!live) {
        pirBadge.textContent = "Menunggu";
        pirBadge.className = "status-pill mini warn";
        el("hamaStatsText").innerHTML = `Deteksi hari ini: <strong>—</strong><br/>Terakhir terdeteksi: <strong>—</strong>`;
      } else {
        pirBadge.textContent = t.sensors.pest.pirMotion ? "GERAKAN!" : "Aman";
        pirBadge.className = `status-pill mini ${t.sensors.pest.pirMotion ? "danger" : "ok"}`;
        el("hamaStatsText").innerHTML = `Deteksi hari ini: <strong>${t.sensors.pest.motionCountToday} kejadian</strong><br/>Terakhir terdeteksi: <strong>${fmtTime(t.sensors.pest.lastMotionAt)}</strong>`;
      }

      const a = t.actuators;
      const pestActs = [
        { key: "ultrasonicBuzzer", name: "Suara Pengusir Hama", sub: `Gelombang frekuensi tinggi (${a.ultrasonicFreqKhz} kHz)`, on: a.ultrasonicBuzzer },
        { key: "siren", name: "Sirine Peringatan Keras", sub: "Bunyi alarm kuat saat darurat", on: a.siren },
        { key: "strobe", name: "Lampu Kilat Malam", sub: "Menyala otomatis saat gelap & ada hama", on: a.strobe },
        { key: "servoSweep", name: "Penggerak Penghalau", sub: `Mengayun untuk mengusir hama (${a.servoAngle}°)`, on: a.servoSweep },
      ];
      el("hamaActuators").innerHTML = pestActs
        .map(
          (it) => `<div class="act-row">
            <div><strong>${it.name}</strong><small>${it.sub}</small></div>
            <label class="switch"><input type="checkbox" data-hama-act="${it.key}" ${it.on ? "checked" : ""}/><span class="slider"></span></label>
          </div>`
        )
        .join("");
      el("hamaActuators").querySelectorAll("[data-hama-act]").forEach((cb) => {
        cb.addEventListener("change", async (e) => {
          const k = e.target.dataset.hamaAct;
          const v = e.target.checked;
          await window.SAWAH_IOT.sendCommand({ [k]: v });
          showToast(`${ACT_LABELS[k] || k}: ${v ? "ON" : "OFF"}`);
        });
      });

      renderBarChart(el("chartHama"), filterHistoryByRange(state.history, hamaRange), "pestHits", "#f28b82", "Deteksi Hama", "×");

      const gal = el("hamaGalleryBox");
      if (!state.photos.length) {
        gal.innerHTML = `<div class="empty-state" style="border:1px dashed var(--border);border-radius:12px;padding:28px 16px"><div class="empty-ico">🐛</div><div class="empty-title">Belum ada laporan hama</div><div class="empty-desc">Foto dari ESP32-CAM akan tampil di sini setelah deteksi tersimpan.</div></div>`;
      } else {
        gal.innerHTML = `<div class="cam-gallery">${state.photos
          .map(
            (p) => `<div class="cam-thumb" data-hama-photo="${p.id}">
              <img src="${p.image}" alt="${p.label}" />
              <div><strong>${p.label}</strong><br/>${fmtTime(p.capturedAt)}</div>
            </div>`
          )
          .join("")}</div>`;
        gal.querySelectorAll("[data-hama-photo]").forEach((card) => {
          card.addEventListener("click", () => {
            const found = state.photos.find((x) => x.id === card.dataset.hamaPhoto);
            if (found) {
              el("hamaCamImg").src = found.image;
              el("hamaCamMeta").textContent = `${found.label} • ${fmtTime(found.capturedAt)}`;
            }
          });
        });
      }
    }

    // 5. PERANGKAT (+ Daya Surya & Komunikasi)
    if (state.activeView === "perangkat") {
      el("devBatVal").textContent = live ? `${t.power.batteryPct}% • ${t.power.batteryVolt.toFixed(2)}V` : "—";
      el("devSolarVal").textContent = live ? `${t.power.solarWatt.toFixed(1)} W (${t.power.solarVolt.toFixed(1)}V)` : "—";
      el("devLoraVal").textContent = live ? `${t.comms.lora.rssi} dBm` : "—";
      el("devGsmVal").textContent = live ? `CSQ ${t.comms.gsm.signalCsq}/31` : "—";

      const dBox = el("deviceList");
      if (!devices.length) {
        dBox.innerHTML = `
          <div class="empty-state">
            <div class="empty-ico">📡</div>
            <div class="empty-title">Belum ada perangkat terdaftar</div>
            <div class="empty-desc">Klik tombol Tambah perangkat untuk menghubungkan kode ESP32-S3 Anda.</div>
          </div>`;
      } else {
        dBox.innerHTML = devices
          .map((dev) => {
            const matchedLive = live && (dev.code === t.deviceId || devices.length === 1);
            return `
              <div class="device-card">
                <div class="land-title">📡 Node SawahSiaga – ${dev.name || "Lahan belum diketahui"}</div>
                <span class="status-pill ${matchedLive ? "ok" : "danger"}">${matchedLive ? "Terhubung" : "Terdaftar — menunggu alat IoT"}</span>
                <div class="card-meta" style="margin-bottom:0">
                  Kode perangkat: <span class="code-inline">${dev.code}</span><br/>
                  Baterai: ${matchedLive ? `${t.power.batteryPct}% (${t.power.batteryVolt.toFixed(2)}V)` : "Tidak tersedia"}<br/>
                  Terakhir aktif: ${matchedLive ? fmtAgo(state.lastPacketAt) : fmtAgo(dev.addedAt)}
                </div>
              </div>`;
          })
          .join("");
      }
    }

    // 5b. PROFIL
    if (state.activeView === "profil") {
      const displayName = user?.fullName || user?.username || "Pengguna";
      const emailText = user?.email || user?.username || "—";
      const admin = isAdmin();
      const initials = displayName
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0] || "")
        .join("")
        .toUpperCase() || "U";

      el("profAvatar").textContent = initials;
      el("profFullName").textContent = displayName;
      el("profEmailText").textContent = emailText;
      el("profRoleBadge").textContent = admin ? "Admin" : "Pengguna";
      el("profRoleBadge").className = `status-pill mini ${admin ? "ok" : "warn"}`;
      el("profDeviceCount").textContent = String(devices.length);
      el("profModeText").textContent = state.settings.mode === "demo" ? "DEMO" : "LIVE";
      el("profNameInput").value = displayName;
      el("profEmailDisplay").value = emailText;
      el("profNewPass").value = "";
      el("profAccessDesc").innerHTML = admin
        ? `Peran: <strong>Administrator</strong><br/>Akses penuh: Beranda, Lahan, Peringatan, Hama, Perangkat, Profil &amp; Pengaturan IoT.`
        : `Peran: <strong>Pengguna</strong><br/>Akses menu: Beranda, Lahan, Peringatan, Hama, Perangkat &amp; Profil.`;
    }

    // 6. DETAIL LAHAN
    if (state.activeView === "detail") {
      const dev = devices.find((d) => d.code === selectedDeviceCode) || devices[0];
      el("detailName").textContent = dev ? dev.name : t.deviceId;
      el("detailMeta").textContent = `Kode: ${dev?.code || t.deviceId} • Diperbarui: ${live ? fmtAgo(state.lastPacketAt) : "Menunggu alat IoT"}`;
      const pill = el("detailStatusPill");
      if (!live) {
        pill.className = "status-pill warn";
        pill.textContent = "Status: MENUNGGU";
      } else if (wAlert || t.sensors.pest.pirMotion) {
        pill.className = "status-pill danger";
        pill.textContent = "Status: WASPADA";
      } else {
        pill.className = "status-pill ok";
        pill.textContent = "Status: AMAN";
      }

      el("detWaterVal").textContent = live ? `${t.sensors.water.levelCm.toFixed(1)} cm` : "—";
      el("detAirVal").textContent = live ? `${t.sensors.air.humidityPct.toFixed(1)} %` : "—";
      el("detAirFoot").textContent = live ? `Suhu ${t.sensors.air.temperatureC.toFixed(1)}°C • Cahaya ${t.sensors.air.lightPct}%` : "DHT11 + LDR";
      el("detSoilVal").textContent = live ? `${t.sensors.soil.moisturePct.toFixed(1)} %` : "—";
      el("detSoilFoot").textContent = live ? `ADC: ${t.sensors.soil.rawAdc}` : "Capacitive Soil v1.2";
      el("detPestVal").textContent = live ? (t.sensors.pest.pirMotion ? "AKTIF" : `${t.sensors.pest.motionCountToday}`) : "—";

      el("detAutoSwitch").checked = t.actuators.autoMode;
      const a = t.actuators;
      const acts = [
        { key: "pump", name: "Pompa Air Mini DC 5V", sub: "Relay CH1", on: a.pump },
        { key: "ultrasonicBuzzer", name: "Buzzer Piezo Ultrasonik", sub: `${a.ultrasonicFreqKhz} kHz`, on: a.ultrasonicBuzzer },
        { key: "siren", name: "Sirene Mini 110dB 12V", sub: "Relay CH2", on: a.siren },
        { key: "strobe", name: "Lampu LED Strobe 1W", sub: "Relay CH3", on: a.strobe },
        { key: "servoSweep", name: "Motor Servo MG996R", sub: `Sudut ${a.servoAngle}°`, on: a.servoSweep },
      ];
      el("detActuators").innerHTML = acts
        .map(
          (it) => `<div class="act-row">
            <div><strong>${it.name}</strong><small>${it.sub}</small></div>
            <label class="switch"><input type="checkbox" data-act="${it.key}" ${it.on ? "checked" : ""}/><span class="slider"></span></label>
          </div>`
        )
        .join("");
      el("detActuators").querySelectorAll("[data-act]").forEach((cb) => {
        cb.addEventListener("change", async (e) => {
          const k = e.target.dataset.act;
          const v = e.target.checked;
          await window.SAWAH_IOT.sendCommand({ [k]: v });
          showToast(`${ACT_LABELS[k] || k}: ${v ? "ON" : "OFF"}`);
        });
      });

      const latest = state.photos[0];
      el("detCamImg").src = latest ? latest.image : EMPTY_CAM_SVG;
      el("detCamMeta").textContent = latest ? `${latest.label} • ${fmtTime(latest.capturedAt)}` : "Menunggu foto dari ESP32-CAM";

      const keyMap = {
        water: [{ key: "waterLevelCm", label: "Air", color: "#38bdf8", unit: " cm" }],
        air: [{ key: "airHumidityPct", label: "Udara", color: "#4ade80", unit: "%" }],
        soil: [{ key: "soilPct", label: "Tanah", color: "#f5b14c", unit: "%" }],
      };
      renderLineChart(el("detChartBox"), state.history, keyMap[activeDetailChart], { min: 0 });
    }
  }

  function fillSettingsForm() {
    const s = state.settings;
    el("setMode").value = s.mode;
    el("setDeviceId").value = s.deviceId;
    el("setApiKey").value = s.apiKey;
    el("setRestUrl").value = s.restBaseUrl;
    el("setPollSec").value = s.pollIntervalSec;
    el("setMqttBroker").value = s.mqttBrokerUrl;
    el("setMqttTopic").value = s.mqttTopicPrefix;
    el("setFbUrl").value = s.firebaseDbUrl;
    el("setFbAuth").value = s.firebaseAuth;
    el("setPhone").value = s.alertPhone;
    el("setWaterHeight").value = s.waterSensorHeightCm;
    el("setWaterDry").value = s.waterDryCm;
    el("setWaterOptMax").value = s.waterOptimalMaxCm;
    el("setWaterFlood").value = s.waterFloodCm;
    el("setSoilAir").value = s.soilAirAdc;
    el("setSoilWater").value = s.soilWaterAdc;
    el("setSoilDry").value = s.soilDryPct;
    el("setAirHigh").value = s.airHumidityHighPct;
    el("setNightLdr").value = s.nightLightThresholdPct;
    toggleModePanels(s.mode);
  }

  function toggleModePanels(mode) {
    el("panelRest").style.display = mode === "rest" ? "grid" : "none";
    el("panelMqtt").style.display = mode === "mqtt" ? "block" : "none";
    el("panelFirebase").style.display = mode === "firebase" ? "block" : "none";
  }

  function bindEvents() {
    // Auth tabs
    document.querySelectorAll("[data-auth-tab]").forEach((b) => {
      b.addEventListener("click", () => switchAuthTab(b.dataset.authTab));
    });
    el("btnOpenForgot").addEventListener("click", () => {
      el("forgotEmail").value = el("loginEmail").value.trim();
      switchAuthTab("forgot");
    });
    el("btnBackToLogin").addEventListener("click", () => switchAuthTab("login"));

    // Forgot & reset password flow
    el("forgotForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = el("forgotEmail").value.trim().toLowerCase();
      const err = el("forgotError");
      const info = el("forgotInfoBox");
      err.style.display = "none";

      if (forgotStep === 1) {
        const res = await callAuthApi({ action: "forgot", email });
        if (!res.fallback) {
          if (!res.ok) {
            err.textContent = res.data?.error || "Email tidak ditemukan.";
            err.style.display = "block";
            return;
          }
          info.innerHTML = res.data.demoCode
            ? `Email server belum diatur. Gunakan kode verifikasi ini: <code>${res.data.demoCode}</code> (berlaku 10 menit).`
            : res.data.message || "Kode verifikasi 6 digit telah dikirim ke email Anda.";
        } else {
          const users = loadUsers();
          if (!users[email]) {
            err.textContent = "Email atau username belum terdaftar.";
            err.style.display = "block";
            return;
          }
          const code = String(Math.floor(100000 + Math.random() * 900000));
          localResetState = { email, code, expiresAt: Date.now() + 10 * 60 * 1000 };
          info.innerHTML = `Mode lokal: gunakan kode verifikasi ini <code>${code}</code> (berlaku 10 menit).`;
        }
        forgotStep = 2;
        el("forgotEmail").readOnly = true;
        el("forgotStep2").style.display = "block";
        el("btnForgotSubmit").textContent = "Simpan kata sandi baru";
        showToast("Kode reset 6 digit berhasil dibuat.");
        return;
      }

      // Step 2: Verify code and save new password
      const code = el("forgotCode").value.trim();
      const newPass = el("forgotNewPass").value;
      const newPass2 = el("forgotNewPass2").value;
      if (!code || code.length < 6) {
        err.textContent = "Masukkan kode verifikasi 6 digit.";
        err.style.display = "block";
        return;
      }
      if (!newPass || newPass.length < 6) {
        err.textContent = "Kata sandi baru minimal 6 karakter.";
        err.style.display = "block";
        return;
      }
      if (newPass !== newPass2) {
        err.textContent = "Konfirmasi kata sandi tidak cocok.";
        err.style.display = "block";
        return;
      }

      const res = await callAuthApi({ action: "reset", email, code, password: newPass });
      if (!res.fallback) {
        if (!res.ok) {
          err.textContent = res.data?.error || "Gagal mereset kata sandi.";
          err.style.display = "block";
          return;
        }
      } else {
        if (!localResetState || localResetState.email !== email || localResetState.code !== code) {
          err.textContent = "Kode verifikasi salah.";
          err.style.display = "block";
          return;
        }
        if (Date.now() > localResetState.expiresAt) {
          err.textContent = "Kode verifikasi sudah kedaluwarsa. Minta kode baru.";
          err.style.display = "block";
          return;
        }
        const users = loadUsers();
        const target = users[email];
        if (target) {
          const updated = { ...target, passwordHash: btoa(newPass) };
          users[email] = updated;
          if (target.email) users[target.email] = updated;
          if (target.username) users[target.username] = updated;
          saveUsers(users);
        }
        localResetState = null;
      }

      el("loginEmail").value = email;
      el("loginPass").value = "";
      switchAuthTab("login");
      showToast("Kata sandi berhasil direset! Silakan masuk.");
    });

    // Eye password toggles
    document.querySelectorAll("[data-toggle-pass]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inp = el(btn.dataset.togglePass);
        if (inp) inp.type = inp.type === "password" ? "text" : "password";
      });
    });

    // Login
    el("loginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = el("loginEmail").value.trim().toLowerCase();
      const password = el("loginPass").value;
      const err = el("loginError");
      err.style.display = "none";

      const res = await callAuthApi({ action: "login", email, password });
      if (!res.fallback) {
        if (res.ok && res.data?.user) {
          setSession(res.data.user);
          showApp();
          showToast(`Halo, ${res.data.user.fullName}!`);
        } else {
          err.textContent = res.data?.error || "Email atau kata sandi salah.";
          err.style.display = "block";
        }
        return;
      }

      const users = loadUsers();
      const found = users[email];
      if (found && btoa(password) === found.passwordHash) {
        setSession({
          email: found.email || found.username,
          username: found.username || found.email,
          fullName: found.fullName,
          role: found.role || (found.username === "admin" ? "admin" : "user"),
        });
        showApp();
        showToast(`Halo, ${found.fullName}!`);
      } else {
        err.textContent = "Email atau kata sandi salah.";
        err.style.display = "block";
      }
    });

    // Register
    el("registerForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fullName = el("regName").value.trim();
      const email = el("regEmail").value.trim().toLowerCase();
      const password = el("regPass").value;
      const pass2 = el("regPass2").value;
      const err = el("regError");
      err.style.display = "none";

      if (password !== pass2) {
        err.textContent = "Konfirmasi kata sandi tidak cocok.";
        err.style.display = "block";
        return;
      }

      const res = await callAuthApi({ action: "register", fullName, email, password });
      if (!res.fallback) {
        if (res.ok && res.data?.user) {
          setSession(res.data.user);
          showApp();
          showToast(`Akun berhasil dibuat! Halo, ${res.data.user.fullName}.`);
        } else {
          err.textContent = res.data?.error || "Gagal membuat akun.";
          err.style.display = "block";
        }
        return;
      }

      const users = loadUsers();
      if (users[email]) {
        err.textContent = "Email sudah terdaftar. Silakan masuk.";
        err.style.display = "block";
        return;
      }
      users[email] = { email, username: email, fullName: fullName || email.split("@")[0], role: "user", passwordHash: btoa(password) };
      saveUsers(users);
      setSession({ email, username: email, fullName: users[email].fullName, role: "user" });
      showApp();
      showToast(`Akun berhasil dibuat! Halo, ${users[email].fullName}.`);
    });

    // Export CSV (Lahan)
    el("btnExportCsv").addEventListener("click", () => {
      if (!state.history.length) {
        showToast("Belum ada data riwayat untuk diunduh.", true);
        return;
      }
      const header = "timestamp,waterLevelCm,airHumidityPct,airTempC,soilPct,pestHits,batteryVolt,solarWatt";
      const rows = state.history.map((d) =>
        [d.timestamp, d.waterLevelCm, d.airHumidityPct, d.airTempC, d.soilPct, d.pestHits, d.batteryVolt, d.solarWatt].join(",")
      );
      const blob = new Blob([[header, ...rows].join("\n")], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sawahsiaga-${state.telemetry.deviceId}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("Riwayat sensor berhasil diunduh (CSV)!");
    });

    // Profile form & logout
    el("profileForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const cur = getSession();
      if (!cur) return;
      const newName = el("profNameInput").value.trim();
      const newPass = el("profNewPass").value;
      if (!newName) {
        showToast("Nama lengkap tidak boleh kosong.", true);
        return;
      }
      if (newPass && newPass.length < 6) {
        showToast("Kata sandi baru minimal 6 karakter.", true);
        return;
      }
      const users = loadUsers();
      const key = cur.email || cur.username;
      const existing = users[key] || { email: cur.email, username: cur.username, role: cur.role, passwordHash: btoa("sawahsiaga2026") };
      users[key] = {
        ...existing,
        fullName: newName,
        ...(newPass ? { passwordHash: btoa(newPass) } : {}),
      };
      if (cur.username && cur.username !== key && users[cur.username]) {
        users[cur.username] = users[key];
      }
      saveUsers(users);
      setSession({ ...cur, fullName: newName });
      el("profNewPass").value = "";
      showToast(newPass ? "Profil & kata sandi diperbarui!" : "Nama profil berhasil diperbarui!");
      renderAll();
    });

    el("btnProfLogout").addEventListener("click", () => {
      localStorage.removeItem(SESSION_KEY);
      showAuth();
      showToast("Anda telah keluar.");
    });

    // Logout
    el("btnLogout").addEventListener("click", () => {
      localStorage.removeItem(SESSION_KEY);
      showAuth();
      showToast("Anda telah keluar.");
    });

    // Sidebar nav & shortcut cards
    document.querySelectorAll("[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });
    document.querySelectorAll("[data-go-view]").forEach((card) => {
      card.addEventListener("click", () => switchView(card.dataset.goView));
    });
    el("btnMobileMenu").addEventListener("click", () => {
      el("sidebar").classList.toggle("open");
      el("sidebarBackdrop").classList.toggle("open");
    });
    el("sidebarBackdrop").addEventListener("click", () => {
      el("sidebar").classList.remove("open");
      el("sidebarBackdrop").classList.remove("open");
    });

    // Add device modal
    el("btnOpenAddDevice").addEventListener("click", openAddDeviceModal);
    el("btnCloseAddDevice").addEventListener("click", closeAddDeviceModal);
    el("btnCancelAddDevice").addEventListener("click", closeAddDeviceModal);
    el("addDeviceForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const code = el("devCodeInput").value.trim();
      const name = el("devNameInput").value.trim() || "Lahan belum diketahui";
      if (!code) return;
      const list = loadDevices();
      if (list.some((d) => d.code === code)) {
        showToast("Kode perangkat sudah terdaftar.", true);
        return;
      }
      list.push({ code, name, addedAt: new Date().toISOString() });
      saveDevices(list);
      window.SAWAH_STATE.saveSettings({ deviceId: code });
      window.SAWAH_IOT.start(renderAll);
      closeAddDeviceModal();
      showToast(`Perangkat ${code} berhasil didaftarkan!`);
      renderAll();
    });

    // Detail controls
    el("detAutoSwitch").addEventListener("change", async (e) => {
      await window.SAWAH_IOT.sendCommand({ autoMode: e.target.checked });
      showToast(`Mode Otomatis: ${e.target.checked ? "AKTIF" : "MANUAL"}`);
    });
    el("detCaptureBtn").addEventListener("click", async () => {
      await window.SAWAH_IOT.sendCommand({ capturePhoto: true });
      showToast("Perintah ambil foto dikirim ke ESP32-CAM.");
    });
    el("hamaCaptureBtn").addEventListener("click", async () => {
      await window.SAWAH_IOT.sendCommand({ capturePhoto: true });
      showToast("Perintah ambil foto dikirim ke ESP32-CAM.");
    });
    document.querySelectorAll("[data-det-chart]").forEach((b) => {
      b.addEventListener("click", () => {
        activeDetailChart = b.dataset.detChart;
        document.querySelectorAll("[data-det-chart]").forEach((x) => x.classList.toggle("active", x === b));
        renderAll();
      });
    });

    // Admin settings
    document.querySelectorAll("[data-set-tab]").forEach((b) => {
      b.addEventListener("click", () => switchSettingsTab(b.dataset.setTab));
    });
    document.querySelectorAll("[data-fw-tab]").forEach((b) => {
      b.addEventListener("click", () => {
        state.activeFirmwareTab = b.dataset.fwTab;
        document.querySelectorAll("[data-fw-tab]").forEach((x) => x.classList.toggle("active", x === b));
        window.SAWAH_FIRMWARE.renderCodePanel(el("fwCodeContainer"), state.activeFirmwareTab, showToast);
      });
    });
    el("setMode").addEventListener("change", (e) => toggleModePanels(e.target.value));
    el("settingsForm").addEventListener("submit", (e) => {
      e.preventDefault();
      window.SAWAH_STATE.saveSettings({
        mode: el("setMode").value,
        deviceId: el("setDeviceId").value.trim() || "sawahsiaga-01",
        apiKey: el("setApiKey").value.trim(),
        restBaseUrl: el("setRestUrl").value.trim(),
        pollIntervalSec: Number(el("setPollSec").value) || 5,
        mqttBrokerUrl: el("setMqttBroker").value.trim(),
        mqttTopicPrefix: el("setMqttTopic").value.trim(),
        firebaseDbUrl: el("setFbUrl").value.trim(),
        firebaseAuth: el("setFbAuth").value.trim(),
        alertPhone: el("setPhone").value.trim(),
        waterSensorHeightCm: Number(el("setWaterHeight").value) || 60,
        waterDryCm: Number(el("setWaterDry").value) || 5,
        waterOptimalMaxCm: Number(el("setWaterOptMax").value) || 18,
        waterFloodCm: Number(el("setWaterFlood").value) || 25,
        soilAirAdc: Number(el("setSoilAir").value) || 3350,
        soilWaterAdc: Number(el("setSoilWater").value) || 1420,
        soilDryPct: Number(el("setSoilDry").value) || 35,
        airHumidityHighPct: Number(el("setAirHigh").value) || 85,
        nightLightThresholdPct: Number(el("setNightLdr").value) || 28,
      });
      window.SAWAH_IOT.start(renderAll);
      showToast("Pengaturan disimpan!");
      renderAll();
    });
    el("btnResetDemo").addEventListener("click", () => {
      window.SAWAH_STATE.resetDemo();
      showToast("Data simulasi direset.");
      renderAll();
    });
    el("btnCopyApiUrl").addEventListener("click", async () => {
      const url = `${window.location.origin}/api/telemetry?deviceId=${state.settings.deviceId}`;
      try { await navigator.clipboard.writeText(url); showToast("URL API disalin!"); } catch { showToast(url); }
    });
    el("authSettingsForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const id = el("newUsername").value.trim().toLowerCase();
      const pw = el("newPassword").value;
      if (!id || pw.length < 6) return;
      const users = loadUsers();
      users[id] = { email: id, username: id, fullName: "Admin SawahSiaga", role: "admin", passwordHash: btoa(pw) };
      saveUsers(users);
      setSession({ email: id, username: id, fullName: "Admin SawahSiaga", role: "admin" });
      el("newPassword").value = "";
      showToast("Akun admin diperbarui!");
    });
  }

  function init() {
    applyTheme(localStorage.getItem(THEME_KEY) || "dark");
    bindEvents();
    el("btnThemeToggle").addEventListener("click", () => {
      const cur = document.documentElement.getAttribute("data-theme") || "dark";
      applyTheme(cur === "dark" ? "light" : "dark");
    });
    el("btnNotifBell").addEventListener("click", () => switchView("peringatan"));
    el("btnHeaderProfile").addEventListener("click", () => switchView("profil"));
    el("btnHomeDemo").addEventListener("click", toggleDemoMode);
    el("btnLahanDemo").addEventListener("click", toggleDemoMode);
    el("homePumpSwitch").addEventListener("change", async (e) => {
      await window.SAWAH_IOT.sendCommand({ pump: e.target.checked });
      showToast(`Pompa Air Sawah: ${e.target.checked ? "ON" : "OFF"}`);
      renderAll();
    });
    el("homeAutoSwitch").addEventListener("change", async (e) => {
      await window.SAWAH_IOT.sendCommand({ autoMode: e.target.checked });
      showToast(`Mode Otomatis: ${e.target.checked ? "AKTIF" : "MANUAL"}`);
      renderAll();
    });
    document.querySelectorAll("[data-range-group]").forEach((grp) => {
      const kind = grp.dataset.rangeGroup;
      grp.querySelectorAll("[data-range]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const r = btn.dataset.range;
          if (kind === "lahan") lahanRange = r;
          else hamaRange = r;
          grp.querySelectorAll("[data-range]").forEach((x) => x.classList.toggle("active", x === btn));
          renderAll();
        });
      });
    });
    if (lastUpdateTimer) clearInterval(lastUpdateTimer);
    lastUpdateTimer = setInterval(() => {
      if (state.activeView === "home") updateLiveStatusHeader();
    }, 1000);

    if (getSession()) showApp();
    else showAuth();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
