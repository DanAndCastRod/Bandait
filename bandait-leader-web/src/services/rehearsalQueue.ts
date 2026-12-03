/**
 * Cola de ENSAYO en modo Setlist: ensayar un setlist de la banda en orden, avanzando como en el
 * show segun la transicion de cada item (bandait-protocol/WORKSPACE_V2.md seccion 4 y
 * CONTRACT_V3.md seccion 9.3). El modo de un item dice COMO SE ENTRA a ese item:
 *  - manual_cue: al terminar la anterior se detiene y espera a que el musico pulse continuar;
 *  - auto_count_in: pausa de gapSec, conteo de countInBars compases y arranca;
 *  - gapless: sigue sin pausa ni conteo.
 * El primer item siempre espera EMPEZAR, y empezar (o continuar) a mano cuenta los countInBars del
 * item, como PLAY en el lider (CONTRACT_V3 9.2).
 *
 * En ENSAYO la cancion suena con sus stems, asi que un item solo se puede tocar si su cancion esta
 * en la libreria y tiene stems en este equipo. Los demas se marcan (y se ofrece bajarlos de la
 * nube) y la cola los salta, igual que los que el musico salta a mano.
 *
 * Modulo puro: sin DOM, sin React, sin audio.
 */
import type { PlaylistSong, TransitionMode } from '../types/hub.ts'

/** Pausa maxima antes de un auto_count_in (WORKSPACE_V2: 0..30 s). */
export const MAX_GAP_SEC = 30
/** Compases de conteo como maximo (WORKSPACE_V2: 0..4). */
export const MAX_COUNT_BARS = 4
/**
 * Un paso de 'playing' a 'stopped' cuenta como fin natural si la ultima posicion vista estaba a
 * menos de esto del final. La posicion se muestrea con rAF y con un temporizador (que en una
 * pestana en segundo plano el navegador frena a 1 s), por eso el margen no es mas fino.
 */
export const END_TOLERANCE_S = 1.5

export interface QueueEntry {
  /** Id del item del setlist (unico aunque la cancion se repita). */
  itemId: string
  songId: string
  title: string
  transitionMode: TransitionMode
  countInBars: number
  gapSec: number
  /** La cancion existe en la libreria de la banda. */
  inLibrary: boolean
  /** Tiene stems en este equipo. */
  local: boolean
  /** Tiene stems en la nube de la banda (se pueden bajar). */
  cloud: boolean
  /** El musico la salto a mano. */
  skipped: boolean
}

export interface QueueLookup {
  inLibrary: (songId: string) => boolean
  local: (songId: string) => boolean
  cloud: (songId: string) => boolean
  skipped: ReadonlySet<string>
}

/** Orden del setlist: orderIndex ascendente; ante un empate, el orden del arreglo (WORKSPACE_V2 3). */
export function orderSetlist(items: readonly PlaylistSong[]): PlaylistSong[] {
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => (a.item.orderIndex - b.item.orderIndex) || (a.i - b.i))
    .map((x) => x.item)
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.max(min, Math.min(max, Math.round(value)))
}

export function clampGap(gapSec: number): number {
  if (!Number.isFinite(gapSec)) return 0
  return Math.max(0, Math.min(MAX_GAP_SEC, gapSec))
}

export function clampCountBars(bars: number): number {
  return clampInt(bars, 0, MAX_COUNT_BARS)
}

export function buildQueue(items: readonly PlaylistSong[], lookup: QueueLookup): QueueEntry[] {
  return orderSetlist(items).map((item) => ({
    itemId: item.id,
    songId: item.songId,
    title: item.title,
    transitionMode: item.transitionMode,
    countInBars: clampCountBars(item.countInBars),
    gapSec: clampGap(item.gapSec),
    inLibrary: lookup.inLibrary(item.songId),
    local: lookup.local(item.songId),
    cloud: lookup.cloud(item.songId),
    skipped: lookup.skipped.has(item.id),
  }))
}

/** Se puede tocar: esta en la libreria, tiene stems aqui y no se salto. */
export function isPlayable(entry: QueueEntry | null | undefined): boolean {
  return !!entry && entry.inLibrary && entry.local && !entry.skipped
}

/** Primer item tocable despues de `from` (-1 = desde el principio), o -1 si no queda ninguno. */
export function nextPlayableIndex(queue: readonly QueueEntry[], from: number): number {
  for (let i = Math.max(-1, from) + 1; i < queue.length; i++) if (isPlayable(queue[i])) return i
  return -1
}

/** Ultimo item tocable antes de `from`, o -1. */
export function previousPlayableIndex(queue: readonly QueueEntry[], from: number): number {
  for (let i = Math.min(queue.length, from) - 1; i >= 0; i--) if (isPlayable(queue[i])) return i
  return -1
}

/**
 * Item vigente para una posicion pedida: ella misma si se puede tocar; si no, el siguiente
 * tocable y, sin siguiente, el anterior. -1 si no hay ninguno.
 */
export function resolveCurrent(queue: readonly QueueEntry[], pos: number): number {
  if (queue.length === 0) return -1
  const p = Math.max(0, Math.min(queue.length - 1, Number.isFinite(pos) ? Math.trunc(pos) : 0))
  if (isPlayable(queue[p])) return p
  const next = nextPlayableIndex(queue, p)
  return next >= 0 ? next : previousPlayableIndex(queue, p)
}

