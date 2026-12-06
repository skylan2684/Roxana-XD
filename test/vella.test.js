import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { createVellaQueue, createMemoryStore } from "../server/vella-queue.js";
import { createVellaHandler, createGithubNotifier, vellaFromEnv } from "../server/vella-handler.js";
import { createSupabaseStore } from "../server/vella-store-supabase.js";
import { createVellaClient } from "../web/vella-client.js";

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const SAMSUNG = "tok-samsung-ficticio-1", AIWA = "tok-aiwa-ficticio-2", VELLA = "tok-vella-ficticio-3";
const SECRET_Q = "pregunta-ficticia-ZETA", SECRET_A = "respuesta-ficticia-OMEGA";

async function setup(opts = {}) {
  let t = 1_000_000;
  const clock = { now: () => t, adv: (ms) => (t += ms) };
  const logs = [], wakes = [];
  const queue = createVellaQueue({ now: clock.now, ttlMs: 60_000, ...(opts.queue || {}) });
  const handle = createVellaHandler({
    enabled: opts.enabled ?? true, devices: opts.devices || { samsung: sha(SAMSUNG), aiwa: sha(AIWA) }, agentHash: sha(VELLA), queue, now: clock.now, requirePersistent: opts.requirePersistent ?? false,
    notifier: opts.notifier || { wake: async (id) => { wakes.push(id); } }, log: (e) => logs.push(e), ...(opts.handler || {}),
  });
  const server = http.createServer((req, res) => handle(req, res).then((ok) => { if (!ok) { res.statusCode = 404; res.end("{}"); } }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, token, body) => {
    const r = await fetch(base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  return { clock, logs, wakes, queue, call, base, handle, close: () => server.close() };
}
const KEY = "clave-ficticia-0001";

test("apagado por defecto: 503 DISABLED, no toca nada", async () => {
  const s = await setup({ enabled: false });
  const r = await s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY });
  assert.equal(r.status, 503); assert.equal(r.data.error, "DISABLED"); assert.equal(s.wakes.length, 0); s.close();
});

test("vellaFromEnv sin variables queda apagado", async () => {
  const h = vellaFromEnv({});
  const res = { s: 0, writeHead(c) { this.s = c; }, end() {} };
  assert.equal(await h({ url: "/api/vella/ask", method: "POST", headers: {} }, res), true); assert.equal(res.s, 503);
});

test("sin credencial o con credencial mala: 401 y nada se guarda", async () => {
  const s = await setup();
  assert.equal((await s.call("POST", "/api/vella/ask", null, { text: "x", idempotency_key: KEY })).status, 401);
  assert.equal((await s.call("POST", "/api/vella/ask", "mala", { text: "x", idempotency_key: KEY })).status, 401);
  assert.equal(s.queue.store._rows.size, 0); s.close();
});

test("fuerza bruta de credenciales: 429 con Retry-After", async () => {
  const s = await setup({ handler: { authFailLimit: 3 } });
  let last;
  for (let i = 0; i < 5; i++) last = await s.call("GET", "/api/vella/pending", "mala");
  assert.equal(last.status, 429); s.close();
});

test("roles separados: el teléfono no es Vella y Vella no es el teléfono", async () => {
  const s = await setup();
  assert.equal((await s.call("GET", "/api/vella/pending", SAMSUNG)).status, 403);
  assert.equal((await s.call("POST", "/api/vella/answer", SAMSUNG, { id: "x".repeat(22), text: "a" })).status, 403);
  assert.equal((await s.call("POST", "/api/vella/ask", VELLA, { text: "x", idempotency_key: KEY })).status, 403); s.close();
});

test("ida y vuelta completa: Roxy pregunta, Vella responde, Roxy recibe", async () => {
  const s = await setup();
  const a = await s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY });
  assert.equal(a.status, 202); const id = a.data.id; assert.match(id, /^[A-Za-z0-9_-]{22}$/);
  assert.deepEqual(s.wakes, [id]);
  assert.equal((await s.call("GET", `/api/vella/result?id=${id}`, SAMSUNG)).data.status, "pending");
  assert.deepEqual((await s.call("GET", "/api/vella/pending", VELLA)).data.ids, [id]);
  const q = await s.call("GET", `/api/vella/question?id=${id}`, VELLA);
  assert.equal(q.data.text, SECRET_Q);
  assert.equal((await s.call("POST", "/api/vella/answer", VELLA, { id, text: SECRET_A })).status, 200);
  const r = await s.call("GET", `/api/vella/result?id=${id}`, SAMSUNG);
  assert.equal(r.data.status, "answered"); assert.equal(r.data.answer, SECRET_A);
  assert.deepEqual((await s.call("GET", "/api/vella/pending", VELLA)).data.ids, []); s.close();
});

