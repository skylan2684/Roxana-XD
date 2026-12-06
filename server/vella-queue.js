// Cola Roxy -> Vella (H2). Sin dependencias. Texto solo en el almacén; GitHub solo ve un ID opaco.
import crypto from "node:crypto";

export const LIMITS = { question: 1000, answer: 4000, key: 64 };
const KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;
const ID_RE = /^[A-Za-z0-9_-]{22,32}$/;

export const newId = () => crypto.randomBytes(16).toString("base64url"); // 128 bits, no adivinable

export class QueueError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}

// Almacén en memoria (pruebas y desarrollo). Un almacén real implementa la misma interfaz.
export function createMemoryStore() {
  const rows = new Map();
  return {
    name: "memory",
    persistent: false,
    async insert(rec) {
      for (const r of rows.values()) if (r.device === rec.device && r.key === rec.key) return { ok: false, existing: { ...r } };
      rows.set(rec.id, { ...rec, wake_count: 0, last_wake_at: 0 });
      return { ok: true };
    },
    // Reserva atomica del derecho a avisar: solo UN llamador gana por intervalo (deduplicacion de avisos).
    async markWake(id, now, gapMs, maxWakes) {
      const r = rows.get(id);
      if (!r || r.status !== "pending" || r.expires_at <= now || r.wake_count >= maxWakes) return null;
      if (r.last_wake_at !== 0 && now - r.last_wake_at < gapMs) return null;
      r.wake_count++; r.last_wake_at = now;
      return { ...r };
    },
    // Preguntas tomadas cuya reserva vencio sin respuesta vuelven a 'pending' (y se pueden avisar de nuevo).
    async recoverLeases(now) {
      const ids = [];
      for (const r of rows.values()) if (r.status === "claimed" && r.claimed_until <= now && r.expires_at > now) { r.status = "pending"; r.claimed_until = 0; ids.push(r.id); }
      return ids;
    },
    async listDue(now, gapMs, maxWakes, limit) {
      return [...rows.values()].filter((r) => r.status === "pending" && r.expires_at > now && r.wake_count < maxWakes && (r.last_wake_at === 0 || now - r.last_wake_at >= gapMs))
        .sort((a, b) => a.created_at - b.created_at).slice(0, limit).map((r) => r.id);
    },
    async get(id) { const r = rows.get(id); return r ? { ...r } : null; },
    // compara y cambia: solo si el estado actual es uno de `from`
    async cas(id, from, patch) {
      const r = rows.get(id);
      if (!r || !from.includes(r.status)) return null;
      Object.assign(r, patch);
      return { ...r };
    },
    async listPending(now, limit) {
      return [...rows.values()].filter((r) => r.status === "pending" && r.expires_at > now).sort((a, b) => a.created_at - b.created_at).slice(0, limit).map((r) => r.id);
    },
    async countOpen(device, now) {
      return [...rows.values()].filter((r) => r.device === device && ["pending", "claimed"].includes(r.status) && r.expires_at > now).length;
    },
    // borra el texto de lo caducado y de lo ya entregado; deja solo el rastro mínimo
    async purge(now) {
      let n = 0;
      for (const r of rows.values()) {
        if (r.text === null && r.answer === null) continue;
        if (r.expires_at <= now || r.status === "delivered") { r.text = null; r.answer = null; if (r.status !== "delivered") r.status = "expired"; n++; }
      }
      return n;
    },
    _rows: rows,
  };
}

