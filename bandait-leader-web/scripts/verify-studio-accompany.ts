/**
 * Verificacion de `accompany` con Lyria 4 en el Hub (STUDIO_V2.md 4.9):
 *   node --experimental-strip-types --no-warnings scripts/verify-studio-accompany.ts
 *
 * Cubre: el cable (peticion y estado con variantes, IMPORTING), la revision de la peticion, el
 * control de tonalidad por escala completa del modo (La mixolidio no es error; Mi bemol mayor si)
 * con croma sintetico y con audio sintetico, y el montaje en tomas + pistas de stems en silencio.
 * Nada toca la red, el navegador ni datos reales.
 */
import assert from 'node:assert/strict'
import { accompanyRequestProblem } from '../src/services/studio/jobs.ts'
import { jobRequestV2ToWire, parseJobStateV2 } from '../src/services/studio/studioCloud.ts'
import { KEY_DOUBT_LABEL, assessAccompanyKey, assessKeyFromChroma, parseModalKey } from '../src/services/studio/keyCheck.ts'
import { accompanyTracksNeeded, mountAccompany, type AccompanyMountItem } from '../src/services/studio/accompanyMount.ts'
import { newSession, validateSession, type StudioAsset } from '../src/services/studio/session.ts'
import type { AccompanyJobRequest, StudioJobAsset } from '../src/services/studio/types.ts'

let passed = 0
const failures: string[] = []
async function check(name: string, fn: () => void | Promise<void>) {
  try {
    await fn()
    passed++
    console.log(`  ok   ${name}`)
  } catch (err) {
    failures.push(name)
    console.log(`  FALLA ${name}\n        ${err instanceof Error ? err.message : String(err)}`)
  }
}

const REQ: AccompanyJobRequest = { kind: 'accompany', assetId: 'ast_gtr', offsetS: 42.5, durationS: 30, prompt: 'Funk rock', bpm: 96, key: 'A mixolydian', variants: 2 }

/** Croma con peso en las notas dadas (clases de altura) y un poco de fondo. */
function chromaOf(weights: Record<number, number>): number[] {
  return Array.from({ length: 12 }, (_, i) => (weights[i] ?? 0) + 0.02)
}

/** Audio sintetico: notas sostenidas (con 2 armonicos) a 22050 Hz. */
function tones(midis: number[], seconds = 4, sr = 22050): Float32Array {
  const out = new Float32Array(Math.round(seconds * sr))
  for (const m of midis) {
    const f = 440 * 2 ** ((m - 69) / 12)
    for (let i = 0; i < out.length; i++) {
      const t = i / sr
      out[i] += (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(4 * Math.PI * f * t) + 0.2 * Math.sin(6 * Math.PI * f * t)) / midis.length
    }
  }
  return out
}

function jobAsset(id: string, stem: 'mix' | 'drums' | 'bass', index: number, label: string): StudioJobAsset {
  return {
    id, file: `${id}.wav`, kind: stem === 'mix' ? 'generated' : 'stem', label, role: stem === 'mix' ? null : stem, size: 1000,
    channels: 2, sampleRate: 48000, durationS: 32, source: { provider: 'urit', jobId: 'job_acc' } as StudioJobAsset['source'],
    variant: { index, seed: 100 + index, stem },
  }
}

function item(id: string, stem: 'mix' | 'drums' | 'bass', index: number, label: string, keyDoubtful?: boolean): AccompanyMountItem {
  const job = jobAsset(id, stem, index, label)
  const asset: StudioAsset = {
    id, file: job.file, kind: job.kind as StudioAsset['kind'], label, channels: 2, sampleRate: 48000, durationS: 32, size: 1000,
    source: job.source,
  }
  return { asset, job, keyDoubtful }
}

