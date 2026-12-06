// Validacion en entorno AISLADO: handler + cola + almacen Supabase REALES (JS) contra funciones SQL REALES
// en PostgreSQL local, a traves del simulador de PostgREST. Tiempo real (plazos cortos). No usa datos reales.
// Uso: node scripts/pg-e2e/run.mjs <puerto-shim> <apikey> "<comando psql>"
import http from "node:http";
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import { createVellaQueue } from "../../server/vella-queue.js";
import { createVellaHandler } from "../../server/vella-handler.js";
import { createSupabaseStore } from "../../server/vella-store-supabase.js";
import { createVellaClient } from "../../web/vella-client.js";

const [port, apikey, psql] = process.argv.slice(2);
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const SECRETO = "secreto-cola-e2e-ficticio", T = { samsung: "tok-samsung-e2e", vella: "tok-vella-e2e", mant: "tok-mant-e2e" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sql = (q) => execSync(`${psql} -At -c ${JSON.stringify(q)}`, { encoding: "utf8" }).trim();
let fails = 0; const ok = (c, m) => { console.log((c ? "OK   " : "FALLA") + " " + m); if (!c) fails++; };

async function boot(modes) {
  sql("truncate vella_private.queue");
  const seen = []; let n = 0; let call;
  const notifier = { wake: async (id) => {
    seen.push(id); const mode = modes[Math.min(n++, modes.length - 1)];
    if (mode === "pierde") throw new Error("aviso perdido");
    setTimeout(async () => {
      if (mode === "ignora") return;
      const q = await call("GET", `/api/vella/question?id=${id}`, T.vella);
      if (q.status !== 200 || mode === "muere") return;
      await call("POST", "/api/vella/answer", T.vella, { id, text: `respuesta tras ${n} avisos` });
    }, 10);
  } };
  const store = createSupabaseStore({ url: `http://127.0.0.1:${port}`, publishableKey: apikey, queueSecret: SECRETO });
  const queue = createVellaQueue({ store, notifier, ttlMs: 20_000, leaseMs: 3_000, wakeGapMs: 1_000, maxWakes: 5 });
  const handle = createVellaHandler({ enabled: true, devices: { samsung: sha(T.samsung) }, agentHash: sha(T.vella), maintenanceHash: sha(T.mant), queue, recoverEveryMs: 400 });
  const server = http.createServer((q, r) => handle(q, r).then((o) => { if (!o) { r.statusCode = 404; r.end("{}"); } }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  call = async (method, path, token, body) => {
    const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  return { seen, call, base, close: () => server.close() };
}
const client = (base) => createVellaClient({ baseUrl: base, token: T.samsung, pollMs: 400, timeoutMs: 25_000 });

let e = await boot(["ok"]);
let r = await client(e.base).ask("pregunta ficticia A");
ok(r.ok && /respuesta tras 1 avisos/.test(r.answer), "recorrido normal: Roxy recibe la respuesta (SQL real)"); e.close();

e = await boot(["pierde", "ok"]);
r = await client(e.base).ask("pregunta ficticia B");
ok(r.ok && e.seen.length === 2 && new Set(e.seen).size === 1, `aviso perdido: se reintento solo (${e.seen.length} avisos, mismo ID) y respondio`); e.close();

e = await boot(["muere", "ok"]);
r = await client(e.base).ask("pregunta ficticia C");
ok(r.ok && e.seen.length === 2, "Vella tomo la pregunta y se interrumpio: reserva vencida, recuperada y contestada"); e.close();

e = await boot(["ignora"]);
r = await client(e.base).ask("pregunta ficticia D");
const wakes = e.seen.length;
ok(!r.ok && r.error === "EXPIRED" && wakes === 5, `sin respuesta: tope de ${wakes} avisos y termina vencida`); e.close();

// SIN TRAFICO: nadie consulta ni pregunta; el borrado lo hace solo la tarea programada (emulada: purge_now cada 1 s)
e = await boot(["ignora"]);
const a = await e.call("POST", "/api/vella/ask", T.samsung, { text: "texto ficticio que debe borrarse", idempotency_key: "clave-e2e-sin-trafico" });
const antes = sql(`select text from vella_private.queue where id='${a.data.id}'`);
ok(antes.includes("debe borrarse"), "antes de vencer el texto esta guardado");
await sleep(23_000); // TTL 20 s + margen, SIN ninguna peticion
const despues = sql(`select coalesce(text,'<NULL>')||'|'||status from vella_private.queue where id='${a.data.id}'`);
ok(despues === "<NULL>|expired", `sin trafico: el texto vencido se borro solo (${despues})`); e.close();

// Mantenimiento externo sin trafico de Roxy
e = await boot(["pierde", "muere", "ok"]);
const b = await e.call("POST", "/api/vella/ask", T.samsung, { text: "pregunta ficticia E", idempotency_key: "clave-e2e-mant" });
for (let i = 0; i < 20; i++) { await e.call("POST", "/api/vella/maintain", T.mant); await sleep(700); }
const res = await e.call("GET", `/api/vella/result?id=${b.data.id}`, T.samsung);
ok(res.data.status === "answered" && e.seen.length === 3, `mantenimiento sin Roxy: recupero y se respondio (${e.seen.length} avisos)`); e.close();

console.log(fails ? `\n${fails} FALLA(S)` : "\nE2E AISLADO: TODO OK");
process.exit(fails ? 1 : 0);
