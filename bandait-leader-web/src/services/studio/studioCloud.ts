/**
 * Cliente de las rutas /studio del Worker `bandait-stems`. Contrato: bandait-protocol/STUDIO_V1.md
 * (secciones 3 a 7) y, para los trabajos compose, analyze y chat, STUDIO_V2.md (secciones 3 y 4):
 *   GET    /v1/bands/{band}/studio                              integrante
 *   GET    /v1/bands/{band}/studio/{session}/session            integrante (ETag)
 *   PUT    /v1/bands/{band}/studio/{session}/session            Owner / MusicDirector (If-Match)
 *   DELETE /v1/bands/{band}/studio/{session}                    Owner / MusicDirector
 *   PUT    /v1/bands/{band}/studio/{session}/assets/{asset}     Owner / MusicDirector
 *   GET    /v1/bands/{band}/studio/{session}/assets/{asset}     integrante
 *   POST   /v1/bands/{band}/studio/{session}/jobs[?estimate=1]  Owner / MusicDirector
 *   GET    /v1/bands/{band}/studio/{session}/jobs/{job}         integrante
 *   GET    /v1/bands/{band}/studio/_cleanup                     integrante (audios sin usar, no borra)
 *   POST   /v1/bands/{band}/studio/_cleanup                     Owner / MusicDirector (los borra)
 *
 * Es la frontera snake_case <-> camelCase de los trabajos de IA (el documento de sesion lo
 * traduce session.ts). Mismo patron que stemCloud.ts: la URL, el token y `fetch` llegan en el
 * CloudTarget, y los errores son StemCloudError (code, status) con mensaje en espanol propio del
 * Estudio. OJO: `no_session` con estado 404 es "la sesion del Estudio no existe"; con estado 401
 * es "no hay sesion de nube".
 *
 * Modulo sin DOM ni import.meta.env (se prueba en scripts/verify-studio-logic.ts).
 */
import { StemCloudError, authHeaders, failFrom, send, type CloudTarget } from '../stemCloud.ts'
import { isStemRole } from '../stemNames.ts'
import {
  STUDIO_MASTER_ID,
  STUDIO_MAX_ASSET_BYTES,
  STUDIO_MAX_BEAT,
  STUDIO_MAX_KEY,
  STUDIO_MAX_MARKERS,
  STUDIO_MAX_MARKER_LABEL,
  STUDIO_MAX_PROMPT,
  STUDIO_MIDI_MIN_CLIP_BEATS,
  STUDIO_MIDI_MIN_NOTE_BEATS,
  STUDIO_PROVIDERS,
  STUDIO_VOLUME_DB_MAX,
  STUDIO_VOLUME_DB_MIN,
  StudioSessionError,
  assetExtension,
  isStudioFxType,
  isStudioId,
  isStudioMarkerKind,
  parseSession,
  partialFxParamsFromWire,
  serializeFx,
  sessionToJson,
  type StudioAssetSource,
  type StudioFx,
  type StudioMarker,
  type StudioMidiNote,
  type StudioProvider,
  type StudioSession,
} from './session.ts'
import type {
  CloudSession,
  CloudSessionSummary,
  ComposeContextTrack,
  MidiClipDigest,
  MixMetrics,
  MixSuggestion,
  PostStudioVcsOptions,
  PutSessionOptions,
  StudioAnalysis,
  StudioAnalysisChord,
  StudioAnalysisMarker,
  StudioBrief,
  StudioChatMessage,
  StudioChatToolCall,
  StudioCleanupReport,
  StudioCloudApi,
  StudioCloudCleanupApi,
  StudioCloudJobsV2Api,
  StudioCloudVcsApi,
  StudioJobAsset,
  StudioJobAssetVariant,
  StudioJobEstimate,
  StudioJobEstimateV2,
  StudioJobKind,
  StudioJobKindV2,
  StudioJobRequest,
  StudioJobRequestV2,
  StudioJobState,
  StudioJobStateV2,
  StudioSessionSummary,
  StudioVcsCommitMeta,
  StudioVcsIndex,
  WatchJobOptions,
} from './types.ts'

/** Sondeo recomendado por el contrato (STUDIO_V1.md 6.5). */
export const STUDIO_JOB_POLL_MS = 3000
export const STUDIO_JOB_TIMEOUT_MS = 15 * 60 * 1000
/** Reintentos seguidos ante 502 asset_copy_failed o errores de red antes de rendirse. */
export const STUDIO_JOB_MAX_RETRIES = 8
/** Maximo de sugerencias que trae un trabajo `assist`. */
export const STUDIO_MAX_SUGGESTIONS = 32
export const STUDIO_MAX_REASON = 280

/** Tope del cuerpo de POST .../jobs (STUDIO_V1.md 6.1), salvo `chat` (STUDIO_V2.md 3). */
export const STUDIO_JOB_BODY_MAX_BYTES = 65536
export const STUDIO_CHAT_BODY_MAX_BYTES = 196608
/** Llamadas a herramientas por respuesta de `chat` (STUDIO_V2.md 4.3.4). */
export const STUDIO_MAX_CHAT_TOOL_CALLS = 16
/** Firma opaca de una llamada (URiT 3.2), hasta 32768 caracteres. */
export const STUDIO_MAX_TOOL_SIGNATURE = 32768
/** Notas que puede traer un `compose` (STUDIO_V2.md 4.1). */
export const STUDIO_MAX_COMPOSE_NOTES = 1024
export const STUDIO_MAX_ANALYSIS_CHORDS = 2048
export const STUDIO_MAX_CHORD_NAME = 16
export const STUDIO_TOOL_CALL_ID_RE = /^call_[A-Za-z0-9_-]{1,40}$/

const JOB_KINDS: readonly StudioJobKind[] = ['master', 'separate', 'generate', 'assist']
const JOB_KINDS_V2: readonly StudioJobKindV2[] = [...JOB_KINDS, 'compose', 'analyze', 'chat', 'brief', 'sfx', 'isolate', 'accompany']
/** Topes de las listas y textos de `brief` (STUDIO_V2.md 4.7). */
const BRIEF_MAX_LIST_ITEMS = 12
const BRIEF_MAX_LIST_ITEM = 40
const BRIEF_MAX_SUMMARY = 1200
const BRIEF_MAX_STYLE = 120
const JOB_ASSET_KINDS: readonly StudioJobAsset['kind'][] = ['master', 'stem', 'generated']

const ASSET_MIME: Record<string, string> = { wav: 'audio/wav', flac: 'audio/flac', mp3: 'audio/mpeg' }

// ---------------------------------------------------------------------------
// Errores
// ---------------------------------------------------------------------------

