// Almacen persistente de ACCESO LIMITADO (Supabase/PostgREST). NO probado contra un proyecto real
// (el SQL si se probo en PostgreSQL 16 real; ver sql/test_vella_queue.sql y scripts/pg-e2e/).
// Usa la clave PUBLICABLE (anon) + un secreto propio de la cola; solo puede llamar a las funciones vella_*.
// No usa la clave de servicio ni ninguna clave administrativa.
export function createSupabaseStore({ url, publishableKey, queueSecret, fetchImpl = globalThis.fetch, timeoutMs = 4000 } = {}) {
  if (!url || !publishableKey || !queueSecret) throw new Error("Falta URL, clave publicable o secreto de la cola.");
  const base = `${url.replace(/\/+$/, "")}/rest/v1/rpc/`;
  const headers = { apikey: publishableKey, "Content-Type": "application/json", ...(publishableKey.startsWith("eyJ") ? { Authorization: `Bearer ${publishableKey}` } : {}) };
  async function rpc(fn, args) {
    let r;
    try {
      r = await fetchImpl(base + fn, { method: "POST", headers, body: JSON.stringify({ p_secret: queueSecret, ...args }), signal: AbortSignal.timeout(timeoutMs) });
    } catch { throw Object.assign(new Error("STORE"), { code: "STORE" }); }
    if (!r.ok) throw Object.assign(new Error("STORE"), { code: "STORE", status: r.status }); // incluye secreto malo (28000)
    try { return await r.json(); } catch { throw Object.assign(new Error("STORE"), { code: "STORE" }); }
  }
  return {
    name: "supabase",
    persistent: true,
    insert: (rec) => rpc("vella_insert", { p_rec: rec }),
    get: (id) => rpc("vella_get", { p_id: id }),
    cas: (id, from, patch) => rpc("vella_cas", { p_id: id, p_from: from, p_patch: patch }),
    listPending: (now, limit) => rpc("vella_list_pending", { p_now: now, p_limit: limit }),
    countOpen: (device, now) => rpc("vella_count_open", { p_device: device, p_now: now }),
    purge: (now) => rpc("vella_purge", { p_now: now }),
    markWake: (id, now, gapMs, maxWakes) => rpc("vella_mark_wake", { p_id: id, p_now: now, p_gap: gapMs, p_max: maxWakes }),
    recoverLeases: (now) => rpc("vella_recover_leases", { p_now: now }),
    listDue: (now, gapMs, maxWakes, limit) => rpc("vella_list_due", { p_now: now, p_gap: gapMs, p_max: maxWakes, p_limit: limit }),
  };
}
