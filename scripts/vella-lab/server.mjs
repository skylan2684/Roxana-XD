// Servidor de PRUEBA para el recorrido de texto Roxy -> Vella -> Roxy. NO es produccion.
// Sirve web/ (incluye /vella.html) y las rutas /api/vella/* con la cola persistente de ACCESO LIMITADO.
// Todo se lee de variables de entorno (nunca de archivos ni del repositorio). Sin ellas, no arranca.
//   VELLA_SUPABASE_URL, VELLA_SUPABASE_PUBLISHABLE_KEY, VELLA_QUEUE_SECRET   (almacen de prueba)
//   VELLA_DEVICE_HASHES (JSON {"prueba":"<sha256>"}), VELLA_AGENT_HASH, VELLA_MAINTENANCE_HASH  (solo hashes)
//   VELLA_WAKE_TOKEN   (opcional: sin el, NO se avisa a GitHub; Vella consulta /pending)
//   PORT (por defecto 8787), LAB_TTL_S (por defecto 600)
// Registra SOLO tiempos y nombres de evento por tramo. Jamas texto de preguntas/respuestas, ni credenciales, ni IDs.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createVellaQueue } from "../../server/vella-queue.js";
import { createVellaHandler, createGithubNotifier } from "../../server/vella-handler.js";
import { createSupabaseStore } from "../../server/vella-store-supabase.js";

const e = process.env;
const faltan = ["VELLA_SUPABASE_URL", "VELLA_SUPABASE_PUBLISHABLE_KEY", "VELLA_QUEUE_SECRET", "VELLA_DEVICE_HASHES", "VELLA_AGENT_HASH"].filter((k) => !e[k]);
if (faltan.length) { console.error("Faltan variables de entorno: " + faltan.join(", ")); process.exit(2); }

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json" };
const t0 = Date.now();
const marks = {}; // primer instante de cada evento: solo para medir tramos
const mark = (ev) => { if (!(ev in marks)) marks[ev] = Date.now(); };
const log = (x) => {
  const map = { vella_ask: "ask", vella_wake: "wake", wake_fail: "wake_fail", vella_claim: "claim", vella_answer: "answer" };
  if (map[x.ev]) mark(map[x.ev]);
  console.log(JSON.stringify({ t: Date.now() - t0, ev: x.ev, n: x.n }));
};

const notifier = e.VELLA_WAKE_TOKEN ? createGithubNotifier({ token: e.VELLA_WAKE_TOKEN }) : null;
const queue = createVellaQueue({
  store: createSupabaseStore({ url: e.VELLA_SUPABASE_URL, publishableKey: e.VELLA_SUPABASE_PUBLISHABLE_KEY, queueSecret: e.VELLA_QUEUE_SECRET }),
  notifier, ttlMs: Number(e.LAB_TTL_S || 600) * 1000, log,
});
let devices = {}; try { devices = JSON.parse(e.VELLA_DEVICE_HASHES); } catch { console.error("VELLA_DEVICE_HASHES no es JSON"); process.exit(2); }
const handle = createVellaHandler({ enabled: true, devices, agentHash: e.VELLA_AGENT_HASH, maintenanceHash: e.VELLA_MAINTENANCE_HASH || "", queue, log });

function resumen() {
  const d = (a, b) => (marks[a] && marks[b] ? `${marks[b] - marks[a]} ms` : "n/d");
  console.log(JSON.stringify({ ev: "lab_tiempos", pregunta_a_aviso: d("ask", "wake"), aviso_a_lectura_de_vella: d("wake", "claim"), lectura_a_respuesta: d("claim", "answer"), respuesta_a_pantalla: d("answer", "delivered"), total: d("ask", "delivered") }));
}

http.createServer(async (req, res) => {
  const p = new URL(req.url, "http://x").pathname;
  if (p.startsWith("/api/vella")) {
    if (p === "/api/vella/result") { // marca la entrega a la pantalla sin leer el contenido
      const end = res.end.bind(res);
      res.end = (chunk, ...a) => { try { if (JSON.parse(String(chunk || "{}")).status === "answered") { mark("delivered"); resumen(); } } catch { /* nada */ } return end(chunk, ...a); };
    }
    if (await handle(req, res)) return;
  }
  const rel = p === "/" ? "/vella.html" : p;
  const file = path.join(WEB, path.normalize(rel).replace(/^(\.\.[/\\])+/, ""));
  if (!file.startsWith(WEB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; res.end("no"); return; }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
  fs.createReadStream(file).pipe(res);
}).listen(Number(e.PORT || 8787), "127.0.0.1", () => console.log(JSON.stringify({ ev: "lab_listo", puerto: Number(e.PORT || 8787), aviso_github: !!notifier })));
