// SawahSiaga Serverless API: POST /api/auth
// Mendukung action: "register" | "login" menggunakan Email (atau username "admin").
// Kompatibel dengan Vercel Serverless Functions + Upstash Redis / Vercel KV (opsional).

const crypto = require("crypto");

const USERS_MEM_KEY = "__SAWAHSIAGA_USERS__";
const RESET_MEM_KEY = "__SAWAHSIAGA_RESETS__";
const DEFAULT_ADMIN_ID = "admin@sawahsiaga.id";
const DEFAULT_ADMIN_PASS = "sawahsiaga2026";

function getResetsMap() {
  if (!globalThis[RESET_MEM_KEY]) globalThis[RESET_MEM_KEY] = {};
  return globalThis[RESET_MEM_KEY];
}

function hashPassword(password, salt) {
  return crypto.createHash("sha256").update(`${salt}:${password}`).digest("hex");
}

function getUsersMap() {
  if (!globalThis[USERS_MEM_KEY]) {
    const salt = "sawahsiaga-default-salt";
    const adminObj = {
      email: DEFAULT_ADMIN_ID,
      username: "admin",
      fullName: "Admin SawahSiaga",
      salt,
      hash: hashPassword(DEFAULT_ADMIN_PASS, salt),
      role: "admin",
      createdAt: new Date().toISOString(),
    };
    globalThis[USERS_MEM_KEY] = {
      [DEFAULT_ADMIN_ID]: adminObj,
      admin: adminObj,
    };
  }
  return globalThis[USERS_MEM_KEY];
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
  res.setHeader("Access-Control-Allow-Methods", "POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

function sanitizeUser(u) {
  return {
    email: u.email || u.username,
    username: u.username || u.email,
    fullName: u.fullName || u.email || u.username,
    role: u.role || "user",
    createdAt: u.createdAt,
  };
}

module.exports = async function handler(req, res) {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method tidak didukung" });
  }

  let body = {};
  try {
    body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
  } catch {
    return res.status(400).json({ ok: false, error: "Format JSON tidak valid" });
  }

  const action = String(body.action || "").toLowerCase();
  const identifier = String(body.email || body.username || "").trim().toLowerCase();
  const password = String(body.password || "");
  const fullName = String(body.fullName || "").trim();

  if (!identifier) {
    return res.status(400).json({ ok: false, error: "Email wajib diisi." });
  }
  if (action === "register" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier)) {
    return res.status(400).json({ ok: false, error: "Format email tidak valid." });
  }
  if ((action === "register" || action === "login" || action === "reset") && (!password || password.length < 6)) {
    return res.status(400).json({ ok: false, error: "Kata sandi minimal 6 karakter." });
  }

  const usersMem = getUsersMap();
  const resetsMem = getResetsMap();
  const kvKey = `sawahsiaga:user:${identifier}`;
  const resetKey = `sawahsiaga:reset:${identifier}`;

  if (action === "forgot") {
    const user = (await kvGet(kvKey).catch(() => null)) || usersMem[identifier];
    if (!user) {
      return res.status(404).json({ ok: false, error: "Email belum terdaftar di sistem." });
    }
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const entry = { code, expiresAt: Date.now() + 10 * 60 * 1000 };
    resetsMem[identifier] = entry;
    await kvSet(resetKey, entry).catch(() => {});

    // Jika RESEND_API_KEY diset di Vercel, kirim email sungguhan
    let emailSent = false;
    if (process.env.RESEND_API_KEY && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email || identifier)) {
      try {
        const mailRes = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: process.env.RESEND_FROM || "SawahSiaga <onboarding@resend.dev>",
            to: [user.email || identifier],
            subject: "Kode Reset Kata Sandi SawahSiaga",
            text: `Kode reset kata sandi SawahSiaga Anda: ${code}\n\nBerlaku selama 10 menit.`,
          }),
        });
        emailSent = mailRes.ok;
      } catch {
        emailSent = false;
      }
    }

    return res.status(200).json({
      ok: true,
      emailSent,
      message: emailSent
        ? "Kode reset 6 digit telah dikirim ke email Anda."
        : "Kode reset 6 digit berhasil dibuat (email belum dikonfigurasi, gunakan kode verifikasi di bawah).",
      ...(emailSent ? {} : { demoCode: code }),
    });
  }

  if (action === "reset") {
    const code = String(body.code || "").trim();
    if (!code) {
      return res.status(400).json({ ok: false, error: "Kode verifikasi wajib diisi." });
    }
    const user = (await kvGet(kvKey).catch(() => null)) || usersMem[identifier];
    if (!user) {
      return res.status(404).json({ ok: false, error: "Email belum terdaftar." });
    }
    const savedReset = (await kvGet(resetKey).catch(() => null)) || resetsMem[identifier];
    if (!savedReset || savedReset.code !== code) {
      return res.status(400).json({ ok: false, error: "Kode verifikasi salah." });
    }
    if (Date.now() > savedReset.expiresAt) {
      return res.status(400).json({ ok: false, error: "Kode verifikasi sudah kedaluwarsa. Minta kode baru." });
    }

    const salt = crypto.randomBytes(12).toString("hex");
    const updatedUser = { ...user, salt, hash: hashPassword(password, salt) };
    usersMem[identifier] = updatedUser;
    if (user.email) usersMem[user.email] = updatedUser;
    if (user.username) usersMem[user.username] = updatedUser;
    await kvSet(kvKey, updatedUser).catch(() => {});
    delete resetsMem[identifier];

    return res.status(200).json({
      ok: true,
      message: "Kata sandi berhasil diubah! Silakan masuk dengan kata sandi baru.",
    });
  }

  if (action === "register") {
    const existingKv = await kvGet(kvKey).catch(() => null);
    if (existingKv || usersMem[identifier]) {
      return res.status(409).json({ ok: false, error: "Email sudah terdaftar. Silakan masuk." });
    }

    const salt = crypto.randomBytes(12).toString("hex");
    const newUser = {
      email: identifier,
      username: identifier,
      fullName: fullName || identifier.split("@")[0],
      salt,
      hash: hashPassword(password, salt),
      role: "user",
      createdAt: new Date().toISOString(),
    };

    usersMem[identifier] = newUser;
    await kvSet(kvKey, newUser).catch(() => {});

    return res.status(201).json({
      ok: true,
      message: "Pendaftaran berhasil!",
      user: sanitizeUser(newUser),
    });
  }

  if (action === "login") {
    const user = (await kvGet(kvKey).catch(() => null)) || usersMem[identifier];
    if (!user) {
      return res.status(401).json({ ok: false, error: "Email atau kata sandi salah." });
    }
    const candidateHash = hashPassword(password, user.salt);
    if (candidateHash !== user.hash) {
      return res.status(401).json({ ok: false, error: "Email atau kata sandi salah." });
    }

    return res.status(200).json({
      ok: true,
      message: "Login berhasil!",
      user: sanitizeUser(user),
    });
  }

  return res.status(400).json({ ok: false, error: "Action harus 'login' atau 'register'." });
};
