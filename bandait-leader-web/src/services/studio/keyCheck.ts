/**
 * Control de tonalidad de las variantes de `accompany` (STUDIO_V2.md 4.9), en el navegador.
 *
 * Lyria 4 a veces toca en otra tonalidad que la pedida. Se estima la tonalidad de cada mezcla con
 * el croma y los perfiles de Krumhansl-Schmuckler de dspMath, y se marca "dudosa" solo si la
 * ESCALA no encaja con la escala completa del modo pedido. Comparar la tonica sola daria falsos
 * positivos con los modos: La mixolidio usa las notas de Re mayor, y Krumhansl (que solo conoce
 * mayor y menor) la suele leer como Re mayor o La mayor. Por eso:
 *
 * 1. Si la escala de la tonalidad estimada es la misma que la del modo pedido (mismo juego de 7
 *    notas, p. ej. Re mayor o Si menor para La mixolidio), no es dudosa.
 * 2. Si no, se compara cuanta energia del croma cae dentro de la escala pedida y dentro de la
 *    estimada. Solo es dudosa si la estimada explica claramente mejor el audio (margen
 *    KEY_DOUBT_MARGIN): un La mayor estimado sobre una mezcla en La mixolidio suele empatar y no
 *    se marca.
 * 3. Con poca confianza tonal (ruido, solo bateria) no se opina: `doubtful: null`.
 *
 * Funciones puras: se prueban en scripts/verify-studio-accompany.ts.
 */

import { NOTE_NAMES_SHARP, computeChromaVector, detectKeyLocal } from './dspMath.ts'

/** Intervalos de cada modo desde su tonica. */
const MODE_STEPS: Record<string, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  minor: [0, 2, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
}

const MODE_ALIASES: Record<string, string> = {
  '': 'major', maj: 'major', major: 'major', mayor: 'major', ionian: 'major', jonico: 'major',
  m: 'minor', min: 'minor', minor: 'minor', menor: 'minor', aeolian: 'minor', eolico: 'minor',
  dorian: 'dorian', dorico: 'dorian',
  phrygian: 'phrygian', frigio: 'phrygian',
  lydian: 'lydian', lidio: 'lydian',
  mixolydian: 'mixolydian', mixolidio: 'mixolydian', mix: 'mixolydian',
  locrian: 'locrian', locrio: 'locrian',
}

const ROOTS: Record<string, number> = {
  C: 0, 'C#': 1, DB: 1, D: 2, 'D#': 3, EB: 3, E: 4, FB: 4, 'E#': 5, F: 5, 'F#': 6, GB: 6, G: 7,
  'G#': 8, AB: 8, A: 9, 'A#': 10, BB: 10, B: 11, CB: 11,
}

/** Margen de energia en escala (0..1) para marcar dudosa una tonalidad que no coincide. */
export const KEY_DOUBT_MARGIN = 0.04
/** Por debajo de esta confianza (keyConfidence de dspMath) no se opina. */
export const KEY_MIN_CONFIDENCE = 0.15

export interface ModalKey {
  root: number
  mode: string
  /** Clases de altura de la escala (7). */
  scale: number[]
}

/** "A mixolydian", "F# minor", "Am", "Bb dorian", "D" -> tonica, modo y escala; null si no se entiende. */
export function parseModalKey(raw: string | null | undefined): ModalKey | null {
  if (!raw) return null
  const m = /^\s*([A-Ga-g])\s*(#|b|♯|♭)?\s*(.*?)\s*$/.exec(raw)
  if (!m) return null
  const acc = m[2] === '♯' ? '#' : m[2] === '♭' ? 'b' : m[2] ?? ''
  const root = ROOTS[(m[1] + acc).toUpperCase()]
  if (root === undefined) return null
  // "m" en minuscula es menor; "M" mayuscula es mayor (convencion de cifrado).
  const rawMode = m[3] === 'M' ? 'major' : m[3].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  const mode = MODE_ALIASES[rawMode]
  if (!mode) return null
  return { root, mode, scale: MODE_STEPS[mode].map((s) => (root + s) % 12) }
}

function sameSet(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false
  const s = new Set(a)
  return b.every((x) => s.has(x))
}

/** Fraccion (0..1) de la energia del croma que cae dentro de la escala. */
export function inScaleEnergy(chroma: ArrayLike<number>, scale: readonly number[]): number {
  let total = 0
  let inside = 0
  const set = new Set(scale)
  for (let i = 0; i < 12; i++) {
    const v = Math.max(0, chroma[i])
    total += v
    if (set.has(i)) inside += v
  }
  return total > 0 ? inside / total : 0
}

export interface KeyAssessment {
  /** Tonalidad estimada ("D", "Bm"), o null si no se pudo estimar. */
  estimated: string | null
  /** true: dudosa; false: encaja; null: no se pudo opinar (poca confianza o tonalidad pedida ilegible). */
  doubtful: boolean | null
  confidence: number
}

/** Decide sobre un croma de 12 clases ya calculado. */
export function assessKeyFromChroma(
  chroma: ArrayLike<number>,
  estimated: { root: number; mode: 'major' | 'minor'; confidence: number } | null,
  requested: string | null | undefined,
): KeyAssessment {
  if (!estimated) return { estimated: null, doubtful: null, confidence: 0 }
  const name = `${NOTE_NAMES_SHARP[estimated.root]}${estimated.mode === 'minor' ? 'm' : ''}`
  const wanted = parseModalKey(requested)
  if (!wanted || estimated.confidence < KEY_MIN_CONFIDENCE) return { estimated: name, doubtful: null, confidence: estimated.confidence }
  const estScale = MODE_STEPS[estimated.mode].map((s) => (estimated.root + s) % 12)
  if (sameSet(estScale, wanted.scale)) return { estimated: name, doubtful: false, confidence: estimated.confidence }
  const gap = inScaleEnergy(chroma, estScale) - inScaleEnergy(chroma, wanted.scale)
  return { estimated: name, doubtful: gap > KEY_DOUBT_MARGIN, confidence: estimated.confidence }
}

/** Estima y decide sobre audio mono. */
export function assessAccompanyKey(samples: Float32Array, sampleRate: number, requested: string | null | undefined): KeyAssessment {
  const detected = detectKeyLocal(samples, sampleRate)
  if (!detected) return { estimated: null, doubtful: null, confidence: 0 }
  const chroma = computeChromaVector(samples, sampleRate)
  const root = (NOTE_NAMES_SHARP as readonly string[]).indexOf(detected.root)
  return assessKeyFromChroma(chroma, { root, mode: detected.mode, confidence: detected.confidence }, requested)
}

/** Sufijo que se agrega a la etiqueta del audio cuando la tonalidad es dudosa. */
export const KEY_DOUBT_LABEL = ' · TONALIDAD DUDOSA'
