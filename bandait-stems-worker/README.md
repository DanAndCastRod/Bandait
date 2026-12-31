# bandait-stems: stems de las bandas en Cloudflare R2

Worker de Bandait que guarda y sirve los stems de cada canción de una banda, para que el hub
(estudio en casa) y el líder (PA) usen los mismos archivos. Producción:
`https://bandait-stems.oooglue.workers.dev` (bucket privado `bandait-stems`, sin dominio público).

Bandait no tiene backend: el Worker valida la sesión de Supabase de quien llama con **su propio
JWT** y la clave publicable (`SUPABASE_ANON_KEY`, pública), mediante la RPC
`bandait_band_role(p_band)` del SQL de bandas compartidas. No hay `service_role` en ningún lado y
RLS sigue siendo la fuente de verdad. Se descartó reutilizar `urit-media` de URiT: necesita un
consumidor con backend que firme permisos, que aquí sería otro Worker; con R2 enlazado ese mismo
Worker ya guarda y sirve los archivos.

## API v1

Todas las rutas, salvo `/v1/health`, piden `Authorization: Bearer <access_token de Supabase>`.
`{band}` es el uuid de una banda compartida (`bandait_bands.id`) o `me` para el workspace personal
(solo su dueño lo lee y escribe). `{song}` es el id de la canción en el hub (`[A-Za-z0-9_-]{1,80}`;
en el líder, `songs.cloud_id`). `{name}` es el nombre del archivo, codificado con
`encodeURIComponent` (`[A-Za-z0-9 ._()-]{1,120}`, extensión mp3/m4a/wav/flac/ogg/aac).

| Método y ruta | Quién | Respuesta |
|---|---|---|
| `GET /v1/health` | cualquiera | `{"ok":true,"version":"1.0.0"}` |
| `GET /v1/bands/{band}/songs/{song}/manifest` | integrante | manifiesto, o 404 `no_stems` |
| `PUT /v1/bands/{band}/songs/{song}/files/{name}` | Owner, MusicDirector | `{"file","size"}`; cuerpo = bytes, `Content-Length` obligatorio, `Content-Type` `audio/*` u `application/octet-stream`, máximo 200 MB |
| `GET /v1/bands/{band}/songs/{song}/files/{name}` | integrante | bytes |
| `PUT /v1/bands/{band}/songs/{song}/manifest` | Owner, MusicDirector | manifiesto guardado (con `updated_at`) |
| `DELETE /v1/bands/{band}/songs/{song}` | Owner, MusicDirector | `{"deleted": n}` |
| `POST /v1/bands/{band}/songs/{song}/analysis` | Owner, MusicDirector | 202 `{"status":"STARTED","job_id","separate"}`; cuerpo = mezcla de audio, `Content-Length` obligatorio, `Content-Type` `audio/*`, máximo 95 MB. Con `?separate=1` el cuerpo es la canción completa y Music AI además separa los stems |
| `GET /v1/bands/{band}/songs/{song}/analysis` | integrante (leer no gasta créditos) | `{"status":"STARTED","job_id"}`, `{"status":"IMPORTING","job_id","done","total"}` (separación: copiando stems), `{"status":"SUCCEEDED","job_id","created_at","draft","stems"?}`, `{"status":"FAILED","job_id","error"}` o 404 `no_analysis` |

Subir: primero cada archivo, después el manifiesto. El manifiesto es el commit: cada archivo que
lista debe existir con ese `size` (si no, 409 `missing_file`) y los archivos que ya no lista se
borran. Reemplazar los stems de una canción es volver a subir y mandar el manifiesto nuevo.

Manifiesto (máximo 16 stems, 64 KB):

```json
{"version": 1, "song_id": "<song>", "offset_ms": 0,
 "stems": [{"file": "Hoy - Vocals.mp3", "role": "vocals", "label": "Voz", "size": 8812345}]}
```

`role` usa los roles de `bandait-protocol/fixtures/stem_names.json` más `unknown`. El líder no
puede decodificar m4a/aac: conviene subir MP3.

### Análisis con IA (Music AI)

El análisis gasta créditos de Music AI: solo Owner y MusicDirector lo lanzan y leen. El hub manda
una mezcla mono de los stems de la canción (sin clic ni guía), a 22 050 Hz en WAV de 16 bits
(unos 10 MB por 4 minutos); el Worker la sube a Music AI con el workflow `MUSICAI_WORKFLOW` y
guarda el trabajo en `analysis.json` de la canción. `GET .../analysis` consulta el trabajo; cuando
termina, ensambla el borrador una sola vez (`src/analysis.ts`) y lo deja guardado, así que el
siguiente GET lo devuelve sin volver a Music AI. Hay un solo análisis por canción: lanzar otro lo
reemplaza. Lo puede lanzar el hub o el líder; el borrador se acepta en el editor de canciones del
hub, que primero hace `GET` y solo sube una mezcla nueva con ANALIZAR (o ANALIZAR DE NUEVO).

El hub consulta cada 5 s, hasta 6 minutos. Borrador:

```json
{"source": "music.ai", "bpm": 128.0, "key": "C#m", "beats_per_bar": 4,
 "sections": [{"kind": "intro", "label": "Intro", "bars": 4, "start_bar": 1,
               "chordpro": "[C#m]    [A]    [E]    [B]", "cue_text": null}],
 "lyrics_unplaced": ["línea sin tiempos"], "notes": ["..."]}
```

`kind` usa los tipos de sección de `bandait-protocol/WORKSPACE_V2.md`. Con letra alineada (tiempos
por palabra), `chordpro` trae la letra con cada acorde en línea sobre la palabra donde cambia
(`[A]linea con [E]acorde`) y los compases sin canto como líneas solo de acordes; sin letra, cuatro
compases por línea. La letra sin tiempos no se puede ubicar en las secciones y llega en
`lyrics_unplaced`. `analysis.json` guarda el resultado crudo y `ASSEMBLER_VERSION`: un borrador de
otra versión se rehace desde ese resultado sin llamar a Music AI.

