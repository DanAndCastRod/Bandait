// Pruebas puras de ESCUCHAR Y ESCRIBIR PROMPT (trabajo `brief`, STUDIO_V2.md 4.7): tramo que se
// escucha, particion en tramos de hasta 30 s, sesion con solo las pistas elegidas, medicion,
// armado y revision de la peticion, cable de ida y vuelta, y la tonalidad de respaldo de generate.
// Sin red ni navegador.
//
//   node --experimental-strip-types scripts/verify-studio-brief.ts
import assert from 'node:assert/strict'
import {
  BRIEF_MAX_LISTEN_SECONDS,
  briefInputKey,
  briefListenRange,
  briefRequestForSession,
  briefRequestProblem,
  generateRequestForSession,
  jobRequestProblemV2,
  jobStatusTextV2,
  listenSessionForTracks,
  listenedMixMetrics,
  partitionListen,
} from '../src/services/studio/jobs.ts'
import { jobRequestV2ToWire, parseJobStateV2 } from '../src/services/studio/studioCloud.ts'
import { defaultMidiClip, defaultTrack, newSession, type StudioClip, type StudioSession, type StudioTrack } from '../src/services/studio/session.ts'
import type { BriefJobRequest } from '../src/services/studio/types.ts'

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

function audioClip(id: string, startS: number, lengthS: number, active = true): StudioClip {
  return { id, assetId: 'ast_x', startS, offsetS: 0, lengthS, gainDb: 0, fadeInS: 0, fadeOutS: 0, takeGroup: null, active }
}

function track(id: string, name: string, role: StudioTrack['role'], clips: StudioClip[], extra: Partial<StudioTrack> = {}): StudioTrack {
  return { ...defaultTrack({ id, name, role }), clips, ...extra }
}

/** 120 BPM en 4/4: un compas dura 2 s. Bateria de 8 a 48 s, bajo de 16 a 76 s, teclado sin nada que suene. */
function session(key: string | null = 'Em'): StudioSession {
  const base = newSession({ id: 'ses_brief', title: 'Brief', sampleRate: 48000, bpm: 120, key, now: new Date('2026-12-07T00:00:00Z') })
  return {
    ...base,
    tracks: [
      track('trk_d', 'Batería', 'drums', [audioClip('clp_d', 8, 40)], { mute: true }),
      track('trk_b', 'Bajo\teléctrico "Fender" de cinco cuerdas', 'bass', [audioClip('clp_b', 16, 60)], { solo: true }),
      track('trk_k', 'Teclado', 'keys', [audioClip('clp_k', 0, 30, false)], { midiClips: [{ ...defaultMidiClip({ id: 'mid_k', startBeat: 0, lengthBeats: 16 }), muted: true }] }),
      track('trk_m', 'Synth', 'keys', [], { midiClips: [defaultMidiClip({ id: 'mid_m', startBeat: 200, lengthBeats: 16 })] }),
    ],
  }
}

function request(over: Partial<BriefJobRequest> = {}): BriefJobRequest {
  return briefRequestForSession(session(), {
    prompt: '  Un pad cálido  ',
    trackIds: ['trk_d', 'trk_b'],
    startBar: 5,
    bars: 16,
    instrumental: true,
    metrics: { lufs: -16.2, truePeakDb: -1.4, bands: { lowDb: -3.1, lowMidDb: -6.5, highMidDb: -9.2, highDb: -15 } },
    listen: [
      { assetId: 'ast_b1', durationS: 20.333, offsetS: 8 },
      { assetId: 'ast_b2', durationS: 20.333, offsetS: 28.333 },
    ],
    ...over,
  } as Parameters<typeof briefRequestForSession>[1]) as BriefJobRequest
}

