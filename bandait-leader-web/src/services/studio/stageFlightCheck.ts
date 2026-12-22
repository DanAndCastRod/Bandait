/**
 * Planificador de Buses de Escenario (FOH Salidas 1-2 vs In-Ear / Salida 3 ASIO) y Auditoria
 * Tecnica Pre-Escenario ("Stage Flight Check").
 *
 * Modulo puro: sin DOM, sin Web Audio y sin import.meta.env. Se prueba directamente en Node.
 */
import { CLOUD_MAX_STEMS } from '../stemCloud.ts'
import type { StemRole } from '../stemNames.ts'
import { measureStereoPhaseCorrelation } from './dspMath.ts'
import { trackHasSound } from './graph.ts'
import { integratedLufs, truePeakDb } from './loudness.ts'
import { defaultFx, type StudioFx, type StudioSession, type StudioTrack } from './session.ts'
import { setTrackFx, updateTrack } from './sessionOps.ts'

export type StageBusRouting = 'foh_pa' | 'inear_out3'

export interface StageBusSpec {
  id: string
  role: StemRole
  label: string
  fileNameBase: string
  routing: StageBusRouting
  trackIds: string[]
  trackNames: string[]
}

const ROLE_BUS_LABELS: Readonly<Record<StemRole, { label: string; file: string; order: number }>> = {
  drums: { label: 'Batería', file: '01_bateria', order: 1 },
  bass: { label: 'Bajo', file: '02_bajo', order: 2 },
  guitar: { label: 'Guitarras', file: '03_guitarras', order: 3 },
  keys: { label: 'Teclados y Pads', file: '04_teclados', order: 4 },
  strings: { label: 'Cuerdas', file: '05_cuerdas', order: 5 },
  wind: { label: 'Vientos', file: '06_vientos', order: 6 },
  vocals: { label: 'Voz Principal', file: '07_voz', order: 7 },
  backing_vocals: { label: 'Coros', file: '08_coros', order: 8 },
  instrumental: { label: 'Instrumental', file: '09_instrumental', order: 9 },
  other: { label: 'Secuencias y SFX', file: '10_secuencias_sfx', order: 10 },
  unknown: { label: 'Secuencias y SFX', file: '10_secuencias_sfx', order: 10 },
  guide: { label: 'Guía Voz In-Ear', file: '11_guia_inear', order: 11 },
  click: { label: 'Clic Metrónomo', file: '12_clic_inear', order: 12 },
}

const BLEED_CLICK_RE = /\b(clic|click|metronomo|metrónomo)\b/i
const BLEED_GUIDE_RE = /\b(guia|guía|guide|cue|cues|in-ear|inear|conteo|count-in|countin)\b/i

export interface BleedTrackFinding {
  trackId: string
  trackName: string
  currentRole: StemRole
  suggestedRole: 'click' | 'guide'
}

/**
 * Detecta pistas cuyo nombre indica clic, conteo o guia vocal In-Ear pero tienen asignado un rol
 * FOH (p. ej. `other` o `vocals`), lo que filtraria la guia hacia las cornetas del publico (Salidas 1-2).
 */
export function detectPotentialBleedTracks(session: StudioSession, includeMuted = false): BleedTrackFinding[] {
  const findings: BleedTrackFinding[] = []
  for (const track of session.tracks) {
    if (!trackHasSound(track)) continue
    if (!includeMuted && track.mute) continue
    if (track.role === 'click' || track.role === 'guide') continue
    if (BLEED_CLICK_RE.test(track.name)) {
      findings.push({ trackId: track.id, trackName: track.name, currentRole: track.role, suggestedRole: 'click' })
    } else if (BLEED_GUIDE_RE.test(track.name)) {
      findings.push({ trackId: track.id, trackName: track.name, currentRole: track.role, suggestedRole: 'guide' })
    }
  }
  return findings
}