**Separar desde un audio** (`?separate=1`, workflow `MUSICAI_SPLIT_WORKFLOW`, por defecto
`splited_stems_bandait`): las salidas `Vocals`, `Drums`, `Bass`, `Guitars`, `Keys`, `Piano`, `Other`
(y `Guitar`, `Strings`, `Wind`, `Backing Vocals` si existen) son stems. Al terminar el trabajo, cada
`GET` copia un stem de Music AI a `files/` (respuesta `IMPORTING`, para no pasar de unos segundos
por petición; la copia es idempotente) y, con todos copiados, escribe `manifest.json` (roles y
etiquetas en español, `offset_ms` 0), que **reemplaza** los stems anteriores de la canción, y
después el borrador. En la prueba del 2026-10-31 cada stem de una canción de 4 min pesó 43 MB (WAV
de 16 bits, 44.1 kHz, estéreo): unos 300 MB por canción en R2.

Errores propios: 503 `analysis_unavailable` (sin `MUSICAI_API_KEY` o Music AI caído), 502
`analysis_auth_failed` / `analysis_failed` / `analysis_upload_failed` / `stems_copy_failed` (se
reintenta con otro GET), 413 `file_too_large`, 415 `not_audio`, 411 `length_required`.

Errores: `{"error": "<codigo>"}` con `missing_token` / `invalid_token` (401), `not_a_member` /
`not_an_editor` (403), `no_stems` / `no_file` (404), `bad_band` / `bad_song` / `bad_file` /
`bad_manifest` / `incomplete_upload` (400), `missing_file` (409), `length_required` (411),
`file_too_large` / `manifest_too_large` (413), `not_audio` (415), `auth_unavailable` (502),
`no_analysis` (404) y los del análisis (arriba).

CORS: solo los orígenes de `ALLOWED_ORIGINS` (hub en producción y servidores de desarrollo). El
líder (Python) no necesita CORS. El navegador puede mandar `If-Match`, `If-None-Match` y `Range`,
y leer `ETag`, `Content-Range` y `Accept-Ranges`.

## Estudio (`/studio`)

Sesiones, audios y trabajos de IA del Estudio Bandait. El contrato normativo, con cada campo,
límite y código de error, es `bandait-protocol/STUDIO_V1.md` más lo que cambia en
`bandait-protocol/STUDIO_V2.md` (pistas de instrumento, clips MIDI, marcas, los trabajos
`compose`, `analyze`, `chat` y `brief`, colaboración y control de versiones VCS); aquí va el resumen.
Autenticación: leer, cualquier integrante; editar sesión, audios y VCS, `STUDIO_COLLABORATORS`
(`Owner`, `MusicDirector`, `Musician`, `SoundEngineer`); borrar sesión o lanzar trabajos con costo
IA, `Owner` y `MusicDirector`. El escenario (leader, follower) no usa estas rutas.

| Método y ruta | Quién | Respuesta |
|---|---|---|
| `GET /v1/bands/{band}/studio` | integrante | `{"sessions":[{"id","title","song_id","updated_at"}]}`, la más reciente primero |
| `GET /v1/bands/{band}/studio/{session}/session` | integrante | documento, con `ETag`; 404 `no_session` |
| `PUT /v1/bands/{band}/studio/{session}/session` | colaborador | documento guardado, con `ETag` nuevo |
| `DELETE /v1/bands/{band}/studio/{session}` | Owner, MusicDirector | `{"deleted": n}` (documento, audios, VCS y trabajos) |
| `PUT /v1/bands/{band}/studio/{session}/assets/{asset}` | colaborador | `{"file","size"}` |
| `GET /v1/bands/{band}/studio/{session}/assets/{asset}` | integrante | bytes; 206 con `Range: bytes=a-b` |
| `POST .../assets/{asset}?uploads` | colaborador | subida por partes (Worker 1.8.0, STUDIO_V2.md 3.3): cuerpo `{"size"}`; `{"upload_id","part_size","parts"}`, o `{"file","size","complete":true}` si ya está |
| `PUT .../assets/{asset}?upload_id=&part=n` | colaborador | `{"part","etag"}`; partes de 32 MiB, la última más corta |
| `POST .../assets/{asset}?upload_id=&complete` | colaborador | `{"size","parts":[{"part","etag"}]}` cierra la subida: `{"file","size"}` |
| `DELETE .../assets/{asset}?upload_id=` | colaborador | `{"aborted":true}`; 404 `no_upload` si no existe |
| `GET\|HEAD /v1/studio-input/{scope}/{uuid}/{session}/{file}?exp=&sig=` | URL firmada | bytes del audio de entrada para URiT IA (Demucs); HMAC con `STUDIO_INPUT_URL_KEY`, vence en 1 h; 403 `bad_signature`, 404 `no_asset` (STUDIO_V2.md 3.4) |
| `GET /v1/bands/{band}/studio/{session}/vcs` | integrante | índice VCS (`branches`, `commits`, `protected_assets`) |
| `POST /v1/bands/{band}/studio/{session}/vcs` | colaborador | 201 `{"commit","vcs"}` (snapshot inmutable + actualización optimista) |
| `GET /v1/bands/{band}/studio/{session}/commits/{commit}` | integrante | documento `SessionDocument` inmutable del commit |
| `POST /v1/bands/{band}/studio/{session}/jobs` | Owner, MusicDirector | 202 `{"job_id","status":"STARTED","kind"}` |
| `POST /v1/bands/{band}/studio/{session}/jobs?estimate=1` | Owner, MusicDirector | `{"kind","estimated_cost_usd","spent_usd","budget_usd","allowed"}`, sin lanzar nada |
| `GET /v1/bands/{band}/studio/{session}/jobs/{job}` | integrante | estado del trabajo; 404 `no_job` |
| `POST /v1/bands/{band}/studio/{session}/import` | colaborador | `{"from":"me","move":bool}`: trae la sesión del workspace personal de quien llama a la banda (documento, audios, VCS, trabajos; `session.json` de último). 200 `{"session","copied","removed"}`; 409 `session_exists`; 404 `no_session`; 413 `too_many_objects` (más de 450). Worker 1.6.0, STUDIO_V2.md 3.2 |
| `GET /v1/bands/{band}/writing` | integrante | permiso de letras `{"lyrics_allowed","updated_at","updated_by"}`; apagado por defecto. Worker 1.13.0, STUDIO_V2.md 8 |
| `PUT /v1/bands/{band}/writing` | Owner | cambia el permiso: `{"lyrics_allowed": bool}`; 403 `not_the_owner` |
| `POST /v1/bands/{band}/writing/jobs` | Owner, MusicDirector | coescritora (`write`): responde el resultado en la misma petición. 403 `lyrics_not_allowed` sin permiso; 429 `quota_exceeded` con el tope propio (`STUDIO_WRITE_MONTHLY_BUDGET_USD`, 5) o el de la banda. Tarifa `STUDIO_RATE_WRITE_USD` (0.02). La letra recibida no se guarda ni se registra |
| `GET /v1/bands/{band}/studio/_cleanup` | integrante | audios huérfanos: `{"orphans","bytes","sample","sessions","protected_sessions","complete","blocked","deleted":0,"deleted_bytes":0}`, sin borrar |
| `POST /v1/bands/{band}/studio/_cleanup` | Owner, MusicDirector | lo mismo, y los borra (`deleted`, `deleted_bytes`) |

