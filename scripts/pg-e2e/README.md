# Validacion en entorno aislado (PostgreSQL local + simulador de PostgREST)

Prueba el recorrido completo con el codigo JS real (handler, cola, almacen) contra las funciones SQL reales de `sql/vella_queue.sql`, sin datos reales, sin Supabase y sin red.

```
# 1) base de prueba vacia con el esquema y un secreto de prueba
psql <base> -f sql/vella_queue.sql
psql <base> -c "insert into vella_private.secret (id,hash) values (1, sha256(convert_to('secreto-cola-e2e-ficticio','UTF8')))"
# 2) simulador de PostgREST (rol anon) + emulacion de pg_cron (purge_now cada 1 s)
python3 scripts/pg-e2e/shim.py 55433 clave-publicable-e2e "host=... port=... user=... dbname=<base>"
# 3) recorrido en tiempo real (~60 s)
node scripts/pg-e2e/run.mjs 55433 clave-publicable-e2e "psql -h ... -p ... -U ... -d <base>"
```

Limites: **pg_cron real no se probo** (la emulacion llama a `purge_now()` cada segundo); el simulador no es PostgREST real; se necesita `psycopg2`. No corre en CI.
