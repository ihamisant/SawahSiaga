// SawahSiaga Serverless API: GET/POST /api/command
// Digunakan oleh dashboard web untuk mengirim perintah kontrol aktuator
// dan oleh ESP32-S3 / ESP32-CAM untuk membaca perintah terbaru.

const MEMORY_KEY = "__SAWAHSIAGA_STORE__";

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
  const cmdKey = `sawahsiaga:${deviceId}:commands`;

  if (req.method === "GET") {
    const kvCmd = await kvGet(cmdKey).catch(() => null);
    const commands = kvCmd || store.commands;

    // Jika parameter ?ackCapture=1 dikirim oleh ESP32-CAM, reset flag capturePhoto
    if (req.query?.ackCapture === "1" && commands.capturePhoto) {
      commands.capturePhoto = false;
      commands.updatedAt = new Date().toISOString();
      store.commands = commands;
      await kvSet(cmdKey, commands).catch(() => {});
    }

    return res.status(200).json({ ok: true, deviceId, commands });
  }

  if (req.method === "POST") {
    if (!checkApiKey(req)) {
      return res.status(401).json({ ok: false, error: "API key tidak valid" });
    }
    const patch = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const prev = (await kvGet(cmdKey).catch(() => null)) || store.commands;

    const next = {
      ...prev,
      ...(typeof patch.pump === "boolean" ? { pump: patch.pump } : {}),
      ...(typeof patch.siren === "boolean" ? { siren: patch.siren } : {}),
      ...(typeof patch.strobe === "boolean" ? { strobe: patch.strobe } : {}),
      ...(typeof patch.relay4 === "boolean" ? { relay4: patch.relay4 } : {}),
      ...(typeof patch.ultrasonicBuzzer === "boolean" ? { ultrasonicBuzzer: patch.ultrasonicBuzzer } : {}),
      ...(typeof patch.ultrasonicFreqKhz === "number"
        ? { ultrasonicFreqKhz: Math.min(45, Math.max(20, patch.ultrasonicFreqKhz)) }
        : {}),
      ...(typeof patch.servoAngle === "number"
        ? { servoAngle: Math.min(180, Math.max(0, patch.servoAngle)) }
        : {}),
      ...(typeof patch.servoSweep === "boolean" ? { servoSweep: patch.servoSweep } : {}),
      ...(typeof patch.capturePhoto === "boolean" ? { capturePhoto: patch.capturePhoto } : {}),
      ...(typeof patch.autoMode === "boolean" ? { autoMode: patch.autoMode } : {}),
      updatedAt: new Date().toISOString(),
    };

    store.commands = next;
    await kvSet(cmdKey, next).catch(() => {});
    return res.status(200).json({ ok: true, deviceId, commands: next });
  }

  return res.status(405).json({ ok: false, error: "Method tidak didukung" });
};
