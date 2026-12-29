// SawahSiaga Serverless API: POST /api/telemetry & GET /api/telemetry
// Kompatibel dengan Vercel Serverless Functions (CommonJS).
// Untuk persistensi jangka panjang di produksi, hubungkan ke Upstash Redis / Vercel KV
// dengan mengatur env UPSTASH_REDIS_REST_URL & UPSTASH_REDIS_REST_TOKEN.
// Notifikasi Telegram membutuhkan env TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID.

const MEMORY_KEY = "__SAWAHSIAGA_STORE__";
const MAX_HISTORY = 144;
const TELEGRAM_COOLDOWN_MS = 60 * 1000; // Jeda minimal 60 detik antar notif normal

function getStore() {
  if (!globalThis[MEMORY_KEY]) {
    globalThis[MEMORY_KEY] = {
      latest: null,
      history: [],
      lastTelegramAt: {},
      commands: {
        pump: false,
        siren: false,
        strobe: false,
        relay4: false,
        ultrasonicBuzzer: false,
        ultrasonicFreqKhz: 32,
        servoAngle: 90,
        servoSweep: false,
        capturePhoto: false,
        autoMode: true,
        updatedAt: new Date().toISOString(),
      },
      photos: [],
    };
  }
  if (!globalThis[MEMORY_KEY].lastTelegramAt) {
    globalThis[MEMORY_KEY].lastTelegramAt = {};
  }
  return globalThis[MEMORY_KEY];
}

async function kvGet(key) {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  const res = await fetch(`${url}/get/${encodeURIComponent(key)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const json = await res.json();
  return json.result ? JSON.parse(json.result) : null;
}

async function kvSet(key, value) {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) return false;
  await fetch(`${url}/set/${encodeURIComponent(key)}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(JSON.stringify(value)),
  });
  return true;
}

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-api-key, Authorization");
}

function checkApiKey(req) {
  const required = process.env.SAWAHSIAGA_API_KEY;
  if (!required) return true; // Jika env belum diset, izinkan (untuk uji cepat). Set di produksi!
  const headerKey = req.headers["x-api-key"] || req.query?.apiKey;
  const auth = req.headers["authorization"] || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return headerKey === required || bearer === required;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatWibTime(isoString) {
  try {
    return new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      dateStyle: "short",
      timeStyle: "medium",
    }).format(new Date(isoString));
  } catch {
    return isoString;
  }
}

function isTruthyTrigger(val) {
  if (val === true || val === 1) return true;
  const text = String(val || "").trim().toUpperCase();
  return text === "ON" || text === "TRUE";
}

function shouldTriggerTelegram(record) {
  if (record.testTelegram === true) {
    return { trigger: true, force: true, reason: "test_telegram" };
  }
  if (record.notify === true) {
    return { trigger: true, force: false, reason: "manual_notify" };
  }
  if (
    isTruthyTrigger(record.alert) ||
    Boolean(record.alertMessage) ||
    isTruthyTrigger(record.buzzer) ||
    isTruthyTrigger(record.buzzerOn) ||
    isTruthyTrigger(record.ultrasonicBuzzer) ||
    isTruthyTrigger(record.motion) ||
    isTruthyTrigger(record.pestDetected) ||
    isTruthyTrigger(record.birdDetected) ||
    isTruthyTrigger(record.hama)
  ) {
    return { trigger: true, force: false, reason: "sensor_or_buzzer_alert" };
  }
  const statusText = String(record.status || "").toUpperCase();
  if (/(BAHAYA|WASPADA|ALERT|DARURAT|ALARM|HAMA|BURUNG)/.test(statusText)) {
    return { trigger: true, force: false, reason: "status_alert" };
  }
  return { trigger: false, force: false, reason: "no_trigger" };
}

function buildTelegramMessage(record, reason) {
  const skipKeys = new Set([
    "deviceId",
    "timestamp",
    "receivedAt",
    "apiKey",
    "notify",
    "testTelegram",
    "message",
    "pesan",
    "alertMessage",
  ]);

  const lines = [
    reason === "test_telegram"
      ? "<b>✅ TES NOTIFIKASI SAWAHSIAGA</b>"
      : "<b>🚨 PERINGATAN SAWAHSIAGA</b>",
    `Alat: <code>${escapeHtml(record.deviceId)}</code>`,
  ];

  const customMsg = record.alertMessage || record.pesan || record.message;
  if (customMsg) {
    lines.push(`Pesan: ${escapeHtml(customMsg)}`);
  }

  const detailLines = [];
  for (const [key, val] of Object.entries(record)) {
    if (skipKeys.has(key) || val === null || val === undefined || val === "") continue;
    const raw = typeof val === "object" ? JSON.stringify(val).slice(0, 150) : val;
    detailLines.push(`• ${escapeHtml(key)}: <b>${escapeHtml(raw)}</b>`);
    if (detailLines.length >= 10) break;
  }

  if (detailLines.length > 0) {
    lines.push("", "<b>Data:</b>", ...detailLines);
  }

  lines.push(
    "",
    `Waktu: ${escapeHtml(formatWibTime(record.receivedAt))} WIB`,
    "Dashboard: https://sawahsiaga.vercel.app"
  );

  return lines.join("\n");
}