export function createVellaQueue({ store = createMemoryStore(), now = Date.now, ttlMs = 10 * 60_000, leaseMs = 60_000, maxOpenPerDevice = 3, idGen = newId, wakeGapMs = 15_000, maxWakes = 5, notifier = null, log = () => {} } = {}) {
  const view = (r) => ({ id: r.id, status: r.status, expires_at: r.expires_at });

  async function ask({ device, key, text }) {
    const t = typeof text === "string" ? text.trim() : "";
    if (!t || t.length > LIMITS.question || typeof key !== "string" || !KEY_RE.test(key)) throw new QueueError("BAD_REQUEST", 400);
    await store.purge(now());
    const rec = { id: idGen(), device, key, text: t, answer: null, status: "pending", created_at: now(), expires_at: now() + ttlMs, claimed_until: 0 };
    // idempotencia: misma (dispositivo, clave) = misma pregunta, nunca una segunda
    const ins = await store.insert(rec); // atómico: la unicidad la garantiza el almacén
    if (!ins.ok) return { ...view(ins.existing), duplicate: true };
    if (await store.countOpen(device, now()) > maxOpenPerDevice) {
      await store.cas(rec.id, ["pending"], { status: "expired", text: null });
      throw new QueueError("TOO_MANY_OPEN", 429);
    }
    return { ...view(rec), duplicate: false };
  }

  async function result({ device, id }) {
    if (!ID_RE.test(String(id))) throw new QueueError("BAD_REQUEST", 400);
    const r = await store.get(id);
    if (!r || r.device !== device) throw new QueueError("NOT_FOUND", 404); // no revela si existe para otro dispositivo
    if (r.expires_at <= now() && !["answered", "delivered"].includes(r.status)) return { id, status: "expired" };
    if (r.status === "answered" || r.status === "delivered") {
      await store.cas(id, ["answered"], { status: "delivered" }); // la respuesta se entrega; el texto se purga después
      return { id, status: "answered", answer: r.answer };
    }
    return { id, status: r.status === "claimed" ? "pending" : r.status, expires_at: r.expires_at };
  }

  async function listPending() { return store.listPending(now(), 20); }

  async function claim({ id }) {
    if (!ID_RE.test(String(id))) throw new QueueError("BAD_REQUEST", 400);
    const r = await store.get(id);
    if (!r || r.text === null) throw new QueueError("NOT_FOUND", 404);
    if (r.expires_at <= now()) throw new QueueError("EXPIRED", 410);
    if (r.status === "answered" || r.status === "delivered") throw new QueueError("ALREADY_ANSWERED", 409);
    if (r.status === "claimed" && r.claimed_until > now()) return { id, text: r.text, expires_at: r.expires_at }; // misma Vella reintenta: igual
    const up = await store.cas(id, ["pending", "claimed"], { status: "claimed", claimed_until: now() + leaseMs });
    if (!up) throw new QueueError("ALREADY_ANSWERED", 409);
    return { id, text: up.text, expires_at: up.expires_at };
  }

  async function answer({ id, text }) {
    const a = typeof text === "string" ? text.trim() : "";
    if (!ID_RE.test(String(id)) || !a || a.length > LIMITS.answer) throw new QueueError("BAD_REQUEST", 400);
    const r = await store.get(id);
    if (!r) throw new QueueError("NOT_FOUND", 404);
    if (r.status === "answered" || r.status === "delivered") {
      if (r.answer === a) return { id, status: "answered", duplicate: true }; // reintento idéntico
      throw new QueueError("ALREADY_ANSWERED", 409);                         // jamás pisa una respuesta
    }
    if (r.expires_at <= now()) throw new QueueError("EXPIRED", 410);
    const up = await store.cas(id, ["pending", "claimed"], { status: "answered", answer: a });
    if (!up) throw new QueueError("ALREADY_ANSWERED", 409);
    return { id, status: "answered", duplicate: false };
  }

  // Avisa a Vella UNA vez por intervalo. Reserva primero (atomico) y avisa despues: si el aviso falla,
  // la reserva ya cuenta y el siguiente intento ocurre pasado el intervalo, hasta maxWakes veces.
  async function wake(id) {
    if (!notifier) return false;
    const got = await store.markWake(id, now(), wakeGapMs, maxWakes);
    if (!got) return false; // otro llamador ya avisó en este intervalo, o ya no corresponde
    try { await notifier.wake(id); log({ ev: "vella_wake", n: got.wake_count }); return true; }
    catch { log({ ev: "wake_fail", n: got.wake_count }); return false; }
  }

  // Recuperacion sin intervencion manual: vuelve a poner en cola lo tomado y abandonado, y re-avisa lo pendiente.
  async function recover({ limit = 10 } = {}) {
    const t = now();
    const recovered = await store.recoverLeases(t);
    if (recovered.length) log({ ev: "vella_lease_recovered", n: recovered.length });
    const due = await store.listDue(t, wakeGapMs, maxWakes, limit);
    let woken = 0;
    for (const id of due) if (await wake(id)) woken++;
    return { recovered: recovered.length, due: due.length, woken };
  }

  return { ask, result, listPending, claim, answer, wake, recover, purge: () => store.purge(now()), store };
}
