# Puente Roxy <-> Vella (cola privada) - H2

Estado: **IMPLEMENTADO y probado con pruebas automaticas (35), con el SQL en PostgreSQL 16 real y con un recorrido de extremo a extremo en entorno aislado.** **NO probado en el Samsung ni en la Aiwa.** **NO desplegado, NO encendido, NO conectado a ningun Supabase.** Costo: US$0.

Ordenes: ROXY-VELLA-IRIS-20261206-02, ROXY-VELLA-REVISION-20261206-03 y ROXY-VELLA-REVISION-20261206-05. Rama: `iris/roxy-vella-cola`. No toca `main`, la app instalada, la tienda, la firma ni `/api/chat`.

## Como funciona

1. Roxy envia la pregunta a `POST /api/vella/ask` con la credencial de su dispositivo y una clave de idempotencia.
2. El servidor la guarda en la cola persistente (con caducidad) y despierta a Vella con un comentario de GitHub que contiene **solo un ID opaco** (`vella-wake:<id>`, 128 bits aleatorios). Nunca texto, audio ni conversacion.
3. Vella lista su cola (`GET /api/vella/pending`, solo IDs), toma la pregunta (`GET /api/vella/question?id=`) y responde (`POST /api/vella/answer`) con **su** credencial.
4. Roxy consulta `GET /api/vella/result?id=` hasta recibir la respuesta. Despues el texto se borra.

## Cambios de la revision 03

| Pedido de Vella | Que se hizo | Como se comprueba |
|---|---|---|
| Acceso limitado a la cola, sin clave administrativa | La tabla vive en un esquema privado (`vella_private`) sin permisos para `anon`/`authenticated`. El puente usa la clave **publicable** + un **secreto propio de la cola** y solo puede ejecutar 9 funciones `vella_*` (SECURITY DEFINER). Nada de clave de servicio. El servidor guarda solo el secreto; la base guarda su hash. Rotar/revocar = cambiar el hash. | `sql/test_vella_queue.sql` (PostgreSQL 16.15 real): `anon` no puede leer, borrar ni ejecutar el purgado; secreto vacio, nulo o malo = FORBIDDEN; tras rotar el hash el secreto viejo deja de servir. Prueba JS: las peticiones solo van a `/rpc/vella_*`, con `apikey` publicable y sin `Authorization` de servicio. |
| Caducidad con borrado automatico aunque no lleguen mas preguntas | Funcion `vella_private.purge_now()` programada con **pg_cron cada minuto** (bloque en el SQL; si la extension no esta disponible avisa y hay que habilitarla en el panel). Ademas se purga al preguntar. Vacia el texto entregado o vencido y elimina filas vencidas hace mas de 24 h. | SQL real: `purge_now()` vacia una pregunta vencida sin pasar por ninguna pregunta nueva. **pg_cron en si NO se probo** (no existe en la base local): falta verificarlo en el proyecto. |
| Recuperacion tras senal fallida | Si el aviso a GitHub falla, la pregunta sigue en la cola y Vella la ve en `/pending`. | Prueba: aviso caido + reinicio completo del servidor (solo sobrevive el almacen) -> Vella lista, lee, responde y Roxy recibe. |
| Sin persistencia, el puente se niega | `requirePersistent` (activo por defecto): con una cola en memoria responde 503 `STORE_UNAVAILABLE` y no acepta ni avisa. Si el almacen cae, igual 503, sin aviso y sin guardar. La funcion de Vercel, si falta configuracion, responde 503 `NOT_CONFIGURED`. **Nunca cae a memoria.** | 3 pruebas (memoria no permitida; almacen caido y recuperado; Supabase con red caida / HTTP / secreto malo). |
| Pantalla de prueba con servidor simulado | `web/vella.html` (+ `vella-ui.js`, `vella-sim.js`, `vella.css`), pagina aparte: **no modifica** `index.html` ni `app.js`. Escenarios: respuesta, sin respuesta, puente apagado, cola sin persistencia, pregunta vencida. No guarda token ni conversacion. | Prueba JS de los 5 escenarios y recorrido en Chrome headless (390x844): respuesta simulada, aviso de cola caida, aviso de puente apagado, sin errores de JavaScript. |

## Cambios de la revision 05: el puente se recupera solo

Problema: si el aviso se perdia, o Vella tomaba la pregunta y se interrumpia, la pregunta quedaba guardada pero nadie volvia a avisar; solo se contestaba si Vella consultaba `/pending` a mano.

