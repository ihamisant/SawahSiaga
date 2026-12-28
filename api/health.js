// SawahSiaga Serverless API: GET /api/health
module.exports = function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.status(200).json({
    ok: true,
    service: "SawahSiaga IoT API",
    version: "1.0.0",
    storage: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL ? "redis-kv" : "memory-ephemeral",
    apiKeyProtected: Boolean(process.env.SAWAHSIAGA_API_KEY),
    timestamp: new Date().toISOString(),
  });
};
