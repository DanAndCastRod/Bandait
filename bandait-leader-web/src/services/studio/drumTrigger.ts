/**
 * Drum Triggering / Reemplazo de Bateria 100 % local del Estudio Bandait (0 cuota IA).
 *
 * Separa un clip o stem de bateria en 3 bandas biquad (sub-graves < 125 Hz -> bombo GM 36,
 * cuerpo 250..1800 Hz -> caja GM 38, brillo > 5.5 kHz -> hi-hat cerrado GM 42), detecta ataques
 * con umbral adaptativo local, estima velocidad dinamica y garantiza cero solapes del mismo pitch
 * conforme a STUDIO_V2.md 2.4.
 *
 * Modulo puro: sin DOM, sin React y sin import.meta.env.
 */
import { downmixMono } from './dspMath.ts'
import {
  STUDIO_MAX_NOTES_PER_CLIP,
  STUDIO_MIDI_MIN_NOTE_BEATS,
  roundBeat,
  type StudioMidiNote,
} from './session.ts'

interface Biquad {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

function lowpass(fc: number, sr: number, q = 0.8): Biquad {
  const w0 = (2 * Math.PI * Math.min(fc, sr * 0.45)) / sr
  const cos = Math.cos(w0)
  const alpha = Math.sin(w0) / (2 * q)
  const a0 = 1 + alpha
  return { b0: (1 - cos) / 2 / a0, b1: (1 - cos) / a0, b2: (1 - cos) / 2 / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 }
}

function bandpass(fc: number, sr: number, q = 0.75): Biquad {
  const w0 = (2 * Math.PI * Math.min(fc, sr * 0.45)) / sr
  const cos = Math.cos(w0)
  const alpha = Math.sin(w0) / (2 * q)
  const a0 = 1 + alpha
  return { b0: alpha / a0, b1: 0, b2: -alpha / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 }
}

function highpass(fc: number, sr: number, q = 0.75): Biquad {
  const w0 = (2 * Math.PI * Math.min(fc, sr * 0.45)) / sr
  const cos = Math.cos(w0)
  const alpha = Math.sin(w0) / (2 * q)
  const a0 = 1 + alpha
  return { b0: (1 + cos) / 2 / a0, b1: -(1 + cos) / a0, b2: (1 + cos) / 2 / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 }
}

function runBiquad(samples: Float32Array, c: Biquad): Float32Array {
  const out = new Float32Array(samples.length)
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i]
    const y = c.b0 * x + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
    out[i] = y
  }
  return out
}

export interface DrumTriggerExtractOptions {
  bpm: number
  /** Sensibilidad 0..1 (por defecto 0.58). */
  sensitivity?: number
  /** Tope del clip MIDI en beats para recortar notas al borde. */
  maxClipBeats?: number
}

export function sanitizeDrumMidiNotes(notes: readonly StudioMidiNote[], maxClipBeats?: number): StudioMidiNote[] {
  const sorted = [...notes]
    .filter((n) => n.start >= 0 && (maxClipBeats === undefined || n.start <= maxClipBeats - STUDIO_MIDI_MIN_NOTE_BEATS))
    .map((n) => {
      const start = roundBeat(n.start)
      const maxLen = maxClipBeats !== undefined ? Math.max(STUDIO_MIDI_MIN_NOTE_BEATS, maxClipBeats - start) : n.length
      return {
        pitch: Math.max(0, Math.min(127, Math.round(n.pitch))),
        start,
        length: roundBeat(Math.max(STUDIO_MIDI_MIN_NOTE_BEATS, Math.min(n.length, maxLen))),
        velocity: Math.max(1, Math.min(127, Math.round(n.velocity))),
      }
    })
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch)

  const out: StudioMidiNote[] = []
  const lastByPitch = new Map<number, StudioMidiNote>()
  for (const note of sorted) {
    const prev = lastByPitch.get(note.pitch)
    if (prev && prev.start + prev.length > note.start - 0.0005) {
      const trimmed = roundBeat(note.start - prev.start - 0.001)
      if (trimmed < STUDIO_MIDI_MIN_NOTE_BEATS) continue
      prev.length = trimmed
    }
    out.push(note)
    lastByPitch.set(note.pitch, note)
    if (out.length >= STUDIO_MAX_NOTES_PER_CLIP) break
  }
  return out
}

