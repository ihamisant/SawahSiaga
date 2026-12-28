/**
 * SawahSiaga Edge Backend — Cloudflare Workers + KV
 * Alternatif gratis 24/7 untuk menerima telemetri ESP32-S3, foto ESP32-CAM,
 * dan perintah aktuator secara real-time.
 *
 * Cara deploy:
 *   cd cloudflare-worker
 *   npx wrangler kv namespace create SAWAHSIAGA_KV
 *   (salin id namespace ke wrangler.toml)
 *   npx wrangler secret put SAWAHSIAGA_API_KEY
 *   npx wrangler deploy
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, x-api-key, Authorization",
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });

function isAuthorized(request, env, url) {
  if (!env.SAWAHSIAGA_API_KEY) return true;
  const headerKey = request.headers.get("x-api-key") || url.searchParams.get("apiKey");
  const auth = request.headers.get("authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return headerKey === env.SAWAHSIAGA_API_KEY || bearer === env.SAWAHSIAGA_API_KEY;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    const url = new URL(request.url);
    const deviceId = url.searchParams.get("deviceId") || "sawahsiaga-01";
    const path = url.pathname.replace(/\/+$/, "");

    if (path === "/api/health") {
      return json({
        ok: true,
        service: "SawahSiaga Cloudflare Worker",
        apiKeyProtected: Boolean(env.SAWAHSIAGA_API_KEY),
        timestamp: new Date().toISOString(),
      });
    }

    if (path === "/api/telemetry") {
      const latestKey = `${deviceId}:latest`;
      const historyKey = `${deviceId}:history`;
      const cmdKey = `${deviceId}:commands`;

      if (request.method === "POST") {
        if (!isAuthorized(request, env, url)) return json({ ok: false, error: "API key tidak valid" }, 401);
        const body = await request.json();
        const record = { ...body, deviceId, receivedAt: new Date().toISOString() };
        const prevHistory = (await env.SAWAHSIAGA_KV.get(historyKey, "json")) || [];
        const history = [record, ...prevHistory].slice(0, 144);
        await env.SAWAHSIAGA_KV.put(latestKey, JSON.stringify(record));
        await env.SAWAHSIAGA_KV.put(historyKey, JSON.stringify(history));
        const commands = (await env.SAWAHSIAGA_KV.get(cmdKey, "json")) || { autoMode: true };
        return json({ ok: true, deviceId, receivedAt: record.receivedAt, commands });
      }

      if (request.method === "GET") {
        const latest = await env.SAWAHSIAGA_KV.get(latestKey, "json");
        const history = (await env.SAWAHSIAGA_KV.get(historyKey, "json")) || [];
        const online = latest ? Date.now() - new Date(latest.receivedAt).getTime() < 120000 : false;
        return json({ ok: true, deviceId, latest, history, online });
      }
    }

    if (path === "/api/command") {
      const cmdKey = `${deviceId}:commands`;
      if (request.method === "GET") {
        const commands = (await env.SAWAHSIAGA_KV.get(cmdKey, "json")) || {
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
        };
        if (url.searchParams.get("ackCapture") === "1" && commands.capturePhoto) {
          commands.capturePhoto = false;
          await env.SAWAHSIAGA_KV.put(cmdKey, JSON.stringify(commands));
        }
        return json({ ok: true, deviceId, commands });
      }

      if (request.method === "POST") {
        if (!isAuthorized(request, env, url)) return json({ ok: false, error: "API key tidak valid" }, 401);
        const patch = await request.json();
        const prev = (await env.SAWAHSIAGA_KV.get(cmdKey, "json")) || { autoMode: true };
        const next = { ...prev, ...patch, updatedAt: new Date().toISOString() };
        await env.SAWAHSIAGA_KV.put(cmdKey, JSON.stringify(next));
        return json({ ok: true, deviceId, commands: next });
      }
    }

    if (path === "/api/camera") {
      const photoKey = `${deviceId}:photos`;
      if (request.method === "POST") {
        if (!isAuthorized(request, env, url)) return json({ ok: false, error: "API key tidak valid" }, 401);
        const body = await request.json();
        let image = body.image || body.dataUrl || "";
        if (!image) return json({ ok: false, error: "image wajib diisi" }, 400);
        if (!image.startsWith("data:image/")) image = `data:image/jpeg;base64,${image}`;
        const entry = {
          id: `cam-${Date.now()}`,
          capturedAt: body.capturedAt || new Date().toISOString(),
          trigger: body.trigger || "pir",
          label: body.label || "Deteksi ESP32-CAM",
          savedToSd: body.savedToSd !== false,
          filename: body.filename || `IMG_${Date.now()}.JPG`,
          image,
        };
        const prev = (await env.SAWAHSIAGA_KV.get(photoKey, "json")) || [];
        await env.SAWAHSIAGA_KV.put(photoKey, JSON.stringify([entry, ...prev].slice(0, 12)));
        return json({ ok: true, id: entry.id, capturedAt: entry.capturedAt });
      }
      if (request.method === "GET") {
        const photos = (await env.SAWAHSIAGA_KV.get(photoKey, "json")) || [];
        return json({ ok: true, deviceId, photos });
      }
    }

    return json({ ok: false, error: "Endpoint tidak ditemukan" }, 404);
  },
};
