import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { createVellaQueue } from "../server/vella-queue.js";
import { createVellaHandler } from "../server/vella-handler.js";

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const DEV = "tok-dev-ficticio", VELLA = "tok-vella-ficticio", MANT = "tok-mant-ficticio";

async function boot(notifier) {
  const queue = createVellaQueue({ notifier });
  const handle = createVellaHandler({ enabled: true, devices: { prueba: sha(DEV) }, agentHash: sha(VELLA), maintenanceHash: sha(MANT), queue, requirePersistent: false });
  const server = http.createServer((q, r) => handle(q, r).then((o) => { if (!o) { r.statusCode = 404; r.end("{}"); } }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, t, b) => { const r = await fetch(base + p, { method: m, headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; };
  return { queue, call, close: () => server.close() };
}

test("/maintain: la credencial de Vella NO sirve; solo la de mantenimiento", async () => {
  const s = await boot(null);
  assert.equal((await s.call("POST", "/api/vella/maintain", VELLA)).status, 403);
  assert.equal((await s.call("GET", "/api/vella/maintain", VELLA)).status, 403);
  assert.equal((await s.call("POST", "/api/vella/maintain", DEV)).status, 403);
  assert.equal((await s.call("POST", "/api/vella/maintain", MANT)).status, 200);
  s.close();
});

test("la pregunta queda registrada ANTES de avisar a Vella", async () => {
  let visto;
  let q;
  const notifier = { wake: async (id) => { visto = await q.store.get(id); } };
  const s = await boot(notifier); q = s.queue;
  const a = await s.call("POST", "/api/vella/ask", DEV, { text: "¿Cuánto es dos más tres?", idempotency_key: "clave-orden-0001" });
  assert.equal(a.status, 202);
  assert.ok(visto, "al avisar, la pregunta ya estaba guardada");
  assert.equal(visto.status, "pending"); assert.equal(visto.text, "¿Cuánto es dos más tres?");
  s.close();
});

test("texto con acentos y signos de apertura viaja intacto de ida y vuelta", async () => {
  const s = await boot(null);
  const Q = "¿Cuánto es dos más tres?", A = "Cinco. Dos más tres da cinco.";
  const id = (await s.call("POST", "/api/vella/ask", DEV, { text: Q, idempotency_key: "clave-utf8-0001" })).data.id;
  assert.equal((await s.call("GET", `/api/vella/question?id=${id}`, VELLA)).data.text, Q);
  await s.call("POST", "/api/vella/answer", VELLA, { id, text: A });
  assert.equal((await s.call("GET", `/api/vella/result?id=${id}`, DEV)).data.answer, A);
  s.close();
});
