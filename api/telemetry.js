// SawahSiaga Serverless API: POST /api/telemetry & GET /api/telemetry
// Kompatibel dengan Vercel Serverless Functions.
// Untuk persistensi jangka panjang di produksi, hubungkan ke Upstash Redis / Vercel KV
// dengan mengatur env UPSTASH_REDIS_REST_URL & UPSTASH_REDIS_REST_TOKEN.

const MEMORY_KEY = "__SAWAHSIAGA_STORE__";
const MAX_HISTORY = 144;

function getStore() {
  if (!globalThis[MEMORY_KEY]) {
    globalThis[MEMORY_KEY] = {
      latest: null,
      history: [],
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

module.exports = async function handler(req, res) {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).end();

  const store = getStore();
  const deviceId = req.query?.deviceId || req.body?.deviceId || "sawahsiaga-01";
  const latestKey = `sawahsiaga:${deviceId}:latest`;
  const historyKey = `sawahsiaga:${deviceId}:history`;

  if (req.method === "POST") {
    if (!checkApiKey(req)) {
      return res.status(401).json({ ok: false, error: "API key tidak valid" });
    }
    const payload = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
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

    // Kembalikan juga perintah aktuator terbaru agar ESP32-S3 hemat request!
    const cmdKey = `sawahsiaga:${deviceId}:commands`;
    const pendingCmd = (await kvGet(cmdKey).catch(() => null)) || store.commands;

    return res.status(200).json({
      ok: true,
      deviceId,
      receivedAt: record.receivedAt,
      commands: pendingCmd,
    });
  }

  if (req.method === "GET") {
    const kvLatest = await kvGet(latestKey).catch(() => null);
    const kvHistory = await kvGet(historyKey).catch(() => null);
    const latest = kvLatest || store.latest;
    const history = kvHistory || store.history;
    return res.status(200).json({
      ok: true,
      deviceId,
      latest,
      history,
      online: latest ? Date.now() - new Date(latest.receivedAt || latest.timestamp).getTime() < 120000 : false,
    });
  }

  return res.status(405).json({ ok: false, error: "Method tidak didukung" });
};
