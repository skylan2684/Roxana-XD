# H0 — Auditoría de viabilidad

Orden: SOL-IRIS-ROXANA-XD-PUENTE-20261123-01 · Responsable: Iris (Claude) · Fecha: 23-11-2026
Alcance: solo lectura del repositorio (README, PLAN, DECISIONES, IDENTIDAD) y de la orden. No se tocó Roxana-Android, la macro Roxy antigua, Bot Central, AGORAI, LECO ni otros repositorios.

## 1. Arquitectura recomendada

**PWA primero, APK después** (coincide con docs/DECISIONES.md; la confirmación final sigue siendo de Pinol).

- **App**: web instalable (PWA), servida por un servidor propio. Sin compilación ni firma → se puede probar hoy en el Samsung.
- **Servidor del puente**: autentica con token, limita peticiones, evita duplicados y habla con el proveedor de IA. El secreto del proveedor vive **solo** aquí.
- **Proveedor**: H1 = simulado (mock). H2 = una capa gratuita comprobada.
- **APK nativa** (fase posterior) solo para lo que una PWA no puede hacer (ver matriz).

## 2. Matriz REAL / PROTOTIPO / IMPOSIBLE

| Función | Estado | Notas |
|---|---|---|
| Chat de texto app → servidor → respuesta | **REAL** (H1, con proveedor simulado) | Probado con pruebas automáticas; falta prueba en el Samsung |
| IA real con capa gratuita | **PROTOTIPO** (H2) | Cuotas y condiciones cambian: se verifican el día de H2, no se asumen |
| Privacidad de charlas | **REAL con condición** | Gemini gratuito puede usar datos para mejorar modelos → charlas privadas solo con Qwen local u OpenAI (reserva), según DECISIONES.md |
| Consulta a Drive (solo carpeta de Roxy) | **PROTOTIPO** (H3) | Alcance mínimo `drive.file`; consentimiento por documento |
| Lectura de GitHub | **PROTOTIPO** (H3) | Solo repos aprobados, token de solo lectura en el servidor |
| Buzón Privado (leer/escribir) | **PROTOTIPO** (H3) | Vía API de Google Docs desde el servidor; documento enorme (~3,8 M de caracteres): leer por partes y escribir solo al final |
| Un comando MacroDroid inocuo | **PROTOTIPO** (H3) | Desde la PWA no hay acceso directo a MacroDroid: hace falta APK, o que MacroDroid sondee/reciba un aviso del servidor. A decidir en H3 |
| Control universal del teléfono | **IMPOSIBLE** | Android no lo permite; MacroDroid solo ejecuta acciones concretas |
| Lectura de notificaciones de otras apps | **IMPOSIBLE en PWA** · **PROTOTIPO en APK** (H4) | Requiere `NotificationListenerService` y permiso del usuario; solo lo que Android expone |
| Voz (reconocer y hablar) | **PROTOTIPO** (H4/Fase 8) | En PWA depende del navegador; escucha continua con app cerrada **no** es viable |
| Escucha en segundo plano con app cerrada | **IMPOSIBLE** | No se promete ni se abre micrófono oculto |
| Roxy escribe por iniciativa propia en ESTE chat de ChatGPT | **FUERA DE ALCANCE** | Exclusión expresa de Pinol |
| Sol trabajando sin que se la active | **FUERA DE ALCANCE** | Exclusión expresa de Pinol |
| Control del Samsung desde este chat | **IMPOSIBLE hoy** | Solo mediante una herramienta externa autorizada |

## 3. Permisos (inventario)

- **PWA (H1)**: ninguno especial. Guarda localmente el token y los mensajes (localStorage); hay botón para borrar.
- **H3**: OAuth de Drive con `drive.file`; token de GitHub de solo lectura; cuenta de servicio o OAuth para Docs (Buzón) — a definir.
- **H4 (APK)**: acceso a notificaciones (permiso especial del sistema), micrófono (solo con acción del usuario), ignorar optimización de batería (opcional).

## 4. Cuotas y bloqueos conocidos

- Capas gratuitas: límites y condiciones **no verificados hoy**; se miden en H2 con registro de consumo.
- Hosting gratuito: puede dormir el servidor en frío o limitar tiempo de ejecución → el cliente ya tiene tiempo de espera y reintentos.
- Sin teléfono de pruebas conectado a esta sesión: toda prueba física la hace Pinol; hasta entonces nada se marca como probado en dispositivo.
- Buzón: el documento es muy grande; cada lectura completa es costosa y se trunca.

## 5. Riesgos de privacidad

1. Token en el teléfono (localStorage): si roban el teléfono desbloqueado se puede usar → token revocable y rotable en el servidor; botón «Olvidar token».
2. Mensajes guardados localmente: botón de borrado; el servidor **no** guarda contenido (registros solo con evento y longitud; hay prueba automática).
3. Datos privados hacia modelos externos: prohibido sin consentimiento específico (DECISIONES.md).
4. Claves: jamás en app, repo, Buzón, HTML ni logs.
5. Notificaciones/WhatsApp (H4): contienen datos de terceros → solo apps autorizadas, filtros, interruptor de apagado.

## 6. Pendientes de decisión de Pinol

- Confirmar **PWA primero**.
- Dónde alojar el servidor del puente (Vercel o GitHub Pages para la parte estática + función serverless). Con Pages solo no hay servidor: haría falta una función aparte.
- Tope de gasto si se usa la reserva de OpenAI en H2.