| Mecanismo | Detalle |
|---|---|
| Reintento automatico de avisos | Cada pregunta lleva `wake_count` y `last_wake_at`. Se avisa como mucho una vez cada 15 s y hasta 5 veces (configurable). Si falla, el siguiente intento ocurre solo. |
| Deduplicacion | La reserva del derecho a avisar es **atomica en la base** (`vella_mark_wake`): aunque 8 sondeos y 4 mantenimientos coincidan, sale exactamente un aviso por intervalo. El aviso sigue llevando solo el ID opaco. Vella toma la pregunta de forma idempotente y su respuesta no se pisa. |
| Recuperacion de preguntas en curso | Lo tomado cuya reserva (60 s) vence sin respuesta vuelve a `pending` y se re-avisa. Tambien lo hace la tarea programada de la base (`purge_now`), aun sin trafico. |
| Quien dispara el reintento | (a) Mientras Roxy espera, su propio sondeo de `/result` (como mucho cada 5 s). (b) `POST /api/vella/maintain` con una credencial propia que **solo** sirve para eso (`VELLA_MAINTENANCE_HASH`): para un cron externo cuando nadie sondea. |
| Tope | Pasados los 5 avisos deja de insistir; la pregunta vence a los 10 min y Roxy lo informa. |

Limite honesto: la base no puede avisar a GitHub por si sola (no hay `pg_net` ni funcion de servidor). Si nadie sondea ni llama a `/maintain`, no hay re-aviso; la pregunta vence y se borra. Un cron externo que llame a `/maintain` cada minuto cierra ese hueco (pendiente de autorizar; los cron gratuitos de Vercel son menos frecuentes).

Pruebas (todas sin intervencion manual): aviso inicial perdido; Vella toma y se interrumpe; interrupciones seguidas; deduplicacion con sondeos y mantenimientos simultaneos; tope de avisos; mantenimiento sin trafico de Roxy; permisos minimos de la credencial de mantenimiento; borrado de vencidos sin trafico. Verificado con mutaciones: sin la recuperacion fallan 3 pruebas; sin la deduplicacion fallan las de duplicados.

Entorno aislado (`scripts/pg-e2e/`): codigo JS real + funciones SQL reales en PostgreSQL 16.15 local, tiempo real, plazos cortos: recorrido normal, aviso perdido, Vella interrumpida, tope de avisos, **borrado de texto vencido sin ninguna peticion** y mantenimiento sin Roxy: todo OK. **pg_cron real NO se probo**: el aislado emula la tarea llamando a `purge_now()` cada segundo. Private Core ofrece pg_cron 1.6.4 sin instalar (segun Vella); falta verificarlo ahi cuando se autorice.

## Garantias de la revision 02 (siguen vigentes)

Caducidad de 10 min; sin duplicados (unicidad dispositivo+clave, un solo aviso, tambien en envios simultaneos); una respuesta no se pisa; credenciales por dispositivo y para Vella, solo hashes SHA-256, revocables; roles separados; apagado por defecto (`VELLA_BRIDGE_ENABLED=1`); limites de ritmo y de preguntas abiertas; registros sin texto ni credenciales ni IDs; sin ninguna otra API ni modelo.

## Variables de entorno (Vercel, tipo sensible) - NADA cargado

`VELLA_BRIDGE_ENABLED`, `VELLA_DEVICE_HASHES`, `VELLA_AGENT_HASH`, `VELLA_MAINTENANCE_HASH`, `VELLA_WAKE_TOKEN`, `VELLA_SUPABASE_URL`, `VELLA_SUPABASE_PUBLISHABLE_KEY`, `VELLA_QUEUE_SECRET`.

## Como comprobarlo

- JS: `npm test` (35 pruebas; no necesita red ni base).
- SQL (en una base de prueba vacia, PostgreSQL 16): `psql <base> -f sql/test_vella_queue.sql` -> imprime `SQL: TODAS LAS COMPROBACIONES PASARON` o falla.
- Pantalla: servir `web/` y abrir `/vella.html`.
- Aislado de extremo a extremo: ver `scripts/pg-e2e/README.md` (necesita PostgreSQL y psycopg2).

## Pendiente (nada de esto esta hecho)

1. Autorizacion de Vella/Direccion para aplicar `sql/vella_queue.sql` en **ROXANA Private Core** y cargar el hash del secreto (calculado fuera del chat). Iris no tiene acceso a ese proyecto en esta sesion.
2. Verificar pg_cron, el cron externo de `/maintain` y el almacen contra el proyecto real (hoy: SQL probado en PostgreSQL local; la capa PostgREST solo con pruebas de forma).
3. Cargar variables en Vercel, activar el puente y desplegar (autorizacion aparte).
4. Enlazar `vella.html` desde la app y compilar APK de prueba; probar en Samsung (texto ficticio), luego voz Zephyr (si consume saldo, queda pendiente) y Aiwa estacionada.

## Limites

- CI oficial de GitHub: no consultada desde esta sesion.
- La revision visual de `vella.html` fue funcional; no se vio con la hoja de estilos completa de la app (reutiliza sus clases).
- Probado en una sola maquina.
