// Servidor SIMULADO de Vella para la pantalla de prueba. Datos ficticios; no habla con ningun servidor real.
// Escenarios: ok | lenta | apagado | sin_almacen | vence
export const ESCENARIOS = {
  ok: "Vella responde (simulado)",
  lenta: "Vella no responde (tiempo agotado)",
  apagado: "Puente apagado",
  sin_almacen: "Cola sin persistencia (503)",
  vence: "La pregunta vence antes de la respuesta",
};
export function createSimulatedFetch({ scenario = () => "ok", answerAfterPolls = 2 } = {}) {
  const rows = new Map(); // key -> { id, polls }
  const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
  return async function simFetch(url, init = {}) {
    const path = new URL(url, "http://sim").pathname;
    const sc = scenario();
    if (sc === "apagado") return json(503, { error: "DISABLED" });
    if (sc === "sin_almacen") return json(503, { error: "STORE_UNAVAILABLE" });
    if (path.endsWith("/api/vella/ask")) {
      const { idempotency_key: key } = JSON.parse(init.body);
      let r = rows.get(key);
      if (!r) { r = { id: "SIM" + String(rows.size + 1).padStart(19, "0"), polls: 0 }; rows.set(key, r); }
      return json(202, { id: r.id, status: "pending", duplicate: false });
    }
    if (path.endsWith("/api/vella/result")) {
      const id = new URL(url, "http://sim").searchParams.get("id");
      const r = [...rows.values()].find((x) => x.id === id);
      if (!r) return json(404, { error: "NOT_FOUND" });
      r.polls++;
      if (sc === "vence" && r.polls >= answerAfterPolls) return json(200, { id, status: "expired" });
      if (sc === "ok" && r.polls >= answerAfterPolls) return json(200, { id, status: "answered", answer: "Respuesta de prueba de Vella. SIMULADA: no viene de Vella real." });
      return json(200, { id, status: "pending" });
    }
    return json(404, { error: "NOT_FOUND" });
  };
}