`{session}` y `{job}` son `[A-Za-z0-9_-]{1,80}` (una sesión no puede empezar por `_`). `{asset}`
es `<id>.wav`, `<id>.flac` o `<id>.mp3`. En R2, bajo el prefijo de la banda:
`studio/<session>/session.json`, `studio/<session>/assets/<file>`,
`studio/<session>/jobs/<job>.json` y `studio/_usage/AAAA-MM.json`.

**Guardar la sesión.** `PUT .../session` pide exactamente una precondición: `If-None-Match: *`
para crear o `If-Match: <etag>` para reemplazar (sin ninguna, 428 `precondition_required`). Si la
sesión ya existe, o el `ETag` no es el guardado, responde 412 `session_conflict` y no pisa nada.
El Worker valida el documento completo (`src/studioSession.ts`; 400 `bad_session`), exige que
cada audio listado exista en `assets/` con ese tamaño (409 `missing_asset`) y pone `updated_at` y
`updated_by`. Guardar no borra audios que dejaron de listarse en la respuesta (después corre la
limpieza oportunista, ver "Audios huérfanos"). Documento de hasta 1 MiB (413
`session_too_large`). Acepta documentos `version` 1 y 2 y guarda cada uno en su versión (el
Worker no migra: el Hub migra un v1 al abrirlo y lo guarda como v2). Un v1 se valida con las
reglas de v1 (un campo de v2 en un v1 es error). En v2 se comprueban también los audios de los
congelados (`frozen_asset_id`) y de las zonas del sampler.

**Audios.** Inmutables: subir de nuevo el mismo nombre con el mismo tamaño responde 200 sin
reescribir; con otro tamaño, 409 `asset_exists`. `Content-Length` obligatorio (411), hasta 200 MB
(413), `Content-Type` `audio/*` u `application/octet-stream` (415). Se puede subir un audio antes
de que exista el documento. La descarga responde con el tipo según la extensión y admite un solo
rango; un rango imposible o múltiple es 416 `bad_range`.

**Trabajos.** Cuerpo JSON con `kind`:

| `kind` | Campos | Proveedor | Cómo corre |
|---|---|---|---|
| `master` | `asset_id`, `duration_s`, `target_lufs` | Music AI, workflow `MUSICAI_MASTER_WORKFLOW` | asíncrono |
| `separate` | `asset_id`, `duration_s` | Music AI, workflow `MUSICAI_SPLIT_WORKFLOW` | asíncrono |
| `generate` | `provider` (`lyria`, `suno`), `prompt`, `duration_s`, `bpm`, `key`, `instrumental` | Lyria por URiT IA (`POST /v1/music`); `suno` responde 501 | síncrono |
| `assist` | `metrics` (solo números, nunca audio) | modelo de lenguaje (`ASSIST_PROVIDER`, `ASSIST_MODEL`) | síncrono |
| `compose` | `prompt`, `bpm`, `key`, `beats_per_bar`, `length_bars`, `role`, `context` | texto con JSON y esquema (`ASSIST_PROVIDER`: `urit` o `gemini`) | síncrono |
| `analyze` | `asset_id`, `duration_s` | Music AI, workflow `MUSICAI_ANALYZE_WORKFLOW` o `MUSICAI_WORKFLOW` | asíncrono |
| `chat` | `messages`, `session_summary`, `tool_mode` | texto con herramientas (`ASSIST_PROVIDER`: `urit` o `gemini`) | síncrono |
| `brief` | `prompt`, `bpm`, `key`, `beats_per_bar`, `start_bar`, `bars`, `instrumental`, `tracks`, `metrics`, `listen` (tramos de audio) | texto con audio, un tramo por llamada, y una síntesis (`ASSIST_PROVIDER`: `urit` o `gemini`); exige `STUDIO_CHAT_LISTEN` = `"1"` | síncrono |

`GET .../jobs/{job}` responde `STARTED`, `IMPORTING` (`done`, `total`), `SUCCEEDED` (`assets`,
`suggestions`, `notes` + `length_beats` + `description`, `analysis` o `reply` + `tool_calls`,
según el `kind`, y `cost_usd`) o `FAILED` (`error`). Un trabajo nunca modifica la sesión: deja
audios en `assets/` o devuelve propuestas, y el Hub las agrega cuando el usuario acepta.

