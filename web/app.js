import { createBridgeClient } from "./bridge-client.js";

const $ = (s) => document.querySelector(s);
const app = $(".app");

// ── Almacenamiento local (solo en este teléfono) ──
const store = {
  get(k, d = "") { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

// En la APK la página se sirve desde el propio teléfono: el servidor es otro sitio.
const IN_APK = location.hostname === "appassets.androidplatform.net";
const DEFAULT_BASE = "https://roxana-xd.vercel.app"; // dirección pública (no es un secreto)
function currentBase() {
  return (store.get("rxd.base", "") || (IN_APK ? DEFAULT_BASE : "")).replace(/\/+$/, "");
}

const ERRORES = {
  NO_TOKEN: "Falta el token del puente.",
  AUTH: "El servidor no aceptó el token.",
  BAD_REQUEST: "El mensaje no es válido (vacío o muy largo).",
  RATE_LIMIT: "Demasiados mensajes seguidos. Espera un momento.",
  QUOTA: "Se acabó el cupo gratuito de la IA por ahora. Prueba más tarde.",
  TIMEOUT: "El servidor tardó demasiado en responder.",
  OFFLINE: "Sin conexión con el servidor.",
  SERVER: "El servidor tuvo un problema.",
  ABORTED: "Detenido.",
};

let messages = [];
try { messages = JSON.parse(store.get("rxd.msgs", "[]")); } catch {}
messages = messages.filter((m) => m && typeof m.text === "string").slice(-60).map((m) => (m.status === "sending" ? { ...m, status: "failed", error: "Se interrumpió antes de terminar." } : m));
const stats = { sent: 0, ok: 0, err: 0 };
let busy = false;

const client = createBridgeClient({
  baseUrl: currentBase(),
  getToken: () => store.get("rxd.token", ""),
  onStatus: ({ state, attempt }) => {
    if (state === "sending") setState("sending", "Enviando…");
    if (state === "retrying") setState("retrying", `Reintentando (${attempt})…`);
  },
});
function rebuildClient() {
  // el cliente toma baseUrl al crearse; lo recreamos al guardar la configuración
  Object.assign(client, createBridgeClient({
    baseUrl: currentBase(),
    getToken: () => store.get("rxd.token", ""),
    onStatus: ({ state, attempt }) => {
      if (state === "sending") setState("sending", "Enviando…");
      if (state === "retrying") setState("retrying", `Reintentando (${attempt})…`);
    },
  }));
}

// ── Estado visual ──
function setState(state, line) {
  app.dataset.state = state;
  $("#statusLine").textContent = line;
}
function idleLine() {
  return needsSetup() ? "Sin configurar" : "Listo · respuestas simuladas";
}

function setChip(mock, provider) {
  const c = document.querySelector(".chip-mock");
  c.textContent = mock ? "PRUEBA · SIMULADO" : `${String(provider || "IA").toUpperCase()} · GRATIS`;
  c.title = mock ? "Las respuestas vienen de un proveedor simulado, no de un modelo real" : "IA real en capa gratuita: el proveedor puede usar estos mensajes para mejorar sus modelos";
}

// ── Registro local (sin contenido) ──
function log(text, err = false) {
  const li = document.createElement("li");
  li.textContent = `${new Date().toLocaleTimeString("es", { hour12: false })}  ${text}`;
  if (err) li.className = "err";
  const ol = $("#log");
  ol.prepend(li);
  while (ol.children.length > 30) ol.lastChild.remove();
}

function needsSetup() {
  return !store.get("rxd.token") || (IN_APK && !currentBase());
}

// ── Chat ──
function persist() { store.set("rxd.msgs", JSON.stringify(messages.slice(-60))); }

function render() {
  const box = $("#messages");
  box.replaceChildren();
  if (!messages.length) {
    const e = document.createElement("div");
    e.className = "empty";
    const b = document.createElement("b");
    b.textContent = "Hola, Pinolito";
    e.append(b, "Esto es una prueba del puente. Aún no soy un modelo real: lo que veas aquí es una respuesta simulada.");
    box.append(e);
  }
  for (const m of messages) {
    const d = document.createElement("div");
    d.className = `msg ${m.role === "me" ? "me" : "her"}${m.status === "failed" ? " failed" : ""}`;
    d.append(document.createTextNode(m.text));
    const meta = document.createElement("div");
    meta.className = "meta";
    const hora = new Date(m.at).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit", hour12: false });
    if (m.role === "her") {
      const t = document.createElement("span");
      t.className = "tag-mock";
      t.textContent = m.mock ? "SIMULADO" : String(m.provider || "IA").toUpperCase();
      meta.append(t);
      meta.append(hora);
    } else if (m.status === "failed") {
      meta.append(m.error || "No se pudo enviar");
      const r = document.createElement("button");
      r.type = "button";
      r.className = "retry";
      r.textContent = "Reintentar";
      r.addEventListener("click", () => deliver(m));
      meta.append(r);
    } else if (m.status === "sending") {
      meta.append("enviando…");
    } else {
      meta.append(hora);
    }
    d.append(meta);
    box.append(d);
  }
  box.scrollTop = box.scrollHeight;
  $("#setupBanner").hidden = !needsSetup();
}

function setBusy(on) {
  busy = on;
  $("#typing").hidden = !on;
  $("#stopBtn").hidden = !on;
  $("#sendBtn").hidden = on;
  if (on) $("#messages").scrollTop = $("#messages").scrollHeight;
}

async function deliver(msg) {
  if (busy) return;
  msg.status = "sending";
  msg.key ||= (crypto.randomUUID?.() || String(Math.random()).slice(2) + Date.now()).replace(/-/g, "");
  stats.sent++;
  persist(); render(); setBusy(true); refreshStats();
  log("enviando mensaje");
  try {
    const r = await client.send(msg.text, { key: msg.key });
    msg.status = "sent";
    messages.push({ role: "her", text: r.reply, at: Date.now(), mock: r.mock !== false, provider: r.provider });
    setChip(r.mock !== false, r.provider);
    stats.ok++;
    setState("ok", r.mock !== false ? "Conectado · respuestas simuladas" : `Conectado · IA real (${r.provider})`);
    log(`respuesta recibida${r.attempts > 1 ? ` tras ${r.attempts} intentos` : ""}${r.duplicate ? " (reenvío sin duplicar)" : ""}`);
  } catch (e) {
    msg.status = "failed";
    msg.error = ERRORES[e.code] || "No se pudo enviar.";
    if (e.code !== "ABORTED") stats.err++;
    setState(e.code === "ABORTED" ? "idle" : "error", msg.error);
    log(`error: ${e.code || "desconocido"}`, true);
  } finally {
    setBusy(false); persist(); render(); refreshStats();
  }
}

$("#composer").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const text = $("#input").value.trim();
  if (!text || busy) return;
  $("#input").value = "";
  autosize();
  const msg = { role: "me", text, at: Date.now(), status: "sending" };
  messages.push(msg);
  deliver(msg);
});
$("#input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#composer").requestSubmit(); }
});
function autosize() { const t = $("#input"); t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 130) + "px"; }
$("#input").addEventListener("input", autosize);
$("#stopBtn").addEventListener("click", () => client.stop());