/**
 * Extrae notas General MIDI de bateria (`36` bombo, `38` caja, `42` hi-hat cerrado) desde los
 * canales de audio de un clip.
 */
export function extractDrumTriggersToMidi(
  channels: readonly Float32Array[],
  sampleRate: number,
  options: DrumTriggerExtractOptions,
): StudioMidiNote[] {
  if (!(sampleRate > 0) || !(options.bpm > 0) || channels.length === 0) return []
  const mono = downmixMono(channels)
  if (mono.length < 512) return []

  const sens = Math.max(0, Math.min(1, options.sensitivity ?? 0.58))
  const kickBand = runBiquad(mono, lowpass(125, sampleRate, 0.8))
  const snareBand = runBiquad(mono, bandpass(950, sampleRate, 0.75))
  const hatBand = runBiquad(mono, highpass(5500, sampleRate, 0.75))

  const hop = Math.max(64, Math.round(sampleRate * 0.008)) // bloques RMS de 8 ms
  const numFrames = Math.floor(mono.length / hop)
  if (numFrames < 4) return []

  const envelopeOf = (sig: Float32Array): Float32Array => {
    const env = new Float32Array(numFrames)
    for (let f = 0; f < numFrames; f++) {
      let sumSq = 0
      const base = f * hop
      for (let i = 0; i < hop; i++) sumSq += sig[base + i] * sig[base + i]
      env[f] = Math.sqrt(sumSq / hop)
    }
    return env
  }

  const kickEnv = envelopeOf(kickBand)
  const snareEnv = envelopeOf(snareBand)
  const hatEnv = envelopeOf(hatBand)

  const detectBandHits = (
    env: Float32Array,
    pitch: number,
    minGapMs: number,
    floorScale: number,
    lengthBeats: number,
  ): StudioMidiNote[] => {
    let maxE = 0
    for (let i = 0; i < env.length; i++) if (env[i] > maxE) maxE = env[i]
    if (maxE < 1e-4) return []
    const minGapFrames = Math.max(1, Math.round((minGapMs / 1000) * (sampleRate / hop)))
    const mult = 2.05 - sens * 1.1
    const floor = maxE * Math.max(0.04, floorScale - sens * 0.08)
    const hits: StudioMidiNote[] = []
    let lastFrame = -9999

    for (let f = 1; f < env.length - 1; f++) {
      if (!(env[f] > env[f - 1] && env[f] >= env[f + 1])) continue
      if (f - lastFrame < minGapFrames) continue
      const lo = Math.max(0, f - 10)
      const hi = Math.min(env.length - 1, f + 10)
      let mean = 0
      for (let k = lo; k <= hi; k++) mean += env[k]
      mean /= hi - lo + 1
      if (env[f] > Math.max(floor, mean * mult)) {
        const timeS = (f * hop) / sampleRate
        const beat = roundBeat((timeS * options.bpm) / 60)
        const velocity = Math.max(25, Math.min(127, Math.round(32 + Math.pow(env[f] / maxE, 0.65) * 95)))
        hits.push({ pitch, start: Math.max(0, beat), length: lengthBeats, velocity })
        lastFrame = f
      }
    }
    return hits
  }

  const kicks = detectBandHits(kickEnv, 36, 95, 0.18, 0.25)
  const snaresRaw = detectBandHits(snareEnv, 38, 95, 0.2, 0.25)
  const snares = snaresRaw.filter((sn) => {
    const f = Math.min(numFrames - 1, Math.max(0, Math.round(((sn.start * 60) / options.bpm) * (sampleRate / hop))))
    return snareEnv[f] >= kickEnv[f] * 0.55
  })
  const hats = detectBandHits(hatEnv, 42, 65, 0.15, 0.18)

  return sanitizeDrumMidiNotes([...kicks, ...snares, ...hats], options.maxClipBeats)
}