- `master` y `separate` suben el audio de `assets/` a Music AI y lanzan el workflow. Cuando
  termina, cada `GET` copia **un** audio a `assets/` (mismo patrón que la separación de stems de
  arriba): el id del audio se reserva antes de copiar, así que reintentar tras un 502
  `asset_copy_failed` pisa el mismo objeto. El registro del trabajo se escribe con condición
  (`If-Match`): dos `GET` simultáneos no reservan dos juegos de ids ni se pisan. De un workflow de
  mastering se descartan las salidas cuya URL declara otra extensión (un informe `.json`) y se
  toma la única que se llame `master...` o la única que quede; si hay varias sin distinguir, el
  trabajo falla con un texto claro: conviene que el workflow tenga una sola salida de audio. Una
  salida solo se guarda si sus primeros bytes son de WAV, FLAC o MP3. El volumen objetivo solo se
  envía si `MUSICAI_MASTER_LUFS_PARAM` dice cómo se llama ese parámetro en el workflow.
- Si el Worker no puede consultar a Music AI en un `GET` (red, 5xx), responde 200 `STARTED` y el
  siguiente `GET` reintenta: el trabajo ya está pagado y no se da por fallido. Solo un 404 del
  proveedor lo pasa a `FAILED`.
- `generate` y `assist` esperan al proveedor dentro del `POST` y dejan el trabajo terminado; el
  primer `GET` ya devuelve el resultado. La espera va también a `ctx.waitUntil`, para que termine
  y guarde el resultado si el cliente corta (no verificado cuánto la sostiene Cloudflare). Con
  `?job_id=job_<id>` el `POST` es idempotente: repetirlo con el mismo id no lanza ni cobra otro
  trabajo. Límite conocido: la respuesta de Lyria llega en base64
  dentro de un JSON y se decodifica en memoria. Si la petición empieza a cortarse por tiempo o
  por CPU, el camino es Cloudflare Queues (explicado en `src/providers/lyria.ts`); no está
  agregado.
- `generate` con `lyria` pasa por URiT IA (`POST {URIT_AI_URL}/v1/music`, sección 4A de
  `URiT/workers/ai/CONTRACT_V1.md`) con el mismo `URIT_AI_TOKEN` y las cabeceras del texto: el
  Worker **ya no usa `GEMINI_API_KEY`** para generar. Cuerpo `{task: "studio_generate", model,
  prompt, time_budget_ms: 85000}`; espera propia de 90 s. Hasta 30 s pedidos va a
  `lyria-3-clip-preview`, que **siempre entrega 30 s** (un pedido de 5 a 29 s devuelve 30 s); más
  largo, a `lyria-3.5`. Lyria no recibe duración, BPM ni tonalidad como parámetros: el Worker los
  escribe en el texto del pedido (la duración, solo en el modelo de canciones, como indicación).
  Errores: 401/403/503 y 422 `model_not_allowed` son 503 `provider_unavailable`; 429, 502
  `blocked` y 502 `provider_error` con `NO_AUDIO` dejan el trabajo `FAILED` con el motivo y
  costo 0; 504 (o la espera de 90 s) deja `FAILED` y el costo anotado, porque URiT lo cuenta
  como cobrado; el resto es 502 `provider_failed` sin costo. STUDIO_V2.md 4.6.
- `compose`, `chat` y `generate` ajustan el gasto anotado al `usage.estimated_usd` que devuelve
  URiT IA. Las llamadas a URiT tienen una espera propia (75 s el texto, 90 s la música) y las de
  Gemini directo, 75 s: un proveedor colgado no deja el `POST` abierto sin fin.
- `brief` (Worker 1.7.0, STUDIO_V2.md 4.7; lógica en `src/studioBrief.ts`): Gemini escucha las
  pistas elegidas y escribe un prompt para Lyria. URiT IA acepta una sola parte de audio de hasta
  1 MiB y 30 s por llamada, así que el Hub sube la escucha en tramos de hasta 30 s (WAV 16 kHz
  mono) y el Worker hace una llamada de escucha por tramo (`task` `studio_brief_listen`, hasta 3
  a la vez) y una síntesis solo de texto (`task` `studio_brief`). Resultado `brief`
  (`lyria_prompt`, `summary_es`, `key`, `bpm`, `intensity`, `style` y listas de instrumentos).
  Si ninguna llamada llegó al modelo, el `POST` responde el error sin costo; si un tramo o la
  síntesis falla después, el trabajo queda `FAILED` con el costo de lo que llegó. Peor caso: 3
  rondas de escucha y la síntesis, hasta unos 5 minutos dentro del `POST`.
- `assist` pide al modelo un JSON con el esquema de sugerencias y el Worker **descarta** las que
  no cumplen el contrato (pista inexistente, parámetro fuera de rango, limitador en una pista).
