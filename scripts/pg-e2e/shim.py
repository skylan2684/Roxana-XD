"""Simulador minimo de PostgREST SOLO para pruebas locales: POST /rest/v1/rpc/<funcion> -> funcion SQL real,
ejecutada con el rol `anon` (como hace PostgREST con la clave publicable). Tambien emula pg_cron llamando a
vella_private.purge_now() cada segundo (pg_cron real NO esta disponible en esta base; ver README).
Uso: python3 shim.py <puerto> <apikey> <dsn>"""
import sys, json, threading, time, http.server
import psycopg2, psycopg2.extras

port, apikey, dsn = int(sys.argv[1]), sys.argv[2], sys.argv[3]
lock = threading.Lock()

def conn():
    c = psycopg2.connect(dsn); c.autocommit = True; return c

main = conn()

def call_rpc(fn, args):
    with lock, main.cursor() as cur:
        cur.execute("set role anon")
        try:
            names = list(args.keys())
            vals = [psycopg2.extras.Json(v) if isinstance(v, dict) else v for v in args.values()]
            sql = f"select public.{fn}(" + ", ".join(f"{n} := %s" for n in names) + ")"
            cur.execute(sql, vals)
            return cur.fetchone()[0]
        finally:
            cur.execute("reset role")

def cron_emulation():
    c = conn()
    while True:
        time.sleep(1)
        try:
            with c.cursor() as cur: cur.execute("select vella_private.purge_now()")
        except Exception: pass
threading.Thread(target=cron_emulation, daemon=True).start()

class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _send(self, code, body):
        b = json.dumps(body).encode(); self.send_response(code)
        self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_POST(self):
        if self.headers.get("apikey") != apikey: return self._send(401, {"message": "Invalid API key"})
        if not self.path.startswith("/rest/v1/rpc/vella_"): return self._send(404, {"message": "not found"})  # solo funciones vella_*
        fn = self.path.rsplit("/", 1)[1]
        args = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))) or "{}")
        try: self._send(200, call_rpc(fn, args))
        except psycopg2.Error as e: self._send(400, {"code": e.pgcode, "message": (e.pgerror or str(e)).strip()})

http.server.ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
