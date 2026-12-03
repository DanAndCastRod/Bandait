import { describe, it, expect } from 'vitest'
import { chordPitchClasses, guitarShape, parseChordDefines, parseChordName } from '../chordShapes'

// Same cases as the Hub's verify-studio-logic ("diagramas de acordes"): the port must behave the same.
describe('chordShapes (port of the Hub)', () => {
  it('parses the chord name: root, quality and slash bass', () => {
    expect(parseChordName('F#m7/C#')).toEqual({ root: 'F#', rootPc: 6, quality: 'm7', bass: 'C#' })
    expect(parseChordName('Bbmaj7')?.quality).toBe('maj7')
    expect(parseChordName('Am')?.quality).toBe('m')
    expect(parseChordName('Dsus')?.quality).toBe('sus4')
    expect(parseChordName('C°')?.quality).toBe('dim')
    expect(parseChordName('E7(b9)')?.quality).toBe('7')
    expect(parseChordName('N.C.')).toBeNull()
  })

  it('open first-position shapes, without barre; the bass does not change the shape', () => {
    expect(guitarShape('Am')).toEqual({ frets: [-1, 0, 2, 2, 1, 0], baseFret: 1, barre: null, source: 'open' })
    expect(guitarShape('G')?.frets).toEqual([3, 2, 0, 0, 0, 3])
    expect(guitarShape('C/G')?.frets).toEqual([-1, 3, 2, 0, 1, 0])
  })

  it('movable barre shapes for any root (the lowest on the neck)', () => {
    expect(guitarShape('F')).toEqual({ frets: [1, 3, 3, 2, 1, 1], baseFret: 1, barre: { fret: 1, from: 0, to: 5 }, source: 'movable' })
    expect(guitarShape('Bm')?.frets).toEqual([-1, 2, 4, 4, 3, 2])
    expect(guitarShape('Bm')?.barre).toEqual({ fret: 2, from: 1, to: 5 })
    expect(guitarShape('F#m7')?.frets).toEqual([2, 4, 2, 2, 2, 2])
    expect(guitarShape('C#m')?.frets).toEqual([-1, 4, 6, 6, 5, 4])
    expect(guitarShape('Bb7')?.frets).toEqual([-1, 1, 3, 1, 3, 1])
    const high = guitarShape('Eb')
    expect(high?.baseFret).toBe(6)
    expect(high?.frets[1]).toBe(6)
    expect(guitarShape('Hm')).toBeNull()
  })

  it('a {define} in the song wins over the computed fingering; malformed ones are ignored', () => {
    const defines = parseChordDefines('Letra\n{define: Am base-fret 5 frets 1 3 3 1 1 1}\n{define: Malo frets 1 2}\n{define: Dadd11 frets x x 0 2 3 3}')
    expect(defines.size).toBe(2)
    expect(guitarShape('Am', defines)).toEqual({ frets: [5, 7, 7, 5, 5, 5], baseFret: 5, barre: { fret: 5, from: 0, to: 5 }, source: 'define' })
    expect(guitarShape('Dadd11', defines)?.frets).toEqual([-1, -1, 0, 2, 3, 3])
  })

  it('keyboard: pitch classes from the root', () => {
    expect(chordPitchClasses(parseChordName('Am')!)).toEqual([9, 0, 4])
    expect(chordPitchClasses(parseChordName('G7')!)).toEqual([7, 11, 2, 5])
    expect(chordPitchClasses(parseChordName('Bdim')!)).toEqual([11, 2, 5])
  })
})