test("misma clave = misma pregunta: no duplica ni despierta dos veces", async () => {
  const s = await setup();
  const a = await s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY });
  const b = await s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY });
  assert.equal(b.data.id, a.data.id); assert.equal(b.data.duplicate, true);
  assert.equal(s.queue.store._rows.size, 1); assert.equal(s.wakes.length, 1); s.close();
});

test("dos envíos simultáneos con la misma clave crean una sola pregunta", async () => {
  const s = await setup();
  const rs = await Promise.all([1, 2, 3, 4].map(() => s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY })));
  assert.equal(new Set(rs.map((r) => r.data.id)).size, 1); assert.equal(s.queue.store._rows.size, 1); assert.equal(s.wakes.length, 1); s.close();
});

test("aislamiento: un dispositivo no ve el resultado de otro", async () => {
  const s = await setup();
  const a = await s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY });
  assert.equal((await s.call("GET", `/api/vella/result?id=${a.data.id}`, AIWA)).status, 404);
  const b = await s.call("POST", "/api/vella/ask", AIWA, { text: "otra", idempotency_key: KEY }); // misma clave, otro dispositivo
  assert.notEqual(b.data.id, a.data.id); s.close();
});

test("revocar un dispositivo (quitar su hash) lo deja sin acceso", async () => {
  const devices = { samsung: sha(SAMSUNG), aiwa: sha(AIWA) };
  const s = await setup({ devices });
  assert.equal((await s.call("POST", "/api/vella/ask", AIWA, { text: "a", idempotency_key: KEY })).status, 202);
  delete devices.aiwa;
  assert.equal((await s.call("POST", "/api/vella/ask", AIWA, { text: "b", idempotency_key: "clave-ficticia-0002" })).status, 401); s.close();
});

test("caducidad: pasado el plazo se informa 'expired', Vella no puede leer ni responder, y el texto se borra", async () => {
  const s = await setup();
  const a = await s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY });
  s.clock.adv(61_000);
  assert.equal((await s.call("GET", `/api/vella/result?id=${a.data.id}`, SAMSUNG)).data.status, "expired");
  assert.equal((await s.call("GET", `/api/vella/question?id=${a.data.id}`, VELLA)).status, 410);
  assert.equal((await s.call("POST", "/api/vella/answer", VELLA, { id: a.data.id, text: SECRET_A })).status, 410);
  assert.deepEqual((await s.call("GET", "/api/vella/pending", VELLA)).data.ids, []);
  await s.queue.purge();
  const row = s.queue.store._rows.get(a.data.id);
  assert.equal(row.text, null); assert.equal(row.status, "expired"); s.close();
});

test("una respuesta no se pisa: reintento idéntico OK, distinta = 409", async () => {
  const s = await setup();
  const id = (await s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY })).data.id;
  assert.equal((await s.call("POST", "/api/vella/answer", VELLA, { id, text: SECRET_A })).data.duplicate, false);
  assert.equal((await s.call("POST", "/api/vella/answer", VELLA, { id, text: SECRET_A })).data.duplicate, true);
  assert.equal((await s.call("POST", "/api/vella/answer", VELLA, { id, text: "otra distinta" })).status, 409);
  assert.equal((await s.call("GET", `/api/vella/result?id=${id}`, SAMSUNG)).data.answer, SECRET_A); s.close();
});

