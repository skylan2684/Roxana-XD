# Puente Roxy ⇄ Vella (cola privada) — H2

Estado: **IMPLEMENTADO y probado con pruebas automaticas (21).** **NO probado en el Samsung ni en la Aiwa.** **NO desplegado, NO encendido.** Costo: US$0.

Orden: ROXY-VELLA-IRIS-20261206-02. Rama: `iris/roxy-vella-cola`. No toca `main`, la app instalada, la tienda, la firma ni el servidor actual (`/api/chat` queda igual).

## Como funciona

1. Roxy (telefono/radio) envia la pregunta a `POST /api/vella/ask` con su credencial de dispositivo y una clave de idempotencia.
2. El servidor guarda la pregunta en la cola (almacen persistente) con caducidad y despierta a Vella con un comentario de GitHub que contiene **solo un ID opaco** (`vella-wake:<id>`, 128 bits aleatorios). Nunca texto, audio ni conversacion.
3. Vella lee su cola (`GET /api/vella/pending`, solo IDs), toma la pregunta (`GET /api/vella/question?id=`) y responde (`POST /api/vella/answer`) con **su** credencial.
4. Roxy consulta `GET /api/vella/result?id=` hasta recibir la respuesta. Despues el texto se purga.

Si el aviso a GitHub falla, la pregunta no se pierde: Vella la ve igual en `/pending`.

## Garantias (todas con prueba automatica)

| Requisito de la orden | Como se cumple |
|---|---|
| Cola persistente aislada | Interfaz de almacen; Supabase (`sql/vella_queue.sql`, RLS sin politicas, solo clave de servicio). En memoria solo para pruebas. |
| Caducidad | `expires_at` (10 min por defecto). Caducada: Vella no puede leer ni responder (410) y el texto se borra al purgar. |
| Sin duplicados | Unicidad (dispositivo, clave): mismo envio = misma pregunta, un solo aviso, tambien en envios simultaneos. Una respuesta no se pisa (identica = OK; distinta = 409). |
| GitHub solo ve un ID opaco | Prueba: el cuerpo del aviso es exactamente `vella-wake:<id>`. |
| Credenciales independientes y revocables por dispositivo | Solo hashes SHA-256 en variables de entorno, uno por dispositivo (`VELLA_DEVICE_HASHES`) y otro para Vella (`VELLA_AGENT_HASH`). Quitar un hash revoca ese dispositivo. Roles separados: telefono distinto de Vella (403). |
| Sin claves de OpenAI ni de administracion en el APK | El APK solo lleva la credencial de su dispositivo. La clave de servicio de Supabase y la del aviso viven en el servidor. |
| Apagado por defecto | Sin `VELLA_BRIDGE_ENABLED=1`, todo responde 503 DISABLED. |
| Sin otra API ni cargos | Cero llamadas a modelos. Solo Supabase (plan gratuito) y GitHub. No se usa ni se imita GPT-5. |
| Registros sin contenido | Prueba: ni preguntas, ni respuestas, ni credenciales, ni IDs en los registros. |

Ademas: limite de ritmo y de preguntas abiertas por dispositivo, freno a la fuerza bruta (429), un dispositivo no ve resultados de otro (404).

## Variables de entorno (en Vercel, tipo sensible)

`VELLA_BRIDGE_ENABLED` (`1` para encender), `VELLA_DEVICE_HASHES` (JSON `{"samsung":"<sha256>","aiwa":"<sha256>"}`), `VELLA_AGENT_HASH`, `VELLA_WAKE_TOKEN` (token de GitHub de alcance minimo, solo para comentar), `VELLA_SUPABASE_URL`, `VELLA_SUPABASE_SERVICE_KEY`.

## Validacion pendiente (nada de esto esta hecho)

1. Pinol/Sol: decidir proyecto Supabase (plan gratuito) y aplicar `sql/vella_queue.sql`; generar credenciales y cargar **solo hashes**.
2. Prueba real del almacen Supabase (hoy solo hay prueba de forma de las peticiones, no contra un proyecto real).
3. Integrar `web/vella-client.js` en la pantalla de Roxy y compilar APK de prueba (la pantalla **no** esta hecha).
4. Samsung con texto ficticio, luego voz Zephyr (si consume saldo: queda pendiente y se reporta), luego Aiwa estacionada.

## Limites

- Probado en una sola maquina con servidor y almacen en memoria.
- La caducidad se aplica al leer y al purgar; en Supabase la purga corre al preguntar (no hay tarea programada).
- Vella debe consultar `/pending` o reaccionar al aviso; Iris no puede verificar su recepcion.
