/**
 * PORTE FIEL de bandait-leader-web/src/services/chordShapes.ts (mismo comportamiento y mismas
 * formas): el follower es otro paquete y no puede importarlo. Si cambia alla, cambiar aqui; las
 * pruebas de __tests__/chordShapes.test.ts fijan los mismos casos que verify-studio-logic del Hub.
 *
 * Diagramas de acordes a partir del nombre (vista LETRA del Estudio). La cancion solo trae el
 * nombre del acorde; la digitacion sale, en este orden:
 *  1. `{define: ...}` de ChordPro en la cancion, si alguien la escribio (manda la de la banda);
 *  2. la forma abierta de primera posicion, para los acordes comunes;
 *  3. una forma movil con cejilla (forma de E con raiz en la 6a cuerda o de A con raiz en la 5a),
 *     la que quede mas abajo en el mastil: asi cualquier nombre (F#m, Bb7, C#m7) tiene diagrama.
 * Para teclado: las notas del acorde (clases de altura) desde la raiz.
 *
 * Cuerdas siempre de la 6a (Mi grave) a la 1a (Mi agudo). Traste -1 = no suena, 0 = al aire.
 */

export type ChordQuality =
  | 'maj'
  | 'm'
  | '7'
  | 'm7'
  | 'maj7'
  | 'sus2'
  | 'sus4'
  | 'dim'
  | 'dim7'
  | 'm7b5'
  | 'aug'
  | '6'
  | 'm6'
  | '9'
  | 'add9'
  | '5'

export interface ParsedChord {
  /** Raiz como se escribio ("F#", "Bb"). */
  root: string
  /** Clase de altura de la raiz, 0 = Do. */
  rootPc: number
  quality: ChordQuality
  /** Bajo de un acorde con barra ("C/G" -> "G"), o null. */
  bass: string | null
}

export interface GuitarShape {
  /** Trastes absolutos de la 6a a la 1a cuerda (-1 no suena, 0 al aire). */
  frets: number[]
  /** Primer traste que muestra el diagrama (1 = cerca de la cejuela). */
  baseFret: number
  /** Cejilla: traste y cuerdas que cubre (indices 0..5 de la 6a a la 1a), o null. */
  barre: { fret: number; from: number; to: number } | null
  source: 'define' | 'open' | 'movable'
}

const NOTE_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

