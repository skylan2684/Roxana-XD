import test from "node:test";
import assert from "node:assert/strict";
import { createGeminiProvider } from "../server/gemini-provider.js";
import { buildServer } from "../server/factory.js";
import { createBridgeServer } from "../server/server.js";
import { createBridgeClient } from "../web/bridge-client.js";

const KEY = "clave-secreta-de-prueba-XYZ";
const okBody = (text) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) });

test("Gemini: manda la clave en el encabezado (no en la URL) y devuelve el texto", async () => {
  let seen;
  const p = createGeminiProvider({ apiKey: KEY, fetchImpl: async (url, o) => ((seen = { url, o }), okBody(" Hola, Pinolito ")) });
  assert.equal(await p.reply("hola"), "Hola, Pinolito");
  assert.ok(!seen.url.includes(KEY));
  assert.equal(seen.o.headers["x-goog-api-key"], KEY);
  const body = JSON.parse(seen.o.body);
  assert.equal(body.contents[0].parts[0].text, "hola");
  assert.match(body.system_instruction.parts[0].text, /ROXANA/);
});

test("Gemini: 429 → PROVIDER_QUOTA; 500 → PROVIDER_ERROR; vacío → PROVIDER_EMPTY", async () => {
  const mk = (r) => createGeminiProvider({ apiKey: KEY, fetchImpl: async () => r });
  await assert.rejects(mk({ ok: false, status: 429 }).reply("x"), (e) => e.code === "PROVIDER_QUOTA");
  await assert.rejects(mk({ ok: false, status: 500 }).reply("x"), (e) => e.code === "PROVIDER_ERROR");
  await assert.rejects(mk({ ok: true, status: 200, json: async () => ({ candidates: [] }) }).reply("x"), (e) => e.code === "PROVIDER_EMPTY");
});

test("Gemini: tiempo agotado → PROVIDER_TIMEOUT", async () => {
  const fetchImpl = (_u, o) => new Promise((_, rej) => o.signal.addEventListener("abort", () => rej(new Error("abort"))));
  const p = createGeminiProvider({ apiKey: KEY, fetchImpl, timeoutMs: 30 });
  await assert.rejects(p.reply("x"), (e) => e.code === "PROVIDER_TIMEOUT");
});

test("Gemini: el tope diario propio corta antes de llamar a Google y se reinicia al día siguiente", async () => {
  let calls = 0, t = Date.parse("2026-11-23T12:00:00Z");
  const p = createGeminiProvider({ apiKey: KEY, dailyCap: 2, now: () => t, fetchImpl: async () => (calls++, okBody("ok")) });
  await p.reply("a"); await p.reply("b");
  await assert.rejects(p.reply("c"), (e) => e.code === "PROVIDER_QUOTA");
  assert.equal(calls, 2);
  t += 24 * 3600 * 1000;
  assert.equal(await p.reply("d"), "ok");
});

test("fábrica: sin clave usa el simulado; con clave usa Gemini", () => {
  const a = buildServer({ ROXANA_TOKEN: "token-largo-123" });
  const h = (srv) => new Promise((r) => srv.server.listen(0, "127.0.0.1", async () => {
    const j = await (await fetch(`http://127.0.0.1:${srv.server.address().port}/api/health`)).json();
    srv.server.close(); r(j);
  }));
  const b = buildServer({ ROXANA_TOKEN: "token-largo-123", GEMINI_API_KEY: KEY });
  return Promise.all([h(a), h(b)]).then(([ja, jb]) => {
    assert.deepEqual(ja, { ok: true, provider: "mock", mock: true });
    assert.deepEqual(jb, { ok: true, provider: "gemini", mock: false });
  });
});

test("servidor: cupo agotado → 503 PROVIDER_QUOTA; el cliente no reintenta", async () => {
  let calls = 0;
  const provider = { name: "gemini", real: true, reply: async () => { calls++; throw Object.assign(new Error("q"), { code: "PROVIDER_QUOTA" }); } };
  const { server } = createBridgeServer({ token: "token-largo-123", provider });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const c = createBridgeClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, getToken: () => "token-largo-123", sleep: () => Promise.resolve() });
  await assert.rejects(c.send("hola"), (e) => e.code === "QUOTA");
  assert.equal(calls, 1);
  server.closeAllConnections?.(); server.close();
});

test("la clave de Gemini no aparece en respuestas ni registros del servidor", async () => {
  const logs = [];
  const provider = createGeminiProvider({ apiKey: KEY, fetchImpl: async () => okBody("respuesta normal") });
  const { server } = createBridgeServer({ token: "token-largo-123", provider, log: (e) => logs.push(e) });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/chat`, {
    method: "POST",
    headers: { Authorization: "Bearer token-largo-123", "Content-Type": "application/json" },
    body: JSON.stringify({ message: "hola", idempotency_key: "abcdefgh12345" }),
  });
  const txt = await res.text();
  assert.ok(!txt.includes(KEY));
  assert.ok(!JSON.stringify(logs).includes(KEY));
  assert.equal(JSON.parse(txt).provider, "gemini");
  server.closeAllConnections?.(); server.close();
});