- `compose`, `analyze` y `chat` (STUDIO_V2.md 4; lógica en `src/studioV2.ts`):
  - `compose` y `chat` usan el mismo proveedor que `assist` (`ASSIST_PROVIDER`; no hay variable
    aparte): `urit` por defecto (URiT IA como consumidor `bandait`, sin fijar modelo; `task`
    `studio_compose` y `studio_chat`) o `gemini` directo. Con `anthropic` responden 503.
  - `compose` pide JSON con el esquema del contrato y **normaliza** las notas: descarta las
    inválidas o fuera del clip, en batería las que no son percusión General MIDI, redondea a 6
    decimales, acota al final del clip, resuelve solapes del mismo tono y se queda con 1024. Sin
    notas útiles el trabajo queda `FAILED` (el costo queda: el modelo respondió).
  - `chat` traduce la conversación al formato de URiT (antepone el estado del Estudio al último
    mensaje del usuario), manda la lista cerrada de herramientas de
    `bandait-protocol/fixtures/studio_chat_tools_v2.json` (se importa tal cual; sin `command_id`)
    y `tool_mode`. Devuelve `reply` y **todas** las llamadas, con `id` `call_1`, `call_2`... y su
    `signature`: el Worker no descarta las de nombre desconocido ni las de argumentos inválidos,
    porque quitarlas rompería la cadena de firmas de Gemini 3; el Hub las responde `failed`. Más
    de 16 llamadas, o ni texto ni llamadas, es `FAILED`. Cuerpo de hasta 192 KB (los demás
    trabajos, 64 KB).
  - `analyze` sube el audio a Music AI con `MUSICAI_ANALYZE_WORKFLOW` o, si está vacío,
    `MUSICAI_WORKFLOW` (el mismo del análisis de canciones; por defecto
    `stems-workflow-releven-bandait`, que **también separa stems**: por eso la tarifa por defecto
    de `analyze` es 0.80 por minuto, la de `separate` más el análisis). Cuando termina, el `GET`
    lee las salidas JSON (las de audio no se leen ni se copian) y arma `bpm`, `key`,
    `beats_per_bar` (4: Music AI no lo informa), `downbeat_s`, `markers` y `chords`, en segundos
    dentro del audio, con las mismas reglas de `src/analysis.ts`. Si una salida no se puede
    descargar en ese momento (red o 5xx), responde `STARTED` sin cerrar el trabajo y el siguiente
    `GET` reintenta; un análisis ilegible deja el trabajo `FAILED`. No hay `IMPORTING`.

Cada proveedor es un archivo en `src/providers/`: `lyria.ts` (Lyria por URiT IA), `suno.ts`, `urit.ts` (asistente,
`compose` y `chat` por URiT IA, por defecto), `gemini.ts` (lo mismo con la clave de Gemini
directa) y `anthropic.ts` (solo `assist`). Lo que no se pudo confirmar en documentación oficial
está marcado ahí con `NO VERIFICADO`.

**Control de gasto.** Antes de llamar al proveedor, el Worker guarda el trabajo en `STARTED` y
anota su costo estimado en `studio/_usage/AAAA-MM.json` de la banda (mes en UTC) y en el
contador global `studio/_usage/AAAA-MM.json` de la raíz del bucket; si el proveedor rechaza la
petición, lo revierte. Si el gasto del mes más el costo estimado pasa de
`STUDIO_MONTHLY_BUDGET_USD` (banda) o de `STUDIO_GLOBAL_MONTHLY_BUDGET_USD` (todo el Worker), el
`POST` responde 429 `quota_exceeded` sin llamar al proveedor. Sin esas variables no hay tope; con
un valor que no es un número, el tope es 0 (bloquea todo, para que un error de tipeo no deje el
gasto libre). Los contadores se actualizan con escritura condicional y reintento: dos trabajos a
la vez no pierden entradas ni pasan juntos el tope. `master`, `separate` y `analyze` se cobran por la
duración real del audio en R2 (cabecera WAV o FLAC; en MP3 un piso por tamaño), o por la
declarada si es mayor. Con `STUDIO_SPENDER_UIDS` solo los uuid listados pueden gastar (403
`not_a_spender` para el resto, también en `POST .../analysis`): el tope por banda no limita el
total, porque cada cuenta tiene su workspace `me` y puede crear bandas.
Las tarifas son estimaciones y **no están confirmadas** con las
páginas de precios: se ajustan con `STUDIO_RATE_MASTER_USD_PER_MIN` (0.20),
`STUDIO_RATE_SEPARATE_USD_PER_MIN` (0.50), `STUDIO_RATE_LYRIA_CLIP_USD` (0.04 por clip de 30 s),
`STUDIO_RATE_LYRIA_SONG_USD` (0.08 por canción de `lyria-3.5`; estas dos sí son los precios de
URiT IA, CONTRACT_V1.md 4A), `STUDIO_RATE_ASSIST_USD` (0.05 por consulta),
`STUDIO_RATE_COMPOSE_USD` (0.05 por consulta), `STUDIO_RATE_ANALYZE_USD_PER_MIN` (0.80: el
workflow por defecto separa y analiza; 0.30 no cubría la separación) y `STUDIO_RATE_CHAT_USD`
(0.03 por vuelta) más `STUDIO_RATE_CHAT_USD_PER_32KB` (0.015 por cada 32 KB completos de
conversación) y `STUDIO_RATE_CHAT_LISTEN_USD` (0.002 por vuelta que escucha un fragmento),
`STUDIO_RATE_BRIEF_LISTEN_USD` (0.01 por tramo que escucha `brief`) y `STUDIO_RATE_BRIEF_USD`
(0.03 por la síntesis de `brief`).
`STUDIO_RATE_LYRIA_USD_PER_30S` ya no se lee.

Escuchar a pedido en el chat (STUDIO_V2.md 4.3.5) y `brief` (4.7): `STUDIO_CHAT_LISTEN` (`"1"`
en `wrangler.jsonc` desde el 2026-11-23, cuando URiT IA 0.4.0 empezó a aceptar audio en
`/v1/text`); con otro valor que `"1"`, un chat con `audio` o un `brief` responde 503
`provider_unavailable` con `"detail": "listen_disabled"`.

Errores propios del Estudio: 400 `bad_session_id` / `bad_session` / `bad_asset` / `bad_job` /
`empty_body` / `incomplete_upload`, 403 `not_a_spender`, 404 `no_session` / `no_asset` /
`no_job`, 409 `missing_asset` / `asset_exists` / `too_many_assets` (320 audios por sesión), 411
`length_required`, 412 `session_conflict`, 413 `session_too_large` / `file_too_large`, 415
`not_audio`, 416 `bad_range`, 428 `precondition_required`, 429 `quota_exceeded`, 501
`provider_unavailable` (`suno`), 502 `provider_failed` (solo al lanzar) / `asset_copy_failed`,
503 `provider_unavailable` (falta el secreto o el workflow) / `usage_busy`.

