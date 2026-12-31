/**
 * Referencia de YouTube para estudiar covers (docs/PLAN_REFERENCIA_COVERS_YOUTUBE.md,
 * WORKSPACE_V2 2 `youtubeRef`). Logica pura (enlace -> videoId, normalizacion) y los clientes de
 * las rutas del Worker `bandait-stems`: GET /v1/youtube/search y GET /v1/link-audio.
 *
 * Nunca se descarga audio de YouTube: solo se guarda el videoId y se estudia con el reproductor
 * embebido. El audio para stems sale de un enlace de Drive o Dropbox de la propia banda.
 */
import type { YoutubeRef } from '../types/hub.ts'
import { DEFAULT_CLOUD_TRANSFER_TIMEOUT_MS, StemCloudError, authHeaders, failFrom, send, type CloudTarget } from './stemCloud.ts'

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
const MAX_START_S = 86_400

export function isVideoId(value: unknown): value is string {
  return typeof value === 'string' && VIDEO_ID.test(value)
}

/**
 * videoId de lo que pegue el musico: youtube.com/watch?v=, youtu.be/, /shorts/, /embed/, /live/,
 * music.youtube.com o el id solo. null si no se reconoce.
 */
export function parseYoutubeInput(raw: string): { videoId: string; startS?: number } | null {
  const text = (raw || '').trim()
  if (isVideoId(text)) return { videoId: text }
  let u: URL
  try {
    u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return null
  }
  const host = u.hostname.toLowerCase().replace(/^(www\.|m\.)/, '')
  let id: string | null = null
  if (host === 'youtu.be') {
    id = u.pathname.split('/')[1] ?? null
  } else if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v')
    else {
      const m = /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname)
      id = m ? m[1] : null
    }
  }
  if (!isVideoId(id)) return null
  const start = parseStart(u.searchParams.get('t') ?? u.searchParams.get('start'))
  return start ? { videoId: id, startS: start } : { videoId: id }
}

/** `t=90`, `t=90s`, `t=1m30s`, `t=1h2m3s` -> segundos. */
function parseStart(value: string | null): number | undefined {
  if (!value) return undefined
  if (/^\d+$/.test(value)) return clampStart(Number(value))
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value)
  if (!m || !value) return undefined
  const total = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
  return total > 0 ? clampStart(total) : undefined
}

function clampStart(n: number): number | undefined {
  if (!Number.isFinite(n) || n <= 0) return undefined
  return Math.min(MAX_START_S, Math.floor(n))
}

/** Lo que llegue del workspace (otro hub, Supabase) -> YoutubeRef valido o null. */
export function normalizeYoutubeRef(raw: unknown): YoutubeRef | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (!isVideoId(o.videoId)) return null
  const text = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 200) : '')
  const start = typeof o.startS === 'number' ? clampStart(o.startS) : undefined
  return { videoId: o.videoId, title: text(o.title), channel: text(o.channel), ...(start ? { startS: start } : {}) }
}

export function youtubeWatchUrl(ref: Pick<YoutubeRef, 'videoId' | 'startS'>): string {
  return `https://www.youtube.com/watch?v=${ref.videoId}${ref.startS ? `&t=${ref.startS}s` : ''}`
}

/** Consulta inicial del buscador: titulo y artista (sin "Sin artista"). */
export function defaultSearchQuery(song: { title: string; artist: string }): string {
  return [song.title, song.artist].map((s) => (s || '').trim()).filter(Boolean).join(' ')
}

// ---- Worker ----

export interface YoutubeHit {
  videoId: string
  title: string
  channel: string
  thumbnail: string | null
}