const MESSAGES: Record<string, string> = {
  missing_token: 'Tu sesión de nube no está activa. Vuelve a entrar con Google.',
  invalid_token: 'Tu sesión de nube venció o no es válida. Vuelve a entrar con Google.',
  not_a_member: 'No eres integrante de esta banda en la nube.',
  not_an_editor: 'Tu rol no permite esto en el Estudio: guardar sesiones y audios es de Owner, Director musical, Músico e Ingeniero de sonido; borrar sesiones y lanzar trabajos de IA, solo de Owner y Director musical.',
  bad_band: 'La banda no es válida para la nube del Estudio.',
  bad_session_id: 'El id de la sesión no es válido para la nube.',
  bad_session: 'La nube rechazó la sesión: el documento no cumple el formato del Estudio.',
  bad_asset: 'El nombre de un audio no es válido para la nube.',
  bad_job: 'La nube rechazó el trabajo: revisa los datos e intenta de nuevo.',
  empty_body: 'El audio que se intentó subir está vacío.',
  incomplete_upload: 'La subida de un audio quedó incompleta. Reintenta.',
  no_asset: 'Falta un audio de esta sesión en la nube.',
  no_job: 'Ese trabajo ya no existe en la nube.',
  missing_asset: 'Falta subir un audio antes de guardar la sesión. Reintenta el guardado.',
  asset_exists: 'Ya hay en la nube un audio distinto con ese nombre. Un audio no se puede reemplazar.',
  length_required: 'El navegador no informó el tamaño del audio. Reintenta.',
  session_conflict: 'Otra persona guardó esta sesión mientras editabas. Recarga la sesión o guarda la tuya como copia.',
  session_too_large: 'La sesión supera 1 MB, el máximo que admite la nube. Quita clips, notas o audios sin uso.',
  document_too_large: 'La sesión supera 1 MB, el máximo que admite la nube. Quita clips, notas o audios sin uso.',
  job_too_large: 'La petición es demasiado grande para la nube del Estudio. Si es el chat, empieza una conversación nueva.',
  file_too_large: 'Un audio supera los 200 MB que admite la nube.',
  bad_upload: 'La nube rechazó la subida por partes del audio. Reintenta.',
  bad_part: 'Una parte del audio no llegó completa a la nube. Reintenta.',
  no_upload: 'La subida del audio se cortó y la nube ya no la tiene. Reintenta desde el principio.',
  not_audio: 'La nube solo acepta archivos de audio.',
  bad_range: 'La nube no pudo entregar ese tramo del audio.',
  precondition_required: 'El guardado no indicó sobre qué versión se editó. Recarga la sesión.',
  quota_exceeded: 'La banda llegó al tope de gasto de IA de este mes. El trabajo no se lanzó.',
  not_a_spender: 'Tu cuenta no está en la lista de quienes pueden lanzar trabajos de IA en la nube de Bandait.',
  usage_busy: 'La nube no pudo anotar el gasto en este momento. El trabajo no se lanzó: reintenta.',
  too_many_assets: 'Esta sesión ya tiene en la nube el máximo de audios (320). Borra la sesión de la nube o usa una nueva.',
  provider_failed: 'El proveedor de IA rechazó el trabajo. Reintenta en unos minutos.',
  asset_copy_failed: 'No se pudo copiar un audio del proveedor a la nube. Se reintenta solo.',
  auth_unavailable: 'La nube no pudo verificar tu sesión en este momento. Reintenta en un rato.',
  network: 'No hay conexión con la nube del Estudio. Revisa tu internet y reintenta.',
  bad_response: 'La nube devolvió una respuesta que el Estudio no entiende.',
  size_mismatch: 'Un audio descargado no tiene el tamaño esperado. Reintenta.',
  aborted: 'La operación se canceló.',
  timeout: 'El trabajo tarda más de lo normal. Vuelve a consultarlo más tarde: el resultado queda guardado en la nube.',
  no_commit: 'Ese snapshot o versión ya no existe en la nube.',
  bad_vcs: 'Los datos de versión o rama no son válidos.',
  vcs_corrupt: 'El índice de versiones de la nube está dañado.',
  vcs_conflict: 'Otro integrante creó una versión al mismo tiempo. Reintenta para integrar tu snapshot.',
  commit_conflict: 'Ya existe un snapshot con ese identificador.',
  too_many_branches: 'La sesión ya tiene 16 ramas en la nube. Borra una rama que no uses antes de crear otra.',
  no_branch: 'Esa rama ya no existe en la nube.',
  branch_protected: 'La rama main no se puede borrar.',
  session_exists: 'La banda ya tiene en la nube una sesión con ese id. No se trasladó para no pisarla.',
  bad_import: 'La nube rechazó el traslado de la sesión.',
  too_many_objects: 'La sesión tiene demasiados archivos para trasladarla de una vez (máximo 450).',
}

export function studioCloudErrorMessage(code: string, status = 0): string {
  if (code === 'no_session') {
    return status === 404 ? 'Esta sesión del Estudio no existe en la nube.' : 'Necesitas una sesión de nube activa para usar el Estudio en la nube.'
  }
  if (code === 'provider_unavailable') {
    return status === 501
      ? 'Ese proveedor todavía no tiene acceso por API. Elige otro.'
      : 'Ese proveedor de IA no está configurado en la nube de Bandait.'
  }
  if (MESSAGES[code]) return MESSAGES[code]
  if (status === 401) return MESSAGES.invalid_token
  if (status === 403) return 'La nube no te permite hacer esto en esta banda.'
  if (status === 412) return MESSAGES.session_conflict
  if (status === 429) return MESSAGES.quota_exceeded
  if (status >= 500) return `La nube del Estudio falló (HTTP ${status}). Reintenta en un rato.`
  return `La nube del Estudio respondió con un error (${code || `HTTP ${status}`}).`
}

function studioError(code: string, status: number, detail?: string): StemCloudError {
  const message = studioCloudErrorMessage(code, status)
  return new StemCloudError(code, status, detail ? `${message} ${detail}` : message)
}

function rethrow(err: unknown): never {
  if (err instanceof StemCloudError) throw studioError(err.code, err.status)
  throw err
}

async function auth(target: CloudTarget): Promise<Record<string, string>> {
  try {
    return await authHeaders(target)
  } catch (err) {
    rethrow(err)
  }
}

async function request(target: CloudTarget, url: string, init: RequestInit): Promise<Response> {
  try {
    return await send(target, url, init)
  } catch (err) {
    if (init.signal?.aborted) throw studioError('aborted', 0)
    rethrow(err)
  }
}

/** Texto de `provider_unavailable` con `detail` `listen_disabled` (STUDIO_V2.md 4.3.5). */
export const LISTEN_DISABLED_MESSAGE =
  'Escuchar audio no está habilitado en la nube de Bandait. En el chat, envía el mensaje sin el fragmento; para generar, usa el texto que describe las pistas.'

async function failure(res: Response): Promise<StemCloudError> {
  // `detail` (opcional) precisa el error; failFrom solo lee `error`.
  const detail = await res
    .clone()
    .json()
    .then((b: unknown) => (isObject(b) && typeof b.detail === 'string' ? b.detail : null))
    .catch(() => null)
  const err = await failFrom(res)
  if (err.code === 'provider_unavailable' && detail === 'listen_disabled') return new StemCloudError(err.code, err.status, LISTEN_DISABLED_MESSAGE)
  if (err.code === 'provider_failed' && detail === 'provider_quota') return new StemCloudError(err.code, err.status, PROVIDER_QUOTA_MESSAGE)
  return studioError(err.code, err.status)
}

/** `provider_failed` con `detail` `provider_quota` (STUDIO_V2.md 4.8): cuota o tope de URiT IA. */
export const PROVIDER_QUOTA_MESSAGE =
  'URiT IA llegó a su cuota o a su tope de gasto. El trabajo no se lanzó ni se cobró: prueba con Music AI o vuelve más tarde.'

async function jsonBody(res: Response): Promise<unknown> {
  try {
    return (await res.json()) as unknown
  } catch {
    throw studioError('bad_response', res.status)
  }
}

// ---------------------------------------------------------------------------
// URLs
// ---------------------------------------------------------------------------

export function studioUrl(target: CloudTarget): string {
  return `${target.baseUrl.replace(/\/+$/, '')}/v1/bands/${encodeURIComponent(target.band)}/studio`
}

function sessionUrl(target: CloudTarget, sessionId: string): string {
  // Los ids que empiezan por '_' estan reservados en R2 (studio/_usage).
  if (!isStudioId(sessionId) || sessionId.startsWith('_')) throw studioError('bad_session_id', 400)
  return `${studioUrl(target)}/${encodeURIComponent(sessionId)}`
}

function assetUrl(target: CloudTarget, sessionId: string, file: string): string {
  const base = sessionUrl(target, sessionId)
  const ext = assetExtension(file)
  if (ext === null || !isStudioId(file.slice(0, file.length - ext.length - 1))) throw studioError('bad_asset', 400)
  return `${base}/assets/${encodeURIComponent(file)}`
}

function jobUrl(target: CloudTarget, sessionId: string, jobId: string): string {
  const base = sessionUrl(target, sessionId)
  if (!isStudioId(jobId)) throw studioError('bad_job', 400)
  return `${base}/jobs/${encodeURIComponent(jobId)}`
}

// ---------------------------------------------------------------------------
// Sesiones
// ---------------------------------------------------------------------------

type Raw = Record<string, unknown>

