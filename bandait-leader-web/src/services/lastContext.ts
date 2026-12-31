/**
 * Memoria ligera del ultimo contexto de trabajo del musico en el Hub (vista activa, segmento de
 * Canciones/Stems y sesion abierta o reciente del Estudio por banda).
 *
 * Los parametros explicitos de URL (`?view=...`, `?widget=...`, `openRequest`) tienen siempre
 * prioridad absoluta sobre lo recordado aqui.
 */
import type { HubView, SongsSegment } from '../components/shell/hubViews.ts'

export const HUB_LAST_CONTEXT_KEY = 'bandait.hub.lastContext.v1'

const VALID_VIEWS: readonly HubView[] = ['write', 'studio', 'rehearsal', 'songs', 'setlists', 'band', 'settings']
const VALID_SEGMENTS: readonly SongsSegment[] = ['library', 'stems']

export interface HubLastContext {
  view: HubView
  songsSegment: SongsSegment
  /** Sesion del Estudio actualmente abierta al salir o recargar (se reabre sola en F5). */
  activeStudioSessionId: string | null
  /** Ultima sesion trabajada en esta banda (para el boton "Continuar donde quedaste" en el lobby). */
  recentStudioSessionId: string | null
  recentStudioSessionTitle: string | null
  bandKey: string | null
  updatedAt: string
}

const DEFAULT_CONTEXT: HubLastContext = {
  view: 'setlists',
  songsSegment: 'library',
  activeStudioSessionId: null,
  recentStudioSessionId: null,
  recentStudioSessionTitle: null,
  bandKey: null,
  updatedAt: '',
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

export function parseLastHubContext(raw: string | null | undefined): HubLastContext | null {
  if (!raw) return null
  try {
    const o = JSON.parse(raw) as Record<string, unknown> | null
    if (!o || typeof o !== 'object') return null
    const view = typeof o.view === 'string' && (VALID_VIEWS as readonly string[]).includes(o.view) ? (o.view as HubView) : 'setlists'
    const songsSegment =
      typeof o.songsSegment === 'string' && (VALID_SEGMENTS as readonly string[]).includes(o.songsSegment)
        ? (o.songsSegment as SongsSegment)
        : 'library'
    return {
      view,
      songsSegment,
      activeStudioSessionId: typeof o.activeStudioSessionId === 'string' && o.activeStudioSessionId ? o.activeStudioSessionId : null,
      recentStudioSessionId: typeof o.recentStudioSessionId === 'string' && o.recentStudioSessionId ? o.recentStudioSessionId : null,
      recentStudioSessionTitle:
        typeof o.recentStudioSessionTitle === 'string' && o.recentStudioSessionTitle ? o.recentStudioSessionTitle : null,
      bandKey: typeof o.bandKey === 'string' && o.bandKey ? o.bandKey : null,
      updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : '',
    }
  } catch {
    return null
  }
}

export function readLastHubContext(storage: StorageLike | null = defaultStorage()): HubLastContext | null {
  if (!storage) return null
  try {
    return parseLastHubContext(storage.getItem(HUB_LAST_CONTEXT_KEY))
  } catch {
    return null
  }
}

export function writeLastHubContext(
  patch: Partial<Omit<HubLastContext, 'updatedAt'>>,
  storage: StorageLike | null = defaultStorage(),
): HubLastContext {
  const prev = readLastHubContext(storage) ?? DEFAULT_CONTEXT
  const next: HubLastContext = {
    ...prev,
    ...patch,
    updatedAt: new Date().toISOString(),
  }
  if (storage) {
    try {
      storage.setItem(HUB_LAST_CONTEXT_KEY, JSON.stringify(next))
    } catch {
      // Cuota llena o modo privado sin persistencia: se ignora sin romper el flujo.
    }
  }
  return next
}
