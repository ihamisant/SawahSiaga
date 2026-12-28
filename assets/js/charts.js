// SawahSiaga — Grafik SVG Presisi Tinggi (Tanpa dependensi CDN eksternal)
(function () {
  function fmtTime(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  }

  function buildPath(pts) {
    if (!pts.length) return "";
    if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const cur = pts[i];
      const cx = (prev.x + cur.x) / 2;
      d += ` C ${cx.toFixed(1)} ${prev.y.toFixed(1)}, ${cx.toFixed(1)} ${cur.y.toFixed(1)}, ${cur.x.toFixed(1)} ${cur.y.toFixed(1)}`;
    }
    return d;
  }

  function renderSparkline(el, values, color) {
    if (!el || !values || values.length < 2) return;
    const w = 180;
    const h = 38;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const pts = values.map((v, i) => ({
      x: (i / (values.length - 1)) * (w - 4) + 2,
      y: h - 4 - ((v - min) / span) * (h - 10),
    }));
    const line = buildPath(pts);
    const area = `${line} L ${pts[pts.length - 1].x.toFixed(1)} ${h} L ${pts[0].x.toFixed(1)} ${h} Z`;
    const id = `sp_${Math.random().toString(36).slice(2, 8)}`;
    el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <defs>
        <linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${color}" stop-opacity="0.28"/>
          <stop offset="100%" stop-color="${color}" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      <path d="${area}" fill="url(#${id})"/>
      <path d="${line}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round"/>
      <circle cx="${pts[pts.length - 1].x.toFixed(1)}" cy="${pts[pts.length - 1].y.toFixed(1)}" r="3" fill="${color}"/>
    </svg>`;
  }

  function renderLineChart(el, history, series, opts = {}) {
    if (!el) return;
    if (!history || history.length < 2) {
      el.innerHTML = `<div style="display:grid;place-items:center;min-height:220px;padding:24px;text-align:center;color:var(--muted);font-size:13px;border:1px dashed var(--border);border-radius:12px;">Belum ada cukup data riwayat dari perangkat IoT.<br/><small>Grafik otomatis muncul setelah ESP32-S3 mengirim minimal 2 paket data.</small></div>`;
      return;
    }
    const w = opts.width || 680;
    const h = opts.height || 235;
    const padL = 44;
    const padR = opts.rightAxis ? 42 : 16;
    const padT = 18;
    const padB = 30;
    const pw = w - padL - padR;
    const ph = h - padT - padB;

    const leftSeries = series.filter((s) => s.axis !== "right");
    const rightSeries = series.filter((s) => s.axis === "right");

    const leftVals = leftSeries.flatMap((s) => history.map((d) => Number(d[s.key] || 0)));
    const lMin = opts.min !== undefined ? opts.min : Math.floor(Math.min(...leftVals) * 0.9);
    const lMax = opts.max !== undefined ? opts.max : Math.ceil(Math.max(...leftVals) * 1.1 || 10);
    const lSpan = lMax - lMin || 1;

    let rMin = 0, rMax = 100, rSpan = 100;
    if (rightSeries.length) {
      const rv = rightSeries.flatMap((s) => history.map((d) => Number(d[s.key] || 0)));
      rMin = opts.rMin !== undefined ? opts.rMin : Math.floor(Math.min(...rv) - 2);
      rMax = opts.rMax !== undefined ? opts.rMax : Math.ceil(Math.max(...rv) + 2);
      rSpan = rMax - rMin || 1;
    }

    const xOf = (i) => padL + (i / (history.length - 1)) * pw;
    const yLeft = (v) => padT + ph - ((v - lMin) / lSpan) * ph;
    const yRight = (v) => padT + ph - ((v - rMin) / rSpan) * ph;

    // Grid horizontal
    let grid = "";
    const steps = 4;
    for (let i = 0; i <= steps; i++) {
      const val = lMin + (lSpan / steps) * i;
      const y = yLeft(val);
      grid += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="currentColor" opacity="0.11" stroke-dasharray="3 4"/>`;
      grid += `<text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10.5" fill="currentColor" opacity="0.58" font-family="monospace">${val.toFixed(val % 1 === 0 ? 0 : 1)}</text>`;
      if (rightSeries.length) {
        const rv = rMin + (rSpan / steps) * i;
        grid += `<text x="${w - padR + 8}" y="${(y + 4).toFixed(1)}" text-anchor="start" font-size="10.5" fill="currentColor" opacity="0.58" font-family="monospace">${rv.toFixed(0)}°</text>`;
      }
    }

    // Threshold line(s)
    let thresholds = "";
    if (opts.thresholds) {
      opts.thresholds.forEach((th) => {
        if (th.value >= lMin && th.value <= lMax) {
          const y = yLeft(th.value);
          thresholds += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="${th.color}" stroke-width="1.3" stroke-dasharray="5 5" opacity="0.75"/>`;
          thresholds += `<text x="${w - padR - 4}" y="${(y - 4).toFixed(1)}" text-anchor="end" font-size="9.5" fill="${th.color}" font-weight="700" font-family="monospace">${th.label}</text>`;
        }
      });
    }

    // X-axis labels
    let xLabels = "";
    const labelCount = Math.min(6, history.length);
    for (let i = 0; i < labelCount; i++) {
      const idx = Math.round((i / (labelCount - 1)) * (history.length - 1));
      const x = xOf(idx);
      xLabels += `<text x="${x.toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.55" font-family="monospace">${fmtTime(history[idx].timestamp)}</text>`;
    }

    // Series paths
    let defs = "";
    let paths = "";
    series.forEach((s, si) => {
      const yFn = s.axis === "right" ? yRight : yLeft;
      const pts = history.map((d, i) => ({ x: xOf(i), y: yFn(Number(d[s.key] || 0)), v: Number(d[s.key] || 0), t: d.timestamp }));
      const line = buildPath(pts);
      const gid = `lg_${si}_${Math.random().toString(36).slice(2, 7)}`;
      if (s.area !== false && s.axis !== "right") {
        defs += `<linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${s.color}" stop-opacity="0.24"/>
          <stop offset="100%" stop-color="${s.color}" stop-opacity="0.01"/>
        </linearGradient>`;
        const area = `${line} L ${pts[pts.length - 1].x.toFixed(1)} ${(padT + ph).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(padT + ph).toFixed(1)} Z`;
        paths += `<path d="${area}" fill="url(#${gid})"/>`;
      }
      paths += `<path d="${line}" fill="none" stroke="${s.color}" stroke-width="${s.width || 2.5}" stroke-linecap="round" ${s.dashed ? 'stroke-dasharray="5 4"' : ""}/>`;
      // Highlight last point
      const last = pts[pts.length - 1];
      paths += `<circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="4" fill="${s.color}" stroke="#fff" stroke-width="1.6"/>`;
      // Native SVG tooltip circles
      pts.forEach((p, idx) => {
        if (idx % Math.max(1, Math.floor(pts.length / 16)) === 0 || idx === pts.length - 1) {
          paths += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="6" fill="transparent"><title>${s.label}: ${p.v}${s.unit || ""} (${fmtTime(p.t)})</title></circle>`;
        }
      });
    });

    el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${opts.title || "Grafik"}">
      <defs>${defs}</defs>
      ${grid}
      ${thresholds}
      ${paths}
      ${xLabels}
    </svg>`;
  }

  function renderBarChart(el, history, key, color, label, unit = "") {
    if (!el) return;
    if (!history || !history.length) {
      el.innerHTML = `<div style="display:grid;place-items:center;min-height:200px;padding:24px;text-align:center;color:var(--muted);font-size:13px;border:1px dashed var(--border);border-radius:12px;">Belum ada data deteksi hama dari perangkat IoT.</div>`;
      return;
    }
    const w = 640;
    const h = 205;
    const padL = 34;
    const padR = 14;
    const padT = 18;
    const padB = 28;
    const pw = w - padL - padR;
    const ph = h - padT - padB;
    const vals = history.map((d) => Number(d[key] || 0));
    const maxV = Math.max(3, ...vals);
    const barW = Math.max(6, (pw / history.length) * 0.62);
    const step = pw / history.length;

    let grid = "";
    for (let i = 0; i <= 3; i++) {
      const v = Math.round((maxV / 3) * i);
      const y = padT + ph - (v / maxV) * ph;
      grid += `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="currentColor" opacity="0.1" stroke-dasharray="3 4"/>`;
      grid += `<text x="${padL - 7}" y="${y + 4}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.55" font-family="monospace">${v}</text>`;
    }

    let bars = "";
    history.forEach((d, i) => {
      const v = Number(d[key] || 0);
      const bh = v > 0 ? Math.max(4, (v / maxV) * ph) : 2;
      const x = padL + i * step + (step - barW) / 2;
      const y = padT + ph - bh;
      const fill = v > 0 ? color : "currentColor";
      const op = v > 0 ? 0.9 : 0.14;
      bars += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="4" fill="${fill}" opacity="${op}"><title>${label}: ${v}${unit} (${fmtTime(d.timestamp)})</title></rect>`;
      if (i % Math.max(1, Math.floor(history.length / 6)) === 0 || i === history.length - 1) {
        bars += `<text x="${(x + barW / 2).toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="9.5" fill="currentColor" opacity="0.55" font-family="monospace">${fmtTime(d.timestamp)}</text>`;
      }
    });

    el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${label}">${grid}${bars}</svg>`;
  }

  function renderWaterVisualizer(el, levelCm, sensorHeightCm, dryCm, maxOptimalCm, floodCm) {
    if (!el) return;
    const maxScale = Math.max(35, floodCm + 10);
    const pct = Math.max(0, Math.min(100, (levelCm / maxScale) * 100));
    const waterTop = 185 - (pct / 100) * 135;
    const color =
      levelCm < dryCm ? "#d97706" : levelCm > floodCm ? "#e11d48" : levelCm > maxOptimalMaxSafe(maxOptimalCm) ? "#f59e0b" : "#0284c7";
    const floodY = 185 - (Math.min(floodCm, maxScale) / maxScale) * 135;
    const optY = 185 - (Math.min(maxOptimalCm, maxScale) / maxScale) * 135;
    const dryY = 185 - (Math.min(dryCm, maxScale) / maxScale) * 135;

    el.innerHTML = `<svg viewBox="0 0 220 220" class="water-tank" role="img" aria-label="Visualisasi ketinggian air">
      <defs>
        <clipPath id="tankClip">
          <rect x="34" y="42" width="136" height="148" rx="14"/>
        </clipPath>
        <linearGradient id="waterFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${color}" stop-opacity="0.72"/>
          <stop offset="100%" stop-color="${color}" stop-opacity="0.96"/>
        </linearGradient>
      </defs>
      <!-- Sensor HC-SR04 / JSN-SR04T di atas -->
      <rect x="76" y="10" width="52" height="18" rx="5" fill="#1e293b"/>
      <circle cx="91" cy="19" r="4" fill="#94a3b8"/>
      <circle cx="113" cy="19" r="4" fill="#94a3b8"/>
      <line x1="102" y1="28" x2="102" y2="${Math.max(30, waterTop - 2).toFixed(1)}" stroke="#0ea5e9" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.8"/>
      <text x="108" y="39" font-size="9" fill="currentColor" opacity="0.7" font-family="monospace">${(sensorHeightCm - levelCm).toFixed(1)} cm</text>
      <!-- Wadah petak sawah -->
      <rect x="34" y="42" width="136" height="148" rx="14" fill="currentColor" opacity="0.06" stroke="currentColor" stroke-opacity="0.22" stroke-width="2"/>
      <!-- Isi air -->
      <g clip-path="url(#tankClip)">
        <rect x="34" y="${waterTop.toFixed(1)}" width="136" height="${(200 - waterTop).toFixed(1)}" fill="url(#waterFill)"/>
        <path d="M34 ${waterTop.toFixed(1)} Q68 ${(waterTop - 5).toFixed(1)} 102 ${waterTop.toFixed(1)} T170 ${waterTop.toFixed(1)}" fill="none" stroke="#fff" stroke-width="2" opacity="0.65"/>
        <!-- Dasar lumpur sawah -->
        <rect x="34" y="180" width="136" height="12" fill="#78350f" opacity="0.75"/>
      </g>
      <!-- Garis batas -->
      <line x1="172" y1="${floodY.toFixed(1)}" x2="184" y2="${floodY.toFixed(1)}" stroke="#e11d48" stroke-width="2"/>
      <text x="187" y="${(floodY + 3).toFixed(1)}" font-size="9" fill="#e11d48" font-weight="700" font-family="monospace">${floodCm}</text>
      <line x1="172" y1="${optY.toFixed(1)}" x2="184" y2="${optY.toFixed(1)}" stroke="#059669" stroke-width="2"/>
      <text x="187" y="${(optY + 3).toFixed(1)}" font-size="9" fill="#059669" font-weight="700" font-family="monospace">${maxOptimalCm}</text>
      <line x1="172" y1="${dryY.toFixed(1)}" x2="184" y2="${dryY.toFixed(1)}" stroke="#d97706" stroke-width="2"/>
      <text x="187" y="${(dryY + 3).toFixed(1)}" font-size="9" fill="#d97706" font-weight="700" font-family="monospace">${dryCm}</text>
      <!-- Nilai tengah -->
      <text x="102" y="122" text-anchor="middle" font-size="28" font-weight="800" fill="${pct > 36 ? "#fff" : "currentColor"}" font-family="monospace">${levelCm.toFixed(1)}</text>
      <text x="102" y="140" text-anchor="middle" font-size="11" font-weight="700" fill="${pct > 36 ? "rgba(255,255,255,0.88)" : "currentColor"}" opacity="0.85">cm tinggi air</text>
      <text x="102" y="208" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.58" font-family="monospace">Tinggi sensor: ${sensorHeightCm} cm</text>
    </svg>`;
  }

  function maxOptimalMaxSafe(v) {
    return Number(v || 18);
  }

  function renderGauge(el, pct, label, sublabel, color) {
    if (!el) return;
    const clamped = Math.max(0, Math.min(100, Number(pct || 0)));
    const r = 64;
    const c = 2 * Math.PI * r;
    const half = c * 0.72;
    const offset = half - (clamped / 100) * half;

    el.innerHTML = `<svg viewBox="0 0 180 148" style="width:100%;max-width:210px;display:block;margin:0 auto;">
      <g transform="translate(90 92) rotate(140)">
        <circle r="${r}" fill="none" stroke="currentColor" stroke-opacity="0.11" stroke-width="14" stroke-dasharray="${half.toFixed(1)} ${c.toFixed(1)}" stroke-linecap="round"/>
        <circle r="${r}" fill="none" stroke="${color}" stroke-width="14" stroke-dasharray="${half.toFixed(1)} ${c.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" stroke-linecap="round"/>
      </g>
      <text x="90" y="92" text-anchor="middle" font-size="28" font-weight="800" fill="currentColor" font-family="monospace">${clamped.toFixed(0)}%</text>
      <text x="90" y="114" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" opacity="0.72">${label}</text>
      <text x="90" y="132" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.5" font-family="monospace">${sublabel}</text>
    </svg>`;
  }

  window.SAWAH_CHARTS = {
    renderSparkline,
    renderLineChart,
    renderBarChart,
    renderWaterVisualizer,
    renderGauge,
  };
})();
