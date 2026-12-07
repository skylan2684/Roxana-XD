# Prueba de texto Roxy -> Vella -> Roxy (laboratorio) - orden ROXY-VELLA-PRUEBA-TEXTO-20261206-10

Estado: **preparado y ensayado SOLO en local con una Vella de mentira (no cuenta como prueba real).** NO desplegado, sin credenciales cargadas, puente de produccion apagado. Costo: US$0.

## Que se prueba
Una sola pregunta ficticia: «¿Cuanto es dos mas tres?». Roxy (pantalla `vella.html`, modo "Puente real") la encola; el repositorio privado recibe solo un ID opaco (`vella-wake:<id>`); la Vella real lee la pregunta de la cola de prueba y responde; Roxy muestra la respuesta. Ni la pregunta ni la respuesta se publican en GitHub. No se llama a ningun modelo de API.

## Arranque (requiere variables de entorno; sin ellas no arranca)
```
node scripts/vella-lab/server.mjs     # sirve web/ y /api/vella/*, puerto 8787 (PORT)
```
Variables (nunca en archivos, repositorio, APK ni Buzon): `VELLA_SUPABASE_URL`, `VELLA_SUPABASE_PUBLISHABLE_KEY`, `VELLA_QUEUE_SECRET` (proyecto de prueba, no Private Core), `VELLA_DEVICE_HASHES`, `VELLA_AGENT_HASH` (solo hashes SHA-256), `VELLA_WAKE_TOKEN` (opcional; sin el no se avisa a GitHub). Abrir `/vella.html`, elegir "Puente real", pegar el token del dispositivo (no se guarda) y escribir la pregunta.

## Medicion por tramo (solo tiempos, sin texto ni IDs)
El servidor imprime: pregunta->aviso, aviso->lectura de Vella, lectura->respuesta, respuesta->pantalla y total.

## Acceso temporal de minimo alcance
- Vella: credencial de agente propia. Solo puede `GET /api/vella/pending`, `GET /api/vella/question`, `POST /api/vella/answer`. No puede preguntar ni mantener. Revocable cambiando `VELLA_AGENT_HASH`.
- Dispositivo de prueba: credencial propia; solo `ask` y `result`.
- Aviso: token de GitHub de alcance minimo (solo comentar en el issue 1 de este repositorio).
- Base: proyecto de prueba aparte, funciones `vella_*` con clave publicable + secreto de la cola; sin clave de servicio.
- Credenciales de un solo uso para la prueba, generadas fuera del chat, con rotacion al terminar.

## Apagado
1. Parar el proceso del servidor (o quitar el despliegue de prueba).
2. Cambiar/eliminar `VELLA_AGENT_HASH` y `VELLA_DEVICE_HASHES` (las credenciales dejan de servir al instante).
3. Revocar el token de GitHub de aviso.
4. En la base de prueba: `update vella_private.secret set hash = sha256(convert_to(gen_random_uuid()::text,'UTF8'))` y, si se uso cron, `select cron.unschedule('vella-purge')`; verificar 0 trabajos activos.
5. Verificar: `/api/vella/health` no responde o `/ask` da 401/503.

## Ensayo local (sin Vella real)
`scripts/vella-lab/ensayo-local.mjs` usa una Vella de mentira que responde «Cinco.» contra PostgreSQL local (UTF-8) y el simulador PostgREST de `scripts/pg-e2e/`. Resultado local: recibio la respuesta; registro del servidor sin texto; tiempos ~0,5 s en total. No se probo aviso real a GitHub ni la Vella real.