async function main() {
  console.log('verify-studio-brief')

  await check('briefListenRange: el tramo pedido recortado a donde suenan las pistas elegidas', () => {
    // Compases 1-8 = 0..16 s: solo la bateria (8..48) suena ahi; el bajo empieza en 16.
    assert.deepEqual(briefListenRange(session(), ['trk_d', 'trk_b'], 1, 8), { startS: 8, endS: 16, fallback: false })
    // Compases 5-20 = 8..40 s.
    assert.deepEqual(briefListenRange(session(), ['trk_d', 'trk_b'], 5, 16), { startS: 8, endS: 40, fallback: false })
    // Pedido mas largo que el material: termina donde terminan las pistas.
    assert.deepEqual(briefListenRange(session(), ['trk_d', 'trk_b'], 1, 200), { startS: 8, endS: 76, fallback: false })
    // MIDI: el clip del synth va de 100 a 108 s (beats 200..216 a 120 BPM).
    assert.deepEqual(briefListenRange(session(), ['trk_m'], 51, 4), { startS: 100, endS: 108, fallback: false })
  })

  await check('briefListenRange: sin audio en el tramo pedido escucha desde el inicio de las pistas; nada que suene es null', () => {
    assert.deepEqual(briefListenRange(session(), ['trk_d', 'trk_b'], 60, 8), { startS: 8, endS: 76, fallback: true })
    // Clip inactivo y clip MIDI silenciado no cuentan.
    assert.equal(briefListenRange(session(), ['trk_k'], 1, 8), null)
    assert.equal(briefListenRange(session(), [], 1, 8), null)
  })

  await check('briefListenRange: nunca mas de 240 s', () => {
    const s = session()
    s.tracks.push(track('trk_long', 'Guía larga', 'guitar', [audioClip('clp_l', 0, 600)]))
    assert.deepEqual(briefListenRange(s, ['trk_long'], 1, 400), { startS: 0, endS: BRIEF_MAX_LISTEN_SECONDS, fallback: false })
    assert.deepEqual(briefListenRange(s, ['trk_long'], 500, 8), { startS: 0, endS: 240, fallback: true })
  })

  await check('partitionListen: tramos iguales de hasta 30 s, a lo sumo 8, en orden y sin pasar el final', () => {
    assert.deepEqual(partitionListen(0, 30), [{ offsetS: 0, durationS: 30 }])
    const three = partitionListen(10, 71)
    assert.equal(three.length, 3)
    assert.deepEqual(three.map((p) => p.offsetS), [10, 30.333, 50.667])
    for (const p of three) assert.ok(p.durationS <= 30 && p.durationS > 20.3, String(p.durationS))
    assert.ok(Math.abs(three.reduce((a, p) => a + p.durationS, 0) - 61) < 0.01)
    assert.ok(three[2].offsetS + three[2].durationS <= 71 + 1e-9)
    const eight = partitionListen(0, 240)
    assert.equal(eight.length, 8)
    assert.ok(eight.every((p) => p.durationS === 30))
    assert.equal(partitionListen(0, 400).length, 8, 'se corta en 240 s')
    assert.equal(partitionListen(0, 400).at(-1)!.offsetS, 210)
    assert.deepEqual(partitionListen(0, 30.0004).map((p) => p.durationS <= 30), [true, true], 'un pelo mas de 30 s son dos tramos')
    assert.deepEqual(partitionListen(5, 5), [])
    assert.deepEqual(partitionListen(5, 4), [])
  })

  await check('listenSessionForTracks: solo las pistas elegidas, sin mute ni solo, con el master', () => {
    const s = session()
    const listen = listenSessionForTracks(s, ['trk_b', 'trk_d'])
    assert.deepEqual(listen.tracks.map((t) => t.id), ['trk_d', 'trk_b'], 'en el orden de la sesion')
    assert.ok(listen.tracks.every((t) => !t.mute && !t.solo))
    assert.deepEqual(listen.master, s.master)
    assert.equal(s.tracks[0].mute, true, 'no toca la sesion original')
  })

  await check('listenedMixMetrics: LUFS, pico y bandas de la mezcla; silencio = null', () => {
    const rate = 48000
    const tone = new Float32Array(rate)
    for (let i = 0; i < rate; i++) tone[i] = 0.5 * Math.sin((2 * Math.PI * 220 * i) / rate)
    const m = listenedMixMetrics([tone, tone], rate)
    assert.ok(m.lufs !== null && m.lufs < 0 && m.lufs > -20, String(m.lufs))
    assert.ok(m.truePeakDb !== null && Math.abs(m.truePeakDb - -6.02) < 0.5, String(m.truePeakDb))
    assert.ok(m.bands !== null)
    assert.ok([m.bands.lowDb, m.bands.lowMidDb, m.bands.highMidDb, m.bands.highDb].every((v) => v <= 0.01 && v >= -120))
    const silent = listenedMixMetrics([new Float32Array(rate)], rate)
    assert.deepEqual(silent, { lufs: null, truePeakDb: null, bands: null })
  })

  await check('briefRequestForSession: tempo, compas y tonalidad de la sesion; nombres citables de hasta 24', () => {
    const req = request()
    assert.equal(req.kind, 'brief')
    assert.equal(req.prompt, 'Un pad cálido')
    assert.deepEqual([req.bpm, req.key, req.beatsPerBar, req.startBar, req.bars, req.instrumental], [120, 'Em', 4, 5, 16, true])
    assert.deepEqual(req.tracks, [{ name: 'Batería', role: 'drums' }, { name: 'Bajo eléctrico Fender de', role: 'bass' }])
    assert.equal(briefRequestProblem(req), null)
    assert.equal(jobRequestProblemV2(req), null)
  })

  await check('briefRequestProblem: lo mismo que rechaza el Worker, con texto para el musico', () => {
    const seg = (i: number, over: Record<string, unknown> = {}) => ({ assetId: `ast_s${i}`, durationS: 10, offsetS: i * 10, ...over })
    const bad: Array<[Partial<BriefJobRequest>, RegExp]> = [
      [{ prompt: '   ' }, /qué quieres generar/],
      [{ prompt: 'x'.repeat(1001) }, /1000/],
      [{ bpm: 300 }, /tempo/],
      [{ startBar: 0 }, /compás de inicio/],
      [{ bars: 513 }, /largo/],
      [{ tracks: [] }, /al menos una pista/],
      [{ tracks: [{ name: 'x'.repeat(25), role: 'bass' }] }, /nombre/],
      [{ tracks: [{ name: 'Bajo', role: 'tuba' as never }] }, /rol/],
      [{ listen: [] }, /No hay audio/],
      [{ listen: Array.from({ length: 9 }, (_, i) => seg(i)) }, /hasta 8 tramos/],
      [{ listen: [seg(1, { durationS: 31 })] }, /hasta 30 s/],
      [{ listen: [seg(1, { durationS: 0 })] }, /hasta 30 s/],
      [{ listen: [seg(2), seg(1)] }, /orden/],
      [{ listen: [seg(1), seg(1, { offsetS: 40 })] }, /id válido/],
      [{ metrics: { lufs: -14, truePeakDb: -1, bands: { lowDb: 3, lowMidDb: 0, highMidDb: 0, highDb: 0 } } }, /medición/],
    ]
    for (const [over, expected] of bad) assert.match(briefRequestProblem({ ...request(), ...over }) ?? '', expected, JSON.stringify(over).slice(0, 80))
    assert.equal(briefRequestProblem({ ...request(), metrics: null }), null)
  })

  await check('cable: snake_case a la ida y StudioBrief a la vuelta', () => {
    const wire = jobRequestV2ToWire(request()) as Record<string, unknown>
    assert.deepEqual(wire, {
      kind: 'brief', prompt: 'Un pad cálido', bpm: 120, key: 'Em', beats_per_bar: 4, start_bar: 5, bars: 16, instrumental: true,
      tracks: [{ name: 'Batería', role: 'drums' }, { name: 'Bajo eléctrico Fender de', role: 'bass' }],
      metrics: { lufs: -16.2, true_peak_db: -1.4, bands: { low_db: -3.1, low_mid_db: -6.5, high_mid_db: -9.2, high_db: -15 } },
      listen: [{ asset_id: 'ast_b1', duration_s: 20.333, offset_s: 8 }, { asset_id: 'ast_b2', duration_s: 20.333, offset_s: 28.333 }],
    })
    assert.equal((jobRequestV2ToWire(request({ metrics: null })) as { metrics: unknown }).metrics, null)
    const state = parseJobStateV2({
      job_id: 'job_b1', kind: 'brief', status: 'SUCCEEDED', cost_usd: 0.06,
      brief: {
        lyria_prompt: '  Warm pad, no drums.  ', summary_es: 'Escuché batería y bajo.', key: 'Em', bpm: 120, intensity: 6, style: 'indie',
        instruments_present: ['drums', 'bass', 7], instruments_to_add: ['pad'], instruments_to_avoid: Array.from({ length: 20 }, (_, i) => `x${i}`),
      },
    }, 'job_b1')
    assert.deepEqual(state, {
      status: 'SUCCEEDED', jobId: 'job_b1', kind: 'brief', costUsd: 0.06,
      brief: {
        lyriaPrompt: 'Warm pad, no drums.', summaryEs: 'Escuché batería y bajo.', key: 'Em', bpm: 120, intensity: 6, style: 'indie',
        instrumentsPresent: ['drums', 'bass'], instrumentsToAdd: ['pad'], instrumentsToAvoid: Array.from({ length: 12 }, (_, i) => `x${i}`),
      },
    })
    assert.equal(jobStatusTextV2(state), 'LISTO: PROMPT PARA LYRIA')
    assert.throws(() => parseJobStateV2({ job_id: 'job_b2', kind: 'brief', status: 'SUCCEEDED', brief: { lyria_prompt: '' } }, 'job_b2'), /no entiende/)
    const failed = parseJobStateV2({ job_id: 'job_b3', kind: 'brief', status: 'FAILED', error: 'No se pudo escuchar el tramo 2 de 3.' }, 'job_b3')
    assert.deepEqual(failed, { status: 'FAILED', jobId: 'job_b3', kind: 'brief', error: 'No se pudo escuchar el tramo 2 de 3.' })
    assert.deepEqual(parseJobStateV2({ job_id: 'job_b4', kind: 'brief', status: 'STARTED' }, 'job_b4'), { status: 'STARTED', jobId: 'job_b4', kind: 'brief' })
  })

  await check('briefInputKey: cambia con pistas, inicio o largo; no con el orden de las pistas', () => {
    const a = briefInputKey({ trackIds: ['trk_b', 'trk_d'], startBar: 5, bars: 16 })
    assert.equal(a, briefInputKey({ trackIds: ['trk_d', 'trk_b'], startBar: 5, bars: 16 }))
    assert.notEqual(a, briefInputKey({ trackIds: ['trk_d'], startBar: 5, bars: 16 }))
    assert.notEqual(a, briefInputKey({ trackIds: ['trk_d', 'trk_b'], startBar: 6, bars: 16 }))
    assert.notEqual(a, briefInputKey({ trackIds: ['trk_d', 'trk_b'], startBar: 5, bars: 8 }))
  })

  await check('generate: la tonalidad que oyo Gemini solo entra si la sesion no tiene', () => {
    const base = { provider: 'lyria' as const, prompt: 'Warm pad', bars: 8, instrumental: true }
    assert.equal(generateRequestForSession(session('Em'), { ...base, fallbackKey: 'G' }).key, 'Em')
    assert.equal(generateRequestForSession(session(null), { ...base, fallbackKey: ' E minor ' }).key, 'E minor')
    assert.equal(generateRequestForSession(session(null), { ...base, fallbackKey: 'x'.repeat(13) }).key, null)
    assert.equal(generateRequestForSession(session(null), base).key, null)
  })

  console.log(`\n${passed} ok, ${failures.length} con falla`)
  if (failures.length > 0) process.exit(1)
}

void main()
