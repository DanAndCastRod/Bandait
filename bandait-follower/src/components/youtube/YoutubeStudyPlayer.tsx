/**
 * Reproductor de estudio de la grabacion de referencia (YouTube embebido) con bucle A-B y
 * velocidad. Diseno: docs/PLAN_REFERENCIA_COVERS_YOUTUBE.md.
 *
 * COPIA IDENTICA en bandait-leader-web/src/components/youtube/ y
 * bandait-follower/src/components/youtube/ (con su youtubePlayer.ts y youtube-study.css): un
 * cambio va en las dos apps.
 *
 * - Solo se monta en vistas de estudio (ficha de la cancion, Ensayo del Hub, estudio del
 *   follower), nunca en la tarima ni en el camino del metronomo: no toca el AudioContext.
 * - Sin red muestra "sin conexion" y no reintenta solo; el click no depende de esto.
 * - El bucle A-B se guarda en este equipo (por musico), por videoId.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  NOCOOKIE_HOST,
  YT_PLAYING,
  availableRates,
  formatTime,
  loadYoutubeApi,
  loopSeekTarget,
  markLoop,
  playerErrorMessage,
  type LoopRange,
  type YtPlayer,
} from '../../services/youtubePlayer'
import './youtube-study.css'

interface Props {
  videoId: string
  startS?: number
  title?: string
  channel?: string
}

type Phase = 'loading' | 'ready' | 'offline' | 'error'

const LOOP_KEY = 'bandait_yt_loop:'
const POLL_MS = 200

function readLoop(videoId: string): LoopRange {
  try {
    const raw = JSON.parse(localStorage.getItem(LOOP_KEY + videoId) || 'null') as LoopRange | null
    if (raw && (raw.a === null || typeof raw.a === 'number') && (raw.b === null || typeof raw.b === 'number')) return raw
  } catch {
    // Sin almacenamiento o dato roto: sin bucle.
  }
  return { a: null, b: null }
}

function saveLoop(videoId: string, range: LoopRange) {
  try {
    if (range.a === null && range.b === null) localStorage.removeItem(LOOP_KEY + videoId)
    else localStorage.setItem(LOOP_KEY + videoId, JSON.stringify(range))
  } catch {
    // Solo dura mientras la vista este abierta.
  }
}

const Svg: React.FC<{ d: string }> = ({ d }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
)
const ICON_PLAY = 'M7 4l13 8-13 8z'
const ICON_PAUSE = 'M7 4v16M17 4v16'
const ICON_BACK = 'M11 17l-5-5 5-5M18 17l-5-5 5-5'
const ICON_LOOP = 'M17 2l4 4-4 4M3 11v-1a4 4 0 014-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 01-4 4H3'
const ICON_OUT = 'M14 3h7v7M10 14L21 3M21 14v7H3V3h7'

export const YoutubeStudyPlayer: React.FC<Props> = ({ videoId, startS = 0, title, channel }) => {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const playerRef = useRef<YtPlayer | null>(null)
  const [phase, setPhase] = useState<Phase>(() => (typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'loading'))
  const [error, setError] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [rate, setRate] = useState(1)
  const [rates, setRates] = useState<number[]>([1])
  const [loop, setLoop] = useState<LoopRange>(() => readLoop(videoId))
  const [loopOn, setLoopOn] = useState(() => readLoop(videoId).b !== null)
  const [attempt, setAttempt] = useState(0)
  const loopRef = useRef({ loop, loopOn })
  useEffect(() => {
    loopRef.current = { loop, loopOn }
  }, [loop, loopOn])

  // Monta el reproductor. Sin red no lo intenta (la fase ya es 'offline'); REINTENTAR o el evento
  // `online` ponen 'loading' y suben `attempt`.
  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    let cancelled = false
    loadYoutubeApi()
      .then((YT) => {
        if (cancelled || !hostRef.current) return
        const mount = document.createElement('div')
        hostRef.current.replaceChildren(mount)
        playerRef.current = new YT.Player(mount, {
          host: NOCOOKIE_HOST,
          videoId,
          width: '100%',
          height: '100%',
          playerVars: { playsinline: 1, rel: 0, modestbranding: 1, start: Math.max(0, Math.floor(startS)) },
          events: {
            onReady: (e) => {
              if (cancelled) return
              setRates(availableRates(e.target))
              setDuration(e.target.getDuration() || 0)
              setRate(e.target.getPlaybackRate?.() || 1)
              setPhase('ready')
            },
            onStateChange: (e) => {
              if (!cancelled) setPlaying(e.data === YT_PLAYING)
            },
            onError: (e) => {
              if (cancelled) return
              setError(playerErrorMessage(e.data))
              setPhase('error')
            },
            onPlaybackRateChange: (e) => {
              if (!cancelled) setRate(e.data)
            },
          },
        })
      })
      .catch(() => {
        if (!cancelled) setPhase('offline')
      })
    return () => {
      cancelled = true
      try {
        playerRef.current?.destroy()
      } catch {
        // El iframe ya no esta.
      }
      playerRef.current = null
      setPlaying(false)
    }
  }, [videoId, startS, attempt])

  // Mientras suena: tiempo en pantalla y salto al llegar a B. Solo en esta vista de estudio.
  useEffect(() => {
    if (!playing) return
    const id = window.setInterval(() => {
      const p = playerRef.current
      if (!p) return
      const t = p.getCurrentTime() || 0
      const { loop: range, loopOn: on } = loopRef.current
      const target = loopSeekTarget(range, t, on)
      if (target !== null) {
        p.seekTo(target, true)
        setTime(target)
      } else setTime(t)
      if (!duration) setDuration(p.getDuration() || 0)
    }, POLL_MS)
    return () => window.clearInterval(id)
  }, [playing, duration])

  const retry = () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    setError(null)
    setPhase('loading')
    setAttempt((n) => n + 1)
  }

  useEffect(() => {
    const back = () => {
      if (phase !== 'offline') return
      setError(null)
      setPhase('loading')
      setAttempt((n) => n + 1)
    }
    window.addEventListener('online', back)
    return () => window.removeEventListener('online', back)
  }, [phase])

  const updateLoop = useCallback(
    (next: LoopRange, on: boolean) => {
      setLoop(next)
      setLoopOn(on)
      saveLoop(videoId, next)
    },
    [videoId],
  )

  const now = () => playerRef.current?.getCurrentTime() ?? time
  const ready = phase === 'ready'
  const toggle = () => {
    const p = playerRef.current
    if (!p) return
    if (playing) p.pauseVideo()
    else {
      if (loopOn && loop.a !== null && (now() < loop.a || (loop.b !== null && now() >= loop.b))) p.seekTo(loop.a, true)
      p.playVideo()
    }
  }
  const back5 = () => {
    const p = playerRef.current
    if (!p) return
    const t = Math.max(0, now() - 5)
    p.seekTo(t, true)
    setTime(t)
  }
  const pickRate = (r: number) => {
    playerRef.current?.setPlaybackRate(r)
    setRate(r)
  }
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}${startS ? `&t=${Math.floor(startS)}s` : ''}`

  return (
    <div className="yts" data-testid="yt-player" data-phase={phase} data-video-id={videoId}>
      <div className="yts-frame">
        <div ref={hostRef} className="yts-host" data-testid="yt-host" />
        {phase !== 'ready' && (
          <div className="yts-overlay" role={phase === 'loading' ? 'status' : 'alert'} data-testid="yt-status">
            {phase === 'loading' && <span>Cargando el video de referencia...</span>}
            {phase === 'offline' && (
              <>
                <span>Sin conexión: el video necesita internet. El click y el setlist no dependen de esto.</span>
                <button type="button" className="yts-btn" onClick={retry} data-testid="yt-retry">
                  REINTENTAR
                </button>
              </>
            )}
            {phase === 'error' && (
              <>
                <span>{error}</span>
                <a className="yts-btn" href={watchUrl} target="_blank" rel="noopener noreferrer" data-testid="yt-open-external">
                  <Svg d={ICON_OUT} /> ABRIR EN YOUTUBE
                </a>
              </>
            )}
          </div>
        )}
      </div>

      {(title || channel) && (
        <div className="yts-meta">
          {title && <span className="yts-title">{title}</span>}
          {channel && <span className="yts-channel">{channel}</span>}
        </div>
      )}

      <div className="yts-controls" role="group" aria-label="Controles de estudio">
        <button type="button" className="yts-btn yts-main" onClick={toggle} disabled={!ready} data-testid="yt-play" aria-label={playing ? 'Pausar' : 'Reproducir'}>
          <Svg d={playing ? ICON_PAUSE : ICON_PLAY} /> {playing ? 'PAUSA' : 'PLAY'}
        </button>
        <button type="button" className="yts-btn" onClick={back5} disabled={!ready} data-testid="yt-back5" aria-label="Atrás 5 segundos">
          <Svg d={ICON_BACK} /> 5 S
        </button>
        <span className="yts-time" data-testid="yt-time" aria-live="off">
          {formatTime(time)} / {formatTime(duration)}
        </span>
      </div>

      <div className="yts-controls" role="group" aria-label="Bucle A-B">
        <button type="button" className="yts-btn" onClick={() => updateLoop(markLoop(loop, 'a', now()), loopOn)} disabled={!ready} data-testid="yt-mark-a">
          A {loop.a !== null ? formatTime(loop.a) : '--'}
        </button>
        <button
          type="button"
          className="yts-btn"
          onClick={() => updateLoop(markLoop(loop, 'b', now()), true)}
          disabled={!ready}
          data-testid="yt-mark-b"
        >
          B {loop.b !== null ? formatTime(loop.b) : '--'}
        </button>
        <button
          type="button"
          className="yts-btn"
          aria-pressed={loopOn}
          onClick={() => updateLoop(loop, !loopOn)}
          disabled={!ready || loop.b === null}
          data-testid="yt-loop"
        >
          <Svg d={ICON_LOOP} /> BUCLE
        </button>
        <button
          type="button"
          className="yts-btn"
          data-tone="ghost"
          onClick={() => updateLoop({ a: null, b: null }, false)}
          disabled={loop.a === null && loop.b === null}
          data-testid="yt-loop-clear"
        >
          BORRAR
        </button>
      </div>

      <div className="yts-controls" role="group" aria-label="Velocidad">
        <span className="yts-label">VELOCIDAD</span>
        {rates.map((r) => (
          <button
            key={r}
            type="button"
            className="yts-btn"
            aria-pressed={rate === r}
            onClick={() => pickRate(r)}
            disabled={!ready}
            data-testid={`yt-rate-${r}`}
          >
            {r === 1 ? '1X' : `${String(r).replace('.', ',')}X`}
          </button>
        ))}
      </div>
    </div>
  )
}