function isObject(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export async function listSessions(target: CloudTarget): Promise<CloudSessionSummary[]> {
  const headers = await auth(target)
  const res = await request(target, studioUrl(target), { method: 'GET', headers, cache: 'no-store' })
  if (!res.ok) throw await failure(res)
  const body = await jsonBody(res)
  if (!isObject(body) || !Array.isArray(body.sessions)) throw studioError('bad_response', res.status)
  const out: CloudSessionSummary[] = []
  for (const item of body.sessions) {
    // Defensivo: una entrada que no se entiende se omite, no tumba la lista.
    if (!isObject(item) || !isStudioId(item.id)) continue
    out.push({
      id: item.id,
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : item.id,
      songId: typeof item.song_id === 'string' && item.song_id ? item.song_id : null,
      updatedAt: typeof item.updated_at === 'string' ? item.updated_at : '',
    })
  }
  return out
}

function parseCloudSession(raw: unknown, status: number): StudioSession {
  try {
    return parseSession(raw)
  } catch (err) {
    if (err instanceof StudioSessionError) throw studioError('bad_response', status, `(${err.message})`)
    throw err
  }
}

export async function getSession(target: CloudTarget, sessionId: string): Promise<CloudSession | null> {
  const url = `${sessionUrl(target, sessionId)}/session`
  const headers = await auth(target)
  const res = await request(target, url, { method: 'GET', headers, cache: 'no-store' })
  if (res.status === 404) {
    const err = await failFrom(res)
    if (err.code === 'no_session' || err.code === '') return null
    throw studioError(err.code, err.status)
  }
  if (!res.ok) throw await failure(res)
  const etag = res.headers.get('ETag')
  if (!etag) throw studioError('bad_response', res.status)
  const session = parseCloudSession(await jsonBody(res), res.status)
  if (session.id !== sessionId) throw studioError('bad_response', res.status)
  return { session, etag }
}

export async function putSession(target: CloudTarget, session: StudioSession, options: PutSessionOptions): Promise<CloudSession> {
  const url = `${sessionUrl(target, session.id)}/session`
  // Valida antes de salir a la red: un documento invalido lanza StudioSessionError aqui.
  const body = sessionToJson(session)
  const headers = await auth(target)
  headers['Content-Type'] = 'application/json'
  if (options.ifMatch === null) headers['If-None-Match'] = '*'
  else headers['If-Match'] = options.ifMatch
  const res = await request(target, url, { method: 'PUT', headers, body })
  if (!res.ok) throw await failure(res)
  const etag = res.headers.get('ETag')
  if (!etag) throw studioError('bad_response', res.status)
  // El Worker devuelve el documento guardado, con su updated_at y updated_by.
  return { session: parseCloudSession(await jsonBody(res), res.status), etag }
}

export async function deleteSession(target: CloudTarget, sessionId: string): Promise<number> {
  const url = sessionUrl(target, sessionId)
  const headers = await auth(target)
  const res = await request(target, url, { method: 'DELETE', headers })
  if (!res.ok) throw await failure(res)
  try {
    const body = (await res.json()) as { deleted?: unknown }
    return finite(body.deleted) ? body.deleted : 0
  } catch {
    return 0
  }
}

/**
 * Trae una sesion del workspace personal (`me`) de quien llama a la banda de `target`
 * (STUDIO_V2.md 3.2). El Worker copia documento, audios y VCS dentro de R2; con `move` borra la
 * copia personal al terminar. `target.band` debe ser el uuid de una banda compartida.
 */
export async function importSessionFromPersonal(target: CloudTarget, sessionId: string, move: boolean): Promise<{ copied: number; removed: number }> {
  if (target.band === 'me') throw studioError('bad_band', 400)
  const url = `${sessionUrl(target, sessionId)}/import`
  const headers = await auth(target)
  const res = await request(target, url, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'me', move }),
  })
  if (!res.ok) throw await failure(res)
  const body = await jsonBody(res)
  if (!isObject(body) || body.session !== sessionId) throw studioError('bad_response', res.status)
  return { copied: count(body.copied), removed: count(body.removed) }
}

// ---------------------------------------------------------------------------
// Limpieza de audios sin usar (STUDIO_V2.md 3.1)
// ---------------------------------------------------------------------------

function count(value: unknown): number {
  return finite(value) && value >= 0 ? Math.floor(value) : 0
}

export function parseCleanupReport(raw: unknown, status: number): StudioCleanupReport {
  if (!isObject(raw) || !finite(raw.orphans) || !finite(raw.bytes)) throw studioError('bad_response', status)
  const blocked = raw.blocked === 'session_unreadable' || raw.blocked === 'incomplete' ? raw.blocked : null
  return {
    orphans: count(raw.orphans),
    bytes: count(raw.bytes),
    sample: Array.isArray(raw.sample) ? raw.sample.filter((s): s is string => typeof s === 'string').slice(0, 20) : [],
    sessions: count(raw.sessions),
    protectedSessions: count(raw.protected_sessions),
    complete: raw.complete === true && blocked === null,
    blocked,
    deleted: count(raw.deleted),
    deletedBytes: count(raw.deleted_bytes),
  }
}

async function cleanupCall(target: CloudTarget, method: 'GET' | 'POST'): Promise<StudioCleanupReport> {
  const headers = await auth(target)
  const res = await request(target, `${studioUrl(target)}/_cleanup`, { method, headers, cache: 'no-store' })
  if (!res.ok) throw await failure(res)
  return parseCleanupReport(await jsonBody(res), res.status)
}

/** `GET .../studio/_cleanup`: cuantos audios sin usar hay en la nube de la banda. No borra nada. */
export function inspectOrphans(target: CloudTarget): Promise<StudioCleanupReport> {
  return cleanupCall(target, 'GET')
}

/** `POST .../studio/_cleanup`: borra los audios sin usar. Solo Owner o Director musical. */
export function cleanOrphans(target: CloudTarget): Promise<StudioCleanupReport> {
  return cleanupCall(target, 'POST')
}

// ---------------------------------------------------------------------------
// Audios
// ---------------------------------------------------------------------------

/**
 * Desde este tamano el audio sube por partes (STUDIO_V2.md 3.3): Cloudflare corta en el borde todo
 * cuerpo de mas de 100 MB (Free y Pro) con un 413 sin CORS, que el navegador ve como error de red.
 */
export const STUDIO_MULTIPART_THRESHOLD_BYTES = 90 * 1024 * 1024
/** Reintentos de una parte ante un corte de red o un 5xx: en una tablet por Wi-Fi pasa. */
const PART_ATTEMPTS = 3

export async function putAsset(target: CloudTarget, sessionId: string, file: string, data: Blob): Promise<{ file: string; size: number }> {
  const url = assetUrl(target, sessionId, file)
  if (data.size === 0) throw studioError('empty_body', 400)
  if (data.size > STUDIO_MAX_ASSET_BYTES) throw studioError('file_too_large', 413)
  if (data.size > STUDIO_MULTIPART_THRESHOLD_BYTES) return putAssetInParts(target, url, file, data)
  const headers = await auth(target)
  headers['Content-Type'] = ASSET_MIME[assetExtension(file) ?? ''] ?? 'application/octet-stream'
  // El navegador pone Content-Length a partir del Blob.
  const res = await request(target, url, { method: 'PUT', headers, body: data })
  if (!res.ok) throw await failure(res)
  try {
    const body = (await res.json()) as { size?: unknown }
    return { file, size: finite(body.size) ? body.size : data.size }
  } catch {
    return { file, size: data.size }
  }
}