async function sendTelegramAlert(record, store) {
  const check = shouldTriggerTelegram(record);
  if (!check.trigger) {
    return { sent: false, reason: check.reason };
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    return { sent: false, reason: "telegram_env_missing" };
  }

  const cooldownKey = `sawahsiaga:${record.deviceId}:lastTelegramAt`;
  if (!check.force) {
    const now = Date.now();
    const kvLast = await kvGet(cooldownKey).catch(() => null);
    const lastSent = Number(kvLast || store.lastTelegramAt[record.deviceId] || 0);
    if (now - lastSent < TELEGRAM_COOLDOWN_MS) {
      return {
        sent: false,
        reason: "cooldown",
        retryAfterSec: Math.ceil((TELEGRAM_COOLDOWN_MS - (now - lastSent)) / 1000),
      };
    }
  }

  const text = buildTelegramMessage(record, check.reason);
  try {
    const tgRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
    });
    const tgJson = await tgRes.json().catch(() => ({}));
    if (!tgRes.ok || !tgJson.ok) {
      return {
        sent: false,
        reason: "telegram_api_error",
        description: tgJson.description || `HTTP ${tgRes.status}`,
      };
    }

    if (!check.force) {
      const now = Date.now();
      store.lastTelegramAt[record.deviceId] = now;
      await kvSet(cooldownKey, now).catch(() => {});
    }

    return { sent: true, messageId: tgJson.result?.message_id };
  } catch (err) {
    return {
      sent: false,
      reason: "network_error",
      description: String(err?.message || err),
    };
  }
}

module.exports = async function handler(req, res) {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).end();

  const store = getStore();

  if (req.method === "POST") {
    if (!checkApiKey(req)) {
      return res.status(401).json({ ok: false, error: "API key tidak valid" });
    }

    let payload = {};
    try {
      payload = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    } catch {
      return res.status(400).json({ ok: false, error: "Format JSON tidak valid" });
    }

    const deviceId = req.query?.deviceId || payload.deviceId || "sawahsiaga-01";
    const latestKey = `sawahsiaga:${deviceId}:latest`;
    const historyKey = `sawahsiaga:${deviceId}:history`;

    const record = {
      ...payload,
      deviceId,
      receivedAt: new Date().toISOString(),
      timestamp: payload.timestamp || new Date().toISOString(),
    };

    store.latest = record;
    store.history = [record, ...store.history].slice(0, MAX_HISTORY);

    await kvSet(latestKey, record).catch(() => {});
    await kvSet(historyKey, store.history).catch(() => {});

    // Wajib di-await agar fungsi serverless Vercel tidak selesai sebelum request Telegram terkirim
    const telegram = await sendTelegramAlert(record, store);

    // Kembalikan juga perintah aktuator terbaru agar ESP32-S3 hemat request!
    const cmdKey = `sawahsiaga:${deviceId}:commands`;
    const pendingCmd = (await kvGet(cmdKey).catch(() => null)) || store.commands;

    return res.status(200).json({
      ok: true,
      deviceId,
      receivedAt: record.receivedAt,
      commands: pendingCmd,
      telegram,
    });
  }

  if (req.method === "GET") {
    const deviceId = req.query?.deviceId || "sawahsiaga-01";
    const latestKey = `sawahsiaga:${deviceId}:latest`;
    const historyKey = `sawahsiaga:${deviceId}:history`;
    const kvLatest = await kvGet(latestKey).catch(() => null);
    const kvHistory = await kvGet(historyKey).catch(() => null);
    const latest = kvLatest || store.latest;
    const history = kvHistory || store.history;
    return res.status(200).json({
      ok: true,
      deviceId,
      latest,
      history,
      online: latest
        ? Date.now() - new Date(latest.receivedAt || latest.timestamp).getTime() < 120000
        : false,
    });
  }

  return res.status(405).json({ ok: false, error: "Method tidak didukung" });
};