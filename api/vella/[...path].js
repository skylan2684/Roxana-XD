// Función de Vercel para /api/vella/*. Apagada salvo VELLA_BRIDGE_ENABLED=1.
// Con puente encendido exige almacén persistente (Supabase): en memoria perdería preguntas entre instancias.
import { vellaFromEnv } from "../../server/vella-handler.js";
import { createVellaQueue } from "../../server/vella-queue.js";
import { createSupabaseStore } from "../../server/vella-store-supabase.js";

let handle;
export default async function handler(req, res) {
  try {
    if (!handle) {
      const e = process.env;
      const extra = e.VELLA_BRIDGE_ENABLED === "1" ? { queue: createVellaQueue({ store: createSupabaseStore({ url: e.VELLA_SUPABASE_URL, serviceKey: e.VELLA_SUPABASE_SERVICE_KEY }) }) } : {};
      handle = vellaFromEnv(e, { ...extra, log: (x) => console.log(JSON.stringify(x)) });
    }
    if (!(await handle(req, res))) { res.statusCode = 404; res.end("{}"); }
  } catch {
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "NOT_CONFIGURED" }));
  }
}
