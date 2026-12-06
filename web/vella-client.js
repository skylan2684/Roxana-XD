// Cliente de Roxy para preguntar a Vella. Misma clave de idempotencia en cada reintento.
// Credencial por dispositivo (no la de administración). El puente puede estar apagado: lo informa.
export function createVellaClient({ baseUrl, token, fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), pollMs = 2000, timeoutMs = 120_000, now = Date.now, randomKey = () => crypto.randomUUID().replace(/-/g, "") } = {}) {
  const headers = () => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
  async function req(path, init) {
    const r = await fetchImpl(baseUrl + path, { ...init, headers: headers() });
    let data = {};
    try { data = await r.json(); } catch { /* sin cuerpo */ }
    return { status: r.status, data };
  }
  async function ask(text, { signal } = {}) {
    if (!token) return { ok: false, error: "NO_TOKEN" };
    const key = randomKey();
    let id, last;
    for (let i = 0; i < 3 && !id; i++) { // reintenta el envío con la MISMA clave: no duplica la pregunta
      try {
        const r = await req("/api/vella/ask", { method: "POST", body: JSON.stringify({ text, idempotency_key: key }) });
        if (r.status === 202) id = r.data.id;
        else if (r.status === 503 && r.data.error === "DISABLED") return { ok: false, error: "DISABLED" };
        else if ([400, 401, 403, 429].includes(r.status)) return { ok: false, error: r.data.error || "HTTP_" + r.status };
        else last = r.data.error; // 503 de la cola: se reintenta con la misma clave y se informa el motivo
      } catch { /* red caída: reintenta */ }
      if (!id) await sleep(500 * (i + 1));
    }
    if (!id) return { ok: false, error: last || "NETWORK" };
    const t0 = now();
    while (now() - t0 < timeoutMs) {
      if (signal?.aborted) return { ok: false, error: "ABORTED", id };
      try {
        const r = await req(`/api/vella/result?id=${encodeURIComponent(id)}`, { method: "GET" });
        if (r.status === 200 && r.data.status === "answered") return { ok: true, id, answer: r.data.answer };
        if (r.status === 200 && r.data.status === "expired") return { ok: false, error: "EXPIRED", id };
        if (r.status === 404 || r.status === 401) return { ok: false, error: "GONE", id };
      } catch { /* sigue esperando */ }
      await sleep(pollMs);
    }
    return { ok: false, error: "TIMEOUT", id };
  }
  return { ask };
}
