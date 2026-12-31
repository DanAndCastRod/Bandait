/**
 * Nucleo del reproductor de estudio de YouTube (IFrame Player API sobre youtube-nocookie.com):
 * cargador de la API y logica del bucle A-B y de la velocidad. Sin React ni DOM propio aparte del
 * <script> de la API, para probarlo sin navegador.
 *
 * COPIA IDENTICA en bandait-leader-web/src/services/youtubePlayer.ts y
 * bandait-follower/src/services/youtubePlayer.ts (las dos apps no comparten paquete): un cambio
 * va en las dos. Diseno: docs/PLAN_REFERENCIA_COVERS_YOUTUBE.md.
 *
 * Nunca descarga ni copia audio: solo controla el reproductor embebido (seekTo, setPlaybackRate),
 * dentro de los terminos de YouTube. No se sincroniza con el click ni con el transporte.
 */

/** Lo que se usa de YT.Player (https://developers.google.com/youtube/iframe_api_reference). */
export interface YtPlayer {
  playVideo(): void
  pauseVideo(): void
  seekTo(seconds: number, allowSeekAhead: boolean): void
  getCurrentTime(): number
  getDuration(): number
  getPlayerState(): number
  setPlaybackRate(rate: number): void
  getPlaybackRate(): number
  getAvailablePlaybackRates?(): number[]
  destroy(): void
}

export interface YtPlayerOptions {
  host?: string
  videoId: string
  width?: string | number
  height?: string | number
  playerVars?: Record<string, string | number>
  events?: {
    onReady?: (e: { target: YtPlayer }) => void
    onStateChange?: (e: { data: number; target: YtPlayer }) => void
    onError?: (e: { data: number; target: YtPlayer }) => void
    onPlaybackRateChange?: (e: { data: number; target: YtPlayer }) => void
  }
}

export interface YtNamespace {
  Player: new (el: HTMLElement | string, opts: YtPlayerOptions) => YtPlayer
}

declare global {
  interface Window {
    YT?: YtNamespace
    onYouTubeIframeAPIReady?: () => void
  }
}

export const YT_PLAYING = 1
export const YT_PAUSED = 2
export const YT_ENDED = 0
export const NOCOOKIE_HOST = 'https://www.youtube-nocookie.com'
const API_SRC = 'https://www.youtube.com/iframe_api'
const API_TIMEOUT_MS = 15_000

/** Velocidades de estudio; se filtran con las que el video admite. */
export const STUDY_RATES: readonly number[] = [0.5, 0.75, 0.9, 1]

let apiPromise: Promise<YtNamespace> | null = null

/** Carga la IFrame API una sola vez. Rechaza sin red o si no llega en 15 s (y deja reintentar). */
export function loadYoutubeApi(): Promise<YtNamespace> {
  if (typeof window === 'undefined') return Promise.reject(new Error('sin_navegador'))
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (apiPromise) return apiPromise
  apiPromise = new Promise<YtNamespace>((resolve, reject) => {
    const fail = (why: string) => {
      apiPromise = null
      reject(new Error(why))
    }
    const timer = window.setTimeout(() => fail('timeout'), API_TIMEOUT_MS)
    const previous = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timer)
      previous?.()
      if (window.YT?.Player) resolve(window.YT)
      else fail('api_invalida')
    }
    const script = document.createElement('script')
    script.src = API_SRC
    script.async = true
    script.onerror = () => {
      window.clearTimeout(timer)
      script.remove()
      fail('sin_conexion')
    }
    document.head.appendChild(script)
  })
  return apiPromise
}

/** Codigos de error del reproductor -> texto para el musico. */
export function playerErrorMessage(code: number): string {
  if (code === 101 || code === 150) return 'El dueño del video no permite verlo fuera de YouTube.'
  if (code === 100) return 'El video ya no existe o es privado.'
  if (code === 2) return 'El video de referencia no es válido.'
  return 'El reproductor de YouTube falló.'
}

export function availableRates(player: Pick<YtPlayer, 'getAvailablePlaybackRates'> | null): number[] {
  const offered = player?.getAvailablePlaybackRates?.() ?? []
  if (!offered.length) return [...STUDY_RATES]
  const ok = STUDY_RATES.filter((r) => offered.includes(r))
  return ok.length ? ok : [1]
}

export interface LoopRange {
  a: number | null
  b: number | null
}

/** Marca A o B en `t`. Si queda B <= A, la otra marca se descarta (se empieza de nuevo). */
export function markLoop(range: LoopRange, which: 'a' | 'b', t: number): LoopRange {
  const time = Math.max(0, Math.round(t * 10) / 10)
  if (which === 'a') return { a: time, b: range.b !== null && range.b > time + 0.2 ? range.b : null }
  return { a: range.a !== null && range.a < time - 0.2 ? range.a : null, b: time }
}

/** A donde saltar si `t` paso el punto B del bucle (o null si sigue). Sin A, vuelve al inicio. */
export function loopSeekTarget(range: LoopRange, t: number, enabled: boolean): number | null {
  if (!enabled || range.b === null) return null
  return t >= range.b ? range.a ?? 0 : null
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const s = Math.floor(seconds)
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, '0')}`
}