Pendiente conocido: no hay cuota de almacenamiento por banda; `If-None-Match: *` en `onlyIf` de
R2 está sin verificar contra R2 real (si R2 lo ignorara, crear una sesión o un audio queda
protegido solo por el `head` previo).

### Audios huérfanos (desde 1.4.0)

`src/studioCleanup.ts`; contrato normativo en `bandait-protocol/STUDIO_V2.md`, sección 3.1. Un
audio de `studio/<session>/assets/` es huérfano si el `session.json` de su sesión no lo nombra
(`assets[]` por `file` o `id`, clips, zonas del sampler, `frozen_asset_id`; una carpeta sin
documento no protege nada), ningún trabajo de su sesión está en curso (un registro que no dice
`SUCCEEDED` ni `FAILED` protege la sesión entera, también el fragmento de un `chat` que corre) y
tiene más de 2 horas (`uploaded` de R2, o `customMetadata.created_at` si es posterior).

- **Seguridad:** nada se borra de una banda hasta leer todas sus sesiones; ante cualquier error
  de lectura (o si no alcanza el tope de operaciones) no se borra nada de esa banda. Antes de
  borrar se vuelve a pedir el etag de cada `session.json` y se salta la sesión que cambió.
- **Cron diario** (el mismo `17 4 * * *` de la retención de eventos): todas las bandas
  (`bands/`) y workspaces (`users/`), hasta 860 operaciones de R2 por corrida (con las 40 de la
  retención, 900 en total). Si no termina, guarda el cursor en `studio/_cleanup/cursor.json` y
  sigue al día siguiente. Una banda que no cabe ni con el cupo entero se salta con un evento
  FAILED `budget`.
- **Después de guardar** (`PUT .../session` correcto): en `waitUntil`, sin retrasar la respuesta,
  solo esa sesión, hasta 300 operaciones, como mucho una vez cada 2 horas por banda (marca en
  `studio/_cleanup/last.json` bajo la banda, escrita con condición).
- **A pedido:** `GET .../studio/_cleanup` inspecciona (integrante) y `POST` borra (Owner o
  MusicDirector), hasta 900 operaciones. `blocked` es `session_unreadable` o `incomplete` cuando
  no se borró nada por seguridad. El Hub lo ofrece en la lista de sesiones del Estudio (botón
  AUDIOS SIN USAR, y LIMPIAR AUDIOS SIN USAR con confirmación).
- **Eventos:** cada limpieza que borra algo o se bloquea anota un evento `kind` `cleanup`,
  `provider` `r2`, con `objects`, `bytes` y `trigger` (`cron`, `save`, `manual`); sin ids de
  audios.
- Cada registro de trabajo lleva su estado en `customMetadata.status`, para que la limpieza no
  lea los terminados (los registros anteriores a 1.4.0 se leen).

NO VERIFICADO contra Cloudflare real: el conteo real de operaciones de R2 por invocación (se
asume el límite de 1000; el resto del Worker supone 50 en el plan gratuito para el MCP), que
`list` honre `startAfter` junto con `delimiter` y que `include: ['customMetadata']` traiga la
metadata en el listado (si no la trae, la limpieza lee cada registro: más operaciones, mismo
resultado).

### Registro de eventos (desde 1.2.0)

Cada trabajo de IA que termina y cada fallo de proveedor deja un JSON en R2, en la raíz del
bucket: `studio/_events/AAAA-MM-DD/<HHMMSSmmm>-<8 hex>.json` (`src/events.ts`). Campos: `at`,
`band` (`bands/<uuid>` o `users/<uuid>` para el workspace personal), `session`, `job`, `kind`,
`provider`, `status`, `http`, `provider_code`, `provider_detail` (limpio de cualquier cosa con
forma de clave o token, hasta 80 caracteres), `urit_request_id`, `model`, `duration_ms` y
`cost_usd`. `status` es `SUCCEEDED` o `FAILED` (el trabajo terminó), `REJECTED` (el proveedor no
aceptó el trabajo al lanzarlo: no queda registro ni costo) o `TRANSIENT` (falló un sondeo o una
copia y el trabajo sigue). Nunca guarda el prompt, letras, audio, métricas, la respuesta del
modelo, tokens ni claves. La escritura va a `waitUntil` y nunca hace fallar la respuesta.
Retención: 30 días, con el cron diario de `wrangler.jsonc` (handler `scheduled`). Desde 1.4.0
también se anotan las limpiezas de audios huérfanos (`kind` `cleanup`, `provider` `r2`, con los
campos extra `objects`, `bytes` y `trigger`; ver "Audios huérfanos").

El registro de cada trabajo (`studio/<session>/jobs/<job>.json`) guarda además
`urit_request_id`: el `id` que devuelve URiT IA (`ai_...`, también en la cabecera
`X-Request-Id`), para seguir la misma llamada en el MCP de URiT. La respuesta de
`GET .../jobs/{job}` no cambia.

## MCP de operador (`POST /mcp`, desde 1.2.0)

Servidor MCP Streamable HTTP sin sesión (`src/mcp.ts`), con el mismo patrón que el MCP de URiT
(`URiT/workers/admin/src/mcp.ts`): JSON-RPC a mano, sin dependencias de ejecución. Plan:
`docs/PLAN_MCP_BANDAIT_URIT.md`, sección 2.

- **Acceso:** `Authorization: Bearer <token>` contra el secreto `MCP_TOKENS` (tokens separados
  por coma; cada entrada es el token o, mejor, `sha256:<64 hex>`). Se compara el SHA-256 en
  tiempo constante. Sin `MCP_TOKENS`, `/mcp` responde 404; con un token malo, 401. Sin CORS: no
  es para navegadores. Es acceso de operador (Daniel Castaneda y sus agentes) y ve todas las
  bandas. El token vive en ClipVault, entrada `bandait-mcp-token`.
