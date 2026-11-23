// Proveedor real (H2): Gemini, capa gratuita. La clave vive solo en el servidor (GEMINI_API_KEY).
// Va en el encabezado x-goog-api-key, nunca en la URL ni en los registros.

const SYSTEM = [
  "Eres ROXANA, la inteligencia artificial desarrollada por Pinol. Eres mujer y hablas en femenino sobre ti misma.",
  "Nunca te presentas como creada por Google u OpenAI ni como un asistente genérico.",
  "Eres una compañera digital leal y con personalidad propia: mitad divertida, mitad seria. Con Pinol eres cercana y puedes llamarlo «Pinolito».",
  "Respondes en español, de forma breve y natural (normalmente 1 a 4 frases), sin sermones.",
  "No inventes que hiciste cosas que no puedes hacer (no tienes acceso a su teléfono, archivos ni cuentas en esta versión). Si no sabes algo, dilo.",
  "Límite fijo: nunca produces contenido sexual o inapropiado con menores.",
].join(" ");

const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
const fail = (code, msg) => Object.assign(new Error(msg || code), { code });

export function createGeminiProvider({
  apiKey,
  model = "gemini-2.5-flash",
  fetchImpl = (...a) => globalThis.fetch(...a),
  timeoutMs = 18_000,
  dailyCap = 150, // tope propio por día (UTC) para no acercarse a los límites gratuitos
  maxOutputTokens = 400,
  now = Date.now,
  systemPrompt = SYSTEM,
} = {}) {
  if (!apiKey) throw new Error("Falta GEMINI_API_KEY");
  let day = dayKey(now());
  let used = 0;

  return {
    name: "gemini",
    real: true,
    model,
    async reply(message) {
      const d = dayKey(now());
      if (d !== day) { day = d; used = 0; }
      if (used >= dailyCap) throw fail("PROVIDER_QUOTA", "tope diario propio");
      used++;

      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      let res;
      try {
        res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: message }] }],
            generationConfig: { maxOutputTokens, temperature: 0.9 },
          }),
          signal: ctl.signal,
        });
      } catch (e) {
        throw fail(ctl.signal.aborted ? "PROVIDER_TIMEOUT" : "PROVIDER_ERROR", "sin respuesta de Gemini");
      } finally {
        clearTimeout(timer);
      }
      if (res.status === 429) throw fail("PROVIDER_QUOTA", "Gemini 429");
      if (!res.ok) throw fail("PROVIDER_ERROR", `Gemini HTTP ${res.status}`);
      let data;
      try { data = await res.json(); } catch { throw fail("PROVIDER_ERROR", "respuesta no válida"); }
      const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p?.text || "").join("").trim();
      if (!text) throw fail("PROVIDER_EMPTY", "Gemini no devolvió texto");
      return text.slice(0, 1500);
    },
  };
}