export const YOUTUBE_MESSAGES: Record<string, string> = {
  youtube_not_configured: 'La búsqueda en YouTube aún no está activa en este Bandait. Pega el enlace del video.',
  youtube_quota_exceeded: 'Se agotó el cupo diario de búsquedas en YouTube. Pega el enlace del video.',
  youtube_unavailable: 'YouTube no respondió. Reintenta o pega el enlace del video.',
  youtube_auth_failed: 'La búsqueda en YouTube no está bien configurada. Pega el enlace del video.',
  bad_query: 'Escribe qué buscar (hasta 120 caracteres).',
  no_session: 'Entra con tu cuenta de nube para buscar en YouTube. Mientras tanto, pega el enlace.',
  bad_link: 'El enlace no es de un archivo de Google Drive o Dropbox.',
  link_not_shared: 'El archivo no es público: compártelo como "cualquiera con el enlace".',
  link_not_audio: 'El enlace no entrega un audio. En Drive, compártelo como "cualquiera con el enlace"; los archivos de más de 100 MB no se pueden bajar así.',
  link_unavailable: 'No se pudo bajar el archivo del enlace. Reintenta.',
  file_too_large: 'El audio supera los 95 MB que admite la separación.',
}

export function youtubeErrorMessage(err: unknown): string {
  if (err instanceof StemCloudError) return YOUTUBE_MESSAGES[err.code] ?? err.message
  return 'Algo falló. Reintenta o pega el enlace del video.'
}

function workerUrl(target: CloudTarget, path: string): string {
  return `${target.baseUrl.replace(/\/+$/, '')}${path}`
}

export function parseSearchHits(body: unknown): YoutubeHit[] {
  const items = body && typeof body === 'object' ? (body as { items?: unknown }).items : null
  if (!Array.isArray(items)) return []
  const out: YoutubeHit[] = []
  for (const it of items) {
    if (!it || typeof it !== 'object') continue
    const o = it as Record<string, unknown>
    if (!isVideoId(o.video_id)) continue
    out.push({
      videoId: o.video_id,
      title: typeof o.title === 'string' ? o.title : '',
      channel: typeof o.channel === 'string' ? o.channel : '',
      thumbnail: typeof o.thumbnail === 'string' && o.thumbnail.startsWith('https://') ? o.thumbnail : null,
    })
  }
  return out
}

/** Busca videos (solo insertables). Errores: StemCloudError con el codigo del Worker. */
export async function searchYoutube(target: CloudTarget, query: string): Promise<YoutubeHit[]> {
  const q = query.trim()
  if (!q || q.length > 120) throw new StemCloudError('bad_query', 400)
  const headers = await authHeaders(target)
  const res = await send(target, workerUrl(target, `/v1/youtube/search?q=${encodeURIComponent(q)}`), { method: 'GET', headers, cache: 'no-store' })
  if (!res.ok) throw await failFrom(res)
  return parseSearchHits(await res.json().catch(() => null))
}

/** Nombre de archivo para el audio bajado de un enlace. */
export function linkFileName(headerName: string | null, contentType: string): string {
  const clean = (headerName || '').replace(/[^A-Za-z0-9 ._()-]/g, '_').slice(0, 120)
  if (clean && /\.[A-Za-z0-9]{2,4}$/.test(clean)) return clean
  const ext = /wav/.test(contentType) ? 'wav' : /flac/.test(contentType) ? 'flac' : /mp4|m4a|aac/.test(contentType) ? 'm4a' : 'mp3'
  return `${clean || 'audio-del-enlace'}.${ext}`
}

/** Baja por el Worker el audio de un enlace compartido de Drive o Dropbox, como File. */
export async function fetchLinkAudio(target: CloudTarget, link: string): Promise<File> {
  const headers = await authHeaders(target)
  // Es una transferencia (hasta 95 MB): el tope de las transferencias, no el de una consulta.
  const transfer = { ...target, timeoutMs: target.timeoutMs ?? DEFAULT_CLOUD_TRANSFER_TIMEOUT_MS }
  const res = await send(transfer, workerUrl(target, `/v1/link-audio?url=${encodeURIComponent(link.trim())}`), { method: 'GET', headers, cache: 'no-store' })
  if (!res.ok) throw await failFrom(res)
  const type = (res.headers.get('Content-Type') || 'application/octet-stream').split(';')[0].trim()
  const blob = await res.blob()
  return new File([blob], linkFileName(res.headers.get('X-Bandait-Filename'), type), { type: type === 'application/octet-stream' ? '' : type })
}
