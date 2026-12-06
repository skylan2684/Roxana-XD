// Funcion de Vercel para /api/vella/*. Apagada salvo VELLA_BRIDGE_ENABLED=1.
// Encendida, exige el almacen persistente (Supabase, acceso limitado): si falta algo, responde 503 y NO acepta preguntas.
// Nunca usa memoria como respaldo.
import { vellaFromEnv, createGithubNotifier } from "../../server/vella-handler.js";
import { createVellaQueue } from "../../server/vella-queue.js";
import { createSupabaseStore } from "../../server/vella-store-supabase.js";

let handle;
export default async function handler(req, res) {
  try {
    if (!handle) {
      const e = process.env;
      const extra = e.VELLA_BRIDGE_ENABLED === "1"
        ? { queue: createVellaQueue({
            store: createSupabaseStore({ url: e.VELLA_SUPABASE_URL, publishableKey: e.VELLA_SUPABASE_PUBLISHABLE_KEY, queueSecret: e.VELLA_QUEUE_SECRET }),
            notifier: createGithubNotifier({ token: e.VELLA_WAKE_TOKEN }), // solo ID opaco
            log: (x) => console.log(JSON.stringify(x)),
          }) }
        : {};
      handle = vellaFromEnv(e, { ...extra, log: (x) => console.log(JSON.stringify(x)) });
    }
    if (!(await handle(req, res))) { res.statusCode = 404; res.end("{}"); }
  } catch {
    res.statusCode = 503; // falta configuracion: no se acepta nada
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "NOT_CONFIGURED" }));
  }
}
