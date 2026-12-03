import { describe, expect, it } from 'vitest'
import {
  CHORD_DIAGRAMS_DEFAULT,
  CHORD_DIAGRAMS_KEY,
  CHORD_INSTRUMENT_KEY,
  chordIndexAtBar,
  chordsNowNext,
  loadChordDiagrams,
  loadChordInstrument,
  saveChordDiagrams,
  saveChordInstrument,
  sectionChordTimeline,
} from '../stageChords'

describe('stage chord diagrams: current and next chord', () => {
  it('spreads the section: each line an equal share, chords split their line', () => {
    const tl = sectionChordTimeline('[Am]Hoy vuel[F]vo\n\n{c: puente}\n[C]Otra [G]vez [E7]ya\nSin acordes')
    expect(tl.map((c) => c.name)).toEqual(['Am', 'F', 'C', 'G', 'E7'])
    expect(tl.map((c) => Math.round(c.at * 1000) / 1000)).toEqual([0, 0.167, 0.333, 0.444, 0.556])
    expect(sectionChordTimeline('')).toEqual([])
    expect(sectionChordTimeline('Solo letra')).toEqual([])
  })

  it('quantizes to whole bars: the chord changes at most once per bar, never per beat', () => {
    // 2 lines over 8 bars: line 1 = bars 9..12 (Am then F at bar 11), line 2 = bars 13..16 (C).
    const tl = sectionChordTimeline('[Am]uno [F]dos\n[C]tres')
    const section = { startBar: 9, bars: 8 }
    expect(chordIndexAtBar(tl, section, 9)).toBe(0)
    expect(chordIndexAtBar(tl, section, 10.9)).toBe(0)
    expect(chordIndexAtBar(tl, section, 11)).toBe(1)
    expect(chordIndexAtBar(tl, section, 13)).toBe(2)
    expect(chordIndexAtBar(tl, section, 99)).toBe(2)
    expect(chordIndexAtBar(tl, section, 3)).toBe(0)
    expect(chordIndexAtBar(tl, section, null)).toBe(0)
    expect(chordIndexAtBar([], section, 10)).toBe(-1)
  })

  it('next is the next DIFFERENT chord, then the first different one of the next section', () => {
    const tl = sectionChordTimeline('[Am]uno [Am]dos\n[F]tres')
    const nextTl = sectionChordTimeline('[F]cuatro [G]cinco')
    expect(chordsNowNext(tl, 0, nextTl)).toEqual({ now: 'Am', next: 'F' })
    expect(chordsNowNext(tl, 2, nextTl)).toEqual({ now: 'F', next: 'G' })
    expect(chordsNowNext(tl, 2)).toEqual({ now: 'F', next: null })
    expect(chordsNowNext([], -1, nextTl)).toEqual({ now: null, next: 'F' })
  })
})

describe('stage chord diagrams: settings', () => {
  function memoryStorage() {
    const data = new Map<string, string>()
    return {
      data,
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
    }
  }

  it('off by default on stage, guitar by default; the choice is remembered', () => {
    const storage = memoryStorage()
    expect(CHORD_DIAGRAMS_DEFAULT).toBe(false)
    expect(loadChordDiagrams(storage)).toBe(false)
    expect(loadChordInstrument(storage)).toBe('guitar')
    saveChordDiagrams(true, storage)
    saveChordInstrument('keys', storage)
    expect(storage.data.get(CHORD_DIAGRAMS_KEY)).toBe('on')
    expect(storage.data.get(CHORD_INSTRUMENT_KEY)).toBe('keys')
    expect(loadChordDiagrams(storage)).toBe(true)
    expect(loadChordInstrument(storage)).toBe('keys')
    saveChordDiagrams(false, storage)
    expect(loadChordDiagrams(storage)).toBe(false)
  })

  it('no storage (blocked or private mode): defaults, and saving does not throw', () => {
    expect(loadChordDiagrams(null)).toBe(false)
    expect(loadChordInstrument(null)).toBe('guitar')
    expect(() => saveChordDiagrams(true, null)).not.toThrow()
    const broken = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    expect(loadChordDiagrams(broken)).toBe(false)
    expect(() => saveChordInstrument('keys', broken)).not.toThrow()
  })
})
