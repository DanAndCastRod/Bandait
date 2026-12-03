/**
 * Acorde actual y siguiente para los diagramas del prompter de ENSAYO. La seccion solo trae su
 * ChordPro (sin tiempos), asi que se reparte como en la vista LETRA del Estudio: cada linea con
 * letra o acordes ocupa una parte igual de la seccion y, dentro de la linea, sus acordes se
 * reparten en partes iguales. El acorde cambia a lo sumo unas veces por seccion: quien lo pinta
 * solo vuelve a dibujar cuando cambia el indice.
 *
 * Modulo puro: sin DOM, sin React.
 */
import { flowChordPro } from './chordpro.ts'

export interface TimedChord {
  name: string
  /** Fraccion de la seccion (0..1) donde empieza. */
  at: number
}

/** Acordes de una seccion en orden, con su fraccion de inicio. */
export function sectionChordTimeline(chordpro: string): TimedChord[] {
  const lines = flowChordPro(chordpro ?? '').filter((l) => l.type === 'words')
  const n = lines.length
  const out: TimedChord[] = []
  lines.forEach((line, i) => {
    if (line.type !== 'words') return
    const chords = line.words.flat().filter((seg) => seg.chord !== '')
    chords.forEach((seg, k) => out.push({ name: seg.chord, at: (i + k / chords.length) / n }))
  })
  return out
}

/** Indice del acorde que suena en esa fraccion de la seccion (-1 si la seccion no tiene acordes). */
export function chordIndexAt(timeline: readonly TimedChord[], fraction: number): number {
  if (timeline.length === 0) return -1
  const f = Number.isFinite(fraction) ? fraction : 0
  let idx = 0
  for (let i = 0; i < timeline.length; i++) {
    if (timeline[i].at <= f + 1e-9) idx = i
    else break
  }
  return idx
}

/**
 * Acorde actual y el siguiente distinto: primero dentro de la seccion y, si no hay, el primero de
 * la seccion siguiente que no sea el mismo.
 */
export function chordsNowNext(timeline: readonly TimedChord[], index: number, nextTimeline: readonly TimedChord[] = []): { now: string | null; next: string | null } {
  const now = index >= 0 && index < timeline.length ? timeline[index].name : null
  let next: string | null = null
  for (let i = Math.max(0, index + 1); i < timeline.length; i++) {
    if (timeline[i].name !== now) {
      next = timeline[i].name
      break
    }
  }
  if (next === null) next = nextTimeline.find((c) => c.name !== now)?.name ?? null
  return { now, next }
}
