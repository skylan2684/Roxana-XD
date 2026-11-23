// Cliente del puente: autenticación, tiempo de espera, reintentos con la MISMA clave de idempotencia.
// Sin dependencias; funciona en el navegador y en Node (para las pruebas).

export class BridgeError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code; // NO_TOKEN | AUTH | BAD_REQUEST | RATE_LIMIT | QUOTA | TIMEOUT | OFFLINE | SERVER | ABORTED
  }
}

const defaultKey = () => {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, "");
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
};

export function createBridgeClient({
  baseUrl = "",
  getToken,
  fetchImpl = (...a) => globalThis.fetch(...a),
  timeoutMs = 22000,
  maxAttempts = 3,
  backoffMs = 500,
  maxRetryAfterMs = 15000,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  newKey = defaultKey,
  onStatus = () => {},
} = {}) {
  let stopped = null; // AbortController de la operación en curso

  function stop() {
    if (stopped) stopped.abort();
  }

  async function attemptOnce(message, key, token, outer) {
    const ctl = new AbortController();
    const onOuter = () => ctl.abort();
    outer.addEventListener("abort", onOuter);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctl.abort();
    }, timeoutMs);
    try {
      const res = await fetchImpl(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message, idempotency_key: key }),
        signal: ctl.signal,
      });
      let body = null;
      try {
        body = await res.json();
      } catch {}
      return { status: res.status, body, retryAfter: Number(res.headers?.get?.("Retry-After")) || 0 };
    } catch (e) {
      if (outer.aborted) throw new BridgeError("ABORTED", "Detenido por el usuario");
      if (timedOut) throw new BridgeError("TIMEOUT", "El servidor tardó demasiado");
      throw new BridgeError("OFFLINE", "Sin conexión con el servidor");
    } finally {
      clearTimeout(timer);
      outer.removeEventListener("abort", onOuter);
    }
  }

  async function send(message, { key = newKey() } = {}) {
    const token = getToken?.();
    if (!token) throw new BridgeError("NO_TOKEN", "Falta el token del puente");
    stopped = new AbortController();
    const outer = stopped.signal;
    let last;
    try {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        onStatus({ state: attempt === 1 ? "sending" : "retrying", attempt, key });
        let r;
        try {
          r = await attemptOnce(message, key, token, outer);
        } catch (e) {
          if (e.code === "ABORTED") throw e;
          last = e; // OFFLINE o TIMEOUT: reintentable
          if (attempt < maxAttempts) {
            await waitOrAbort(backoffMs * 2 ** (attempt - 1), outer);
            continue;
          }
          throw e;
        }
        if (r.status === 200 && typeof r.body?.reply === "string") {
          onStatus({ state: "ok", attempt, key });
          return { ...r.body, attempts: attempt, key };
        }
        if (r.status === 401) throw new BridgeError("AUTH", "Token incorrecto");
        if (r.status === 503 && r.body?.error === "PROVIDER_QUOTA") throw new BridgeError("QUOTA", "Se acabó el cupo gratuito");
        if (r.status === 400 || r.status === 413) throw new BridgeError("BAD_REQUEST", "Mensaje no válido");
        const retryable = r.status === 429 || r.status >= 500;
        last = new BridgeError(r.status === 429 ? "RATE_LIMIT" : r.status === 504 ? "TIMEOUT" : "SERVER", `HTTP ${r.status}`);
        if (!retryable || attempt === maxAttempts) throw last;
        const wait = r.status === 429 ? Math.min(r.retryAfter * 1000 || backoffMs, maxRetryAfterMs) : backoffMs * 2 ** (attempt - 1);
        await waitOrAbort(wait, outer);
      }
      throw last;
    } catch (e) {
      onStatus({ state: "error", code: e.code, key });
      throw e;
    } finally {
      stopped = null;
    }
  }

  function waitOrAbort(ms, outer) {
    return new Promise((resolve, reject) => {
      if (outer.aborted) return reject(new BridgeError("ABORTED", "Detenido por el usuario"));
      const onAbort = () => reject(new BridgeError("ABORTED", "Detenido por el usuario"));
      outer.addEventListener("abort", onAbort, { once: true });
      sleep(ms).then(() => {
        outer.removeEventListener("abort", onAbort);
        resolve();
      });
    });
  }

  async function health() {
    try {
      const res = await fetchImpl(`${baseUrl}/api/health`, { signal: AbortSignal.timeout?.(4000) });
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  }

  return { send, stop, health };
}