test("tras entregar la respuesta, el texto se purga", async () => {
  const s = await setup();
  const id = (await s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY })).data.id;
  await s.call("POST", "/api/vella/answer", VELLA, { id, text: SECRET_A });
  await s.call("GET", `/api/vella/result?id=${id}`, SAMSUNG);
  await s.queue.purge();
  const row = s.queue.store._rows.get(id);
  assert.equal(row.text, null); assert.equal(row.answer, null); s.close();
});

test("validación: vacío, largo, clave mala, ID mal formado", async () => {
  const s = await setup();
  for (const b of [{ text: "", idempotency_key: KEY }, { text: "x".repeat(1001), idempotency_key: KEY }, { text: "x", idempotency_key: "!!" }, { text: 5, idempotency_key: KEY }]) {
    assert.equal((await s.call("POST", "/api/vella/ask", SAMSUNG, b)).status, 400);
  }
  assert.equal((await s.call("GET", "/api/vella/question?id=corto", VELLA)).status, 400);
  assert.equal((await s.call("GET", "/api/vella/result?id=../../x", SAMSUNG)).status, 400); s.close();
});

test("límites: máximo de preguntas abiertas y ritmo por dispositivo", async () => {
  const s = await setup({ queue: { maxOpenPerDevice: 2 } });
  for (let i = 1; i <= 2; i++) assert.equal((await s.call("POST", "/api/vella/ask", SAMSUNG, { text: "p" + i, idempotency_key: "clave-ficticia-000" + i })).status, 202);
  assert.equal((await s.call("POST", "/api/vella/ask", SAMSUNG, { text: "p3", idempotency_key: "clave-ficticia-0003" })).status, 429);
  s.close();
  const r = await setup({ handler: { askLimit: 2 }, queue: { maxOpenPerDevice: 50 } });
  const out = [];
  for (let i = 1; i <= 3; i++) out.push((await r.call("POST", "/api/vella/ask", SAMSUNG, { text: "p" + i, idempotency_key: "clave-ficticia-010" + i })).status);
  assert.deepEqual(out, [202, 202, 429]); r.close();
});

test("el aviso a GitHub lleva SOLO el ID opaco, nunca el texto", async () => {
  const sent = [];
  const notifier = createGithubNotifier({ token: "t-ficticio", fetchImpl: async (u, i) => { sent.push({ u, i }); return { ok: true }; } });
  const s = await setup({ notifier });
  const a = await s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sent.length, 1);
  assert.equal(JSON.parse(sent[0].i.body).body, `vella-wake:${a.data.id}`);
  assert.ok(!sent[0].i.body.includes(SECRET_Q)); assert.ok(!sent[0].u.includes(SECRET_Q)); s.close();
});

test("sin credencial de aviso no se llama a GitHub; si el aviso falla, la pregunta sigue disponible", async () => {
  let calls = 0;
  await createGithubNotifier({ token: "", fetchImpl: async () => { calls++; return { ok: true }; } }).wake("x");
  assert.equal(calls, 0);
  const s = await setup({ notifier: { wake: async () => { throw new Error("caído"); } } });
  const a = await s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY });
  assert.equal(a.status, 202);
  assert.deepEqual((await s.call("GET", "/api/vella/pending", VELLA)).data.ids, [a.data.id]); s.close();
});

test("los registros no contienen preguntas, respuestas ni credenciales", async () => {
  const s = await setup();
  const id = (await s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY })).data.id;
  await s.call("GET", `/api/vella/question?id=${id}`, VELLA);
  await s.call("POST", "/api/vella/answer", VELLA, { id, text: SECRET_A });
  await s.call("GET", "/api/vella/pending", "mala");
  const dump = JSON.stringify(s.logs);
  for (const x of [SECRET_Q, SECRET_A, SAMSUNG, VELLA, id]) assert.ok(!dump.includes(x));
  assert.ok(s.logs.length >= 4); s.close();
});