/** Subida por partes (STUDIO_V2.md 3.3): abrir, una parte a la vez, cerrar; si algo falla, abandona. */
async function putAssetInParts(target: CloudTarget, url: string, file: string, data: Blob): Promise<{ file: string; size: number }> {
  const jsonInit = async (body: unknown): Promise<RequestInit> => ({
    method: 'POST',
    headers: { ...(await auth(target)), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const opened = await request(target, `${url}?uploads`, await jsonInit({ size: data.size }))
  if (!opened.ok) throw await failure(opened)
  const o = await jsonBody(opened)
  if (!isObject(o)) throw studioError('bad_response', opened.status)
  // El audio ya estaba en la nube con ese tamano: no hay nada que subir.
  if (o.complete === true) return { file, size: finite(o.size) ? o.size : data.size }
  const uploadId = o.upload_id
  const partSize = o.part_size
  const count = o.parts
  if (typeof uploadId !== 'string' || !uploadId || !finite(partSize) || partSize < 1 || !finite(count) || count !== Math.ceil(data.size / partSize)) {
    throw studioError('bad_response', opened.status)
  }
  const query = `upload_id=${encodeURIComponent(uploadId)}`
  try {
    const parts: { part: number; etag: string }[] = []
    for (let n = 1; n <= count; n++) {
      const chunk = data.slice((n - 1) * partSize, Math.min(n * partSize, data.size))
      let res: Response | null = null
      for (let attempt = 1; ; attempt++) {
        try {
          res = await request(target, `${url}?${query}&part=${n}`, { method: 'PUT', headers: await auth(target), body: chunk })
        } catch (err) {
          if (attempt >= PART_ATTEMPTS || !(err instanceof StemCloudError) || err.code !== 'network') throw err
          continue
        }
        if (res.ok || res.status < 500 || attempt >= PART_ATTEMPTS) break
      }
      if (!res || !res.ok) throw res ? await failure(res) : studioError('network', 0)
      const p = await jsonBody(res)
      if (!isObject(p) || typeof p.etag !== 'string' || !p.etag) throw studioError('bad_response', res.status)
      parts.push({ part: n, etag: p.etag })
    }
    const done = await request(target, `${url}?${query}&complete`, await jsonInit({ size: data.size, parts }))
    if (!done.ok) throw await failure(done)
    const body = await jsonBody(done)
    return { file, size: isObject(body) && finite(body.size) ? body.size : data.size }
  } catch (err) {
    // Sin abandonar, R2 la borra sola a los 7 dias; abandonarla libera el espacio ya.
    void auth(target)
      .then((headers) => request(target, `${url}?${query}`, { method: 'DELETE', headers }))
      .catch(() => {})
    throw err
  }
}

export async function getAsset(target: CloudTarget, sessionId: string, file: string, signal?: AbortSignal): Promise<Blob> {
  const url = assetUrl(target, sessionId, file)
  const headers = await auth(target)
  const res = await request(target, url, { method: 'GET', headers, cache: 'no-store', signal })
  if (!res.ok) throw await failure(res)
  let blob: Blob
  try {
    blob = await res.blob()
  } catch {
    throw studioError(signal?.aborted ? 'aborted' : 'network', 0)
  }
  const type = ASSET_MIME[assetExtension(file) ?? '']
  return type && blob.type !== type ? new Blob([blob], { type }) : blob
}

// ---------------------------------------------------------------------------
// Trabajos: traduccion al cable
// ---------------------------------------------------------------------------

function nullableNumber(value: number | null): number | null {
  return finite(value) ? value : null
}

function metricsToWire(metrics: MixMetrics): Raw {
  return {
    target_lufs: metrics.targetLufs,
    master: { lufs: nullableNumber(metrics.master.lufs), true_peak_db: nullableNumber(metrics.master.truePeakDb) },
    tracks: metrics.tracks.map((t) => ({
      track_id: t.trackId,
      name: t.name,
      role: t.role,
      lufs: nullableNumber(t.lufs),
      true_peak_db: nullableNumber(t.truePeakDb),
      bands: t.bands
        ? { low_db: t.bands.lowDb, low_mid_db: t.bands.lowMidDb, high_mid_db: t.bands.highMidDb, high_db: t.bands.highDb }
        : null,
      volume_db: t.volumeDb,
      pan: t.pan,
      fx: t.fx.map(serializeFx),
    })),
  }
}

/** Cuerpo de POST .../jobs (STUDIO_V1.md 6.1) para una peticion del Hub. */
export function jobRequestToWire(req: StudioJobRequest): Record<string, unknown> {
  switch (req.kind) {
    case 'master':
      return { kind: 'master', asset_id: req.assetId, duration_s: req.durationS, target_lufs: req.targetLufs }
    case 'separate':
      return req.provider
        ? { kind: 'separate', asset_id: req.assetId, duration_s: req.durationS, provider: req.provider }
        : { kind: 'separate', asset_id: req.assetId, duration_s: req.durationS }
    case 'generate':
      return {
        kind: 'generate',
        provider: req.provider,
        prompt: req.prompt,
        duration_s: req.durationS,
        bpm: req.bpm,
        key: req.key,
        instrumental: req.instrumental,
        ...(req.sections && req.sections.length > 0
          ? {
              sections: req.sections.map((s) => ({
                name: s.name,
                duration_ms: Math.round(s.durationMs),
                ...(s.style ? { style: s.style } : {}),
              })),
            }
          : {}),
      }
    case 'assist':
      return { kind: 'assist', metrics: metricsToWire(req.metrics) }
  }
}

function parseSource(raw: unknown): StudioAssetSource | null {
  if (!isObject(raw)) return null
  if (!(STUDIO_PROVIDERS as readonly unknown[]).includes(raw.provider) || !isStudioId(raw.job_id)) return null
  const source: StudioAssetSource = { provider: raw.provider as StudioProvider, jobId: raw.job_id }
  if (typeof raw.prompt === 'string' && raw.prompt !== '') source.prompt = raw.prompt
  return source
}

function parseJobAsset(raw: unknown): StudioJobAsset | null {
  if (!isObject(raw) || !isStudioId(raw.id) || typeof raw.file !== 'string') return null
  const ext = assetExtension(raw.file)
  if (ext === null || raw.file !== `${raw.id}.${ext}`) return null
  const kind = raw.kind as StudioJobAsset['kind']
  if (!JOB_ASSET_KINDS.includes(kind)) return null
  if (!finite(raw.size) || !Number.isInteger(raw.size) || raw.size < 1) return null
  const source = parseSource(raw.source)
  if (!source) return null
  return {
    id: raw.id,
    file: raw.file,
    kind,
    label: typeof raw.label === 'string' ? raw.label : '',
    role: isStemRole(raw.role) ? raw.role : null,
    size: raw.size,
    channels: raw.channels === 1 || raw.channels === 2 ? raw.channels : null,
    sampleRate: finite(raw.sample_rate) && raw.sample_rate > 0 ? raw.sample_rate : null,
    durationS: finite(raw.duration_s) && raw.duration_s > 0 ? raw.duration_s : null,
    source,
    ...(parseJobAssetVariant(raw.variant) ?? {}),
  }
}

/** `variant` de un audio de `accompany` (STUDIO_V2.md 4.9); ausente o ilegible: sin variante. */
function parseJobAssetVariant(raw: unknown): { variant: StudioJobAssetVariant } | null {
  if (!isObject(raw)) return null
  const { index, seed, stem } = raw
  if (!finite(index) || !Number.isInteger(index) || index < 0 || index > 2) return null
  if (stem !== 'mix' && stem !== 'drums' && stem !== 'bass') return null
  return { variant: { index, seed: finite(seed) && Number.isSafeInteger(seed) ? seed : null, stem } }
}

function parseSuggestion(raw: unknown): MixSuggestion | null {
  if (!isObject(raw) || !isStudioId(raw.track_id)) return null
  const reason = typeof raw.reason === 'string' ? raw.reason.trim() : ''
  if (reason.length < 1 || reason.length > STUDIO_MAX_REASON) return null
  const trackId = raw.track_id
  const onMaster = trackId === STUDIO_MASTER_ID
  if (raw.target === 'volume_db') {
    if (!finite(raw.value) || raw.value < STUDIO_VOLUME_DB_MIN || raw.value > STUDIO_VOLUME_DB_MAX) return null
    return { trackId, reason, target: 'volume_db', value: raw.value }
  }
  if (raw.target === 'pan') {
    if (onMaster || !finite(raw.value) || raw.value < -1 || raw.value > 1) return null
    return { trackId, reason, target: 'pan', value: raw.value }
  }
  if (raw.target === 'fx') {
    if (!isStudioFxType(raw.fx_type)) return null
    if (raw.fx_type === 'limiter' && !onMaster) return null
    try {
      const params = partialFxParamsFromWire(raw.fx_type, raw.params ?? {})
      return { trackId, reason, target: 'fx', fxType: raw.fx_type, params } as MixSuggestion
    } catch {
      return null
    }
  }
  return null
}

/**
 * Sugerencias del asistente desde el cable (STUDIO_V1.md 6.4). Descarta las que no cumplen el
 * contrato (rango, limitador fuera del master, paneo en el master) y corta en 32. No comprueba
 * que la pista exista: eso depende de la sesion (jobs.suggestionsForSession).
 */
export function parseMixSuggestions(raw: unknown): MixSuggestion[] {
  if (!Array.isArray(raw)) return []
  const out: MixSuggestion[] = []
  for (const item of raw) {
    const suggestion = parseSuggestion(item)
    if (suggestion) out.push(suggestion)
    if (out.length >= STUDIO_MAX_SUGGESTIONS) break
  }
  return out
}

/** Estado de un trabajo desde el cable (STUDIO_V1.md 6.5). `jobId` es el que se consulto. */
export function parseJobState(raw: unknown, jobId: string, status = 200): StudioJobState {
  if (!isObject(raw)) throw studioError('bad_response', status)
  const kind = raw.kind as StudioJobKind
  if (!JOB_KINDS.includes(kind)) throw studioError('bad_response', status)
  const id = isStudioId(raw.job_id) ? raw.job_id : jobId
  const costUsd = finite(raw.cost_usd) ? raw.cost_usd : null
  if (raw.status === 'SUCCEEDED') {
    if (kind === 'assist') return { status: 'SUCCEEDED', jobId: id, kind, suggestions: parseMixSuggestions(raw.suggestions), costUsd }
    if (!Array.isArray(raw.assets)) throw studioError('bad_response', status)
    const assets: StudioJobAsset[] = []
    for (const item of raw.assets) {
      const asset = parseJobAsset(item)
      // Un audio que no se entiende no se puede agregar a la sesion: mejor fallar que perderlo en silencio.
      if (!asset) throw studioError('bad_response', status)
      assets.push(asset)
    }
    return { status: 'SUCCEEDED', jobId: id, kind, assets, costUsd }
  }
  if (raw.status === 'FAILED') {
    const error = typeof raw.error === 'string' && raw.error.trim() ? raw.error.trim() : 'El proveedor no pudo terminar el trabajo.'
    return { status: 'FAILED', jobId: id, kind, error }
  }
  if (raw.status === 'IMPORTING') {
    const count = (v: unknown) => (finite(v) && Number.isInteger(v) && v >= 0 ? v : 0)
    const total = count(raw.total)
    return { status: 'IMPORTING', jobId: id, kind, done: Math.min(count(raw.done), total || count(raw.done)), total }
  }
  // STARTED o cualquier estado intermedio del proveedor: sigue en curso.
  return { status: 'STARTED', jobId: id, kind }
}

// ---------------------------------------------------------------------------
// Trabajos: HTTP
// ---------------------------------------------------------------------------

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length
}

async function postJobBody(
  target: CloudTarget,
  sessionId: string,
  wire: Record<string, unknown>,
  estimate: boolean,
  jobId?: string,
): Promise<{ body: unknown; status: number }> {
  const query = estimate ? '?estimate=1' : jobId ? `?job_id=${encodeURIComponent(jobId)}` : ''
  const url = `${sessionUrl(target, sessionId)}/jobs${query}`
  const body = JSON.stringify(wire)
  // El Worker responderia 400 bad_job; se corta antes para dar un mensaje que sirva.
  const limit = wire.kind === 'chat' ? STUDIO_CHAT_BODY_MAX_BYTES : STUDIO_JOB_BODY_MAX_BYTES
  if (utf8Bytes(body) > limit) throw studioError('job_too_large', 400)
  const headers = await auth(target)
  headers['Content-Type'] = 'application/json'
  const res = await request(target, url, { method: 'POST', headers, body })
  if (!res.ok) throw await failure(res)
  return { body: await jsonBody(res), status: res.status }
}

function postJob(target: CloudTarget, sessionId: string, req: StudioJobRequest, estimate: boolean, jobId?: string): Promise<{ body: unknown; status: number }> {
  return postJobBody(target, sessionId, jobRequestToWire(req), estimate, jobId)
}

/**
 * `jobId` (opcional, `job_...`) hace el POST idempotente (STUDIO_V1.md 6.1): repetirlo con el
 * mismo id no lanza ni cobra otro trabajo. Quien lo elige puede consultar ese id aunque la
 * respuesta del POST se pierda.
 */
export async function startJob(target: CloudTarget, sessionId: string, req: StudioJobRequest, jobId?: string): Promise<StudioJobState> {
  const { body, status } = await postJob(target, sessionId, req, false, jobId)
  if (!isObject(body) || !isStudioId(body.job_id)) throw studioError('bad_response', status)
  return { status: 'STARTED', jobId: body.job_id, kind: req.kind }
}

export async function estimateJob(target: CloudTarget, sessionId: string, req: StudioJobRequest): Promise<StudioJobEstimate> {
  const { body, status } = await postJob(target, sessionId, req, true)
  if (!isObject(body) || !finite(body.estimated_cost_usd) || typeof body.allowed !== 'boolean') throw studioError('bad_response', status)
  return {
    kind: req.kind,
    estimatedCostUsd: body.estimated_cost_usd,
    spentUsd: finite(body.spent_usd) ? body.spent_usd : 0,
    budgetUsd: finite(body.budget_usd) ? body.budget_usd : null,
    allowed: body.allowed,
  }
}

export async function getJob(target: CloudTarget, sessionId: string, jobId: string): Promise<StudioJobState> {
  const url = jobUrl(target, sessionId, jobId)
  const headers = await auth(target)
  const res = await request(target, url, { method: 'GET', headers, cache: 'no-store' })
  if (!res.ok) throw await failure(res)
  return parseJobState(await jsonBody(res), jobId, res.status)
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t)
        resolve()
      },
      { once: true }
    )
  })
}

