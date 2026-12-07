// Rutas /api/vella/*. APAGADO por defecto (VELLA_BRIDGE_ENABLED=1 para encender).
// Credenciales: solo se guardan HASHES SHA-256. Quitar un dispositivo del mapa lo revoca.
import crypto from "node:crypto";
import { createVellaQueue, QueueError } from "./vella-queue.js";

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();
const eqHash = (token, hexHash) => {
  if (!/^[0-9a-f]{64}$/i.test(String(hexHash || ""))) return false;
  return crypto.timingSafeEqual(sha(token), Buffer.from(hexHash, "hex"));
};

export function createVellaHandler({
  enabled = false,
  devices = {},           // { samsung: "<sha256 hex>", aiwa: "<sha256 hex>" }
  agentHash = "",         // hash de la credencial de Vella
  maintenanceHash = "",   // hash de una credencial que SOLO puede llamar a /maintain (cron externo)
  queue = createVellaQueue(), // el aviso a Vella (solo ID opaco) lo hace la cola: createVellaQueue({ notifier })
  recoverEveryMs = 5_000, // los sondeos del dispositivo disparan la recuperacion como mucho cada tanto
  now = Date.now,
  log = () => {},         // jamás recibe texto de preguntas ni respuestas
  authFailLimit = 10,
  authWindowMs = 60_000,
  askLimit = 6,           // preguntas por dispositivo por ventana
  askWindowMs = 60_000,
  requirePersistent = true, // si la cola no es persistente, el puente NO acepta preguntas (nunca cae a memoria)
} = {}) {
  const hits = new Map();
  const take = (bucket, limit, windowMs) => {
    const t = now(); const h = hits.get(bucket);
    if (!h || t - h.start >= windowMs) { hits.set(bucket, { start: t, count: 1 }); return 0; }
    if (h.count >= limit) return Math.max(1, Math.ceil((h.start + windowMs - t) / 1000));
    h.count++; return 0;
  };
  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
    res.end(JSON.stringify(body));
  };
  async function body(req) {
    let raw;
    if (req.body !== undefined) raw = typeof req.body === "string" ? req.body : Buffer.isBuffer(req.body) ? req.body.toString("utf8") : JSON.stringify(req.body);
    else raw = await new Promise((ok, no) => {
      let n = 0; const c = [];
      req.on("data", (d) => { n += d.length; if (n > 8192) { no(new QueueError("TOO_BIG", 413)); req.destroy(); } else c.push(d); });
      req.on("end", () => ok(Buffer.concat(c).toString("utf8"))); req.on("error", no);
    });
    if (raw.length > 8192) throw new QueueError("TOO_BIG", 413);
    try { return JSON.parse(raw); } catch { throw new QueueError("BAD_REQUEST", 400); }
  }
  function who(req) {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || "");
    if (!m) return null;
    for (const [name, h] of Object.entries(devices)) if (eqHash(m[1], h)) return { role: "device", name };
    if (agentHash && eqHash(m[1], agentHash)) return { role: "agent", name: "vella" };
    if (maintenanceHash && eqHash(m[1], maintenanceHash)) return { role: "maintenance", name: "mant" };
    return null;
  }

  let lastRecover = -Infinity;
  const recoverSafely = async (force = false) => { // nunca rompe la respuesta principal
    if (!force && now() - lastRecover < recoverEveryMs) return null;
    lastRecover = now();
    try { return await queue.recover(); } catch { log({ ev: "vella_recover_fail" }); return null; }
  };

  // Devuelve true si la ruta era de Vella (y ya respondió).
  return async function handle(req, res) {
    const url = new URL(req.url, "http://x");
    const p = url.pathname.replace(/\/+$/, "");
    if (!p.startsWith("/api/vella")) return false;
    try {
      if (!enabled) { send(res, 503, { error: "DISABLED" }); return true; } // puente apagado
      if (req.method === "GET" && p === "/api/vella/health") { send(res, 200, { ok: true, persistent: !!queue.store.persistent }); return true; }
      if (requirePersistent && !queue.store.persistent) { log({ ev: "vella_store_not_persistent" }); send(res, 503, { error: "STORE_UNAVAILABLE" }); return true; }

      const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket?.remoteAddress || "?";
      const me = who(req);
      if (!me) {
        const wait = take(`fail:${ip}`, authFailLimit, authWindowMs);
        log({ ev: "vella_auth_fail" });
        send(res, wait ? 429 : 401, { error: wait ? "RATE_LIMIT" : "AUTH" }, wait ? { "Retry-After": String(wait) } : {});
        return true;
      }
      const need = (...roles) => { if (!roles.includes(me.role)) throw new QueueError("FORBIDDEN", 403); };

      if (req.method === "POST" && p === "/api/vella/ask") {
        need("device");
        const wait = take(`ask:${me.name}`, askLimit, askWindowMs);
        if (wait) { send(res, 429, { error: "RATE_LIMIT" }, { "Retry-After": String(wait) }); return true; }
        const d = await body(req);
        const r = await queue.ask({ device: me.name, key: d?.idempotency_key, text: d?.text });
        await queue.wake(r.id); // avisa una vez por intervalo; si falla, se reintenta solo (recover) y Vella igual la ve en /pending
        log({ ev: "vella_ask", device: me.name, duplicate: r.duplicate });
        send(res, 202, { id: r.id, status: r.status, expires_at: r.expires_at, duplicate: r.duplicate }); return true;
      }
      if (req.method === "GET" && p === "/api/vella/result") {
        need("device");
        await recoverSafely(); // mientras Roxy espera, el propio sondeo reintenta avisos y recupera preguntas abandonadas
        send(res, 200, await queue.result({ device: me.name, id: url.searchParams.get("id") })); return true;
      }
      if (req.method === "GET" && p === "/api/vella/pending") { need("agent"); send(res, 200, { ids: await queue.listPending() }); return true; }
      if (req.method === "GET" && p === "/api/vella/question") {
        need("agent");
        const q = await queue.claim({ id: url.searchParams.get("id") });
        log({ ev: "vella_claim" }); send(res, 200, q); return true;
      }
      if (req.method === "POST" && p === "/api/vella/answer") {
        need("agent");
        const d = await body(req);
        const r = await queue.answer({ id: d?.id, text: d?.text });
        log({ ev: "vella_answer", duplicate: r.duplicate }); send(res, 200, r); return true;
      }
      if ((req.method === "POST" || req.method === "GET") && p === "/api/vella/maintain") {
        need("maintenance"); // solo la credencial de mantenimiento: la de Vella NO sirve aqui
        await queue.purge();
        const r = (await recoverSafely(true)) || { recovered: 0, due: 0, woken: 0 };
        log({ ev: "vella_maintain", ...r }); send(res, 200, r); return true;
      }
      send(res, 404, { error: "NOT_FOUND" }); return true;
    } catch (e) {
      if (e instanceof QueueError) { send(res, e.status, { error: e.code }); return true; }
      if (e?.code === "STORE") { log({ ev: "vella_store_down" }); send(res, 503, { error: "STORE_UNAVAILABLE" }); return true; } // sin guardar no se acepta ni se avisa
      log({ ev: "vella_error" });
      if (!res.headersSent) send(res, 500, { error: "SERVER" });
      return true;
    }
  };
}

// Despierta a Vella: el comentario lleva SOLO el ID opaco. Sin credencial configurada no hace nada.
export function createGithubNotifier({ token, repo = "skylan2684/Roxana-XD", issue = 1, fetchImpl = globalThis.fetch } = {}) {
  return {
    async wake(id) {
      if (!token) return;
      const r = await fetchImpl(`https://api.github.com/repos/${repo}/issues/${issue}/comments`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/vnd.github+json" },
        body: JSON.stringify({ body: `vella-wake:${id}` }),
        signal: AbortSignal.timeout(3000),
      });
      if (!r.ok) throw new Error("wake");
    },
  };
}

// Construye el manejador desde variables de entorno (hashes, nunca claves en claro).
export function vellaFromEnv(env = process.env, extra = {}) {
  let devices = {};
  try { devices = JSON.parse(env.VELLA_DEVICE_HASHES || "{}"); } catch { devices = {}; }
  return createVellaHandler({
    enabled: env.VELLA_BRIDGE_ENABLED === "1",
    devices,
    agentHash: env.VELLA_AGENT_HASH || "",
    maintenanceHash: env.VELLA_MAINTENANCE_HASH || "",
    ...extra,
  });
}