/**
 * Agrupa las pistas audibles de la sesion en Buses de Escenario por rol musical:
 *   - `unknown` se pliega en `other` (`Secuencias y SFX`) para no generar stems ambiguos.
 *   - `guide` y `click` se aislan estrictamente con `routing: 'inear_out3'` (Salida 3 ASIO / In-Ears).
 */
export function planStageBuses(session: StudioSession, options: { includeMuted?: boolean } = {}): StageBusSpec[] {
  const includeMuted = options.includeMuted === true
  const anySolo = session.tracks.some((t) => t.solo && trackHasSound(t))
  const byRole = new Map<StemRole, StudioTrack[]>()

  for (const track of session.tracks) {
    if (!trackHasSound(track)) continue
    if (anySolo) {
      if (!track.solo) continue
    } else if (!includeMuted && track.mute) {
      continue
    }
    const normalizedRole: StemRole = track.role === 'unknown' ? 'other' : track.role
    const list = byRole.get(normalizedRole) ?? []
    list.push(track)
    byRole.set(normalizedRole, list)
  }

  const specs: StageBusSpec[] = []
  for (const [role, tracks] of byRole.entries()) {
    const meta = ROLE_BUS_LABELS[role]
    const routing: StageBusRouting = role === 'click' || role === 'guide' ? 'inear_out3' : 'foh_pa'
    specs.push({
      id: `bus_${role}`,
      role,
      label: tracks.length === 1 ? tracks[0].name : meta.label,
      fileNameBase: meta.file,
      routing,
      trackIds: tracks.map((t) => t.id),
      trackNames: tracks.map((t) => t.name),
    })
  }

  specs.sort((a, b) => ROLE_BUS_LABELS[a.role].order - ROLE_BUS_LABELS[b.role].order)
  return specs
}

export interface RenderedStageBusInput {
  spec: StageBusSpec
  channels: Float32Array[]
  sampleRate: number
}

export type FlightCheckSeverity = 'ok' | 'warn' | 'blocker'

export interface FlightCheckItem {
  id: 'foh_bleed' | 'mono_phase' | 'loudness_calibration' | 'bus_alignment'
  title: string
  severity: FlightCheckSeverity
  detail: string
  fixable: boolean
}

export interface MonoPhaseOffender {
  busId: string
  busLabel: string
  trackIds: string[]
  correlation: number
  monoLossDb: number
}

export interface StageFlightCheckReport {
  overall: FlightCheckSeverity
  items: FlightCheckItem[]
  bleedFindings: BleedTrackFinding[]
  monoOffenders: MonoPhaseOffender[]
  fohLufsBefore: number
  fohLufsAfter: number
  fohTruePeakBeforeDb: number
  fohTruePeakAfterDb: number
  /** Ganancia uniforme en dB aplicada por igual a todos los buses FOH para clavar -16 LUFS sin alterar la mezcla relativa. */
  uniformFohGainDb: number
  targetFohLufs: number
  ceilingDbTp: number
}

export const STAGE_TARGET_FOH_LUFS = -16.0
export const STAGE_CEILING_DBTP = -1.0

/**
 * Ejecuta la auditoria tecnica Pre-Escenario sobre la sesion y sus buses renderizados:
 *   1. Fuga de Clic/Guia hacia PA (Salidas 1-2).
 *   2. Compatibilidad Mono PA (correlacion Pearson y perdida en dB al sumar L+R en sala).
 *   3. Calibracion de sonoridad de show con ganancia uniforme de grupo (-16 LUFS / -1.0 dBTP).
 *   4. Alineacion de duracion y limite de stems de nube (<= 16).
 */