// ── Navegación ──
function go(view) {
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${view}`));
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.go === view));
  if (view === "chat") { const b = $("#messages"); b.scrollTop = b.scrollHeight; }
}
document.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => go(b.dataset.go)));

// ── Puente (configuración) ──
function refreshStats() {
  $("#stSent").textContent = stats.sent; $("#stOk").textContent = stats.ok; $("#stErr").textContent = stats.err;
}
$("#baseUrl").value = store.get("rxd.base", "");
$("#baseUrl").placeholder = IN_APK ? DEFAULT_BASE : "(vacío = el mismo sitio de esta página)";
$("#token").value = store.get("rxd.token", "");

$("#saveBtn").addEventListener("click", () => {
  store.set("rxd.base", $("#baseUrl").value.trim());
  store.set("rxd.token", $("#token").value.trim());
  rebuildClient();
  $("#testResult").textContent = "Guardado en este teléfono.";
  setState("idle", idleLine());
  render();
});
$("#forgetBtn").addEventListener("click", () => {
  store.del("rxd.token");
  $("#token").value = "";
  $("#testResult").textContent = "Token borrado de este teléfono.";
  setState("idle", idleLine());
  render();
});
$("#testBtn").addEventListener("click", async () => {
  store.set("rxd.base", $("#baseUrl").value.trim());
  if ($("#token").value.trim()) store.set("rxd.token", $("#token").value.trim());
  rebuildClient();
  setState("idle", idleLine());
  render();
  $("#testResult").textContent = "Probando…";
  const h = await client.health();
  if (!h?.ok) { $("#testResult").textContent = "No hay respuesta del servidor."; log("prueba de conexión: sin respuesta", true); return; }
  setChip(h.mock, h.provider);
  $("#testResult").textContent = `Servidor activo · proveedor: ${h.provider}${h.mock ? " (SIMULADO, no es un modelo real)" : " (IA real, capa gratuita)"}.`;
  log("prueba de conexión: ok");
});
$("#clearBtn").addEventListener("click", () => {
  messages = []; persist(); render();
});

// ── Inicio ──
setState("idle", idleLine());
render();
refreshStats();
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
