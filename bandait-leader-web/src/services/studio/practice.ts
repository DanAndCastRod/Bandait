/**
 * Vistas de practica del Estudio (diseno "Estudio DAW en tablet": Letra y Compases). Todo sale de
 * datos que la sesion ya tiene: los acordes por beat (`session.chords`, de ANALIZAR o de la
 * cancion), el tempo y el compas de la sesion, y la letra en ChordPro de la cancion ligada.
 *
 * La letra no trae tiempos: cada seccion reparte sus lineas en partes iguales de sus compases
 * (una seccion de 8 compases con 4 lineas: una linea cada 2 compases). Es una aproximacion que
 * sirve para seguir la cancion; la referencia exacta siguen siendo los compases.
 */
import { flowChordPro, type ChordSegment } from '../chordpro.ts'
import type { Song, SongSection } from '../../types/hub.ts'
import type { StudioChord } from './session.ts'

export interface PracticeTempo {
  bpm: number
  beatsPerBar: number
}

export interface PracticeLine {
  id: string
  sectionId: string
  sectionLabel: string
  sectionKind: SongSection['kind']
  /** true en la primera linea de su seccion (la vista pone ahi el nombre de la seccion). */
  sectionStart: boolean
  /** Compas donde empieza, 1-based y fraccionario (reparto de la seccion). */
  startBar: number
  endBar: number
  startS: number
  endS: number
  /** Palabras con su acorde encima (chordpro.chordWords); vacio en una seccion sin letra. */
  words: ChordSegment[][]
  /** La letra sin acordes, recortada. */
  text: string
}

export interface PracticeBar {
  /** Numero de compas, 1-based. */
  n: number
  startS: number
  endS: number
  /** Nombre de la seccion si este compas la empieza. */
  sectionLabel: string | null
  /** Un texto por beat: el acorde donde cambia, '' donde sigue el anterior. */
  beats: string[]
  /** Letra que empieza en este compas. */
  lyric: string
}

function barSeconds(tempo: PracticeTempo): number {
  return (tempo.beatsPerBar * 60) / tempo.bpm
}

function validTempo(tempo: PracticeTempo): boolean {
  return Number.isFinite(tempo.bpm) && tempo.bpm > 0 && Number.isInteger(tempo.beatsPerBar) && tempo.beatsPerBar >= 1
}

/** Lineas de letra de la cancion con su tramo en compases y segundos, al tempo de la sesion. */
export function practiceLines(song: Pick<Song, 'sections'> | null | undefined, tempo: PracticeTempo): PracticeLine[] {
  if (!song || !Array.isArray(song.sections) || !validTempo(tempo)) return []
  const barS = barSeconds(tempo)
  const out: PracticeLine[] = []
  let bar = 1
  for (const section of song.sections) {
    if (!Number.isInteger(section.bars) || section.bars < 1) break
    const lines = flowChordPro(section.chordpro ?? '').filter((l): l is Extract<typeof l, { type: 'words' }> => l.type === 'words')
    const n = Math.max(1, lines.length)
    for (let i = 0; i < n; i++) {
      const line = lines[i]
      const startBar = bar + (i * section.bars) / n
      const endBar = bar + ((i + 1) * section.bars) / n
      const words = line ? line.words : []
      out.push({
        id: `${section.id}:${i}`,
        sectionId: section.id,
        sectionLabel: section.label,
        sectionKind: section.kind,
        sectionStart: i === 0,
        startBar,
        endBar,
        startS: (startBar - 1) * barS,
        endS: (endBar - 1) * barS,
        words,
        text: words
          .flat()
          .map((s) => s.text)
          .join('')
          .replace(/\s+/g, ' ')
          .trim(),
      })
    }
    bar += section.bars
  }
  return out
}

/** Indice de la linea que suena en `timeS` (la ultima que ya empezo); -1 antes de la primera. */
export function lineAt(lines: readonly PracticeLine[], timeS: number): number {
  let found = -1
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startS <= timeS + 1e-6) found = i
    else break
  }
  return found
}