export function evaluateStageFlightCheck(
  session: StudioSession,
  buses: readonly RenderedStageBusInput[],
  options: { targetFohLufs?: number; ceilingDbTp?: number; includeMuted?: boolean } = {},
): StageFlightCheckReport {
  const targetFohLufs = options.targetFohLufs ?? STAGE_TARGET_FOH_LUFS
  const ceilingDbTp = options.ceilingDbTp ?? STAGE_CEILING_DBTP
  const bleedFindings = detectPotentialBleedTracks(session, options.includeMuted)

  const fohBuses = buses.filter((b) => b.spec.routing === 'foh_pa')
  const sampleRate = buses[0]?.sampleRate ?? session.sampleRate
  const maxFrames = buses.reduce((m, b) => Math.max(m, b.channels[0]?.length ?? 0), 0)
  const minFrames = buses.length > 0 ? buses.reduce((m, b) => Math.min(m, b.channels[0]?.length ?? 0), Infinity) : 0

  // Suma estereo FOH para medir sonoridad real de sala y techo de pico combinado.
  const sumL = new Float32Array(maxFrames)
  const sumR = new Float32Array(maxFrames)
  const monoOffenders: MonoPhaseOffender[] = []
  let maxIndividualFohPeakDb = -Infinity

  for (const bus of fohBuses) {
    const chL = bus.channels[0] ?? new Float32Array(0)
    const chR = bus.channels[1] ?? chL
    const n = Math.min(maxFrames, chL.length)
    for (let i = 0; i < n; i++) {
      sumL[i] += chL[i]
      sumR[i] += chR[i] ?? chL[i]
    }
    const busLufs = integratedLufs([chL, chR], bus.sampleRate)
    const busTp = truePeakDb([chL, chR], bus.sampleRate)
    if (busTp > maxIndividualFohPeakDb) maxIndividualFohPeakDb = busTp
    if (Number.isFinite(busLufs) && busLufs > -52 && bus.channels.length >= 2) {
      const phase = measureStereoPhaseCorrelation(chL, chR, bus.sampleRate)
      if (phase.correlation < 0.08 || phase.worstWindowCorrelation < -0.25 || phase.monoLossDb > 3.5) {
        monoOffenders.push({
          busId: bus.spec.id,
          busLabel: bus.spec.label,
          trackIds: bus.spec.trackIds,
          correlation: phase.correlation,
          monoLossDb: phase.monoLossDb,
        })
      }
    }
  }

  const fohLufsBefore = fohBuses.length > 0 && maxFrames > 0 ? integratedLufs([sumL, sumR], sampleRate) : -Infinity
  const fohTruePeakBeforeDb = fohBuses.length > 0 && maxFrames > 0 ? truePeakDb([sumL, sumR], sampleRate) : -Infinity
  const worstPeakBefore = Math.max(fohTruePeakBeforeDb, maxIndividualFohPeakDb)

  let uniformFohGainDb = 0
  if (Number.isFinite(fohLufsBefore) && fohLufsBefore > -65) {
    const desiredGain = targetFohLufs - fohLufsBefore
    const headroomGain = Number.isFinite(worstPeakBefore) ? ceilingDbTp - worstPeakBefore : 12
    // Ganancia uniforme acotada a [-18, +12] dB, respetando el techo True Peak sin aplastar la dinamica.
    uniformFohGainDb = Math.round(Math.max(-18, Math.min(12, desiredGain, headroomGain)) * 100) / 100
  }

  const fohLufsAfter = Number.isFinite(fohLufsBefore) ? Math.round((fohLufsBefore + uniformFohGainDb) * 10) / 10 : -Infinity
  const fohTruePeakAfterDb = Number.isFinite(fohTruePeakBeforeDb)
    ? Math.round(Math.min(ceilingDbTp, fohTruePeakBeforeDb + uniformFohGainDb) * 10) / 10
    : -Infinity

  const items: FlightCheckItem[] = []

  // 1. Aislamiento Guia / Clic
  if (bleedFindings.length > 0) {
    const names = bleedFindings.map((f) => `"${f.trackName}" (${f.currentRole} -> ${f.suggestedRole})`).join(', ')
    items.push({
      id: 'foh_bleed',
      title: 'Fuga de Guía/Clic hacia PA (Salidas 1-2)',
      severity: 'blocker',
      detail: `Detectada(s) ${bleedFindings.length} pista(s) con nombre de clic/guía en bus FOH: ${names}.`,
      fixable: true,
    })
  } else {
    const isolated = buses.filter((b) => b.spec.routing === 'inear_out3').map((b) => b.spec.label)
    items.push({
      id: 'foh_bleed',
      title: 'Aislamiento FOH vs Salida 3 / In-Ear',
      severity: 'ok',
      detail:
        isolated.length > 0
          ? `Salidas 1-2 PA limpias. Buses aislados a Salida 3 / In-Ear: ${isolated.join(', ')}.`
          : 'Salidas 1-2 PA limpias (sin pistas de guía o clic infiltradas).',
      fixable: false,
    })
  }

  // 2. Compatibilidad Mono PA
  if (monoOffenders.length > 0) {
    const summary = monoOffenders
      .map((o) => `${o.busLabel} (r=${o.correlation.toFixed(2)}, pérdida mono ${o.monoLossDb.toFixed(1)} dB)`)
      .join('; ')
    items.push({
      id: 'mono_phase',
      title: 'Compatibilidad Mono para PA de Sala',
      severity: 'warn',
      detail: `Riesgo de cancelación al sumar a mono en sala: ${summary}.`,
      fixable: true,
    })
  } else {
    items.push({
      id: 'mono_phase',
      title: 'Compatibilidad Mono para PA de Sala',
      severity: 'ok',
      detail: 'Correlación de fase estéreo positiva en todos los buses FOH (sin filtro peine al sumar a mono).',
      fixable: false,
    })
  }

  // 3. Sonoridad uniforme
  if (!Number.isFinite(fohLufsBefore)) {
    items.push({
      id: 'loudness_calibration',
      title: 'Sonoridad de Show (-16 LUFS / -1.0 dBTP)',
      severity: 'warn',
      detail: 'No hay buses FOH con señal audible suficiente para calibrar sonoridad.',
      fixable: false,
    })
  } else {
    const sign = uniformFohGainDb >= 0 ? `+${uniformFohGainDb.toFixed(1)}` : uniformFohGainDb.toFixed(1)
    items.push({
      id: 'loudness_calibration',
      title: 'Sonoridad Uniforme de Show (-16 LUFS / -1.0 dBTP)',
      severity: 'ok',
      detail: `Suma FOH calibrada de ${fohLufsBefore.toFixed(1)} a ${fohLufsAfter.toFixed(1)} LUFS (ganancia uniforme ${sign} dB, techo ${ceilingDbTp.toFixed(1)} dBTP, balance interno intacto).`,
      fixable: false,
    })
  }

  // 4. Alineacion de buses y tope de nube
  const aligned = buses.length <= CLOUD_MAX_STEMS && (buses.length === 0 || maxFrames === minFrames)
  items.push({
    id: 'bus_alignment',
    title: 'Alineación a Compás 1 y Límite de Stems',
    severity: aligned ? 'ok' : 'blocker',
    detail: aligned
      ? `${buses.length} bus(es) alineados a la muestra desde 0.000 s (límite R2: ${CLOUD_MAX_STEMS}).`
      : buses.length > CLOUD_MAX_STEMS
        ? `Excede el máximo de ${CLOUD_MAX_STEMS} stems en R2 (${buses.length}).`
        : 'Los buses no tienen exactamente la misma longitud en muestras.',
    fixable: false,
  })

  const overall: FlightCheckSeverity = items.some((i) => i.severity === 'blocker')
    ? 'blocker'
    : items.some((i) => i.severity === 'warn')
      ? 'warn'
      : 'ok'

  return {
    overall,
    items,
    bleedFindings,
    monoOffenders,
    fohLufsBefore,
    fohLufsAfter,
    fohTruePeakBeforeDb,
    fohTruePeakAfterDb,
    uniformFohGainDb,
    targetFohLufs,
    ceilingDbTp,
  }
}

