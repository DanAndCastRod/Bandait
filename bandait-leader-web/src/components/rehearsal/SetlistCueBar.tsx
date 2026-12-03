import React, { useCallback, useEffect, useRef } from 'react'
import { ListMusic, Play, SkipForward, X } from 'lucide-react'
import { useStudioApi } from '../studioApi'
import { countInClicks, remainingGap, type EntryPlan } from '../../services/rehearsalQueue'

/** Entrada pedida por la cola: arrancar la cancion vigente con su pausa y su conteo. */
export interface EntryRequest {
  /** Cambia con cada pedido (dos pedidos iguales seguidos se ejecutan los dos). */
  token: number
  plan: Extract<EntryPlan, { kind: 'start' }>
  /** performance.now() del pedido: la pausa corre desde ahi, aunque los stems tarden en cargar. */
  requestedAt: number
}

export interface SetlistCue {
  /** "TEMA 2/6" */
  position: string
  entry: EntryRequest | null
  /** Termino la anterior y esta (manual_cue) espera continuar. */
  waiting: boolean
  /** Termino la ultima del setlist. */
  finished: boolean
  /** Lo que sigue despues de la actual ("Sigue: Tema 3 · Sin pausa"), o null. */
  upNext: string | null
  /** Texto del boton principal y su aclaracion (conteo). */
  startLabel: string
  startHint: string | null
  onStart: () => void
  /** La entrada termino (arranco o se cancelo): la cola la olvida. */
  onEntryDone: (token: number) => void
}

interface Props {
  cue: SetlistCue
  bpm: number
  beatsPerBar: number
  offsetMs: number
  /** Velocidad de practica vigente (el conteo va al mismo tempo que el audio). */
  rate: () => number
}

/** El audio arranca un poco antes del compas 1: play() programa con margen y el tono tiene latencia. */
const START_LEAD_S = 0.08
/** Margen del primer golpe del conteo. */
const COUNT_DELAY_S = 0.12

interface Run {
  token: number
  timers: number[]
  nodes: OscillatorNode[]
  launching: boolean
}

/** Un golpe del conteo programado en el reloj de audio (acento mas agudo y fuerte). */
function scheduleClick(ctx: AudioContext, at: number, accent: boolean, run: Run) {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = 'square'
  osc.frequency.value = accent ? 1760 : 1175
  gain.gain.setValueAtTime(0.0001, at)
  gain.gain.exponentialRampToValueAtTime(accent ? 0.32 : 0.2, at + 0.004)
  gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.06)
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.onended = () => gain.disconnect()
  osc.start(at)
  osc.stop(at + 0.07)
  run.nodes.push(osc)
}

/**
 * Barra de la cola del setlist dentro del prompter de ENSAYO, y quien ejecuta la entrada a la
 * cancion: pausa (cuenta regresiva), conteo con clic en su propio AudioContext (programado con
 * anticipacion en el reloj de audio) y arranque del reproductor en el compas 1. El texto de la
 * cuenta se escribe al DOM con temporizadores: React no se entera de cada pulso.
 */