/** Acorde que suena en el beat `beat` (0-based), o null. */
export function chordAtBeat(chords: readonly StudioChord[], beat: number): string | null {
  let name: string | null = null
  for (const chord of chords) {
    if (chord.beat <= beat + 1e-6 && chord.beat + chord.lengthBeats > beat + 1e-6) name = chord.name
  }
  return name
}

/** Primer acorde distinto de `current` que empieza despues del beat `beat`, o null. */
export function nextChordAfter(chords: readonly StudioChord[], beat: number, current: string | null): string | null {
  const ordered = [...chords].sort((a, b) => a.beat - b.beat)
  for (const chord of ordered) {
    if (chord.beat > beat + 1e-6 && chord.name !== current) return chord.name
  }
  return null
}

/**
 * Acorde actual y siguiente para los diagramas. Con acordes por beat en la sesion manda el beat;
 * sin ellos, los de la letra: el primero de la linea actual y el siguiente distinto que aparece.
 */
export function chordsForDiagram(input: { chords: readonly StudioChord[]; beat: number; lines: readonly PracticeLine[]; lineIndex: number }): { now: string | null; next: string | null } {
  if (input.chords.length > 0) {
    const now = chordAtBeat(input.chords, input.beat)
    return { now, next: nextChordAfter(input.chords, input.beat, now) }
  }
  const fromLines: string[] = []
  for (let i = Math.max(0, input.lineIndex); i < input.lines.length; i++) {
    for (const seg of input.lines[i].words.flat()) if (seg.chord) fromLines.push(seg.chord)
    if (fromLines.length > 8) break
  }
  const now = fromLines[0] ?? null
  return { now, next: fromLines.find((name) => name !== now) ?? null }
}

/** Cuantos compases mostrar: lo que cubra la letra, los acordes y el audio, entre 8 y 400. */
export function practiceBarCount(input: { lines: readonly PracticeLine[]; chords: readonly StudioChord[]; sessionEndS: number; tempo: PracticeTempo }): number {
  if (!validTempo(input.tempo)) return 0
  const fromLines = input.lines.length ? Math.ceil(input.lines[input.lines.length - 1].endBar - 1) : 0
  const fromChords = input.chords.reduce((max, c) => Math.max(max, Math.ceil((c.beat + c.lengthBeats) / input.tempo.beatsPerBar)), 0)
  const fromAudio = Math.ceil(Math.max(0, input.sessionEndS) / barSeconds(input.tempo))
  return Math.min(400, Math.max(8, fromLines, fromChords, fromAudio))
}

/** Compases con un acorde por beat (solo donde cambia) y la letra que empieza en cada uno. */
export function practiceBars(input: { lines: readonly PracticeLine[]; chords: readonly StudioChord[]; tempo: PracticeTempo; count: number }): PracticeBar[] {
  const { lines, chords, tempo } = input
  if (!validTempo(tempo)) return []
  const barS = barSeconds(tempo)
  const bars: PracticeBar[] = []
  let previous: string | null = null
  for (let i = 0; i < input.count; i++) {
    const n = i + 1
    const beats: string[] = []
    for (let b = 0; b < tempo.beatsPerBar; b++) {
      const name = chordAtBeat(chords, i * tempo.beatsPerBar + b)
      beats.push(name && name !== previous ? name : b === 0 && name ? name : '')
      previous = name
    }
    const starting = lines.filter((l) => Math.floor(l.startBar + 1e-6) === n)
    bars.push({
      n,
      startS: i * barS,
      endS: n * barS,
      sectionLabel: starting.find((l) => l.sectionStart)?.sectionLabel ?? null,
      beats,
      lyric: starting
        .map((l) => l.text)
        .filter(Boolean)
        .join(' / '),
    })
  }
  return bars
}