type PollableState = { status: string; jobId: string; kind: string }

/** Bucle de sondeo comun a watchJob y watchJobV2 (mismo comportamiento que tenia watchJob). */
async function pollJob<S extends PollableState>(
  fetchState: () => Promise<S>,
  timedOut: (state: S) => S,
  options: Omit<WatchJobOptions, 'onState'> & { onState?: (state: S) => void },
): Promise<S | null> {
  const interval = options.intervalMs ?? STUDIO_JOB_POLL_MS
  const timeout = options.timeoutMs ?? STUDIO_JOB_TIMEOUT_MS
  const sleep = options.sleep ?? defaultSleep
  const now = options.now ?? (() => Date.now())
  const since = now()
  let retries = 0
  for (;;) {
    if (options.signal?.aborted) return null
    let state: S
    try {
      state = await fetchState()
      retries = 0
    } catch (err) {
      const retryable = err instanceof StemCloudError && (err.code === 'asset_copy_failed' || err.code === 'network')
      if (!retryable || ++retries > STUDIO_JOB_MAX_RETRIES) throw err
      if (options.signal?.aborted) return null
      await sleep(interval, options.signal)
      continue
    }
    if (options.signal?.aborted) return null
    options.onState?.(state)
    if (state.status === 'SUCCEEDED' || state.status === 'FAILED') return state
    if (now() - since > timeout) {
      // No es un fallo del trabajo: sigue en la nube y se puede volver a consultar con su id.
      const failed = timedOut(state)
      options.onState?.(failed)
      return failed
    }
    await sleep(interval, options.signal)
  }
}

export function watchJob(target: CloudTarget, sessionId: string, jobId: string, options: WatchJobOptions = {}): Promise<StudioJobState | null> {
  return pollJob<StudioJobState>(
    () => getJob(target, sessionId, jobId),
    (state) => ({ status: 'FAILED', jobId: state.jobId, kind: state.kind, error: MESSAGES.timeout, resumable: true }),
    options,
  )
}

// ---------------------------------------------------------------------------
// Trabajos v2 (STUDIO_V2.md seccion 4): compose, analyze y chat
// ---------------------------------------------------------------------------

function noteToWire(n: StudioMidiNote): Raw {
  return { pitch: n.pitch, start: n.start, length: n.length, velocity: n.velocity }
}

function contextTrackToWire(t: ComposeContextTrack): Raw {
  return { role: t.role, name: t.name, notes: t.notes.map(noteToWire) }
}

