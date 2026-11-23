import { buildServer } from "./factory.js";

const token = process.env.ROXANA_TOKEN;
const port = Number(process.env.PORT || 8787);

if (!token || token.length < 8) {
  console.error("Define ROXANA_TOKEN (mínimo 8 caracteres). Ejemplo: ROXANA_TOKEN=cambia-esto-123 npm start");
  process.exit(1);
}

// Los registros NO incluyen mensajes ni tokens, solo eventos y longitudes.
const { server } = buildServer(process.env, (e) => console.log(JSON.stringify({ t: new Date().toISOString(), ...e })));
server.listen(port, () => console.log(`ROXANA XD en http://localhost:${port} (proveedor: ${process.env.GEMINI_API_KEY ? "gemini" : "SIMULADO"})`));
