# H1 — Puente de texto con proveedor simulado (costo US$0)

Estado: **IMPLEMENTADO y PROBADO con pruebas automáticas.** **NO probado en el Samsung.** El proveedor es un **mock**: no es un modelo de IA.

## Qué hay

- `server/` — servidor Node sin dependencias: `POST /api/chat`, `GET /api/health`, y sirve la app.
- `web/` — app PWA (chat, Avisos, Proyectos, Puente) y `bridge-client.js` (cliente con tiempo de espera, reintentos y detener).
- `test/bridge.test.js` — 23 pruebas.

## Cómo probarlo (en una computadora o servidor con Node ≥ 20)

```
ROXANA_TOKEN=pon-un-token-largo npm start
# abrir http://localhost:8787 → pestaña Puente → pegar el token → Guardar → Chat
npm test
```

## Criterios verificables y resultado

| Criterio | Prueba |
|---|---|
| Sin token → 401, proveedor no se llama | ✔ automática |
| Token inválido → 401, proveedor no se llama | ✔ automática |
| Fuerza bruta de tokens → 429 + Retry-After | ✔ automática |
| Token válido → respuesta marcada `mock: true` | ✔ automática |
| Mensaje vacío / largo / clave inválida → 400 | ✔ automática |
| Límite de peticiones → 429 + Retry-After | ✔ automática |
| Reintento con la misma clave no duplica la llamada al proveedor | ✔ automática |
| Dos peticiones simultáneas con la misma clave → 1 llamada | ✔ automática |
| Proveedor lento → 504; el reintento funciona (el fallo no se guarda) | ✔ automática |
| Registros sin mensajes ni tokens | ✔ automática |
| Sin acceso a archivos fuera de `web/` | ✔ automática |
| Cliente: sin token no envía; 401 no se reintenta | ✔ automática |
| Cliente: reintenta con la misma clave tras fallo de red | ✔ automática |
| Cliente: tiempo de espera agotado → TIMEOUT | ✔ automática |
| Cliente: respeta Retry-After | ✔ automática |
| Cliente: detener cancela la petición y la espera | ✔ automática |
| Integración: texto → servidor → mock → respuesta | ✔ automática |
| Integración: se cae el servidor → error claro; vuelve → reconecta | ✔ automática |
| Integración: reenvío tras desconexión no duplica | ✔ automática |
| Pantalla en móvil (390×844) con chat, error y reintento | ✔ revisada en Chrome simulado, **no** en el Samsung |
| Prueba en el Samsung | ✘ **PENDIENTE** (la hace Pinol) |

## Parte visual

Tema nocturno propio (violeta/rosa/menta), orbe de ROXANA con anillo de estado (gris = reposo, violeta = enviando, ámbar = reintentando, menta = conectado, rojo = error), burbujas con la etiqueta **SIMULADO** en cada respuesta falsa, botón de detener, reintento en mensajes fallidos y pestaña Puente con estado honesto de cada función (IMPLEMENTADO / PROBADO / PENDIENTE / ACEPTADO). Avisos y Proyectos son pantallas vacías marcadas «NO IMPLEMENTADO».

Nota: la orden pedía mantener el diseño de Sol. No hay diseño previo en el repositorio; Pinol pidió expresamente a Iris la parte visual. Todo es reemplazable; el retrato definitivo de ROXANA queda por decidir.

## Límites

- Cliente y servidor se probaron en la misma máquina; no hay prueba con red móvil real.
- El token se guarda en el teléfono (localStorage). Hay «Olvidar token».
- El servidor guarda la caché de idempotencia en memoria: se pierde al reiniciar (aceptable en H1).
- Aún no hay despliegue; falta decidir el hosting (ver H0).
- Costo real: **US$0**.

## Alojamiento (23-11-2026)

- Servidor del puente desplegado en Vercel (plan gratuito): https://roxana-xd.vercel.app — proyecto `roxana-xd`, equipo de Pinol. El token vive solo en la variable de entorno `ROXANA_TOKEN` (tipo sensible); no está en el repositorio.
- Despliegue hecho subiendo archivos (Vercel aún no tiene permiso de GitHub sobre este repositorio privado). Para publicar cambios hay que volver a desplegar; para que se despliegue solo, Pinol debe dar acceso a Vercel a este repositorio.
- Verificado: `GET /api/health` responde 200 desde Vercel. El envío de mensajes (POST) en Vercel se prueba con la APK.
- Límite conocido: la protección contra duplicados y el límite de peticiones viven en memoria de cada instancia; en una función sin estado pueden reiniciarse. Aceptable para el mock.
- La APK trae esta dirección por defecto; el token se pega a mano en la pestaña Puente.

## H2 — IA real con capa gratuita (Gemini)

- `server/gemini-provider.js`: llama a Gemini con la clave solo en el servidor (variable `GEMINI_API_KEY`, encabezado `x-goog-api-key`, nunca en URL ni registros). Sin la variable, el servidor sigue con el proveedor simulado.
- Modelo configurable con `GEMINI_MODEL` (por defecto `gemini-2.5-flash`; los nombres y cuotas gratuitas cambian: verificar el día de la prueba).
- Tope propio por día (`DAILY_CAP`, 150 por defecto) para no acercarse a los límites gratuitos; cupo agotado → mensaje claro y sin reintentos.
- Una sola vuelta de conversación por ahora (no recuerda mensajes anteriores): la memoria llega en una fase posterior.
- Privacidad: en la capa gratuita el proveedor puede usar los mensajes para mejorar sus modelos. No enviar datos privados de terceros ni documentos. La app muestra «GEMINI · GRATIS» cuando la respuesta es real.
- 7 pruebas nuevas (clave en encabezado, errores 429/500/vacío, tiempo agotado, tope diario, fábrica, cupo, clave ausente de respuestas y registros). Estado: IMPLEMENTADO y probado con simulaciones; falta la prueba con la clave real.
