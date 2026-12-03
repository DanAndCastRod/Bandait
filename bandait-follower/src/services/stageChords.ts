/**
 * Current and next chord for the stage diagrams. Pure module.
 *
 * A section only carries its ChordPro (no timing), so it is spread like the Hub does it: every
 * line with lyrics or chords takes an equal share of the section and its chords split that share
 * evenly. The position is quantized to WHOLE BARS, so the current chord changes at most once per
 * bar, never per beat: the stage view re-renders only on that change.
 *
 * Settings (shown or not, guitar or keys) live in localStorage, read once per stage mount.
 */
import { parsePrompterLines } from './chordpro'

export interface TimedChord {
  name: string
  /** Fraction of the section (0..1) where it starts. */
  at: number
}

export type ChordInstrument = 'guitar' | 'keys'

export const CHORD_DIAGRAMS_KEY = 'bandait_chord_diagrams'
export const CHORD_INSTRUMENT_KEY = 'bandait_chord_instrument'

/**
 * Off by default on stage: the diagrams take room from the lyrics on a phone and a musician who
 * did not ask for them should see the same screen as before. Anyone who wants them turns them on
 * in Settings.
 */
export const CHORD_DIAGRAMS_DEFAULT = false

export function sectionChordTimeline(chordpro: string): TimedChord[] {
  const lines = parsePrompterLines(chordpro ?? '').filter((l) => l.type === 'chords')
  const n = lines.length
  const out: TimedChord[] = []
  lines.forEach((line, i) => {
    if (line.type !== 'chords') return
    const chords = line.chunks.filter((c) => c.chord !== '')
    chords.forEach((c, k) => out.push({ name: c.chord, at: (i + k / chords.length) / n }))
  })
  return out
}

/**
 * Index of the chord that sounds at `bar` inside the section (bar quantized down to the whole
 * bar). -1 if the section has no chords. Before the section (or with no bar): the first chord.
 */
export function chordIndexAtBar(timeline: readonly TimedChord[], section: { startBar: number; bars: number }, bar: number | null): number {
  if (timeline.length === 0) return -1
  if (bar === null || !Number.isFinite(bar) || section.bars <= 0) return 0
  const within = Math.max(0, Math.floor(bar) - section.startBar)
  const fraction = within / section.bars
  let idx = 0
  for (let i = 0; i < timeline.length; i++) {
    if (timeline[i].at <= fraction + 1e-9) idx = i
    else break
  }
  return idx
}

/** Current chord and the next DIFFERENT one: in the section, else the first different one of the next section. */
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

export interface ChordStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function defaultStorage(): ChordStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

export function loadChordDiagrams(storage: ChordStorage | null = defaultStorage()): boolean {
  try {
    const saved = storage ? storage.getItem(CHORD_DIAGRAMS_KEY) : null
    return saved === null ? CHORD_DIAGRAMS_DEFAULT : saved === 'on'
  } catch {
    return CHORD_DIAGRAMS_DEFAULT
  }
}

export function saveChordDiagrams(on: boolean, storage: ChordStorage | null = defaultStorage()): void {
  try {
    storage?.setItem(CHORD_DIAGRAMS_KEY, on ? 'on' : 'off')
  } catch {
    // Storage blocked: the choice still applies for this session.
  }
}

export function loadChordInstrument(storage: ChordStorage | null = defaultStorage()): ChordInstrument {
  try {
    return storage?.getItem(CHORD_INSTRUMENT_KEY) === 'keys' ? 'keys' : 'guitar'
  } catch {
    return 'guitar'
  }
}

export function saveChordInstrument(value: ChordInstrument, storage: ChordStorage | null = defaultStorage()): void {
  try {
    storage?.setItem(CHORD_INSTRUMENT_KEY, value)
  } catch {
    // Storage blocked: the choice still applies for this session.
  }
}
