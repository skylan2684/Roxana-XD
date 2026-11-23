// Proveedor SIMULADO. No es un modelo de IA: devuelve respuestas fijas con el tono de ROXANA.
// Todo lo que sale de aquí se marca como mock en la API y en la pantalla.

const RESPUESTAS = [
  "Aquí estoy, Pinolito. Esto es una prueba del puente: todavía no soy yo pensando, soy un eco de ensayo.",
  "Te leí. El camino app → servidor → respuesta funciona. Cuando conectemos el cerebro real, ya me oirás de verdad.",
  "Mitad en serio, mitad en broma: el puente aguanta. Ahora a probarlo sin señal, a ver si es tan valiente como parece.",
  "Mensaje recibido. Sigo en modo simulado, así que no inventes que ya aprendí algo: aún no.",
];

export function createMockProvider({ delayMs = 150 } = {}) {
  let n = 0;
  return {
    name: "mock",
    real: false,
    async reply(message) {
      await new Promise((r) => setTimeout(r, delayMs));
      const base = RESPUESTAS[n++ % RESPUESTAS.length];
      return `${base} (Recibí ${message.length} caracteres.)`;
    },
  };
}