function toolCallToWire(c: StudioChatToolCall): Raw {
  // `arguments` y `signature` vuelven INTACTOS (STUDIO_V2.md 4.3.1): no se traducen.
  return { id: c.id, name: c.name, arguments: c.arguments, signature: c.signature }
}

function chatMessageToWire(m: StudioChatMessage): Raw {
  if (m.role === 'user') {
    return m.audio ? { role: 'user', text: m.text, audio: { asset_id: m.audio.assetId, duration_s: m.audio.durationS } } : { role: 'user', text: m.text }
  }
  if (m.role === 'model') return { role: 'model', text: m.text, tool_calls: m.toolCalls.map(toolCallToWire) }
  return {
    role: 'tool',
    tool_results: m.toolResults.map((r) => ({ call_id: r.callId, name: r.name, response: { status: r.response.status, message: r.response.message } })),
  }
}

function fxSummaryToWire(fx: StudioFx): Raw {
  const wire = serializeFx(fx)
  return { type: wire.type, bypass: wire.bypass, params: wire.params }
}

function markerToWire(m: StudioMarker): Raw {
  return { id: m.id, beat: m.beat, label: m.label, kind: m.kind }
}

function digestToWire(d: MidiClipDigest): Raw {
  const out: Raw = {
    span_beats: d.spanBeats,
    pitch_classes: d.pitchClasses,
    notes_per_bar: d.notesPerBar,
    grid: d.grid,
    velocity_mean: d.velocityMean,
  }
  if (d.hits) out.hits = d.hits
  if (d.notes) out.notes = d.notes
  return out
}

/** Campos opcionales de la raiz del resumen (4.3.2): solo los que hay. */
function summaryExtrasToWire(s: StudioSessionSummary): Raw {
  const out: Raw = {}
  if (s.chords && s.chords.length > 0) out.chords = s.chords
  if (s.songChart) {
    out.song_chart = {
      title: s.songChart.title,
      key: s.songChart.key,
      bpm: s.songChart.bpm,
      beats_per_bar: s.songChart.beatsPerBar,
      sections: s.songChart.sections.map((x) => ({ label: x.label, kind: x.kind, start_bar: x.startBar, bars: x.bars, chords: x.chords })),
    }
  }
  if (s.mixMeasured) out.mix_measured = { fresh: s.mixMeasured.fresh, master_lufs: s.mixMeasured.masterLufs, master_true_peak_db: s.mixMeasured.masterTruePeakDb }
  return out
}

/** SessionSummary al cable (STUDIO_V2.md 4.3.2). */
export function sessionSummaryToWire(s: StudioSessionSummary): Record<string, unknown> {
  return {
    title: s.title,
    bpm: s.bpm,
    beats_per_bar: s.beatsPerBar,
    key: s.key,
    length_s: s.lengthS,
    playhead_beat: s.playheadBeat,
    selection: { track_id: s.selection.trackId, clip_ids: s.selection.clipIds, context: s.selection.context },
    // Solo con loop activo: un Worker anterior a este campo rechaza claves desconocidas.
    ...(s.loop ? { loop: { start_beat: s.loop.startBeat, end_beat: s.loop.endBeat } } : {}),
    tracks: s.tracks.map((t) => ({
      id: t.id,
      kind: t.kind,
      name: t.name,
      role: t.role,
      volume_db: t.volumeDb,
      pan: t.pan,
      mute: t.mute,
      solo: t.solo,
      reverb_send_db: t.reverbSendDb,
      fx: t.fx.map(fxSummaryToWire),
      instrument: t.instrument ? { type: t.instrument.type, preset: t.instrument.preset, plugin_id: t.instrument.pluginId } : null,
      clips: t.clips.map((c) => ({ id: c.id, start_s: c.startS, length_s: c.lengthS, active: c.active })),
      midi_clips: t.midiClips.map((c) => ({
        id: c.id,
        start_beat: c.startBeat,
        length_beats: c.lengthBeats,
        loop: c.loop,
        note_count: c.noteCount,
        pitch_min: c.pitchMin,
        pitch_max: c.pitchMax,
        ...(c.digest ? { digest: digestToWire(c.digest) } : {}),
        ...(c.muted === true ? { muted: true } : {}),
      })),
      ...(t.mix
        ? {
            mix: {
              lufs: t.mix.lufs,
              true_peak_db: t.mix.truePeakDb,
              bands: t.mix.bands ? { low_db: t.mix.bands.lowDb, low_mid_db: t.mix.bands.lowMidDb, high_mid_db: t.mix.bands.highMidDb, high_db: t.mix.bands.highDb } : null,
              volume_db: t.mix.volumeDb,
            },
          }
        : {}),
    })),
    markers: s.markers.map(markerToWire),
    ...summaryExtrasToWire(s),
    master: {
      volume_db: s.master.volumeDb,
      fx: s.master.fx.map(fxSummaryToWire),
      reverb: { decay_s: s.master.reverb.decayS, return_db: s.master.reverb.returnDb },
    },
  }
}

/** Cuerpo de POST .../jobs para cualquier trabajo (v1 o v2). */
export function jobRequestV2ToWire(req: StudioJobRequestV2): Record<string, unknown> {
  switch (req.kind) {
    case 'compose':
      return {
        kind: 'compose',
        prompt: req.prompt,
        bpm: req.bpm,
        key: req.key,
        beats_per_bar: req.beatsPerBar,
        length_bars: req.lengthBars,
        role: req.role,
        context: req.context.map(contextTrackToWire),
      }
    case 'analyze':
      return { kind: 'analyze', asset_id: req.assetId, duration_s: req.durationS }
    case 'chat':
      return {
        kind: 'chat',
        messages: req.messages.map(chatMessageToWire),
        session_summary: sessionSummaryToWire(req.sessionSummary),
        tool_mode: req.toolMode ?? 'auto',
      }
    case 'brief':
      return {
        kind: 'brief',
        prompt: req.prompt,
        bpm: req.bpm,
        key: req.key,
        beats_per_bar: req.beatsPerBar,
        start_bar: req.startBar,
        bars: req.bars,
        instrumental: req.instrumental,
        tracks: req.tracks.map((t) => ({ name: t.name, role: t.role })),
        metrics: req.metrics
          ? {
              lufs: nullableNumber(req.metrics.lufs),
              true_peak_db: nullableNumber(req.metrics.truePeakDb),
              bands: req.metrics.bands
                ? { low_db: req.metrics.bands.lowDb, low_mid_db: req.metrics.bands.lowMidDb, high_mid_db: req.metrics.bands.highMidDb, high_db: req.metrics.bands.highDb }
                : null,
            }
          : null,
        listen: req.listen.map((l) => ({ asset_id: l.assetId, duration_s: l.durationS, offset_s: l.offsetS })),
      }
    case 'sfx':
      return { kind: 'sfx', prompt: req.prompt, duration_s: req.durationS, loop: req.loop }
    case 'isolate':
      return {
        kind: 'isolate',
        asset_id: req.assetId,
        duration_s: req.durationS,
        ...(req.offsetS !== undefined ? { offset_s: req.offsetS } : {}),
        ...(req.label ? { label: req.label } : {}),
      }
    case 'accompany':
      return {
        kind: 'accompany',
        asset_id: req.assetId,
        offset_s: req.offsetS,
        duration_s: req.durationS,
        prompt: req.prompt,
        bpm: req.bpm,
        key: req.key,
        variants: req.variants,
      }
    default:
      return jobRequestToWire(req)
  }
}

/** Bytes UTF-8 del cuerpo que se mandaria (para recortar el chat antes de pasar el tope). */
export function jobRequestV2Bytes(req: StudioJobRequestV2): number {
  return utf8Bytes(JSON.stringify(jobRequestV2ToWire(req)))
}

function isInt(value: unknown, min: number, max: number): value is number {
  return finite(value) && Number.isInteger(value) && value >= min && value <= max
}

