import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from '../hooks/useSession'
import { useBeatVisuals } from '../hooks/useBeatVisuals'
import { useCommandRunner } from '../hooks/useCommandRunner'
import { session } from '../services/sessionController'
import { flywheelClock } from '../services/flywheelClock'
import { CommandError } from '../services/syncService'
import { LINK_STATE_CLASS, LINK_STATE_LABEL } from '../services/linkState'
import { CommandSender, SetlistEntry } from '../types/protocol'
import { getSetlist, StoredSetlist } from '../db/indexedDb'
import SetlistJumpBanner from '../components/SetlistJumpBanner'
import SongRibbon, { RibbonSong } from '../components/SongRibbon'
import VFDDisplay from '../components/VFDDisplay'
import HardwareKnob from '../components/HardwareKnob'
import DirectorRemoteToolbar from '../components/DirectorRemoteToolbar'
import MultiTrackMixer from '../components/MultiTrackMixer'
import AudioArmButton from '../components/AudioArmButton'
import EmergencySlide from '../components/EmergencySlide'
import ChordProPrompter, { PrompterMode } from '../components/ChordProPrompter'
import { useSectionIndex, useSongContent } from '../hooks/usePrompter'
import { songContentStore } from '../services/songContent'
import StageChordStrip from '../components/StageChordStrip'
import { loadChordDiagrams, loadChordInstrument } from '../services/stageChords'
import { applyTheme, browserStorage, DEFAULT_THEME, OLED_THEME, resolveTheme, saveTheme, ThemeStyle } from '../services/theme'
import {
  LibraryIcon,
  SettingsIcon,
  MixerIcon,
  FullscreenIcon,
  DisconnectIcon,
  RemoteIcon,
  FlywheelIcon,
  BookOpenIcon,
} from '../components/Icons'

interface Props {
  /** Local (IndexedDB) setlist picked in the Library; shown only without a leader. */
  setlistId: string | null
  onLibrary: () => void
  /** Abre la vista de estudio (referencia de YouTube). El reproductor nunca se monta en la tarima. */
  onStudy?: () => void
  onSettings: () => void
  /** Explicit SALIR: the parent leaves the session. */
  onExit: () => void
  theme?: ThemeStyle
  onThemeChange?: (theme: ThemeStyle) => void
}

const INEAR_KEY = 'bandait_inear_vol'
const PROMPTER_MODE_KEY = 'bandait_prompter_mode'
const NO_SECTIONS: never[] = []

function loadPrompterMode(): PrompterMode {
  try {
    return localStorage.getItem(PROMPTER_MODE_KEY) === 'singer' ? 'singer' : 'musician'
  } catch {
    return 'musician'
  }
}
const PANIC_NOTE_MS = 6000

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0')
}

function saveNumber(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(value))
  } catch {
    // Storage blocked: the value still applies for this session.
  }
}