/**
 * Aplica la ganancia uniforme de calibracion (o techo de seguridad para In-Ears) a un bus estereo,
 * protegiendo el techo True Peak (`ceilingDbTp = -1.0 dBTP`) mediante limitacion suave sin clip duro.
 */
export function applyStageBusCalibration(
  channels: readonly Float32Array[],
  gainDb: number,
  ceilingDbTp = STAGE_CEILING_DBTP,
): Float32Array[] {
  const linGain = Math.pow(10, gainDb / 20)
  // Margen adicional de 0.15 dB para picos inter-muestra tras cuantizacion PCM.
  const ceilingLin = Math.pow(10, (ceilingDbTp - 0.15) / 20)
  const kneeStart = ceilingLin * 0.88
  const kneeSpan = Math.max(1e-6, ceilingLin - kneeStart)

  return channels.map((src) => {
    const dst = new Float32Array(src.length)
    for (let i = 0; i < src.length; i++) {
      const v = (Number.isFinite(src[i]) ? src[i] : 0) * linGain
      const av = Math.abs(v)
      if (av <= kneeStart) {
        dst[i] = v
      } else {
        const excess = (av - kneeStart) / kneeSpan
        const compressed = kneeStart + kneeSpan * Math.tanh(excess)
        dst[i] = v < 0 ? -compressed : compressed
      }
    }
    return dst
  })
}