/** Los que siguen al actual en el orden del setlist (tocables o no), para mostrarlos en la cola. */
export function upcoming(queue: readonly QueueEntry[], current: number, max = Infinity): QueueEntry[] {
  return queue.slice(Math.max(0, current + 1), Math.max(0, current + 1) + max)
}

/**
 * Como se entra a un item. `wait`: se queda en pausa hasta que el musico pulse continuar.
 * `start`: tras `gapSec`, cuenta `countBars` compases y arranca; `atBarOne` = empezar el audio
 * en el compas 1 (saltando lo que haya antes del offset de los stems).
 */
export type EntryPlan = { kind: 'wait' } | { kind: 'start'; gapSec: number; countBars: number; atBarOne: boolean }

/** Al terminar la cancion anterior se aplica la transicion del item al que se entra. */
export function entryAfterEnd(entry: Pick<QueueEntry, 'transitionMode' | 'countInBars' | 'gapSec'>): EntryPlan {
  switch (entry.transitionMode) {
    case 'auto_count_in':
      return { kind: 'start', gapSec: clampGap(entry.gapSec), countBars: clampCountBars(entry.countInBars), atBarOne: true }
    case 'gapless':
      return { kind: 'start', gapSec: 0, countBars: 0, atBarOne: true }
    default:
      return { kind: 'wait' }
  }
}

/** Empezar o continuar a mano: sin pausa y con el conteo del item, si tiene (como PLAY en el lider). */
export function entryOnPlay(entry: Pick<QueueEntry, 'countInBars'>): Extract<EntryPlan, { kind: 'start' }> {
  const countBars = clampCountBars(entry.countInBars)
  return { kind: 'start', gapSec: 0, countBars, atBarOne: countBars > 0 }
}

/** Pausa que falta: la pausa corre desde que termino la anterior (bajar el audio la consume). */
export function remainingGap(gapSec: number, elapsedSec: number): number {
  const gap = clampGap(gapSec)
  const elapsed = Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0
  return Math.max(0, gap - elapsed)
}

export interface CountClick {
  /** Segundos desde el inicio del conteo. */
  at: number
  /** Compas del conteo, desde 1. */
  bar: number
  /** Tiempo dentro del compas, desde 0. */
  beat: number
  accent: boolean
}

/**
 * Golpes del conteo: `bars` compases de `beatsPerBar` tiempos al tempo de la cancion por la
 * velocidad de practica (a 0,80x el conteo va al 80 %, como el audio). `durationSec` es cuando
 * cae el compas 1.
 */
export function countInClicks(bars: number, beatsPerBar: number, bpm: number, rate = 1): { clicks: CountClick[]; durationSec: number; beatSec: number } {
  const n = clampCountBars(bars)
  const perBar = clampInt(beatsPerBar, 1, 12)
  const tempo = Number.isFinite(bpm) && bpm > 0 ? Math.max(20, Math.min(400, bpm)) : 120
  const speed = Number.isFinite(rate) && rate > 0 ? rate : 1
  const beatSec = 60 / (tempo * speed)
  const clicks: CountClick[] = []
  for (let b = 0; b < n; b++) {
    for (let k = 0; k < perBar; k++) clicks.push({ at: (b * perBar + k) * beatSec, bar: b + 1, beat: k, accent: k === 0 })
  }
  return { clicks, durationSec: n * perBar * beatSec, beatSec }
}

/** Fin natural de la cancion (no un STOP ni una pausa a mitad): ver END_TOLERANCE_S. */
export function isNaturalEnd(prev: string, next: string, lastPos: number, duration: number): boolean {
  if (prev !== 'playing' || next !== 'stopped') return false
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(lastPos)) return false
  return lastPos >= duration - END_TOLERANCE_S
}

function formatSeconds(sec: number): string {
  const rounded = Math.round(sec * 10) / 10
  return `${String(rounded).replace('.', ',')} s`
}

/** Texto corto de la transicion de entrada de un item ("Pausa 4 s y conteo de 2 compases"). */
export function transitionLabel(entry: Pick<QueueEntry, 'transitionMode' | 'countInBars' | 'gapSec'>): string {
  const bars = clampCountBars(entry.countInBars)
  const gap = clampGap(entry.gapSec)
  switch (entry.transitionMode) {
    case 'auto_count_in': {
      const parts: string[] = []
      if (gap > 0) parts.push(`pausa ${formatSeconds(gap)}`)
      parts.push(bars > 0 ? `conteo de ${bars} ${bars === 1 ? 'compás' : 'compases'}` : 'sin conteo')
      const text = parts.join(' y ')
      return text.charAt(0).toUpperCase() + text.slice(1)
    }
    case 'gapless':
      return 'Sin pausa'
    default:
      return bars > 0 ? `Espera continuar · conteo de ${bars} ${bars === 1 ? 'compás' : 'compases'}` : 'Espera continuar'
  }
}

/** Por que un item no suena en ENSAYO, o null si se puede tocar. */
export function unplayableReason(entry: QueueEntry): string | null {
  if (!entry.inLibrary) return 'La canción ya no está en la librería.'
  if (!entry.local) return entry.cloud ? 'Sus stems están en la nube: bájalos para ensayarla.' : 'Sin stems en este equipo ni en la nube.'
  if (entry.skipped) return 'Saltada.'
  return null
}
