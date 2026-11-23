// Servidor del puente (H1). Sin dependencias. El secreto vive solo aquí (variable de entorno).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createMockProvider } from "./mock-provider.js";

const WEB_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};
const MAX_BODY = 4096;
const MAX_MESSAGE = 1000;
const KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;

function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function makeLimiter(limit, windowMs, now) {
  const hits = new Map();
  return {
    // devuelve 0 si pasa, o los segundos que debe esperar
    take(id) {
      const t = now();
      const h = hits.get(id);
      if (!h || t - h.start >= windowMs) {
        hits.set(id, { start: t, count: 1 });
        return 0;
      }
      if (h.count >= limit) return Math.max(1, Math.ceil((h.start + windowMs - t) / 1000));
      h.count++;
      return 0;
    },
  };
}

export function createBridgeServer({
  token,
  provider = createMockProvider(),
  providerTimeoutMs = 5000,
  rateLimit = 20,
  rateWindowMs = 60_000,
  authFailLimit = 10,
  idempotencyTtlMs = 10 * 60_000,
  allowedOrigins = ["https://appassets.androidplatform.net"], // origen de la APK (WebView)
  now = Date.now,
  log = () => {},
} = {}) {
  if (!token || token.length < 8) throw new Error("Falta ROXANA_TOKEN (mínimo 8 caracteres).");

  const limiter = makeLimiter(rateLimit, rateWindowMs, now);
  const authFails = makeLimiter(authFailLimit, rateWindowMs, now);
  const cache = new Map(); // key -> { at, promise }
  const stats = { requests: 0, providerCalls: 0, duplicates: 0 };

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
    res.end(JSON.stringify(body));
  };

  function readBody(req) {
    // En Vercel el cuerpo puede venir ya leído en req.body.
    if (req.body !== undefined) {
      const raw = typeof req.body === "string" ? req.body : Buffer.isBuffer(req.body) ? req.body.toString("utf8") : JSON.stringify(req.body);
      if (raw.length > MAX_BODY) return Promise.reject(Object.assign(new Error("body"), { code: "TOO_BIG" }));
      return Promise.resolve(raw);
    }
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on("data", (c) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(Object.assign(new Error("body"), { code: "TOO_BIG" }));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      req.on("error", reject);
    });
  }

  function sweep() {
    const t = now();
    for (const [k, v] of cache) if (t - v.at > idempotencyTtlMs) cache.delete(k);
    while (cache.size > 500) cache.delete(cache.keys().next().value);
  }

  async function callProvider(message) {
    stats.providerCalls++;
    let timer;
    const timeout = new Promise((_, rej) => {
      timer = setTimeout(() => rej(Object.assign(new Error("timeout"), { code: "PROVIDER_TIMEOUT" })), providerTimeoutMs);
    });
    try {
      return await Promise.race([provider.reply(message), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function handleChat(req, res) {
    stats.requests++;
    const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    const ip = fwd || req.socket.remoteAddress || "?";

    // 1) Autenticación (antes de leer o procesar nada)
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || "");
    if (!m || !safeEqual(m[1], token)) {
      const wait = authFails.take(ip);
      log({ ev: "auth_fail" });
      if (wait) return send(res, 429, { error: "RATE_LIMIT" }, { "Retry-After": String(wait) });
      return send(res, 401, { error: "AUTH" });
    }

    // 2) Límite de peticiones por cliente
    const wait = limiter.take("client");
    if (wait) {
      log({ ev: "rate_limit" });
      return send(res, 429, { error: "RATE_LIMIT" }, { "Retry-After": String(wait) });
    }

    // 3) Validación
    let data;
    try {
      data = JSON.parse(await readBody(req));
    } catch (e) {
      return send(res, e.code === "TOO_BIG" ? 413 : 400, { error: "BAD_REQUEST" });
    }
    const message = typeof data?.message === "string" ? data.message.trim() : "";
    const key = data?.idempotency_key;
    if (!message || message.length > MAX_MESSAGE || typeof key !== "string" || !KEY_RE.test(key)) {
      return send(res, 400, { error: "BAD_REQUEST" });
    }

    // 4) Idempotencia: misma clave = misma respuesta, sin volver a llamar al proveedor
    sweep();
    let entry = cache.get(key);
    const duplicate = Boolean(entry);
    if (!entry) {
      entry = { at: now(), promise: callProvider(message) };
      entry.promise.catch(() => cache.delete(key)); // un fallo no se guarda: el reintento puede funcionar
      cache.set(key, entry);
    } else {
      stats.duplicates++;
    }

    try {
      const reply = await entry.promise;
      log({ ev: "chat_ok", duplicate, len: message.length });
      return send(res, 200, { reply, provider: provider.name, mock: !provider.real, duplicate });
    } catch (e) {
      log({ ev: "chat_fail", code: e.code || "PROVIDER_ERROR" });
      if (e.code === "PROVIDER_TIMEOUT") return send(res, 504, { error: "PROVIDER_TIMEOUT" });
      if (e.code === "PROVIDER_QUOTA") return send(res, 503, { error: "PROVIDER_QUOTA" });
      return send(res, 502, { error: "PROVIDER_ERROR" });
    }
  }

  function serveStatic(req, res) {
    const url = new URL(req.url, "http://x");
    let rel = decodeURIComponent(url.pathname);
    if (rel === "/") rel = "/index.html";
    const file = path.normalize(path.join(WEB_DIR, rel));
    if (!file.startsWith(WEB_DIR + path.sep)) return send(res, 404, { error: "NOT_FOUND" });
    fs.readFile(file, (err, buf) => {
      if (err) return send(res, 404, { error: "NOT_FOUND" });
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(file)] || "application/octet-stream",
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(buf);
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, "http://x");
      if (pathname.startsWith("/api/")) {
        const origin = req.headers.origin;
        if (origin && allowedOrigins.includes(origin)) {
          res.setHeader("Access-Control-Allow-Origin", origin);
          res.setHeader("Vary", "Origin");
        }
        if (req.method === "OPTIONS") {
          if (!origin || !allowedOrigins.includes(origin)) return send(res, 403, { error: "CORS" });
          res.writeHead(204, {
            "Access-Control-Allow-Origin": origin,
            Vary: "Origin",
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            "Access-Control-Allow-Headers": "Authorization, Content-Type",
            "Access-Control-Max-Age": "600",
          });
          return res.end();
        }
      }
      if (req.method === "GET" && pathname === "/api/health") {
        return send(res, 200, { ok: true, provider: provider.name, mock: !provider.real });
      }
      if (pathname === "/api/chat") {
        if (req.method !== "POST") return send(res, 405, { error: "METHOD" }, { Allow: "POST" });
        return await handleChat(req, res);
      }
      if (req.method === "GET") return serveStatic(req, res);
      return send(res, 404, { error: "NOT_FOUND" });
    } catch {
      if (!res.headersSent) send(res, 500, { error: "SERVER" });
    }
  });

  return { server, stats };
}
