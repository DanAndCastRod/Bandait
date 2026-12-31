import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Circle, Square } from 'lucide-react'
import { useHub } from '../../context/hubContextCore'
import { cloudBandKey } from '../../services/stemCloud'
import { stemCloudTarget } from '../../services/stemCloudConfig'
import { analyzeMusicalAsync } from '../../services/studio/dspAnalysisClient'
import { defaultTrack, newStudioId } from '../../services/studio/session'
import { addAsset, addClip, addTrack } from '../../services/studio/sessionOps'
import * as studioStore from '../../services/studio/studioStore'
import { encodeWav24 } from '../../services/wav'
import { clampBpm } from '../../services/workspaceSchema'
import { createSession, type StudioController } from '../studio/studioState'
import { cardStyle, colors, mono, primaryButton } from '../hubStyles'
import { MIC_BUSY_TEXT, closeContext, contextInGesture } from './micContext'

/** Donde quedo una toma. */
export interface SavedIdea { sessionId: string }

/** true mientras la sesion del Estudio graba (re-render solo cuando cambia). */
// eslint-disable-next-line react-refresh/only-export-components
export function useStudioRecording(controller: StudioController | null): boolean {
  const subscribe = useCallback((cb: () => void) => (controller ? controller.subscribe(cb) : () => undefined), [controller])
  const get = useCallback(() => (controller ? controller.snapshot().recording : false), [controller])
  return useSyncExternalStore(subscribe, get, () => false)
}