/**
 * Repara en 1 clic los hallazgos del Stage Flight Check directamente sobre `StudioSession`:
 *   - Reasigna roles `guide` / `click` en pistas con riesgo de fuga FOH.
 *   - Inserta o ajusta `stereo_imager` (`lowMonoHz: 160`, `width: 0.78`) en pistas con cancelacion Mono PA.
 */
export function applyFlightCheckFixesToSession(
  session: StudioSession,
  report: Pick<StageFlightCheckReport, 'bleedFindings' | 'monoOffenders'>,
): { session: StudioSession; appliedCount: number; summaries: string[] } {
  let next = session
  const summaries: string[] = []

  for (const bleed of report.bleedFindings) {
    next = updateTrack(next, { trackId: bleed.trackId, patch: { role: bleed.suggestedRole } })
    summaries.push(`Rol de "${bleed.trackName}" aislado a ${bleed.suggestedRole === 'click' ? 'Clic' : 'Guía In-Ear'}`)
  }

  const fixedMonoTrackIds = new Set<string>()
  for (const offender of report.monoOffenders) {
    for (const trackId of offender.trackIds) {
      if (fixedMonoTrackIds.has(trackId)) continue
      const track = next.tracks.find((t) => t.id === trackId)
      if (!track) continue
      const existingImager = track.fx.find((fx) => fx.type === 'stereo_imager')
      if (!existingImager && track.fx.length >= 5) continue
      const baseParams = existingImager && existingImager.type === 'stereo_imager' ? existingImager.params : defaultFx('stereo_imager').params
      const safeFx: StudioFx = {
        type: 'stereo_imager',
        bypass: false,
        params: {
          width: Math.min(baseParams.width, 0.78),
          monoBassHz: Math.max(baseParams.monoBassHz, 160),
        },
      }
      const nextFxChain: StudioFx[] = existingImager
        ? track.fx.map((fx) => (fx.type === 'stereo_imager' ? safeFx : fx))
        : [...track.fx, safeFx]
      next = setTrackFx(next, { trackId, fx: nextFxChain })
      fixedMonoTrackIds.add(trackId)
      summaries.push(`Fase Mono PA asegurada en "${track.name}" (graves mono < 160 Hz, ancho 78 %)`)
    }
  }

  return { session: next, appliedCount: summaries.length, summaries }
}