/** "F#m7/C#" -> raiz F#, m7, bajo C#. null si no empieza por una nota. */
export function parseChordName(name: string): ParsedChord | null {
  const m = /^\s*([A-G])([#b]?)(.*)$/.exec(name)
  if (!m) return null
  const root = m[1] + m[2]
  const rootPc = (NOTE_PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12
  let rest = m[3].trim()
  let bass: string | null = null
  const slash = rest.lastIndexOf('/')
  if (slash >= 0) {
    const b = /^([A-G][#b]?)$/.exec(rest.slice(slash + 1).trim())
    if (b) bass = b[1]
    rest = rest.slice(0, slash)
  }
  return { root, rootPc, quality: qualityOf(rest), bass }
}

function qualityOf(raw: string): ChordQuality {
  const q = raw.replace(/[()\s]/g, '')
  if (q === '') return 'maj'
  if (/^(maj7|M7|Δ7?|ma7|maj9)/.test(q)) return 'maj7'
  if (/^(m7b5|m7-5|ø)/.test(q)) return 'm7b5'
  if (/^(dim7|°7|o7)/.test(q)) return 'dim7'
  if (/^(dim|°|o)/.test(q)) return 'dim'
  if (/^(aug|\+)/.test(q)) return 'aug'
  if (/^(m6|min6|mi6)/.test(q)) return 'm6'
  if (/^(m7|min7|mi7|m9|m11)/.test(q)) return 'm7'
  if (/^(sus2)/.test(q)) return 'sus2'
  if (/^(sus4|sus)/.test(q)) return 'sus4'
  if (/^(add9|add2)/.test(q)) return 'add9'
  if (/^(m|min|mi|-)(?!aj)/.test(q)) return 'm'
  if (/^(6)/.test(q)) return '6'
  if (/^(9|11|13)/.test(q)) return '9'
  if (/^(7)/.test(q)) return '7'
  if (/^(5)/.test(q)) return '5'
  return 'maj'
}

const INTERVALS: Record<ChordQuality, number[]> = {
  maj: [0, 4, 7],
  m: [0, 3, 7],
  '7': [0, 4, 7, 10],
  m7: [0, 3, 7, 10],
  maj7: [0, 4, 7, 11],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  dim: [0, 3, 6],
  dim7: [0, 3, 6, 9],
  m7b5: [0, 3, 6, 10],
  aug: [0, 4, 8],
  '6': [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  '9': [0, 4, 7, 10, 2],
  add9: [0, 4, 7, 2],
  '5': [0, 7],
}

/** Notas del acorde como clases de altura (0 = Do), empezando por la raiz. */
export function chordPitchClasses(chord: ParsedChord): number[] {
  return INTERVALS[chord.quality].map((i) => (chord.rootPc + i) % 12)
}

// ---------------------------------------------------------------------------
// Formas abiertas (primera posicion)
// ---------------------------------------------------------------------------

const X = -1
const OPEN: Record<string, number[]> = {
  'C:maj': [X, 3, 2, 0, 1, 0],
  'C:7': [X, 3, 2, 3, 1, 0],
  'C:maj7': [X, 3, 2, 0, 0, 0],
  'C:add9': [X, 3, 2, 0, 3, 0],
  'C:sus4': [X, 3, 3, 0, 1, 1],
  'D:maj': [X, X, 0, 2, 3, 2],
  'D:m': [X, X, 0, 2, 3, 1],
  'D:7': [X, X, 0, 2, 1, 2],
  'D:m7': [X, X, 0, 2, 1, 1],
  'D:maj7': [X, X, 0, 2, 2, 2],
  'D:sus2': [X, X, 0, 2, 3, 0],
  'D:sus4': [X, X, 0, 2, 3, 3],
  'D:6': [X, X, 0, 2, 0, 2],
  'E:maj': [0, 2, 2, 1, 0, 0],
  'E:m': [0, 2, 2, 0, 0, 0],
  'E:7': [0, 2, 0, 1, 0, 0],
  'E:m7': [0, 2, 0, 0, 0, 0],
  'E:maj7': [0, 2, 1, 1, 0, 0],
  'E:sus4': [0, 2, 2, 2, 0, 0],
  'E:5': [0, 2, 2, X, X, X],
  'G:maj': [3, 2, 0, 0, 0, 3],
  'G:7': [3, 2, 0, 0, 0, 1],
  'G:maj7': [3, 2, 0, 0, 0, 2],
  'G:6': [3, 2, 0, 0, 0, 0],
  'A:maj': [X, 0, 2, 2, 2, 0],
  'A:m': [X, 0, 2, 2, 1, 0],
  'A:7': [X, 0, 2, 0, 2, 0],
  'A:m7': [X, 0, 2, 0, 1, 0],
  'A:maj7': [X, 0, 2, 1, 2, 0],
  'A:sus2': [X, 0, 2, 2, 0, 0],
  'A:sus4': [X, 0, 2, 2, 3, 0],
  'A:5': [X, 0, 2, 2, X, X],
  'B:7': [X, 2, 1, 2, 0, 2],
  'F:maj7': [X, X, 3, 2, 1, 0],
}

/** Forma relativa a la raiz: E con raiz en la 6a cuerda, A con raiz en la 5a. */
const E_SHAPE: Partial<Record<ChordQuality, number[]>> = {
  maj: [0, 2, 2, 1, 0, 0],
  m: [0, 2, 2, 0, 0, 0],
  '7': [0, 2, 0, 1, 0, 0],
  m7: [0, 2, 0, 0, 0, 0],
  maj7: [0, 2, 1, 1, 0, 0],
  sus4: [0, 2, 2, 2, 0, 0],
  '5': [0, 2, 2, X, X, X],
  add9: [0, 2, 2, 1, 0, 2],
  '9': [0, 2, 0, 1, 0, 2],
}
const A_SHAPE: Partial<Record<ChordQuality, number[]>> = {
  maj: [X, 0, 2, 2, 2, 0],
  m: [X, 0, 2, 2, 1, 0],
  '7': [X, 0, 2, 0, 2, 0],
  m7: [X, 0, 2, 0, 1, 0],
  maj7: [X, 0, 2, 1, 2, 0],
  sus2: [X, 0, 2, 2, 0, 0],
  sus4: [X, 0, 2, 2, 3, 0],
  dim: [X, 0, 1, 2, 1, X],
  dim7: [X, 0, 1, 2, 1, 2],
  m7b5: [X, 0, 1, 0, 1, X],
  aug: [X, 0, 3, 2, 2, 1],
  '6': [X, 0, 2, 2, 2, 2],
  m6: [X, 0, 2, 2, 1, 2],
  '5': [X, 0, 2, 2, X, X],
  add9: [X, 0, 2, 4, 2, 0],
}

function finish(frets: number[], source: GuitarShape['source']): GuitarShape {
  const pressed = frets.filter((f) => f > 0)
  const maxFret = pressed.length ? Math.max(...pressed) : 0
  const minFret = pressed.length ? Math.min(...pressed) : 0
  const baseFret = maxFret > 4 ? minFret : 1
  // Cejilla: el traste mas bajo pisado en dos o mas cuerdas, cubriendo de la primera a la ultima
  // que lo usan, cuando no hay cuerdas al aire en medio (en las formas abiertas no se dibuja).
  let barre: GuitarShape['barre'] = null
  if (minFret > 0 && source !== 'open') {
    const at = frets.map((f, i) => (f === minFret ? i : -1)).filter((i) => i >= 0)
    if (at.length >= 2) {
      const from = at[0]
      const to = at[at.length - 1]
      const between = frets.slice(from, to + 1)
      if (between.every((f) => f === -1 || f >= minFret)) barre = { fret: minFret, from, to }
    }
  }
  return { frets, baseFret, barre, source }
}

function movable(chord: ParsedChord): GuitarShape | null {
  const candidates: number[][] = []
  const eShape = E_SHAPE[chord.quality]
  const aShape = A_SHAPE[chord.quality]
  const eRoot = (chord.rootPc - 4 + 12) % 12 // Mi = 4
  const aRoot = (chord.rootPc - 9 + 12) % 12 // La = 9
  // Raiz al aire (Mi o La): la misma forma en el traste 0 es una posicion abierta valida.
  const place = (shape: number[], root: number) => shape.map((f) => (f === -1 ? -1 : f + root))
  if (eShape) candidates.push(place(eShape, eRoot))
  if (aShape) candidates.push(place(aShape, aRoot))
  if (candidates.length === 0) return null
  // La que queda mas abajo en el mastil.
  const lowest = candidates.reduce((best, c) => {
    const lo = Math.min(...c.filter((f) => f > 0))
    const bestLo = Math.min(...best.filter((f) => f > 0))
    return lo < bestLo ? c : best
  })
  return finish(lowest, 'movable')
}

/**
 * `{define: Am base-fret 1 frets x 0 2 2 1 0}` (ChordPro 6). Trastes relativos a base-fret
 * (0 = al aire, 1 = el traste base); x o -1 = no suena. Devuelve un mapa nombre -> forma.
 */
export function parseChordDefines(text: string): Map<string, GuitarShape> {
  const out = new Map<string, GuitarShape>()
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const m = /^\s*\{\s*define\s*:\s*(.+?)\s*\}\s*$/i.exec(raw)
    if (!m) continue
    const parts = m[1].split(/\s+/)
    const name = parts[0]
    const baseIdx = parts.findIndex((p) => p.toLowerCase() === 'base-fret')
    const fretsIdx = parts.findIndex((p) => p.toLowerCase() === 'frets')
    if (!name || fretsIdx < 0) continue
    const base = baseIdx >= 0 ? Number(parts[baseIdx + 1]) : 1
    if (!Number.isInteger(base) || base < 1 || base > 20) continue
    const raws = parts.slice(fretsIdx + 1, fretsIdx + 7)
    if (raws.length !== 6) continue
    const frets = raws.map((p) => (/^(x|X|-1|N)$/.test(p) ? -1 : Number(p)))
    if (frets.some((f) => !Number.isInteger(f) || f < -1 || f > 24)) continue
    const absolute = frets.map((f) => (f <= 0 ? f : f + base - 1))
    const shape = finish(absolute, 'define')
    out.set(name, base > 1 ? { ...shape, baseFret: base } : shape)
  }
  return out
}

/** Digitacion de guitarra para un nombre de acorde (define de la cancion, abierta o movil), o null. */
export function guitarShape(name: string, defines?: ReadonlyMap<string, GuitarShape>): GuitarShape | null {
  const defined = defines?.get(name.trim())
  if (defined) return defined
  const chord = parseChordName(name)
  if (!chord) return null
  const natural = ['C', 'D', 'E', 'F', 'G', 'A', 'B'][[0, 2, 4, 5, 7, 9, 11].indexOf(chord.rootPc)]
  if (natural) {
    const open = OPEN[`${natural}:${chord.quality}`]
    if (open) return finish(open, 'open')
  }
  return movable(chord)
}
