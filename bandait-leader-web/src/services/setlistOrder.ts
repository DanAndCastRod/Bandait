/**
 * Logica pura del orden del setlist en el Hub (vista Setlists): mover un item, calcular el
 * destino de un arrastre a partir de la posicion del puntero, la tecla que reordena desde el asa
 * y el resumen "para el escenario" (canciones sin secciones o fuera de la libreria).
 * Sin DOM ni React: se prueba con scripts/verify-setlist-logic.ts.
 */
import type { PlaylistSong, Song } from '../types/hub.ts'
import { songDurationSec } from './workspaceSchema.ts'

/** Duracion del tema en el show: por compases (con el BPM del show) si la cancion tiene secciones. */
export function itemDuration(item: PlaylistSong, song: Song | undefined): { sec: number; byBars: boolean } {
  const byBars = song ? songDurationSec(song, item.bpm) : null
  return byBars !== null ? { sec: byBars, byBars: true } : { sec: item.durationSec || 0, byBars: false }
}

/** Resumen corto de la entrada, visible sin abrir el detalle: "Conteo 2 · voz · pausa 3 s". */
export function entrySummary(item: Pick<PlaylistSong, 'transitionMode' | 'countInBars' | 'countInVoice' | 'gapSec' | 'notes'>): string {
  if (item.transitionMode === 'gapless') return 'Sin conteo'
  const parts = [item.countInBars === 0 ? 'Sin conteo' : `Conteo ${item.countInBars}`]
  if (item.countInBars > 0 && item.countInVoice) parts.push('voz')
  if (item.transitionMode === 'auto_count_in' && item.gapSec > 0) parts.push(`pausa ${item.gapSec} s`)
  if (item.notes?.trim()) parts.push('nota')
  return parts.join(' · ')
}

/** Copia de `list` con el elemento `from` movido a la posicion `to` (misma regla que reorderSongs). */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return [...list]
  const next = [...list]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}

/** Caja vertical de una fila, en coordenadas del contenido (no cambian al desplazar). */
export interface RowBox {
  top: number
  height: number
}

/**
 * Indice final del item `from` si se suelta con el puntero en `pointerY` (mismas coordenadas que
 * `rows`). Cuenta las otras filas cuyo centro queda por encima del puntero: ese numero es la
 * posicion que ocupara en la lista resultante. Con listas vacias o `from` invalido devuelve `from`.
 */
export function dropIndex(rows: readonly RowBox[], from: number, pointerY: number): number {
  if (from < 0 || from >= rows.length || !Number.isFinite(pointerY)) return from
  let above = 0
  rows.forEach((row, i) => {
    if (i === from) return
    if (row.top + row.height / 2 < pointerY) above++
  })
  return above
}

/**
 * Destino al pulsar una tecla con el asa de arrastre enfocada: flechas una posicion, Inicio/Fin
 * a los extremos. null si la tecla no reordena o el item ya esta en ese extremo.
 */
export function keyboardTarget(key: string, index: number, length: number): number | null {
  if (length < 2 || index < 0 || index >= length) return null
  let to: number
  switch (key) {
    case 'ArrowUp':
      to = index - 1
      break
    case 'ArrowDown':
      to = index + 1
      break
    case 'Home':
      to = 0
      break
    case 'End':
      to = length - 1
      break
    default:
      return null
  }
  if (to < 0 || to >= length || to === index) return null
  return to
}

/**
 * Linea de destino que se dibuja durante el arrastre: sobre la fila `target` si el item sube,
 * debajo si baja. null si no se mueve.
 */
export function dropMarker(from: number, target: number): { index: number; edge: 'before' | 'after' } | null {
  if (from === target || from < 0 || target < 0) return null
  return target < from ? { index: target, edge: 'before' } : { index: target, edge: 'after' }
}

export interface StageItem {
  id: string
  songId: string
  title: string
}

export interface StageSong {
  id: string
  title: string
  sections: readonly unknown[]
}

export interface StageReadiness {
  total: number
  /** Items cuya cancion ya no esta en la libreria de la banda. */
  missing: StageItem[]
  /** Items cuya cancion no tiene secciones: el lider no conoce su final. */
  withoutSections: StageItem[]
}

/** Lo que el lider necesita saber del setlist para tocarlo con sus transiciones. */
export function stageReadiness(items: readonly StageItem[], songsById: ReadonlyMap<string, StageSong>): StageReadiness {
  const missing: StageItem[] = []
  const withoutSections: StageItem[] = []
  for (const item of items) {
    const song = songsById.get(item.songId)
    if (!song) missing.push(item)
    else if (song.sections.length === 0) withoutSections.push(item)
  }
  return { total: items.length, missing, withoutSections }
}

/** "1 canción" / "3 canciones". */
export function songCount(n: number): string {
  return `${n} ${n === 1 ? 'canción' : 'canciones'}`
}