export const QuickIdeaRecorderWidget: React.FC<{
  controller: StudioController | null
  studioRecording: boolean
  onOpenStudio: () => void
  onBusyChange: (busy: boolean) => void
  /** Modo GRABAR: en vez de saltar al Estudio, avisa donde quedo; sin cancion activa crea una. */
  onSaved?: (idea: SavedIdea) => void
}> = ({ controller, studioRecording, onOpenStudio, onBusyChange, onSaved }) => {
  const { activeBand, activeSong: hubSong, createSong, sharing, user } = useHub()
  const [recording, setRecording] = useState(false)
  const [starting, setStarting] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [status, setStatus] = useState<string | null>(null)
  const chunksRef = useRef<Float32Array[]>([])
  const srRef = useRef(48000)
  const ctxRef = useRef<AudioContext | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const timerRef = useRef<number>(0)
  const genRef = useRef(0)
  const stopAndSaveRef = useRef<() => Promise<void>>(async () => undefined)

  useEffect(() => {
    onBusyChange(recording || starting)
  }, [recording, starting, onBusyChange])

  const cleanup = useCallback(() => {
    genRef.current++
    window.clearInterval(timerRef.current)
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    closeContext(ctxRef.current)
    ctxRef.current = null
    setRecording(false)
    setStarting(false)
  }, [])

  useEffect(
    () => () => {
      cleanup()
      onBusyChange(false)
    },
    [cleanup, onBusyChange]
  )

  const startRec = async () => {
    if (recording || starting) return
    if (studioRecording) {
      setStatus(MIC_BUSY_TEXT)
      return
    }
    setStatus(null)
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('Este navegador no da acceso al micrófono.')
      return
    }
    const ctx = contextInGesture()
    if (!ctx) {
      setStatus('Este navegador no tiene Web Audio.')
      return
    }
    const gen = ++genRef.current
    ctxRef.current = ctx
    chunksRef.current = []
    setSeconds(0)
    setStarting(true)
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      if (gen === genRef.current) {
        cleanup()
        setStatus('No se pudo abrir el micrófono.')
      } else {
        closeContext(ctx)
      }
      return
    }
    if (gen !== genRef.current || (controller && controller.snapshot().recording)) {
      stream.getTracks().forEach((t) => t.stop())
      if (gen === genRef.current) {
        cleanup()
        setStatus(MIC_BUSY_TEXT)
      } else {
        closeContext(ctx)
      }
      return
    }
    srRef.current = ctx.sampleRate
    const src = ctx.createMediaStreamSource(stream)
    const proc = ctx.createScriptProcessor(4096, 1, 1)
    proc.onaudioprocess = (ev) => {
      chunksRef.current.push(new Float32Array(ev.inputBuffer.getChannelData(0)))
    }
    src.connect(proc)
    proc.connect(ctx.destination)
    streamRef.current = stream
    setStarting(false)
    setRecording(true)
    const startedAt = performance.now()
    timerRef.current = window.setInterval(() => {
      const elapsed = Math.floor((performance.now() - startedAt) / 1000)
      setSeconds(elapsed)
      if (elapsed >= 180) void stopAndSaveRef.current()
    }, 250)
  }

  const stopAndSave = async () => {
    cleanup()
    const chunks = chunksRef.current
    chunksRef.current = []
    const total = chunks.reduce((acc, c) => acc + c.length, 0)
    if (total < srRef.current * 0.3) {
      setStatus('Grabación demasiado corta.')
      return
    }
    setStatus('Analizando BPM y tono y guardando WAV de 24 bits...')
    const monoSamples = new Float32Array(total)
    let offset = 0
    for (const c of chunks) {
      monoSamples.set(c, offset)
      offset += c.length
    }
    const sr = srRef.current
    // Fuera del hilo principal (Worker). Solo se usan el BPM y el tono fiables: una idea tarareada
    // o con ruido no debe imponer un tempo o una tonalidad inventados.
    const fallbackBpm = hubSong?.bpm ?? 120
    let reliableBpm: number | null = null
    let reliableKey: string | null = null
    try {
      const analysis = await analyzeMusicalAsync(monoSamples, sr, { sessionBpm: fallbackBpm, startS: 0 })
      if (analysis.bpmReliable && analysis.bpm) reliableBpm = analysis.bpm.bpm
      if (analysis.keyReliable && analysis.key) reliableKey = analysis.key.key
    } catch {
      // Sin analisis se guarda igual, con el tempo de la cancion o 120.
    }
    const safeBpm = reliableBpm ?? fallbackBpm
    const safeKey = reliableKey ?? hubSong?.key ?? 'C'
    const wavBuf = encodeWav24([monoSamples], sr)
    const blob = new Blob([wavBuf], { type: 'audio/wav' })
    const label = `Idea ${new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}`

    try {
      if (controller && (!onSaved || controller.snapshot().session.songId === (hubSong?.id ?? null))) {
        await controller.addQuickIdeaBlob(blob, label, { bpm: reliableBpm ?? undefined, key: reliableKey })
        setStatus(
          reliableBpm || reliableKey
            ? `Guardada en la sesión abierta (${[reliableBpm ? `${reliableBpm} BPM` : null, reliableKey].filter(Boolean).join(' · ')}).`
            : 'Guardada en la sesión abierta (tempo y tono sin detectar con seguridad).',
        )
        onSaved?.({ sessionId: controller.sessionId })
        return
      }

      const activeSong = hubSong ?? (onSaved ? createSong({
        title: label, artist: activeBand?.name ?? '', bpm: clampBpm(Math.round(safeBpm)), beatsPerBar: 4, beatUnit: 4, key: reliableKey ?? '', stage: 'idea', sections: [],
      }) : null)
      const band = cloudBandKey(activeBand?.id, sharing.activeShared)
      const cloud = sharing.cloudSignedIn && activeBand ? stemCloudTarget(band) : null
      const opened = await createSession({
        title: activeSong ? `${activeSong.title} - ${label}` : label,
        band,
        song: activeSong
          ? { id: activeSong.id, bpm: activeSong.bpm, beatsPerBar: activeSong.beatsPerBar, key: activeSong.key ?? safeKey }
          : { id: '', bpm: safeBpm, beatsPerBar: 4, key: safeKey },
        fullSong: activeSong ?? null,
        updatedBy: user?.id ?? 'local',
        cloud,
        canEditCloud: sharing.activeCanCollaborateStudio,
      })

      let session = opened.session
      if (!activeSong) {
        session = { ...session, songId: null, bpm: safeBpm, key: safeKey }
      }
      const assetId = newStudioId('ast')
      const file = `${assetId}.wav`
      const durationS = monoSamples.length / sr
      const asset = {
        id: assetId,
        file,
        kind: 'recording' as const,
        label,
        channels: 1 as const,
        sampleRate: sr,
        durationS,
        size: blob.size,
        source: null,
      }
      await studioStore.putAsset(session.id, file, blob)
      const trackId = newStudioId('trk')
      session = addAsset(session, { asset })
      session = addTrack(session, { track: defaultTrack({ id: trackId, name: label, role: 'vocals' }) })
      session = addClip(session, {
        trackId,
        clip: {
          id: newStudioId('clp'),
          assetId,
          startS: 0,
          offsetS: 0,
          lengthS: durationS,
          gainDb: 0,
          fadeInS: 0,
          fadeOutS: 0,
          takeGroup: null,
          active: true,
        },
      })
      await studioStore.saveSession(session, { band, etag: opened.etag, dirty: true })
      setStatus(`Sesión «${session.title}» creada (${safeBpm} BPM · ${safeKey}).`)
      if (onSaved) onSaved({ sessionId: session.id })
      else onOpenStudio()
    } catch {
      setStatus('No se pudo guardar la grabación rápida.')
    }
  }

  useEffect(() => {
    stopAndSaveRef.current = stopAndSave
  })

  const blocked = !recording && studioRecording

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="widget-recorder">
      <div style={{ ...cardStyle, padding: '16px', background: 'var(--b-well)', textAlign: 'center' }}>
        <div style={{ fontFamily: mono, fontSize: '32px', fontWeight: 800, color: recording ? colors.danger : colors.text }}>
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
        </div>
        <div style={{ fontSize: '12px', color: colors.muted, marginTop: '4px' }}>
          {recording
            ? 'Grabando idea (máx. 3:00)... Al detener detecta BPM y tono sin gastar IA.'
            : blocked
              ? MIC_BUSY_TEXT
              : 'Captura un riff, una melodía o una nota de voz.'}
        </div>
      </div>

      {status && <div style={{ fontFamily: mono, fontSize: '11px', color: colors.text }}>{status}</div>}

      <button
        type="button"
        onClick={() => (recording ? void stopAndSave() : void startRec())}
        disabled={starting || blocked}
        style={{
          ...primaryButton(recording ? colors.danger : undefined),
          minHeight: '48px',
          justifyContent: 'center',
        }}
        data-testid="widget-recorder-toggle"
      >
        {recording ? <Square size={16} /> : <Circle size={16} />}
        {recording ? (onSaved ? 'DETENER Y GUARDAR' : 'DETENER Y ENVIAR A ESTUDIO') : starting ? 'ABRIENDO MICRÓFONO...' : 'GRABAR IDEA RÁPIDA'}
      </button>
    </div>
  )
}