async function main() {
  console.log('verify-studio-accompany')

  await check('cable: la peticion lleva key con modo, bpm y variants', () => {
    assert.deepEqual(jobRequestV2ToWire(REQ), {
      kind: 'accompany', asset_id: 'ast_gtr', offset_s: 42.5, duration_s: 30, prompt: 'Funk rock', bpm: 96, key: 'A mixolydian', variants: 2,
    })
  })

  await check('cable: estado IMPORTING y SUCCEEDED con variantes', () => {
    const importing = parseJobStateV2({ job_id: 'job_acc', kind: 'accompany', status: 'IMPORTING', done: 1, total: 4 }, 'job_acc')
    assert.deepEqual(importing, { status: 'IMPORTING', jobId: 'job_acc', kind: 'accompany', done: 1, total: 4 })
    const done = parseJobStateV2({
      job_id: 'job_acc', kind: 'accompany', status: 'SUCCEEDED', cost_usd: 0.2158,
      assets: [
        { id: 'ast_m0', file: 'ast_m0.wav', kind: 'generated', label: 'Acompanamiento v1', role: null, size: 10, channels: null, sample_rate: null, duration_s: null, source: { provider: 'urit', job_id: 'job_acc' }, variant: { index: 0, seed: 412345, stem: 'mix' } },
        { id: 'ast_d0', file: 'ast_d0.wav', kind: 'stem', label: 'Bateria v1', role: 'drums', size: 10, channels: null, sample_rate: null, duration_s: null, source: { provider: 'urit', job_id: 'job_acc' }, variant: { index: 0, seed: 412345, stem: 'drums' } },
        { id: 'ast_m1', file: 'ast_m1.wav', kind: 'generated', label: 'Acompanamiento v2', role: null, size: 10, channels: null, sample_rate: null, duration_s: null, source: { provider: 'urit', job_id: 'job_acc' }, variant: { index: 1, seed: null, stem: 'mix' } },
      ],
    }, 'job_acc')
    assert.equal(done.status, 'SUCCEEDED')
    if (done.status !== 'SUCCEEDED' || done.kind !== 'accompany') throw new Error('tipo')
    assert.deepEqual(done.assets.map((a) => a.variant), [
      { index: 0, seed: 412345, stem: 'mix' }, { index: 0, seed: 412345, stem: 'drums' }, { index: 1, seed: null, stem: 'mix' },
    ])
    assert.equal(done.costUsd, 0.2158)
  })

  await check('revision: tonalidad obligatoria, tramo 4..30 s, variantes 1..3', () => {
    assert.equal(accompanyRequestProblem(REQ), null)
    assert.match(accompanyRequestProblem({ ...REQ, key: ' ' }) ?? '', /tonalidad/)
    assert.match(accompanyRequestProblem({ ...REQ, durationS: 3 }) ?? '', /entre 4 y 30/)
    assert.match(accompanyRequestProblem({ ...REQ, durationS: 31 }) ?? '', /entre 4 y 30/)
    assert.match(accompanyRequestProblem({ ...REQ, variants: 4 }) ?? '', /1 a 3/)
    assert.match(accompanyRequestProblem({ ...REQ, prompt: '' }) ?? '', /estilo/)
  })

  await check('tonalidad: modos en ingles y espanol, cifrado corto', () => {
    assert.deepEqual(parseModalKey('A mixolydian')?.scale.sort((a, b) => a - b), [1, 2, 4, 6, 7, 9, 11])
    assert.deepEqual(parseModalKey('La mixolidio'), null, 'la tonica va en cifrado americano')
    assert.equal(parseModalKey('A mixolidio')?.mode, 'mixolydian')
    assert.equal(parseModalKey('Am')?.mode, 'minor')
    assert.equal(parseModalKey('F# minor')?.root, 6)
    assert.equal(parseModalKey('Bb dorian')?.root, 10)
    assert.equal(parseModalKey('D')?.mode, 'major')
    assert.equal(parseModalKey('H lydian'), null)
  })

  // A mixolidio: A C# D E F# G B = escala de Re mayor con tonica La.
  const aMixo = chromaOf({ 9: 1, 1: 0.6, 2: 0.5, 4: 0.8, 6: 0.4, 7: 0.6, 11: 0.4 })
  await check('tonalidad: A mixolidio leida como D mayor (misma escala) no es dudosa', () => {
    const r = assessKeyFromChroma(aMixo, { root: 2, mode: 'major', confidence: 0.8 }, 'A mixolydian')
    assert.equal(r.estimated, 'D')
    assert.equal(r.doubtful, false)
  })
  await check('tonalidad: A mixolidio leida como A mayor (empate de escala) no es dudosa', () => {
    const r = assessKeyFromChroma(aMixo, { root: 9, mode: 'major', confidence: 0.8 }, 'A mixolydian')
    assert.equal(r.doubtful, false)
  })
  await check('tonalidad: una mezcla en Eb mayor pedida en A mixolidio es dudosa', () => {
    const eb = chromaOf({ 3: 1, 5: 0.5, 7: 0.8, 8: 0.5, 10: 0.9, 0: 0.5, 2: 0.4 })
    const r = assessKeyFromChroma(eb, { root: 3, mode: 'major', confidence: 0.8 }, 'A mixolydian')
    assert.equal(r.estimated, 'D#')
    assert.equal(r.doubtful, true)
  })
  await check('tonalidad: poca confianza o tonalidad ilegible no opinan', () => {
    assert.equal(assessKeyFromChroma(aMixo, { root: 3, mode: 'major', confidence: 0.05 }, 'A mixolydian').doubtful, null)
    assert.equal(assessKeyFromChroma(aMixo, { root: 3, mode: 'major', confidence: 0.9 }, 'cualquier cosa').doubtful, null)
    assert.equal(assessKeyFromChroma(aMixo, null, 'A mixolydian').doubtful, null)
  })
  await check('tonalidad: audio sintetico A-C#-E-G (A7, mixolidio) encaja; Eb-G-Bb no', () => {
    // A3 C#4 E4 G4 D4 B3 F#4: notas de A mixolidio.
    const good = assessAccompanyKey(tones([57, 61, 64, 67, 62, 59, 66]), 22050, 'A mixolydian')
    assert.notEqual(good.doubtful, true, `estimo ${good.estimated}`)
    const bad = assessAccompanyKey(tones([51, 55, 58, 63, 56, 60]), 22050, 'A mixolydian')
    assert.equal(bad.doubtful, true, `estimo ${bad.estimated} (confianza ${bad.confidence})`)
  })

  await check('montaje: mezclas como tomas, stems en pistas propias silenciadas, etiqueta de tonalidad dudosa', () => {
    const base = newSession({ id: 'ses_acc', title: 'Acc', sampleRate: 48000, bpm: 96, key: 'A mixolydian', now: new Date('2026-12-30T00:00:00Z') })
    const items = [
      item('ast_m1', 'mix', 1, 'Acompanamiento v2', true),
      item('ast_d0', 'drums', 0, 'Bateria v1'),
      item('ast_m0', 'mix', 0, 'Acompanamiento v1', false),
      item('ast_b0', 'bass', 0, 'Bajo v1'),
    ]
    assert.equal(accompanyTracksNeeded(items), 3)
    let n = 0
    const r = mountAccompany(base, items, { startS: 12, newId: (p) => `${p}_${++n}` })
    validateSession(r.session)
    const mix = r.session.tracks.find((t) => t.id === r.mixTrackId)!
    assert.equal(mix.name, 'Acompanamiento')
    assert.deepEqual(mix.clips.map((c) => [c.assetId, c.takeGroup, c.active, c.startS]), [['ast_m0', r.takeGroup, true, 12], ['ast_m1', r.takeGroup, false, 12]])
    assert.ok(r.takeGroup)
    const stems = r.stemTrackIds.map((id) => r.session.tracks.find((t) => t.id === id)!)
    assert.deepEqual(stems.map((t) => [t.name, t.role, t.mute]), [['Bateria v1', 'drums', true], ['Bajo v1', 'bass', true]])
    assert.equal(r.session.assets.find((a) => a.id === 'ast_m1')!.label, `Acompanamiento v2${KEY_DOUBT_LABEL}`)
    assert.equal(r.session.assets.find((a) => a.id === 'ast_m0')!.label, 'Acompanamiento v1')
  })

  await check('montaje: una sola variante no crea grupo de tomas; sin sitio para pistas falla antes de tocar', () => {
    const base = newSession({ id: 'ses_acc2', title: 'Acc', sampleRate: 48000, bpm: 96, key: 'A mixolydian', now: new Date('2026-12-30T00:00:00Z') })
    const r = mountAccompany(base, [item('ast_m0', 'mix', 0, 'Acompanamiento v1')], { startS: 0 })
    assert.equal(r.takeGroup, null)
    const full = { ...base, tracks: Array.from({ length: 15 }, (_, i) => ({ ...r.session.tracks[0], id: `trk_f${i}`, clips: [] })) }
    assert.throws(() => mountAccompany(full, [item('ast_m0', 'mix', 0, 'A'), item('ast_d0', 'drums', 0, 'B')], { startS: 0 }), /hasta 16/)
  })

  console.log(`\n${passed} ok, ${failures.length} con falla`)
  if (failures.length > 0) process.exit(1)
}

void main()
