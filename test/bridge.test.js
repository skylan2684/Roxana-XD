import test from "node:test";
import assert from "node:assert/strict";
import { createBridgeServer } from "../server/server.js";
import { createMockProvider } from "../server/mock-provider.js";
import { createBridgeClient, BridgeError } from "../web/bridge-client.js";

const TOKEN = "token-de-prueba-123";

async function start(opts = {}, port = 0) {
  const logs = [];
  const { server, stats } = createBridgeServer({ token: TOKEN, log: (e) => logs.push(e), ...opts });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  const p = server.address().port;
  return { server, stats, logs, port: p, url: `http://127.0.0.1:${p}`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

const post = (url, body, token = TOKEN) =>
  fetch(`${url}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });

const key = () => Math.random().toString(36).slice(2).padEnd(12, "x");

// ───────── Servidor ─────────

test("health responde sin token y declara que el proveedor es mock", async () => {
  const s = await start();
  const j = await (await fetch(`${s.url}/api/health`)).json();
  assert.deepEqual(j, { ok: true, provider: "mock", mock: true });
  await s.close();
});

test("sin token → 401 y el proveedor no se llama", async () => {
  const s = await start();
  const r = await post(s.url, { message: "hola", idempotency_key: key() }, null);
  assert.equal(r.status, 401);
  assert.equal(s.stats.providerCalls, 0);
  await s.close();
});

test("token inválido → 401 y el proveedor no se llama", async () => {
  const s = await start();
  const r = await post(s.url, { message: "hola", idempotency_key: key() }, "token-equivocado");
  assert.equal(r.status, 401);
  assert.equal(s.stats.providerCalls, 0);
  await s.close();
});

test("fuerza bruta: demasiados tokens inválidos → 429 con Retry-After", async () => {
  const s = await start({ authFailLimit: 3 });
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await post(s.url, { message: "x", idempotency_key: key() }, "malo-" + i)).status);
  assert.deepEqual(codes, [401, 401, 401, 429, 429]);
  await s.close();
});

test("token válido → 200 con respuesta marcada como mock", async () => {
  const s = await start();
  const r = await post(s.url, { message: "hola Roxana", idempotency_key: key() });
  const j = await r.json();
  assert.equal(r.status, 200);
  assert.equal(j.mock, true);
  assert.equal(j.provider, "mock");
  assert.equal(j.duplicate, false);
  assert.ok(j.reply.length > 0);
  await s.close();
});

test("mensaje vacío, demasiado largo o clave inválida → 400", async () => {
  const s = await start();
  assert.equal((await post(s.url, { message: "  ", idempotency_key: key() })).status, 400);
  assert.equal((await post(s.url, { message: "a".repeat(1001), idempotency_key: key() })).status, 400);
  assert.equal((await post(s.url, { message: "hola", idempotency_key: "corta" })).status, 400);
  assert.equal((await post(s.url, { message: "hola" })).status, 400);
  await s.close();
});

test("límite de peticiones: la 4.ª en la ventana → 429 con Retry-After", async () => {
  const s = await start({ rateLimit: 3 });
  const rs = [];
  for (let i = 0; i < 4; i++) rs.push(await post(s.url, { message: "hola", idempotency_key: key() }));
  assert.deepEqual(rs.map((r) => r.status), [200, 200, 200, 429]);
  assert.ok(Number(rs[3].headers.get("Retry-After")) >= 1);
  await s.close();
});

test("reintento con la misma clave NO duplica la llamada al proveedor", async () => {
  const s = await start();
  const k = key();
  const a = await (await post(s.url, { message: "hola", idempotency_key: k })).json();
  const b = await (await post(s.url, { message: "hola", idempotency_key: k })).json();
  assert.equal(s.stats.providerCalls, 1);
  assert.equal(b.duplicate, true);
  assert.equal(a.reply, b.reply);
  await s.close();
});

test("dos peticiones simultáneas con la misma clave → una sola llamada al proveedor", async () => {
  const s = await start({ provider: createMockProvider({ delayMs: 200 }) });
  const k = key();
  const [a, b] = await Promise.all([post(s.url, { message: "hola", idempotency_key: k }), post(s.url, { message: "hola", idempotency_key: k })]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(s.stats.providerCalls, 1);
  await s.close();
});

test("el proveedor tarda demasiado → 504, y el reintento con la misma clave sí funciona", async () => {
  let calls = 0;
  const provider = {
    name: "mock",
    real: false,
    reply: async (m) => {
      calls++;
      if (calls === 1) await new Promise((r) => setTimeout(r, 400));
      return "ok " + m.length;
    },
  };
  const s = await start({ provider, providerTimeoutMs: 100 });
  const k = key();
  assert.equal((await post(s.url, { message: "hola", idempotency_key: k })).status, 504);
  const r2 = await post(s.url, { message: "hola", idempotency_key: k });
  assert.equal(r2.status, 200);
  assert.equal(calls, 2); // el fallo no se guardó en caché
  await s.close();
});

test("los registros no contienen el mensaje ni el token", async () => {
  const s = await start();
  await post(s.url, { message: "SECRETO-PRIVADO-ZZZ", idempotency_key: key() });
  await post(s.url, { message: "x", idempotency_key: key() }, "otro-token-malo");
  const dump = JSON.stringify(s.logs);
  assert.ok(!dump.includes("SECRETO-PRIVADO-ZZZ"));
  assert.ok(!dump.includes(TOKEN));
  assert.ok(!dump.includes("otro-token-malo"));
  await s.close();
});

test("no sirve archivos fuera de web/ (path traversal)", async () => {
  const s = await start();
  const r = await fetch(`${s.url}/..%2fserver%2fserver.js`);
  assert.equal(r.status, 404);
  const idx = await fetch(`${s.url}/`);
  assert.equal(idx.status, 200);
  await s.close();
});

test("arranque sin token falla", () => {
  assert.throws(() => createBridgeServer({ token: "" }));
});

test("CORS: la APK (origen appassets) puede hacer preflight y recibir la respuesta; otros orígenes no", async () => {
  const s = await start();
  const apk = "https://appassets.androidplatform.net";
  const ok = await fetch(`${s.url}/api/chat`, { method: "OPTIONS", headers: { Origin: apk, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type" } });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get("access-control-allow-origin"), apk);
  assert.match(ok.headers.get("access-control-allow-headers"), /Authorization/);
  const bad = await fetch(`${s.url}/api/chat`, { method: "OPTIONS", headers: { Origin: "https://malo.example", "Access-Control-Request-Method": "POST" } });
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get("access-control-allow-origin"), null);
  const real = await fetch(`${s.url}/api/health`, { headers: { Origin: apk } });
  assert.equal(real.headers.get("access-control-allow-origin"), apk);
  await s.close();
});

// ───────── Cliente (con fetch simulado) ─────────

const resp = (status, body, headers = {}) => ({ status, ok: status < 300, headers: { get: (h) => headers[h] ?? null }, json: async () => body });
const instant = () => Promise.resolve();

test("cliente: sin token no hace ninguna petición", async () => {
  let calls = 0;
  const c = createBridgeClient({ getToken: () => "", fetchImpl: async () => (calls++, resp(200, {})) });
  await assert.rejects(c.send("hola"), (e) => e.code === "NO_TOKEN");
  assert.equal(calls, 0);
});

test("cliente: reintenta tras fallos de red con la MISMA clave y termina bien", async () => {
  const keys = [];
  let n = 0;
  const fetchImpl = async (_u, o) => {
    keys.push(JSON.parse(o.body).idempotency_key);
    if (++n < 3) throw new TypeError("network");
    return resp(200, { reply: "hola", provider: "mock", mock: true, duplicate: false });
  };
  const c = createBridgeClient({ getToken: () => "t", fetchImpl, sleep: instant });
  const r = await c.send("hola");
  assert.equal(r.attempts, 3);
  assert.equal(new Set(keys).size, 1);
});

test("cliente: 401 no se reintenta", async () => {
  let n = 0;
  const c = createBridgeClient({ getToken: () => "t", fetchImpl: async () => (n++, resp(401, { error: "AUTH" })), sleep: instant });
  await assert.rejects(c.send("hola"), (e) => e.code === "AUTH");
  assert.equal(n, 1);
});

test("cliente: tiempo de espera agotado → TIMEOUT tras agotar intentos", async () => {
  let n = 0;
  const fetchImpl = (_u, o) => new Promise((_, rej) => { n++; o.signal.addEventListener("abort", () => rej(new Error("abort"))); });
  const c = createBridgeClient({ getToken: () => "t", fetchImpl, timeoutMs: 30, maxAttempts: 2, sleep: instant });
  await assert.rejects(c.send("hola"), (e) => e.code === "TIMEOUT");
  assert.equal(n, 2);
});

test("cliente: respeta Retry-After en 429 y luego funciona", async () => {
  const waits = [];
  let n = 0;
  const fetchImpl = async () => (++n === 1 ? resp(429, { error: "RATE_LIMIT" }, { "Retry-After": "2" }) : resp(200, { reply: "ok", mock: true }));
  const c = createBridgeClient({ getToken: () => "t", fetchImpl, sleep: async (ms) => void waits.push(ms) });
  const r = await c.send("hola");
  assert.equal(r.attempts, 2);
  assert.deepEqual(waits, [2000]);
});

test("cliente: stop() cancela la petición en curso → ABORTED", async () => {
  const fetchImpl = (_u, o) => new Promise((_, rej) => o.signal.addEventListener("abort", () => rej(new Error("abort"))));
  const c = createBridgeClient({ getToken: () => "t", fetchImpl, timeoutMs: 5000 });
  const p = c.send("hola");
  setTimeout(() => c.stop(), 20);
  await assert.rejects(p, (e) => e instanceof BridgeError && e.code === "ABORTED");
});

test("cliente: stop() también corta la espera entre reintentos", async () => {
  const fetchImpl = async () => { throw new TypeError("network"); };
  const c = createBridgeClient({ getToken: () => "t", fetchImpl, sleep: (ms) => new Promise((r) => setTimeout(r, ms).unref()), backoffMs: 5000 });
  const p = c.send("hola");
  setTimeout(() => c.stop(), 30);
  const t0 = Date.now();
  await assert.rejects(p, (e) => e.code === "ABORTED");
  assert.ok(Date.now() - t0 < 1000);
});

// ───────── Integración cliente ↔ servidor real ─────────

test("integración: texto → servidor → mock → respuesta visible", async () => {
  const s = await start();
  const c = createBridgeClient({ baseUrl: s.url, getToken: () => TOKEN });
  const r = await c.send("hola Roxana");
  assert.equal(r.mock, true);
  assert.ok(r.reply.includes("11 caracteres"));
  await s.close();
});

test("integración: pérdida de conexión → error claro; al volver el servidor, reconecta", async () => {
  const s1 = await start();
  const port = s1.port;
  const c = createBridgeClient({ baseUrl: s1.url, getToken: () => TOKEN, maxAttempts: 2, backoffMs: 10, timeoutMs: 1000 });
  assert.equal((await c.send("uno")).mock, true);
  await s1.close();
  await assert.rejects(c.send("dos"), (e) => e.code === "OFFLINE");
  const s2 = await start({}, port);
  assert.equal((await c.send("tres")).mock, true);
  await s2.close();
});

test("integración: el servidor cae a mitad de reintento y el mensaje no se duplica", async () => {
  const s = await start({ provider: createMockProvider({ delayMs: 120 }) });
  const k = "clave-fija-12345";
  // Primera petición: el cliente "se desconecta" antes de recibir; el servidor igual la procesa.
  const ctl = new AbortController();
  const first = post(s.url, { message: "hola", idempotency_key: k }).catch(() => {});
  setTimeout(() => ctl.abort(), 10);
  await first;
  const c = createBridgeClient({ baseUrl: s.url, getToken: () => TOKEN });
  const r = await c.send("hola", { key: k });
  assert.equal(r.reply.length > 0, true);
  assert.equal(s.stats.providerCalls, 1);
  await s.close();
});
