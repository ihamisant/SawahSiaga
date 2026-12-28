// SawahSiaga Serverless API: POST/GET /api/camera
// Menerima unggahan snapshot JPEG (base64 data URL) dari ESP32-CAM OV2640 + MicroSD

const MEMORY_KEY = "__SAWAHSIAGA_STORE__";
const MAX_PHOTOS = 12;

function getStore() {
  if (!globalThis[MEMORY_KEY]) {
    globalThis[MEMORY_KEY] = { latest: null, history: [], commands: {}, photos: [] };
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
  if (!required) return true;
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
  const photoKey = `sawahsiaga:${deviceId}:photos`;

  if (req.method === "POST") {
    if (!checkApiKey(req)) {
      return res.status(401).json({ ok: false, error: "API key tidak valid" });
    }
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    let image = body.image || body.dataUrl || "";
    if (!image) {
      return res.status(400).json({ ok: false, error: "Field image (base64 JPEG) wajib diisi" });
    }
    if (!image.startsWith("data:image/")) {
      image = `data:image/jpeg;base64,${image}`;
    }

    const entry = {
      id: `cam-${Date.now()}`,
      capturedAt: body.capturedAt || new Date().toISOString(),
      trigger: body.trigger || "pir",
      label: body.label || "Deteksi Kamera ESP32-CAM",
      savedToSd: body.savedToSd !== false,
      filename: body.filename || `IMG_${Date.now()}.JPG`,
      image,
    };

    const existing = (await kvGet(photoKey).catch(() => null)) || store.photos;
    const nextPhotos = [entry, ...existing].slice(0, MAX_PHOTOS);
    store.photos = nextPhotos;
    await kvSet(photoKey, nextPhotos).catch(() => {});

    return res.status(200).json({ ok: true, id: entry.id, capturedAt: entry.capturedAt });
  }

  if (req.method === "GET") {
    const photos = (await kvGet(photoKey).catch(() => null)) || store.photos;
    return res.status(200).json({ ok: true, deviceId, photos });
  }

  return res.status(405).json({ ok: false, error: "Method tidak didukung" });
};
