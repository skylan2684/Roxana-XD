import { buildServer } from "../server/factory.js";

let srv;
export default function handler(req, res) {
  try {
    srv ||= buildServer(process.env, (e) => console.log(JSON.stringify(e))).server;
  } catch {
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify({ error: "NOT_CONFIGURED" }));
  }
  srv.emit("request", req, res);
}