export const SetlistCueBar: React.FC<Props> = ({ cue, bpm, beatsPerBar, offsetMs, rate }) => {
  const api = useStudioApi()
  const textRef = useRef<HTMLSpanElement>(null)
  const runRef = useRef<Run | null>(null)
  const ctxRef = useRef<AudioContext | null>(null)
  const handledRef = useRef<number | null>(null)
  const latest = useRef({ api, cue, bpm, beatsPerBar, offsetMs, rate })
  useEffect(() => {
    latest.current = { api, cue, bpm, beatsPerBar, offsetMs, rate }
  })

  const write = useCallback((text: string) => {
    if (textRef.current) textRef.current.textContent = text
  }, [])

  const clearRun = useCallback(() => {
    const run = runRef.current
    if (!run) return
    for (const t of run.timers) window.clearTimeout(t)
    for (const node of run.nodes) {
      try {
        node.stop()
      } catch {
        // ya termino
      }
      node.disconnect()
    }
    runRef.current = null
  }, [])

  const finish = useCallback(
    (token: number) => {
      clearRun()
      latest.current.cue.onEntryDone(token)
    },
    [clearRun]
  )

  /** Arranca el reproductor (en el compas 1 si la entrada lo pide) y da la entrada por hecha. */
  const launch = useCallback(
    (token: number, atBarOne: boolean) => {
      const run = runRef.current
      if (run) run.launching = true
      const { api: a, offsetMs: off } = latest.current
      if (atBarOne) a.seek(Math.max(0, off / 1000))
      if (!a.playing) a.togglePlay()
      finish(token)
    },
    [finish]
  )

  const count = useCallback(
    (entry: EntryRequest, run: Run) => {
      const { bpm: tempo, beatsPerBar: perBar, rate: getRate } = latest.current
      const { clicks, durationSec } = countInClicks(entry.plan.countBars, perBar, tempo, getRate())
      if (clicks.length === 0) {
        launch(entry.token, entry.plan.atBarOne)
        return
      }
      let ctx = ctxRef.current
      if (!ctx || ctx.state === 'closed') {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!Ctor) {
          launch(entry.token, entry.plan.atBarOne)
          return
        }
        ctx = new Ctor({ latencyHint: 'interactive' })
        ctxRef.current = ctx
      }
      const audioCtx = ctx
      void audioCtx.resume().catch(() => {})
      const t0 = audioCtx.currentTime + COUNT_DELAY_S
      const total = entry.plan.countBars
      for (const c of clicks) {
        scheduleClick(audioCtx, t0 + c.at, c.accent, run)
        const ms = Math.max(0, (t0 + c.at - audioCtx.currentTime) * 1000)
        run.timers.push(window.setTimeout(() => write(`${total > 1 ? `${c.bar}/${total} · ` : ''}${c.beat + 1}`), ms))
      }
      const startMs = Math.max(0, (t0 + durationSec - START_LEAD_S - audioCtx.currentTime) * 1000)
      run.timers.push(window.setTimeout(() => launch(entry.token, entry.plan.atBarOne), startMs))
    },
    [launch, write]
  )

  const begin = useCallback(
    (entry: EntryRequest) => {
      clearRun()
      const run: Run = { token: entry.token, timers: [], nodes: [], launching: false }
      runRef.current = run
      const gap = remainingGap(entry.plan.gapSec, (performance.now() - entry.requestedAt) / 1000)
      if (gap <= 0.05) {
        write(entry.plan.countBars > 0 ? 'CONTEO' : 'ARRANCA')
        count(entry, run)
        return
      }
      const endsAt = performance.now() + gap * 1000
      const paint = () => {
        const left = Math.max(0, (endsAt - performance.now()) / 1000)
        write(`ARRANCA EN ${Math.ceil(left)} s`)
      }
      paint()
      const tickGap = () => {
        if (runRef.current !== run) return
        if (performance.now() >= endsAt - 5) {
          write(entry.plan.countBars > 0 ? 'CONTEO' : 'ARRANCA')
          count(entry, run)
          return
        }
        paint()
        run.timers.push(window.setTimeout(tickGap, 200))
      }
      run.timers.push(window.setTimeout(tickGap, 200))
    },
    [clearRun, count, write]
  )

  // Ejecuta cada pedido una vez, cuando hay audio decodificado.
  const entry = cue.entry
  useEffect(() => {
    if (!entry) {
      // La cola lo retiro (otra cancion, otro modo): se corta lo que estaba en curso.
      if (runRef.current) clearRun()
      return
    }
    if (!api.ready || handledRef.current === entry.token) return
    handledRef.current = entry.token
    begin(entry)
  }, [entry, api.ready, begin, clearRun])

  // El musico pulso reproducir en el transporte durante la pausa o el conteo: manda el.
  useEffect(() => {
    const run = runRef.current
    if (api.playing && run && !run.launching) finish(run.token)
  }, [api.playing, finish])

  useEffect(
    () => () => {
      clearRun()
      const ctx = ctxRef.current
      ctxRef.current = null
      if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {})
    },
    [clearRun]
  )

  const startNow = () => {
    if (!entry) return
    clearRun()
    runRef.current = { token: entry.token, timers: [], nodes: [], launching: true }
    launch(entry.token, entry.plan.atBarOne)
  }

  const cancel = () => {
    if (entry) finish(entry.token)
  }

  const state = entry ? 'entry' : cue.waiting ? 'waiting' : cue.finished ? 'finished' : api.playing ? 'playing' : 'ready'

  return (
    <div className="rh-cue" data-testid="rehearsal-setlist-cue" data-state={state}>
      <span className="rh-cue-pos">
        <ListMusic size={14} aria-hidden="true" /> {cue.position}
      </span>
      {entry ? (
        <div className="rh-cue-main" role="status" aria-live="polite">
          <span ref={textRef} className="rh-cue-count" data-testid="rehearsal-countin" />
          {!api.ready && <span className="rh-cue-note">Cargando los stems de la canción...</span>}
          <div className="rh-cue-actions">
            <button type="button" className="ga-pill rh-touch" data-tone="accent" data-testid="rehearsal-entry-now" onClick={startNow} disabled={!api.ready}>
              <SkipForward size={14} /> EMPEZAR YA
            </button>
            <button type="button" className="ga-pill rh-touch" data-tone="ghost" data-testid="rehearsal-entry-cancel" onClick={cancel}>
              <X size={14} /> CANCELAR
            </button>
          </div>
        </div>
      ) : state === 'playing' ? (
        <span className="rh-cue-note" data-testid="rehearsal-up-next">
          {cue.upNext ?? 'Última canción del setlist.'}
        </span>
      ) : (
        <div className="rh-cue-main">
          {state === 'waiting' && <span className="rh-cue-note">Terminó la anterior. Esta entra a mano: pulsa continuar cuando estés listo.</span>}
          {state === 'finished' && <span className="rh-cue-note">Fin del setlist.</span>}
          <div className="rh-cue-actions">
            <button type="button" className="ga-pill rh-touch rh-primary" data-tone="accent" data-testid="rehearsal-setlist-start" onClick={cue.onStart} disabled={!api.ready}>
              <Play size={14} fill="currentColor" /> {cue.startLabel}
            </button>
            {cue.startHint && <span className="rh-cue-note">{cue.startHint}</span>}
          </div>
        </div>
      )}
    </div>
  )
}
