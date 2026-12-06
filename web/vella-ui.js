// Pantalla de prueba "Preguntar a Vella". Por defecto usa el servidor SIMULADO (datos ficticios).
// No guarda nada en el telefono (ni token ni conversacion): todo vive en memoria mientras la pagina esta abierta.
import { createVellaClient } from "./vella-client.js";
import { createSimulatedFetch, ESCENARIOS } from "./vella-sim.js";

const $ = (s) => document.querySelector(s);
const app = $(".app");
const ERRORES = {
  NO_TOKEN: "Falta el token de este dispositivo.",
  DISABLED: "El puente con Vella está apagado.",
  STORE_UNAVAILABLE: "La cola no está disponible. No se envió nada.",
  RATE_LIMIT: "Demasiadas preguntas seguidas. Espera un momento.",
  TOO_MANY_OPEN: "Ya hay preguntas esperando respuesta. Espera a que Vella conteste.",
  BAD_REQUEST: "La pregunta no es válida (vacía o muy larga).",
  AUTH: "El servidor no aceptó el token.",
  FORBIDDEN: "Este token no puede preguntar.",
  NETWORK: "Sin conexión con el servidor.",
  TIMEOUT: "Vella no respondió a tiempo. Puedes volver a intentarlo.",
  EXPIRED: "La pregunta venció sin respuesta.",
  GONE: "El servidor ya no conoce esa pregunta.",
  ABORTED: "Detenido.",
};
const msgs = [];
let busy = false, ctl = null;

for (const [k, v] of Object.entries(ESCENARIOS)) { const o = document.createElement("option"); o.value = k; o.textContent = v; $("#scenario").append(o); }

function setState(state, line) { app.dataset.state = state; $("#statusLine").textContent = line; }
function notice(text, ok = false) { const n = $("#notice"); n.hidden = !text; n.textContent = text || ""; n.className = "notice" + (ok ? " ok" : ""); }
function render() {
  const box = $("#messages");
  box.replaceChildren();
  if (!msgs.length) {
    const e = document.createElement("div"); e.className = "empty";
    const b = document.createElement("b"); b.textContent = "Prueba del puente con Vella";
    e.append(b, "Escribe una pregunta ficticia. En modo simulado nada sale de este teléfono.");
    box.append(e);
  }
  for (const m of msgs) {
    const d = document.createElement("div");
    d.className = `msg ${m.role === "me" ? "me" : "her"}${m.failed ? " failed" : ""}`;
    d.append(document.createTextNode(m.text));
    const meta = document.createElement("div"); meta.className = "meta";
    if (m.sim && m.role === "her") { const t = document.createElement("span"); t.className = "tag-mock"; t.textContent = "SIMULADO"; meta.append(t); }
    meta.append(m.at);
    d.append(meta); box.append(d);
  }
  box.scrollTop = box.scrollHeight;
}
const hora = () => new Date().toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit", hour12: false });

function makeClient() {
  const sim = $("#mode").value === "sim";
  return sim
    ? createVellaClient({ baseUrl: "http://sim", token: "sim", fetchImpl: createSimulatedFetch({ scenario: () => $("#scenario").value }), pollMs: 700, timeoutMs: 8000 })
    : createVellaClient({ baseUrl: $("#baseUrl").value.trim().replace(/\/+$/, ""), token: $("#token").value.trim() });
}
$("#mode").addEventListener("change", () => {
  const sim = $("#mode").value === "sim";
  $("#scenarioRow").hidden = !sim; $("#realRow").hidden = sim;
  $("#modeChip").textContent = sim ? "SIMULADO" : "PUENTE REAL";
  $("#modeChip").className = "chip " + (sim ? "chip-mock" : "chip-todo");
  setState("idle", sim ? "Datos ficticios" : "Puente real · sin probar");
  notice("");
});

function setBusy(on) { busy = on; $("#typing").hidden = !on; $("#stopBtn").hidden = !on; $("#sendBtn").hidden = on; }

$("#composer").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const text = $("#input").value.trim();
  if (!text || busy) return;
  $("#input").value = "";
  const sim = $("#mode").value === "sim";
  msgs.push({ role: "me", text, at: hora() }); render(); notice("");
  setBusy(true); setState("sending", "Esperando a Vella…");
  ctl = new AbortController();
  const r = await makeClient().ask(text, { signal: ctl.signal });
  setBusy(false);
  if (r.ok) { msgs.push({ role: "her", text: r.answer, at: hora(), sim }); setState("ok", sim ? "Respuesta simulada recibida" : "Respuesta de Vella recibida"); }
  else { msgs[msgs.length - 1].failed = true; setState(r.error === "ABORTED" ? "idle" : "error", ERRORES[r.error] || "No se pudo enviar."); notice(ERRORES[r.error] || "No se pudo enviar.", false); }
  render();
});
$("#input").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#composer").requestSubmit(); } });
$("#stopBtn").addEventListener("click", () => ctl?.abort());
$("#scenarioRow").hidden = false; render();