test("cliente de Roxy: ida y vuelta real contra el servidor, con reintento de envío sin duplicar", async () => {
  const s = await setup();
  let fail = 1;
  const flaky = async (u, i) => { if (u.endsWith("/ask") && fail-- > 0) throw new Error("red"); return fetch(u, i); };
  const c = createVellaClient({ baseUrl: s.base, token: SAMSUNG, fetchImpl: flaky, pollMs: 5, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))) });
  const p = c.ask(SECRET_Q);
  const vella = (async () => {
    for (let i = 0; i < 200; i++) {
      const ids = (await s.call("GET", "/api/vella/pending", VELLA)).data.ids;
      if (ids.length) { const q = await s.call("GET", `/api/vella/question?id=${ids[0]}`, VELLA); await s.call("POST", "/api/vella/answer", VELLA, { id: ids[0], text: "eco: " + q.data.text }); return; }
      await new Promise((r) => setTimeout(r, 5));
    }
  })();
  const out = await p; await vella;
  assert.equal(out.ok, true); assert.equal(out.answer, "eco: " + SECRET_Q); assert.equal(s.queue.store._rows.size, 1); s.close();
});

test("cliente: puente apagado, sin credencial y tiempo agotado se informan claro", async () => {
  const off = await setup({ enabled: false });
  assert.equal((await createVellaClient({ baseUrl: off.base, token: SAMSUNG }).ask("x")).error, "DISABLED"); off.close();
  assert.equal((await createVellaClient({ baseUrl: "http://x", token: "" }).ask("x")).error, "NO_TOKEN");
  const s = await setup(); let t = 0;
  const c = createVellaClient({ baseUrl: s.base, token: SAMSUNG, pollMs: 1, timeoutMs: 50, now: () => (t += 20), sleep: async () => {} });
  assert.equal((await c.ask("x")).error, "TIMEOUT"); s.close();
});

test("cola sin persistencia: el puente se niega a aceptar preguntas (no cae a memoria) ni avisa", async () => {
  const s = await setup({ requirePersistent: true });
  const r = await s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY });
  assert.equal(r.status, 503); assert.equal(r.data.error, "STORE_UNAVAILABLE");
  assert.equal(s.queue.store._rows.size, 0); assert.equal(s.wakes.length, 0); s.close();
});

test("si el almacen cae, la pregunta no se acepta, no se avisa y al volver todo funciona", async () => {
  const base = createMemoryStore(); let down = true;
  const flaky = new Proxy(base, { get: (t, k) => (typeof t[k] === "function" && k !== "constructor" ? (...a) => { if (down) throw Object.assign(new Error("STORE"), { code: "STORE" }); return t[k](...a); } : t[k]) });
  const s = await setup({ queue: { store: flaky } });
  const a = await s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY });
  assert.equal(a.status, 503); assert.equal(a.data.error, "STORE_UNAVAILABLE"); assert.equal(s.wakes.length, 0);
  assert.equal((await s.call("GET", "/api/vella/pending", VELLA)).status, 503);
  down = false;
  assert.equal((await s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY })).status, 202); s.close();
});

test("recuperacion tras senal fallida y reinicio del servidor: la pregunta sigue y se contesta", async () => {
  const store = createMemoryStore();
  const s1 = await setup({ queue: { store }, notifier: { wake: async () => { throw new Error("GitHub caido"); } } });
  const a = await s1.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY });
  assert.equal(a.status, 202); s1.close(); // el servidor se reinicia: se pierde TODO salvo el almacen
  const s2 = await setup({ queue: { store, now: s1.clock.now } });
  const ids = (await s2.call("GET", "/api/vella/pending", VELLA)).data.ids;
  assert.deepEqual(ids, [a.data.id]);
  assert.equal((await s2.call("GET", `/api/vella/question?id=${ids[0]}`, VELLA)).data.text, SECRET_Q);
  await s2.call("POST", "/api/vella/answer", VELLA, { id: ids[0], text: SECRET_A });
  assert.equal((await s2.call("GET", `/api/vella/result?id=${a.data.id}`, SAMSUNG)).data.answer, SECRET_A); s2.close();
});