- **Registro en Claude Code:**

  ```
  claude mcp add --transport http bandait https://bandait-stems.oooglue.workers.dev/mcp --header "Authorization: Bearer <token>"
  ```

- **Solo lectura (etapa 1).** Ninguna herramienta devuelve secretos, prompts, letras, audio,
  métricas ni respuestas del modelo. Cada llamada hace como máximo 45 operaciones de R2 (plan
  gratuito: 50 subpeticiones por invocación); si no alcanza, responde lo que tiene con
  `truncated: true` y un `aviso`.

`band` es el uuid de una banda (o `bands/<uuid>`); el workspace personal de una cuenta se pide
como `users/<uuid>`.

| Herramienta | Argumentos | Devuelve |
|---|---|---|
| `bandait_salud` | ninguno | versión, proveedores configurados (sí/no, nunca valores), workflows, modelos de Lyria, topes, tarifas efectivas, cuántos uuid hay en `STUDIO_SPENDER_UIDS` |
| `bandait_eventos` | `band`, `kind`, `provider`, `status`, `desde`, `hasta` (AAAA-MM-DD; por omisión los últimos 7 días, hasta 31), `limite` (1 a 40, 20) | eventos del registro, los más nuevos primero |
| `bandait_trabajo_ver` | `band`, `session`, `job` | estado, costo, fechas, id externo, `urit_request_id`, el texto de error, un resumen del resultado (audios, cuántas sugerencias y notas, nombres de herramientas) y los eventos del trabajo |
| `bandait_gasto` | `mes` (AAAA-MM, por omisión el actual), `band` (opcional) | gasto global y por banda contra `STUDIO_GLOBAL_MONTHLY_BUDGET_USD` y `STUDIO_MONTHLY_BUDGET_USD`, por tipo y por proveedor; con `band`, su contador propio |
| `bandait_sesiones` | `band` | sesiones: id, título, versión del documento, fecha y tamaño |
| `bandait_sesion_resumen` | `band`, `session` | pistas (tipo, rol, clips, clips MIDI, notas, efectos), audios del documento (tipo, tamaño, duración, origen), audios en R2 (huérfanos y faltantes) y trabajos; sin nombres ni etiquetas |
| `bandait_huerfanos` | `band` | cuántos audios huérfanos tiene el Estudio de la banda y sus bytes (reglas de "Audios huérfanos"), sesiones revisadas y protegidas; no borra nada. Con más de 45 operaciones responde `truncated` |
| `bandait_stems` | `band` | canciones con stems en R2: archivos, bytes, manifiesto, análisis y total |
| `bandait_contrato` | `codigo` (opcional) | qué significa un código de error y qué secciones de `STUDIO_V1.md` / `STUDIO_V2.md` lo explican; sin código, la lista. La tabla va empaquetada en `src/mcp.ts` (el Worker no tiene sistema de archivos): si cambia el contrato, se actualiza ahí |

### Etapa 2 — Colaboración DAW (`MCP_WRITE_TOKENS`)

Para que un agente externo (Antigravity, Claude Code CLI, etc.) lea y edite sesiones del Estudio DAW en vivo sin romper la garantía de solo lectura de `MCP_TOKENS`, se configura un secreto separado `MCP_WRITE_TOKENS` (formato `[spender:|nospend:][band:<uuid>:|user:<uuid>:]<token|sha256:<64 hex>>`).

| Herramienta | Argumentos | Qué hace |
|---|---|---|
| `bandait_sesion_leer` | `band`, `session`, `branch` (opcional) | devuelve el `SessionDocument` completo, `etag` actual y ramas VCS (sin audio binario) |
| `bandait_sesion_vcs` | `band`, `session`, `limite` (opcional) | lista las ramas y los commits recientes del historial VCS |
| `bandait_sesion_aplicar` | `band`, `session`, `ops[]`, `etag` (en `live`), `target` (`live` \| `branch`), `branch`, `message`, `actor` | aplica un lote atómico (1 a 32 operaciones DAW: incluye `add_asset`, `add_audio_clip`, `set_clip_take`, pistas, MIDI, FX, acordes y marcadores) validado con `validateSession`, guarda commit automático en VCS y emite Broadcast HTTP a Supabase Realtime (`bandait-studio:<band>`) |

### Etapa 3 — Ingesta Binaria, DSP en Worker e Inspiración Musical con IA (`MCP_SPENDER_TOKENS` / operador)

Las herramientas que ejecutan trabajos con costo en proveedores externos cotizan gratis por omisión (`confirm: false`) y solo reservan/gastan cuota cuando se envía `confirm: true` con un token autorizado para gasto (un token de operador sin alcance en `MCP_WRITE_TOKENS`, una entrada con prefijo `spender:` o cualquier token en `MCP_SPENDER_TOKENS`).

| Herramienta | Argumentos principales | Qué hace |
|---|---|---|
| `bandait_asset_importar` | `band`, `session`, `ext`, `asset_id?`, `source_url?`, `finalize?`, `auto_mount?` | emite URL firmada `PUT /v1/studio-upload/...` (hasta 200 MB sin base64) o descarga desde `source_url`, inspecciona cabeceras reales en R2 y opcionalmente monta `add_asset` + `add_audio_clip` |
| `bandait_trabajo_lanzar` | `band`, `session`, `kind` (`separate`, `generate`, `accompany`, `master`, `analyze`, `compose`), `confirm?` | cotiza (`confirm=false`) o lanza (`confirm=true`) trabajos de IA completando automáticamente BPM, tono y duración desde la sesión |
| `bandait_trabajo_estado` | `band`, `session`, `job`, `auto_mount?`, `take_group?` | sondea el trabajo (avanzando hasta 6 copias de stems en `IMPORTING` en una sola llamada) y con `auto_mount=true` monta stems, audios o notas MIDI en la sesión o rama VCS |
| `bandait_inspirar_pista` | `band`, `session`, `source_asset_id`, `prompt`, `mode` (`brief_lyria` \| `accompany_replicate`), `start_bar?`, `bars?`, `confirm?`, `auto_mount?` | genera una pista inspirada en el audio existente: en `brief_lyria` recorta el WAV a 16 kHz mono en memoria, mide su espectro, hace que Gemini escuche los tramos y genera la pista complementaria en Lyria; en `accompany_replicate` condiciona directamente por onda en Replicate (`musicgen_melody` / `stable_audio`) vía URiT IA |
| `bandait_sesion_metricas` | `band`, `session`, `branch?`, `start_s?`, `window_s?` | mide sonoridad aproximada K-weighted (LUFS), RMS, pico dBFS, cresta, centroide espectral y 4 bandas sobre los WAV en R2 + alertas de enmascaramiento ($0) |
| `bandait_audio_a_midi` | `band`, `session`, `asset_id`, `mode` (`drums` \| `melodic`), `start_bar?`, `bars?`, `auto_mount?` | extrae Drum Triggers GM (`36`/`38`/`42`) por 3 bandas biquad o transcripción monofónica YIN ajustada a la escala en el Worker ($0) y opcionalmente monta la pista MIDI |

