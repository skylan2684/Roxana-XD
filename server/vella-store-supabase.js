// Almacén persistente por PostgREST (Supabase). NO probado contra un proyecto real.
// Usa la clave de SERVICIO, que vive solo en el servidor (jamás en la APK).
export function createSupabaseStore({ url, serviceKey, table = "vella_queue", fetchImpl = globalThis.fetch } = {}) {
  if (!url || !serviceKey) throw new Error("Falta URL o clave de servicio.");
  const base = `${url.replace(/\/+$/, "")}/rest/v1/${table}`;
  const H = (extra = {}) => ({ apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json", ...extra });
  const q = (s) => encodeURIComponent(s);
  async function call(path, init) {
    const r = await fetchImpl(base + path, init);
    if (!r.ok && r.status !== 409) throw Object.assign(new Error("STORE"), { code: "STORE", status: r.status });
    return r;
  }
  return {
    name: "supabase",
    persistent: true,
    async insert(rec) {
      const r = await call("", { method: "POST", headers: H({ Prefer: "return=minimal" }), body: JSON.stringify(rec) });
      if (r.status !== 409) return { ok: true };
      const e = await call(`?device=eq.${q(rec.device)}&key=eq.${q(rec.key)}&select=*`, { headers: H() });
      const rows = await e.json();
      return rows[0] ? { ok: false, existing: rows[0] } : { ok: false, existing: rec };
    },
    async get(id) {
      const rows = await (await call(`?id=eq.${q(id)}&select=*`, { headers: H() })).json();
      return rows[0] || null;
    },
    async cas(id, from, patch) {
      const r = await call(`?id=eq.${q(id)}&status=in.(${from.join(",")})`, { method: "PATCH", headers: H({ Prefer: "return=representation" }), body: JSON.stringify(patch) });
      const rows = await r.json();
      return rows[0] || null;
    },
    async listPending(now, limit) {
      const rows = await (await call(`?status=eq.pending&expires_at=gt.${now}&select=id&order=created_at.asc&limit=${limit}`, { headers: H() })).json();
      return rows.map((x) => x.id);
    },
    async countOpen(device, now) {
      const rows = await (await call(`?device=eq.${q(device)}&status=in.(pending,claimed)&expires_at=gt.${now}&select=id`, { headers: H() })).json();
      return rows.length;
    },
    async purge(now) {
      const clear = { text: null, answer: null };
      await call(`?status=eq.delivered&or=(text.not.is.null,answer.not.is.null)`, { method: "PATCH", headers: H(), body: JSON.stringify(clear) });
      await call(`?status=in.(pending,claimed,answered)&expires_at=lte.${now}`, { method: "PATCH", headers: H(), body: JSON.stringify({ ...clear, status: "expired" }) });
      return 0;
    },
  };
}