test("el texto vencido se borra aunque nadie vuelva a preguntar (purga por tarea programada)", async () => {
  const s = await setup();
  const a = await s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY });
  s.clock.adv(61_000); // nadie pregunta ni consulta: solo corre la purga
  await s.queue.purge();
  const row = s.queue.store._rows.get(a.data.id);
  assert.equal(row.text, null); assert.equal(row.status, "expired"); s.close();
});

test("almacen Supabase de acceso limitado: solo funciones vella_* con clave publicable y secreto, sin clave de servicio", async () => {
  const seen = [];
  const f = async (u, i = {}) => { seen.push({ u, m: i.method, h: i.headers, b: JSON.parse(i.body) }); return { ok: true, status: 200, json: async () => ({ id: "A".repeat(22), status: "answered" }) }; };
  const st = createSupabaseStore({ url: "https://p.supabase.co/", publishableKey: "sb_publishable_ficticia", queueSecret: "secreto-ficticio", fetchImpl: f });
  assert.equal(st.persistent, true);
  await st.cas("A".repeat(22), ["pending", "claimed"], { status: "answered" });
  await st.purge(5);
  assert.equal(seen[0].u, "https://p.supabase.co/rest/v1/rpc/vella_cas");
  assert.deepEqual(seen[0].b, { p_secret: "secreto-ficticio", p_id: "A".repeat(22), p_from: ["pending", "claimed"], p_patch: { status: "answered" } });
  assert.equal(seen[0].h.apikey, "sb_publishable_ficticia"); assert.equal(seen[0].h.Authorization, undefined);
  assert.equal(seen[1].u, "https://p.supabase.co/rest/v1/rpc/vella_purge");
  for (const x of seen) assert.match(x.u, /\/rpc\/vella_[a-z_]+$/);
  assert.throws(() => createSupabaseStore({ url: "https://x", publishableKey: "k" }));
});

test("almacen Supabase: red caida, error HTTP o secreto malo = STORE (el puente responde 503)", async () => {
  for (const f of [async () => { throw new Error("red"); }, async () => ({ ok: false, status: 403, json: async () => ({}) }), async () => ({ ok: true, json: async () => { throw new Error("x"); } })]) {
    const st = createSupabaseStore({ url: "https://p.supabase.co", publishableKey: "k", queueSecret: "s", fetchImpl: f });
    await assert.rejects(() => st.get("A".repeat(22)), (e) => e.code === "STORE");
  }
  let seen; const st = createSupabaseStore({ url: "https://p.supabase.co", publishableKey: "k", queueSecret: "s", fetchImpl: async () => { throw new Error("x"); } });
  const s = await setup({ queue: { store: st }, requirePersistent: true });
  const r = await s.call("POST", "/api/vella/ask", SAMSUNG, { text: SECRET_Q, idempotency_key: KEY });
  assert.equal(r.status, 503); assert.equal(s.wakes.length, 0); s.close();
});

test("pantalla de prueba: el servidor simulado cubre exito, tiempo agotado, apagado, sin almacen y vencimiento", async () => {
  const { createSimulatedFetch } = await import("../web/vella-sim.js");
  const run = (sc) => { const c = createVellaClient({ baseUrl: "http://sim", token: "sim", fetchImpl: createSimulatedFetch({ scenario: () => sc }), pollMs: 1, timeoutMs: 30, sleep: async () => {}, now: ((t) => () => (t += 5))(0) }); return c.ask("pregunta ficticia"); };
  const ok = await run("ok"); assert.equal(ok.ok, true); assert.match(ok.answer, /SIMULADA/);
  assert.equal((await run("lenta")).error, "TIMEOUT");
  assert.equal((await run("apagado")).error, "DISABLED");
  assert.equal((await run("vence")).error, "EXPIRED");
  const sa = await run("sin_almacen"); assert.equal(sa.ok, false); assert.equal(sa.error, "STORE_UNAVAILABLE"); // 503: reintenta 3 veces y informa el motivo
});
