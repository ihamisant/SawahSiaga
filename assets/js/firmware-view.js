// SawahSiaga — Halaman Skema Hardware, BOM Interaktif, Pinout, dan Download Firmware
(function () {
  const FILES = {
    esp32s3: {
      title: "ESP32-S3 Utama (.ino)",
      path: "firmware/esp32_s3_sawahsiaga/esp32_s3_sawahsiaga.ino",
      filename: "esp32_s3_sawahsiaga.ino",
      desc: "Firmware lengkap ESP32-S3 WROOM N16R8: 5 sensor lokal + kontrol relay 4CH, buzzer ultrasonik 20–45 kHz, servo MG996R, LoRa Ra-02 433MHz, SIM800L v2 SMS, dan HTTP POST API.",
    },
    esp32cam: {
      title: "ESP32-CAM OV2640 (.ino)",
      path: "firmware/esp32_cam_sawahsiaga/esp32_cam_sawahsiaga.ino",
      filename: "esp32_cam_sawahsiaga.ino",
      desc: "Firmware kamera ESP32-CAM OV2640 + MicroSD: foto otomatis saat PIR terpicu, jadwal 15 menit, dan upload base64 JPEG ke /api/camera.",
    },
    gateway: {
      title: "Gateway LoRa 433MHz (.ino)",
      path: "firmware/lora_gateway_example/lora_gateway_example.ino",
      filename: "lora_gateway_example.ino",
      desc: "Opsional untuk area sawah tanpa WiFi: menerima paket LoRa SX1276 (433MHz) dan meneruskannya lewat WiFi rumah ke API SawahSiaga.",
    },
    payload: {
      title: "Kontrak JSON API",
      path: "data/sample-payload.json",
      filename: "sample-payload.json",
      desc: "Format JSON standar yang dikirim oleh ESP32-S3 ke POST /api/telemetry.",
    },
  };

  const cache = {};

  async function loadSource(key) {
    if (cache[key]) return cache[key];
    const f = FILES[key];
    try {
      const res = await fetch(f.path);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      cache[key] = text;
      return text;
    } catch {
      return `// File sumber tersedia di repositori proyek:\n// ${f.path}\n//\n// Buka folder proyek SawahSiaga di VS Code / Arduino IDE untuk mengedit dan mengunggah langsung ke board.`;
    }
  }

  function renderBom(el) {
    if (!el) return;
    const bom = window.SAWAH_CONFIG.bom;
    const checked = window.SAWAH_STATE.state.bomChecked || {};
    const done = bom.filter((_, i) => checked[i]).length;

    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:10px;flex-wrap:wrap">
        <div class="hint">Centang komponen yang sudah tersedia / dirakit. Tersimpan otomatis di browser.</div>
        <span class="badge badge-ok">${done} / ${bom.length} siap</span>
      </div>
      <div class="progress" style="margin-bottom:14px">
        <div class="progress-fill" style="width:${Math.round((done / bom.length) * 100)}%"></div>
      </div>
      <div>
        ${bom
          .map(
            (item, i) => `
          <label class="bom-item ${checked[i] ? "checked" : ""}" style="cursor:pointer">
            <input type="checkbox" data-bom-idx="${i}" ${checked[i] ? "checked" : ""}/>
            <div style="flex:1;min-width:0">
              <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
                <strong>${item.name}</strong>
                <span class="badge badge-neutral">${item.cat} • ${item.qty}</span>
              </div>
              <div class="hint" style="margin-top:2px">${item.spec}</div>
            </div>
          </label>`
          )
          .join("")}
      </div>`;

    el.querySelectorAll("[data-bom-idx]").forEach((cb) => {
      cb.addEventListener("change", (e) => {
        window.SAWAH_STATE.toggleBom(Number(e.target.dataset.bomIdx), e.target.checked);
        renderBom(el);
      });
    });
  }

  function renderPinout(el) {
    if (!el) return;
    const rows = window.SAWAH_CONFIG.pinout
      .map(
        (p) => `<tr>
          <td><span class="badge ${p.group === "Input" ? "badge-water" : p.group === "Output" ? "badge-warn" : "badge-ok"}">${p.group}</span></td>
          <td><strong>${p.component}</strong></td>
          <td><code class="code-inline">${p.pin}</code></td>
          <td>${p.protocol}</td>
          <td style="color:var(--text-muted)">${p.notes}</td>
        </tr>`
      )
      .join("");
    el.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>Kelompok</th><th>Komponen</th><th>Pin ESP32-S3</th><th>Protokol</th><th>Catatan Keselamatan</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
  }

  async function renderCodePanel(el, key, onToast) {
    if (!el) return;
    const f = FILES[key];
    const code = await loadSource(key);
    const safe = code.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px">
        <div>
          <div style="font-weight:700">${f.title} <span class="code-inline">${f.path}</span></div>
          <div class="hint" style="margin-top:3px">${f.desc}</div>
        </div>
        <div style="display:flex;gap:8px">
          <button class="btn btn-sm" id="btnCopyFw">Salin Kode</button>
          <button class="btn btn-sm btn-primary" id="btnDlFw">Unduh ${f.filename}</button>
        </div>
      </div>
      <pre class="code-block"><code>${safe}</code></pre>`;

    el.querySelector("#btnCopyFw").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(code);
        if (onToast) onToast(`Kode ${f.filename} disalin ke clipboard!`);
      } catch {
        if (onToast) onToast("Gagal menyalin otomatis. Gunakan tombol Unduh.");
      }
    });

    el.querySelector("#btnDlFw").addEventListener("click", () => {
      const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = f.filename;
      a.click();
      URL.revokeObjectURL(url);
      if (onToast) onToast(`Mengunduh ${f.filename}...`);
    });
  }

  window.SAWAH_FIRMWARE = { renderBom, renderPinout, renderCodePanel, FILES };
})();
