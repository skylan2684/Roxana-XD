// Función de Vercel: reutiliza el mismo servidor del puente. El token vive solo en la variable ROXANA_TOKEN.
import { createBridgeServer } from "../server/server.js";

let srv;
export default function handler(req, res) {
  try {
    srv ||= createBridgeServer({
      token: process.env.ROXANA_TOKEN,
      log: (e) => console.log(JSON.stringify(e)), // sin mensajes ni tokens
    }).server;
  } catch {
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify({ error: "NOT_CONFIGURED" }));
  }
  srv.emit("request", req, res);
}