/** Una nota del cable, o null si no cumple la forma de STUDIO_V2.md 2.4. */
function parseWireNote(raw: unknown): StudioMidiNote | null {
  if (!isObject(raw)) return null
  if (!isInt(raw.pitch, 0, 127) || !isInt(raw.velocity, 1, 127)) return null
  if (!finite(raw.start) || raw.start < 0 || raw.start > STUDIO_MAX_BEAT) return null
  if (!finite(raw.length) || raw.length < STUDIO_MIDI_MIN_NOTE_BEATS || raw.length > STUDIO_MAX_BEAT) return null
  return { pitch: raw.pitch, start: raw.start, length: raw.length, velocity: raw.velocity }
}

function parseAnalysis(raw: unknown, status: number): StudioAnalysis {
  if (!isObject(raw)) throw studioError('bad_response', status)
  const markers: StudioAnalysisMarker[] = []
  for (const m of Array.isArray(raw.markers) ? raw.markers : []) {
    if (markers.length >= STUDIO_MAX_MARKERS) break
    if (!isObject(m) || !finite(m.time_s) || m.time_s < 0) continue
    markers.push({
      timeS: m.time_s,
      label: typeof m.label === 'string' ? m.label.trim().slice(0, STUDIO_MAX_MARKER_LABEL) : '',
      kind: isStudioMarkerKind(m.kind) ? m.kind : 'marker',
    })
  }
  const chords: StudioAnalysisChord[] = []
  for (const c of Array.isArray(raw.chords) ? raw.chords : []) {
    if (chords.length >= STUDIO_MAX_ANALYSIS_CHORDS) break
    if (!isObject(c) || !finite(c.start_s) || !finite(c.end_s) || c.start_s < 0 || c.end_s <= c.start_s) continue
    const name = typeof c.name === 'string' ? c.name.trim() : ''
    if (name.length < 1 || name.length > STUDIO_MAX_CHORD_NAME) continue
    chords.push({ startS: c.start_s, endS: c.end_s, name })
  }
  const key = typeof raw.key === 'string' ? raw.key.trim() : ''
  return {
    bpm: finite(raw.bpm) && raw.bpm >= 40 && raw.bpm <= 260 ? raw.bpm : null,
    key: key.length >= 1 && key.length <= STUDIO_MAX_KEY ? key : null,
    beatsPerBar: isInt(raw.beats_per_bar, 1, 12) ? raw.beats_per_bar : 4,
    downbeatS: finite(raw.downbeat_s) && raw.downbeat_s >= 0 ? raw.downbeat_s : null,
    markers,
    chords,
  }
}

/**
 * Llamadas del chat desde el cable. Se conservan TODAS y tal cual (nombre desconocido o argumentos
 * raros incluidos: el Hub las responde 'failed'), porque quitar una rompe la cadena de firmas
 * (STUDIO_V2.md 4.3.4). Lo que no tiene la forma minima (id, nombre, objeto de argumentos) es una
 * respuesta rota del Worker: bad_response.
 */
function parseToolCalls(raw: unknown, status: number): StudioChatToolCall[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > STUDIO_MAX_CHAT_TOOL_CALLS) throw studioError('bad_response', status)
  const seen = new Set<string>()
  return raw.map((c) => {
    if (!isObject(c) || typeof c.id !== 'string' || !STUDIO_TOOL_CALL_ID_RE.test(c.id) || seen.has(c.id)) throw studioError('bad_response', status)
    if (typeof c.name !== 'string' || c.name.length < 1 || c.name.length > 128) throw studioError('bad_response', status)
    const args = c.arguments === undefined || c.arguments === null ? {} : c.arguments
    if (!isObject(args)) throw studioError('bad_response', status)
    const signature = typeof c.signature === 'string' && c.signature.length <= STUDIO_MAX_TOOL_SIGNATURE ? c.signature : null
    if (typeof c.signature === 'string' && signature === null) throw studioError('bad_response', status)
    seen.add(c.id)
    return { id: c.id, name: c.name, arguments: args, signature }
  })
}

function briefText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function briefList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim().slice(0, BRIEF_MAX_LIST_ITEM))
    .slice(0, BRIEF_MAX_LIST_ITEMS)
}

/** Resultado de `brief` desde el cable (STUDIO_V2.md 4.7). Sin prompt es una respuesta rota. */
export function parseBrief(raw: unknown, status: number): StudioBrief {
  if (!isObject(raw)) throw studioError('bad_response', status)
  const lyriaPrompt = briefText(raw.lyria_prompt, STUDIO_MAX_PROMPT)
  if (!lyriaPrompt) throw studioError('bad_response', status)
  const key = briefText(raw.key, STUDIO_MAX_KEY)
  return {
    lyriaPrompt,
    summaryEs: briefText(raw.summary_es, BRIEF_MAX_SUMMARY),
    key: key || null,
    bpm: finite(raw.bpm) && raw.bpm >= 40 && raw.bpm <= 260 ? raw.bpm : 0,
    intensity: isInt(raw.intensity, 0, 10) ? raw.intensity : null,
    style: briefText(raw.style, BRIEF_MAX_STYLE),
    instrumentsPresent: briefList(raw.instruments_present),
    instrumentsToAdd: briefList(raw.instruments_to_add),
    instrumentsToAvoid: briefList(raw.instruments_to_avoid),
  }
}

/** Estado de cualquier trabajo (v1 o v2) desde el cable. `jobId` es el que se consulto. */
export function parseJobStateV2(raw: unknown, jobId: string, status = 200): StudioJobStateV2 {
  if (!isObject(raw)) throw studioError('bad_response', status)
  const kind = raw.kind as StudioJobKindV2
  if (!JOB_KINDS_V2.includes(kind)) throw studioError('bad_response', status)
  if (kind !== 'compose' && kind !== 'analyze' && kind !== 'chat' && kind !== 'brief' && kind !== 'sfx' && kind !== 'isolate' && kind !== 'accompany') {
    return parseJobState(raw, jobId, status)
  }
  const id = isStudioId(raw.job_id) ? raw.job_id : jobId
  const costUsd = finite(raw.cost_usd) ? raw.cost_usd : null
  if (kind === 'accompany' && raw.status === 'IMPORTING') {
    const count = (v: unknown) => (finite(v) && Number.isInteger(v) && v >= 0 ? v : 0)
    const total = count(raw.total)
    return { status: 'IMPORTING', jobId: id, kind, done: Math.min(count(raw.done), total || count(raw.done)), total }
  }
  if (raw.status === 'SUCCEEDED') {
    if (kind === 'sfx' || kind === 'isolate' || kind === 'accompany') {
      if (!Array.isArray(raw.assets)) throw studioError('bad_response', status)
      const assets: StudioJobAsset[] = []
      for (const item of raw.assets) {
        const asset = parseJobAsset(item)
        if (!asset) throw studioError('bad_response', status)
        assets.push(asset)
      }
      return { status: 'SUCCEEDED', jobId: id, kind, assets, costUsd }
    }
    if (kind === 'compose') {
      if (!finite(raw.length_beats) || raw.length_beats < STUDIO_MIDI_MIN_CLIP_BEATS || raw.length_beats > STUDIO_MAX_BEAT) throw studioError('bad_response', status)
      if (!Array.isArray(raw.notes)) throw studioError('bad_response', status)
      const notes: StudioMidiNote[] = []
      for (const item of raw.notes) {
        if (notes.length >= STUDIO_MAX_COMPOSE_NOTES) break
        // Defensivo: una nota invalida se descarta; el Hub normaliza otra vez al crear el clip.
        const note = parseWireNote(item)
        if (note) notes.push(note)
      }
      const description = typeof raw.description === 'string' ? raw.description.trim() : ''
      return { status: 'SUCCEEDED', jobId: id, kind, notes, lengthBeats: raw.length_beats, description, costUsd }
    }
    if (kind === 'analyze') return { status: 'SUCCEEDED', jobId: id, kind, analysis: parseAnalysis(raw.analysis, status), costUsd }
    if (kind === 'brief') return { status: 'SUCCEEDED', jobId: id, kind, brief: parseBrief(raw.brief, status), costUsd }
    const reply = typeof raw.reply === 'string' && raw.reply.trim() ? raw.reply : null
    return { status: 'SUCCEEDED', jobId: id, kind, reply, toolCalls: parseToolCalls(raw.tool_calls, status), costUsd }
  }
  if (raw.status === 'FAILED') {
    const error = typeof raw.error === 'string' && raw.error.trim() ? raw.error.trim() : 'El proveedor no pudo terminar el trabajo.'
    return { status: 'FAILED', jobId: id, kind, error }
  }
  // compose, analyze y chat no tienen IMPORTING: cualquier otro estado sigue en curso.
  return { status: 'STARTED', jobId: id, kind }
}