export default function StageView({ setlistId, onLibrary, onStudy, onSettings, onExit, theme: controlledTheme, onThemeChange }: Props) {
  const snap = useSession()
  const { state, connected, role, linkState, clock } = snap
  const isDirector = role === 'director'
  const [localTheme, setLocalTheme] = useState<ThemeStyle>(() => resolveTheme(browserStorage()))
  const activeTheme = controlledTheme ?? localTheme
  const isOled = activeTheme === OLED_THEME
  const handleToggleOled = useCallback(() => {
    const next = isOled ? DEFAULT_THEME : OLED_THEME
    setLocalTheme(next)
    saveTheme(next)
    applyTheme(next)
    onThemeChange?.(next)
  }, [isOled, onThemeChange])

  const [inEarVolume, setInEarVolume] = useState(() => flywheelClock.getVolume())
  const [showDirectorControls, setShowDirectorControls] = useState(true)
  const [showMixer, setShowMixer] = useState(false)
  const [localSetlist, setLocalSetlist] = useState<StoredSetlist | null>(null)
  const [panicNote, setPanicNote] = useState<string | null>(null)
  const [prompterMode, setPrompterMode] = useState<PrompterMode>(loadPrompterMode)
  // Read once per mount: Settings is another view, so coming back remounts the stage.
  const [chordDiagrams] = useState(loadChordDiagrams)
  const [chordInstrument] = useState(loadChordInstrument)

  const rootRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLSpanElement>(null)
  const beatRef = useRef<HTMLSpanElement>(null)
  const pillsRef = useRef<HTMLDivElement>(null)

  // Director PANIC silences this device at once (released by the next PLAY).
  const send = useCallback<CommandSender>(
    (type, payload) => (type === 'PANIC' ? session.panicRemote() : session.sendCommand(type, payload)),
    [],
  )
  const { feedback, run } = useCommandRunner(send)

  // Selected local setlist (honors the id picked in the Library).
  useEffect(() => {
    if (!setlistId) {
      setLocalSetlist(null)
      return
    }
    let cancelled = false
    getSetlist(setlistId)
      .then((sl) => {
        if (!cancelled) setLocalSetlist(sl)
      })
      .catch(() => {
        if (!cancelled) setLocalSetlist(null)
      })
    return () => {
      cancelled = true
    }
  }, [setlistId])

  useEffect(() => {
    if (!panicNote) return
    const t = setTimeout(() => setPanicNote(null), PANIC_NOTE_MS)
    return () => clearTimeout(t)
  }, [panicNote])

  // Current song strictly from the leader state.
  const orderedSetlist: SetlistEntry[] = useMemo(
    () => (state ? [...state.setlist].sort((a, b) => a.orderIndex - b.orderIndex) : []),
    [state],
  )
  const currentSong: SetlistEntry | null = useMemo(() => {
    if (!state) return null
    const byId = state.currentSongId ? orderedSetlist.find((s) => s.songId === state.currentSongId) : undefined
    if (byId) return byId
    if (state.currentOrderIndex !== null) {
      return orderedSetlist.find((s) => s.orderIndex === state.currentOrderIndex) ?? null
    }
    return null
  }, [state, orderedSetlist])
  const nextSong = currentSong ? orderedSetlist.find((s) => s.orderIndex > currentSong.orderIndex) ?? null : null

  // Lyrics and chords (CONTRACT_V3 9.1): downloaded when content_etag changes, kept for Flywheel.
  const currentSongId = currentSong?.songId ?? null
  useEffect(() => {
    if (state) songContentStore.sync(snap.url, state.setlist, currentSongId)
  }, [snap.url, state, currentSongId])
  const content = useSongContent(songContentStore, currentSongId)

  const ribbon = useMemo((): { label: string; songs: RibbonSong[] } | null => {
    if (state && orderedSetlist.length > 0) {
      return {
        label: 'SETLIST LIDER',
        songs: orderedSetlist.map((s) => ({ id: s.songId, title: s.title, bpm: s.bpm })),
      }
    }
    if (!state && localSetlist && localSetlist.songs.length > 0) {
      return {
        label: 'SETLIST LOCAL (SIN LIDER)',
        songs: localSetlist.songs.map((s) => ({ id: s.id, title: s.title, bpm: s.bpm, key: s.key })),
      }
    }
    return null
  }, [state, orderedSetlist, localSetlist])

  // bar:beat and pulses come from the scheduler through rAF, not React state.
  const pausedBar = state?.status === 'PAUSED' ? state.pausedBar : null
  const fallback = useMemo(
    () => (pausedBar !== null ? { bar: pad(pausedBar, 3), beat: '--' } : { bar: '---', beat: '--' }),
    [pausedBar],
  )
  const visualRefs = useMemo(() => ({ root: rootRef, bar: barRef, beat: beatRef, pills: pillsRef }), [])
  useBeatVisuals(flywheelClock, visualRefs, fallback)
  const sectionIndex = useSectionIndex(flywheelClock, content?.sections ?? NO_SECTIONS, pausedBar)

  const togglePrompterMode = useCallback(() => {
    setPrompterMode((mode) => {
      const next: PrompterMode = mode === 'singer' ? 'musician' : 'singer'
      try {
        localStorage.setItem(PROMPTER_MODE_KEY, next)
      } catch {
        // Storage blocked: the mode still applies for this session.
      }
      return next
    })
  }, [])

  const handleArmAudio = useCallback(() => {
    // Synchronous call inside the click handler: required by iOS.
    void flywheelClock.armAudio()
    // Same gesture: retry the keep-awake video if it was refused without one.
    session.ensureWakeLock()
  }, [])

  const handleVolume = useCallback((value: number) => {
    setInEarVolume(value)
    flywheelClock.setVolume(value)
    saveNumber(INEAR_KEY, value)
  }, [])

  const handlePanicMute = useCallback((muted: boolean) => {
    if (muted) flywheelClock.setLocalMuted(true)
    else void flywheelClock.armAudio()
  }, [])

  // Musician: SILENCIO LOCAL only (nothing sent). Director: PANIC to the band + local silence.
  const handleEmergencyStop = useCallback(() => {
    session.emergencyStop().then(
      (outcome) =>
        setPanicNote(
          outcome.kind === 'local_mute'
            ? 'SILENCIO LOCAL: SOLO ESTE EQUIPO // LA BANDA SIGUE TOCANDO'
            : 'PANIC CONFIRMADO POR EL LIDER // AUDIO LOCAL SILENCIADO',
        ),
      (err: unknown) =>
        setPanicNote(
          err instanceof CommandError && err.reason === 'offline'
            ? 'SIN CONEXION: SOLO SE SILENCIO ESTE EQUIPO'
            : 'AUDIO LOCAL SILENCIADO // EL LIDER NO CONFIRMO EL PANIC',
        ),
    )
  }, [])

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {})
    } else {
      document.exitFullscreen?.().catch(() => {})
    }
  }, [])

  const canCommand = isDirector && connected && state !== null
  const handleSelectSongFromRibbon = (song: RibbonSong) => {
    if (!canCommand) return
    run('JUMP_SONG', { songId: song.id })
  }

  const disabledReason = !snap.active
    ? 'SIN SESION ACTIVA'
    : !connected
      ? 'SIN CONEXION CON EL LIDER'
      : !state
        ? 'ESPERANDO ESTADO DEL LIDER'
        : null

  const beatsPerBar = state?.beatsPerBar ?? 4
  const songTitle = currentSong
    ? currentSong.title
    : state
      ? 'SIN CANCION ACTIVA'
      : snap.active
        ? 'ESPERANDO ESTADO DEL LIDER'
        : 'SIN SESION'

  // SALIDA: latencia de audio de este telefono (Bluetooth la sube a 200-300 ms). Se compensa sola.
  const outputMs = flywheelClock.getOutputLatencyMs()
  const outputText = outputMs !== null ? ` // SALIDA ${outputMs} ms` : ''
  const clockText =
    connected && clock
      ? `RTT ${clock.rttMs.toFixed(1)} // JIT ${clock.jitterMs.toFixed(1)} ms // ${clock.sampleCount}m${outputText}`
      : `RTT -- // JIT --${outputText}`

  let footerText: string
  if (!snap.active) footerText = 'SIN SESION // USA SALIR PARA CONECTAR A UN LIDER'
  else if (connected) footerText = `ENLACE ACTIVO // SESION: ${snap.sessionId} // ${isDirector ? 'DIRECTOR' : 'MUSICO'}: ${snap.alias}`
  else {
    const attempt = snap.reconnectAttempt > 0 ? ` (INTENTO ${snap.reconnectAttempt})` : ''
    footerText = `RECONECTANDO${attempt} // ${snap.schedulerRunning ? 'FLYWHEEL MANTIENE EL TEMPO' : 'SIN TRANSPORTE'}`
  }

  return (
    <div className="stage-view" ref={rootRef}>
      {/* HIGH VISIBILITY SETLIST JUMP ALERT BANNER */}
      <SetlistJumpBanner alert={snap.jumpAlert} onDismiss={session.dismissJumpAlert} />

      {/* Visual metronome: lit by CSS from data attributes set in rAF */}
      <div className="metronome-border top" />
      <div className="metronome-border right" />
      <div className="metronome-border bottom" />
      <div className="metronome-border left" />

      {/* TOP RACK BAR */}
      <div className="stage-rack-bar">
        <div className="rack-group-left">
          {linkState === 'FLYWHEEL' && (
            <span className="badge-hardware badge-flywheel">
              <FlywheelIcon size={13} />
              <span>FLYWHEEL ACTIVO</span>
            </span>
          )}

          <div className={`network-beacon ${LINK_STATE_CLASS[linkState]}`} title={snap.lastError ?? undefined}>
            <span className="beacon-shape" />
            <span>{LINK_STATE_LABEL[linkState]}</span>
            <span style={{ opacity: 0.75, fontFamily: 'var(--font-mono)', fontSize: '10px' }}>{clockText}</span>
          </div>

          {snap.localMuted && <span className="badge-hardware badge-flywheel">SILENCIO LOCAL</span>}

          {snap.active && snap.wakeMode === 'NO DISPONIBLE' && (
            <span
              className="wakelock-warning"
              title="El navegador no permite mantener la pantalla encendida (requiere HTTPS). Si se apaga, el metronomo se detiene."
            >
              PANTALLA PUEDE APAGARSE
            </span>
          )}
        </div>

        <div className="rack-group-right">
          <button type="button" className="btn-stage-icon" onClick={onLibrary} title="Biblioteca de setlists" aria-label="Biblioteca">
            <LibraryIcon size={16} />
          </button>

          {onStudy && (
            <button
              type="button"
              className="btn-stage-icon"
              onClick={onStudy}
              title="Estudiar la grabación de referencia"
              aria-label="Estudiar"
              data-testid="stage-study"
            >
              <BookOpenIcon size={16} />
            </button>
          )}

          <button
            type="button"
            className="btn-stage-icon"
            onClick={() => setShowMixer(true)}
            title="Mezclador in-ear"
            aria-label="Mezclador"
          >
            <MixerIcon size={16} />
          </button>

          {isDirector && (
            <button
              type="button"
              className={`btn-stage-icon ${showDirectorControls ? 'active' : ''}`}
              onClick={() => setShowDirectorControls((v) => !v)}
              title="Mostrar u ocultar el mando del director"
              aria-label="Mando director"
            >
              <RemoteIcon size={16} />
            </button>
          )}

          <button
            type="button"
            className={`btn-stage-icon btn-oled-toggle ${isOled ? 'active' : ''}`}
            onClick={handleToggleOled}
            aria-pressed={isOled}
            aria-label={isOled ? 'Desactivar Modo Tarima OLED' : 'Activar Modo Tarima OLED'}
            title="Alternar Grafito / Modo Tarima OLED (#000000)"
          >
            OLED
          </button>

          <button type="button" className="btn-stage-icon" onClick={onSettings} title="Ajustes de temas y audio" aria-label="Configuracion">
            <SettingsIcon size={16} />
          </button>

          <button type="button" className="btn-stage-icon" onClick={toggleFullscreen} title="Pantalla completa" aria-label="Pantalla completa">
            <FullscreenIcon size={16} />
          </button>

          <button
            type="button"
            className="btn-stage-icon"
            onClick={onExit}
            title="SALIR: cerrar la sesion y detener el metronomo"
            aria-label="Salir de la sesion"
            style={{ color: 'var(--accent-danger)' }}
          >
            <DisconnectIcon size={16} />
          </button>

          <div style={{ marginLeft: '4px' }}>
            <HardwareKnob label="IN-EAR" value={inEarVolume} onChange={handleVolume} />
          </div>
        </div>
      </div>

      <AudioArmButton audio={snap.audio} localMuted={snap.localMuted} onArm={handleArmAudio} />

      {/* SONG RIBBON: leader setlist; local setlist only when there is no leader */}
      {ribbon && (
        <SongRibbon
          label={ribbon.label}
          songs={ribbon.songs}
          currentSongId={state?.currentSongId ?? null}
          onSelectSong={handleSelectSongFromRibbon}
          disabled={!canCommand}
        />
      )}

      <VFDDisplay
        bpm={state?.bpm ?? null}
        status={state?.status ?? null}
        linkState={linkState}
        barRef={barRef}
        beatRef={beatRef}
      />

      {isDirector && showDirectorControls && (
        <DirectorRemoteToolbar
          status={state?.status ?? null}
          currentBpm={state?.bpm ?? null}
          run={run}
          onPanic={() => run('PANIC')}
          disabledReason={disabledReason}
          feedback={feedback}
        />
      )}

      {/* MAIN STAGE PROMPTER CENTER */}
      <div className="stage-prompter-center">
        <div className="prompter-meta-strip">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
            {currentSong && (
              <span className="prompter-chord-badge">
                TEMA {pad(currentSong.orderIndex + 1, 2)}/{pad(orderedSetlist.length, 2)}
              </span>
            )}
            <span className="prompter-song-name">{songTitle}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {currentSong && (
              <span style={{ fontFamily: 'var(--font-mono)' }}>
                {content?.showKey ? `${content.showKey} // ` : ''}
                {currentSong.bpm} BPM{state && state.bpm !== currentSong.bpm ? ` // AJUSTADO A ${state.bpm}` : ''}
              </span>
            )}
            <button
              type="button"
              className="prompter-mode-toggle"
              onClick={togglePrompterMode}
              aria-label={prompterMode === 'singer' ? 'Mostrar acordes' : 'Mostrar solo letra'}
            >
              {prompterMode === 'singer' ? 'LETRA' : 'ACORDES'}
            </button>
          </div>
        </div>

        <div className="prompter-lyrics-box">
          {content && content.sections.length > 0 ? (
            <ChordProPrompter content={content} sectionIndex={sectionIndex} mode={prompterMode} />
          ) : (
            <div className="prompter-waiting">
              {!currentSong
                ? 'SIN CANCION ACTIVA'
                : content
                  ? 'ESTA CANCION NO TIENE LETRA NI ACORDES'
                  : !currentSong.contentEtag
                    ? 'ESTE LIDER NO ENVIA LETRAS: ACTUALIZARLO'
                    : songContentStore.hasFailed(currentSong.songId)
                      ? 'SIN LETRA: EL LIDER NO LA ENTREGO'
                      : 'CARGANDO LETRA...'}
            </div>
          )}
          {nextSong && (
            <div className="prompter-lyric-next">
              SIGUIENTE: {nextSong.title} // {nextSong.bpm} BPM
            </div>
          )}
        </div>

        {/* Opt-in (Settings). Musician view only: the singer view has no chords. Outside the
            scrolling box so it stays in view. */}
        {chordDiagrams && prompterMode === 'musician' && content && content.sections.length > 0 && (
          <StageChordStrip clock={flywheelClock} content={content} sectionIndex={sectionIndex} pausedBar={pausedBar} instrument={chordInstrument} />
        )}

        <div className="beat-indicator-strip" ref={pillsRef}>
          {Array.from({ length: beatsPerBar }, (_, i) => i + 1).map((n) => (
            <div key={n} data-beat-pill={n} className={`beat-pill ${n === 1 ? 'downbeat' : ''}`} />
          ))}
        </div>
      </div>

      <EmergencySlide
        onTrigger={handleEmergencyStop}
        label={
          isDirector
            ? '>>> MANTEN PARA PANIC (DETIENE A TODA LA BANDA) >>>'
            : '>>> MANTEN PARA SILENCIO LOCAL (SOLO ESTE EQUIPO) >>>'
        }
      />
      {panicNote && (
        <div className="stage-footer" role="status" style={{ color: 'var(--accent-danger)', justifyContent: 'center' }}>
          {panicNote}
        </div>
      )}

      <div className="stage-footer">
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
          <span
            style={{
              width: '6px',
              height: '6px',
              borderRadius: '50%',
              background: connected ? 'var(--accent-success)' : 'var(--accent-danger)',
              display: 'inline-block',
              flexShrink: 0,
            }}
          />
          <span>{footerText}</span>
          {!connected && snap.lastError && <span style={{ opacity: 0.7 }}>// {snap.lastError}</span>}
        </div>
        {snap.protocolError ? (
          <span style={{ color: 'var(--accent-danger)' }}>PROTOCOLO: {snap.protocolError}</span>
        ) : (
          <span>PANTALLA: {snap.wakeMode} // BANDAIT 3.0 // PROTOCOLO V3</span>
        )}
      </div>

      <MultiTrackMixer
        songId={state?.currentSongId ?? 'sin_cancion'}
        isOpen={showMixer}
        onClose={() => setShowMixer(false)}
        initialMasterVolume={inEarVolume}
        onMasterVolumeChange={handleVolume}
        panicMuted={snap.localMuted}
        onPanicMuteChange={handlePanicMute}
      />
    </div>
  )
}