## Variables y secretos

Variables (en `wrangler.jsonc`, públicas): `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
`ALLOWED_ORIGINS`, `MAX_FILE_MB`, `MUSICAI_WORKFLOW`, `MUSICAI_SPLIT_WORKFLOW`, `MUSICAI_ANALYZE_WORKFLOW` (opcional),
`MUSICAI_MASTER_WORKFLOW`, `MUSICAI_MASTER_LUFS_PARAM`, `ASSIST_PROVIDER` (`urit`; también `gemini` o `anthropic`), `URIT_AI_URL` (`https://ai.urit.services`), `URIT_AI_CONSUMER` (`bandait`),
`ASSIST_MODEL` (vacío: con `urit` manda la cadena de modelos de URiT; con `gemini`, `gemini-flash-latest`; con `anthropic`, `claude-sonnet-5-5`), `STUDIO_MONTHLY_BUDGET_USD`,
`STUDIO_GLOBAL_MONTHLY_BUDGET_USD`, `STUDIO_SPENDER_UIDS` y, opcionales,
`LYRIA_CLIP_MODEL`, `LYRIA_SONG_MODEL`, `STUDIO_DEMUCS_MODEL` (`htdemucs_ft` por defecto, o `htdemucs_6s`), `STUDIO_ACCOMPANY_MODEL` (solo `lyria_4`) y las tarifas `STUDIO_RATE_*` (entre ellas `STUDIO_RATE_DEMUCS_USD_PER_MIN`, 0.04, y `STUDIO_RATE_ACCOMPANY_USD_PER_VARIANT`, 0.13 por variante).

Secretos (nunca en el repositorio; `npx wrangler secret put <NOMBRE>`). El navegador no recibe
ninguno:

| Secreto | Para qué | Sin él |
|---|---|---|
| `MUSICAI_API_KEY` | análisis de canciones; trabajos `master`, `separate` y `analyze` | 503 `analysis_unavailable` / `provider_unavailable` |
| `URIT_AI_TOKEN` | `separate` con `provider: "demucs"`, `accompany` condicionado por audio (Replicate administrado por URiT; la clave de Replicate vive en URiT, nunca aquí), `generate` con Lyria, y `assist`, `compose`, `chat` y `brief` con `ASSIST_PROVIDER` `urit` | 503 `provider_unavailable` |
| `GEMINI_API_KEY` | opcional: solo `assist`, `compose` y `chat` con `ASSIST_PROVIDER` `gemini` (alternativa directa). Lyria ya no la usa | 503 `provider_unavailable` con `gemini` |
| `ASSIST_API_KEY` | opcional: `assist`, `compose` y `chat` con `gemini` (si falta, usa `GEMINI_API_KEY`), o `assist` con `anthropic` (clave de Anthropic) | 503 `provider_unavailable` |
| `SUNO_API_KEY` | futuro: hoy `suno` responde 501 aunque exista | no aplica |
| `STUDIO_INPUT_URL_KEY` | firma las URL `/v1/studio-input/...` (lectura de URiT IA para Demucs/Accompany) y `/v1/studio-upload/...` (subida binaria MCP Etapa 3 con separación de dominio) | 503 `provider_unavailable` con `demucs`/`accompany` |
| `MCP_TOKENS` | acceso solo lectura al MCP de operador (`POST /mcp`); tokens separados por coma, mejor como `sha256:<hex>` | `/mcp` responde 404 si tampoco hay tokens de escritura |
| `MCP_WRITE_TOKENS` | acceso MCP Etapa 2/3 para lectura y edición DAW; sin alcance habilita gasto de operador salvo prefijo `nospend:`; con alcance `band:`/`user:` no gasta salvo prefijo `spender:` | herramientas de escritura ocultas |
| `MCP_SPENDER_TOKENS` | opcional: tokens MCP con permiso explícito para confirmar gasto de IA (`confirm: true`), con o sin alcance `band:`/`user:` | se usa la regla de `MCP_WRITE_TOKENS` |

## Desarrollo y despliegue

```
npm install
npm test            # node --experimental-strip-types; R2, Supabase, Music AI, Lyria, URiT IA y Gemini simulados
                    # (tests/mcp.test.ts usa el cliente oficial @modelcontextprotocol/sdk, devDependency)
npx tsc --noEmit
npx wrangler deploy --dry-run --outdir dist
```

Despliegue: con el token de Cloudflare de ClipVault (`releven-deploy-cloudflare-api-key`) en
`CLOUDFLARE_API_TOKEN`, `npx wrangler deploy`. El bucket se creó una vez con
`npx wrangler r2 bucket create bandait-stems`. Los secretos del Worker (sección "Variables y
secretos") se cargan aparte con `npx wrangler secret put` y no se despliegan con el código.