/** Como startJob, con los trabajos de v2. `chat` admite un cuerpo de hasta 192 KB. */
export async function startJobV2(target: CloudTarget, sessionId: string, req: StudioJobRequestV2, jobId?: string): Promise<StudioJobStateV2> {
  const { body, status } = await postJobBody(target, sessionId, jobRequestV2ToWire(req), false, jobId)
  if (!isObject(body) || !isStudioId(body.job_id)) throw studioError('bad_response', status)
  return { status: 'STARTED', jobId: body.job_id, kind: req.kind }
}

export async function estimateJobV2(target: CloudTarget, sessionId: string, req: StudioJobRequestV2): Promise<StudioJobEstimateV2> {
  const { body, status } = await postJobBody(target, sessionId, jobRequestV2ToWire(req), true)
  if (!isObject(body) || !finite(body.estimated_cost_usd) || typeof body.allowed !== 'boolean') throw studioError('bad_response', status)
  return {
    kind: req.kind,
    estimatedCostUsd: body.estimated_cost_usd,
    spentUsd: finite(body.spent_usd) ? body.spent_usd : 0,
    budgetUsd: finite(body.budget_usd) ? body.budget_usd : null,
    allowed: body.allowed,
    // Solo chat y brief (STUDIO_V2.md 4.3 y 4.7): un Worker anterior no lo manda = no escucha.
    ...(req.kind === 'chat' || req.kind === 'brief' ? { listen: body.listen === true } : {}),
  }
}

export async function getJobV2(target: CloudTarget, sessionId: string, jobId: string): Promise<StudioJobStateV2> {
  const url = jobUrl(target, sessionId, jobId)
  const headers = await auth(target)
  const res = await request(target, url, { method: 'GET', headers, cache: 'no-store' })
  if (!res.ok) throw await failure(res)
  return parseJobStateV2(await jsonBody(res), jobId, res.status)
}

export function watchJobV2(
  target: CloudTarget,
  sessionId: string,
  jobId: string,
  options: Omit<WatchJobOptions, 'onState'> & { onState?: (state: StudioJobStateV2) => void } = {},
): Promise<StudioJobStateV2 | null> {
  return pollJob<StudioJobStateV2>(
    () => getJobV2(target, sessionId, jobId),
    (state) => ({ status: 'FAILED', jobId: state.jobId, kind: state.kind, error: MESSAGES.timeout, resumable: true }),
    options,
  )
}

void ({ startJobV2, estimateJobV2, getJobV2, watchJobV2 } satisfies StudioCloudJobsV2Api)

void ({ inspectOrphans, cleanOrphans } satisfies StudioCloudCleanupApi)

// ---------------------------------------------------------------------------
// Control de versiones del Estudio (STUDIO_V2.md 7.2)
// ---------------------------------------------------------------------------

function parseWireCommitMeta(raw: unknown): StudioVcsCommitMeta | null {
  if (!isObject(raw) || !isStudioId(raw.id) || typeof raw.branch !== 'string') return null
  return {
    id: raw.id,
    branch: raw.branch,
    parentId: isStudioId(raw.parent_id) ? raw.parent_id : null,
    message: typeof raw.message === 'string' ? raw.message : '',
    authorId: typeof raw.author_id === 'string' ? raw.author_id : null,
    authorName: typeof raw.author_name === 'string' ? raw.author_name : '',
    createdAt: typeof raw.created_at === 'string' ? raw.created_at : '',
    trackCount: finite(raw.track_count) ? Math.max(0, Math.floor(raw.track_count)) : 0,
    bpm: finite(raw.bpm) ? raw.bpm : 120,
    key: typeof raw.key === 'string' ? raw.key : null,
    assetFiles: Array.isArray(raw.asset_files) ? raw.asset_files.filter((f): f is string => typeof f === 'string') : [],
  }
}

export function parseVcsIndexWire(raw: unknown, etag: string | null, status = 200): StudioVcsIndex {
  if (!isObject(raw) || raw.version !== 1 || !isObject(raw.branches) || !Array.isArray(raw.commits)) {
    throw studioError('bad_response', status)
  }
  const branches: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw.branches)) {
    if (typeof v === 'string' && isStudioId(v)) branches[k] = v
  }
  const commits: StudioVcsCommitMeta[] = []
  for (const item of raw.commits) {
    const parsed = parseWireCommitMeta(item)
    if (parsed) commits.push(parsed)
  }
  const protectedAssets = Array.isArray(raw.protected_assets)
    ? raw.protected_assets.filter((f): f is string => typeof f === 'string')
    : []
  return { version: 1, branches, commits, protectedAssets, etag }
}

export async function getVcs(target: CloudTarget, sessionId: string): Promise<StudioVcsIndex> {
  const url = `${sessionUrl(target, sessionId)}/vcs`
  const headers = await auth(target)
  const res = await request(target, url, { method: 'GET', headers, cache: 'no-store' })
  if (!res.ok) throw await failure(res)
  return parseVcsIndexWire(await jsonBody(res), res.headers.get('ETag'), res.status)
}

export async function postVcs(
  target: CloudTarget,
  sessionId: string,
  options: PostStudioVcsOptions,
): Promise<{ commit: StudioVcsCommitMeta; vcs: StudioVcsIndex }> {
  const url = `${sessionUrl(target, sessionId)}/vcs`
  const sessionWire = JSON.parse(sessionToJson(options.session)) as unknown
  const payload: Record<string, unknown> = {
    branch: options.branch,
    message: options.message,
    author_name: options.authorName ?? '',
    ...(options.parentId !== undefined ? { parent_id: options.parentId } : {}),
    session: sessionWire,
  }
  const headers = await auth(target)
  headers['Content-Type'] = 'application/json'
  const res = await request(target, url, { method: 'POST', headers, body: JSON.stringify(payload) })
  if (!res.ok) throw await failure(res)
  const body = await jsonBody(res)
  if (!isObject(body)) throw studioError('bad_response', res.status)
  const commit = parseWireCommitMeta(body.commit)
  if (!commit) throw studioError('bad_response', res.status)
  const vcs = parseVcsIndexWire(body.vcs, res.headers.get('ETag'), res.status)
  return { commit, vcs }
}

export async function getCommit(target: CloudTarget, sessionId: string, commitId: string): Promise<StudioSession> {
  if (!isStudioId(commitId)) throw studioError('bad_vcs', 400)
  const url = `${sessionUrl(target, sessionId)}/commits/${encodeURIComponent(commitId)}`
  const headers = await auth(target)
  const res = await request(target, url, { method: 'GET', headers })
  if (!res.ok) throw await failure(res)
  return parseCloudSession(await jsonBody(res), res.status)
}

/** DELETE .../vcs/branches/{branch} (Owner / MusicDirector). Devuelve el indice que queda. */
export async function deleteVcsBranch(target: CloudTarget, sessionId: string, branch: string): Promise<StudioVcsIndex> {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(branch)) throw studioError('bad_vcs', 400)
  const url = `${sessionUrl(target, sessionId)}/vcs/branches/${encodeURIComponent(branch)}`
  const headers = await auth(target)
  const res = await request(target, url, { method: 'DELETE', headers })
  if (!res.ok) throw await failure(res)
  const body = await jsonBody(res)
  if (!isObject(body)) throw studioError('bad_response', res.status)
  return parseVcsIndexWire(body.vcs, res.headers.get('ETag'), res.status)
}

void ({ getVcs, postVcs, getCommit, deleteVcsBranch } satisfies StudioCloudVcsApi)

void ({
  studioUrl,
  studioCloudErrorMessage,
  listSessions,
  getSession,
  putSession,
  deleteSession,
  putAsset,
  getAsset,
  startJob,
  estimateJob,
  getJob,
  watchJob,
} satisfies StudioCloudApi)
