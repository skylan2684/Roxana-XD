// Arma el servidor según las variables de entorno. Sin GEMINI_API_KEY usa el proveedor simulado.
import { createBridgeServer } from "./server.js";
import { createMockProvider } from "./mock-provider.js";
import { createGeminiProvider } from "./gemini-provider.js";

export function buildServer(env = process.env, log = () => {}) {
  const key = env.GEMINI_API_KEY;
  const provider = key
    ? createGeminiProvider({ apiKey: key, model: env.GEMINI_MODEL || undefined, dailyCap: Number(env.DAILY_CAP) || undefined })
    : createMockProvider();
  return createBridgeServer({ token: env.ROXANA_TOKEN, provider, providerTimeoutMs: key ? 20_000 : 5000, log });
}
