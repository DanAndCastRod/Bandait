import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Repeat } from 'lucide-react'
import type { Song } from '../../types/hub'
import { sessionEndSeconds } from '../../services/studio/session'
import { chordsForDiagram, lineAt, practiceBarCount, practiceBars, practiceLines } from '../../services/studio/practice'
import { guitarShape, parseChordDefines } from '../../services/chordShapes'
import { GuitarDiagram, KeyboardDiagram } from './ChordDiagram'
import { useStudio, type StudioController } from './studioState'

export type StudioPracticeMode = 'lyrics' | 'bars'

type ChordInstrument = 'guitar' | 'keys'
const CHORD_INSTRUMENT_KEY = 'bandait_studio_chord_instrument'

function readChordInstrument(): ChordInstrument {
  try {
    return localStorage.getItem(CHORD_INSTRUMENT_KEY) === 'keys' ? 'keys' : 'guitar'
  } catch {
    return 'guitar'
  }
}

function writeChordInstrument(value: ChordInstrument): void {
  try {
    localStorage.setItem(CHORD_INSTRUMENT_KEY, value)
  } catch {
    // Sin almacenamiento: dura lo que la pestana.
  }
}

interface Props {
  controller: StudioController
  mode: StudioPracticeMode
  /** Cancion de la libreria ligada a la sesion (su ChordPro es la letra); null en una maqueta libre. */
  song: Song | null
}

/** Posicion de reproduccion en beats enteros, leida en cada cuadro; solo re-renderiza al cambiar de beat. */
function usePlayheadBeat(controller: StudioController, bpm: number): { beat: number; timeS: number } {
  const [state, setState] = useState(() => ({ beat: 0, timeS: 0 }))
  useEffect(() => {
    let raf = 0
    let lastBeat = -1
    const tick = () => {
      const timeS = controller.engine.position()
      const beat = Math.max(0, Math.floor((timeS * bpm) / 60 + 1e-6))
      if (beat !== lastBeat) {
        lastBeat = beat
        setState({ beat, timeS })
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [controller, bpm])
  return state
}

/**
 * Vistas de practica del Estudio (diseno "Estudio DAW en tablet"): LETRA (el ChordPro de la
 * cancion al compas, la linea actual grande y el resto atenuado) y COMPASES (cada compas con sus
 * beats, el acorde y la letra; tocar un compas lo pone en repeticion). Mismo motor y mismo
 * transporte que el arreglo: solo cambia la manera de leer la sesion.
 */
export const StudioPracticeView: React.FC<Props> = ({ controller, mode, song }) => {
  const snap = useStudio(controller)
  const { session } = snap
  const tempo = useMemo(() => ({ bpm: session.bpm, beatsPerBar: session.beatsPerBar }), [session.bpm, session.beatsPerBar])
  const chords = useMemo(() => session.chords ?? [], [session.chords])
  const lines = useMemo(() => practiceLines(song, tempo), [song, tempo])
  const count = useMemo(
    () => practiceBarCount({ lines, chords, sessionEndS: sessionEndSeconds(session), tempo }),
    [lines, chords, session, tempo]
  )
  const bars = useMemo(() => practiceBars({ lines, chords, tempo, count }), [lines, chords, tempo, count])
  const { beat, timeS } = usePlayheadBeat(controller, session.bpm)
  const [follow, setFollow] = useState(true)
  const [size, setSize] = useState(1)
  const currentLine = lineAt(lines, timeS)
  const currentBar = Math.floor(beat / session.beatsPerBar) + 1
  const beatInBar = beat % session.beatsPerBar
  const loop = snap.engine.loop
  const activeRef = useRef<HTMLElement | null>(null)
  // Diagramas: la digitacion que la cancion define ({define} de ChordPro) manda sobre la calculada.
  const defines = useMemo(() => parseChordDefines((song?.sections ?? []).map((s) => s.chordpro ?? '').join('\n')), [song])
  const diagram = chordsForDiagram({ chords, beat, lines, lineIndex: currentLine })
  const [instrument, setInstrument] = useState<ChordInstrument>(readChordInstrument)
  const pickInstrument = (next: ChordInstrument) => {
    setInstrument(next)
    writeChordInstrument(next)
  }

  // Seguir la reproduccion: la linea o el compas actual queda a la vista sin saltos bruscos.
  const activeKey = mode === 'lyrics' ? currentLine : currentBar
  useEffect(() => {
    if (!follow) return
    activeRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [activeKey, follow])

  const toggleBarLoop = (startS: number, endS: number) => {
    const same = loop !== null && Math.abs(loop.startS - startS) < 0.001 && Math.abs(loop.endS - endS) < 0.001
    controller.setLoop(same ? null : { startS, endS })
    if (!same) controller.seek(startS)
  }

  const head = (
    <div className="stu-practice-head">
      <label className="stu-check">
        <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} data-testid="studio-practice-follow" />
        <span>Seguir la reproducción</span>
      </label>
      {mode === 'lyrics' && (
        <div className="stu-seg" role="group" aria-label="Tamaño de la letra">
          <button type="button" className="stu-btn" data-size="icon" aria-label="Letra más pequeña" disabled={size <= 0.8} onClick={() => setSize((s) => Math.max(0.8, +(s - 0.1).toFixed(2)))}>
            A−
          </button>
          <button type="button" className="stu-btn" data-size="icon" aria-label="Letra más grande" disabled={size >= 1.6} onClick={() => setSize((s) => Math.min(1.6, +(s + 0.1).toFixed(2)))}>
            A+
          </button>
        </div>
      )}
      {loop && (
        <button type="button" className="stu-btn" data-size="small" data-on="true" onClick={() => controller.setLoop(null)} data-testid="studio-practice-loop-clear">
          <Repeat size={12} />
          QUITAR REPETICIÓN
        </button>
      )}
    </div>
  )

  if (mode === 'lyrics') {
    if (lines.length === 0 || lines.every((l) => l.words.length === 0)) {
      return (
        <section className="stu-practice" data-mode="lyrics" data-testid="studio-practice-lyrics">
          {head}
          <div className="stu-practice-empty">
            <strong>Sin letra para mostrar</strong>
            <span>
              {song
                ? `«${song.title}» no tiene letra en sus secciones. Agrégala en Canciones (ChordPro) y aparece aquí al compás.`
                : 'Esta maqueta no está ligada a una canción. Liga la sesión a una canción con letra para seguirla aquí, o usa la vista COMPASES con los acordes de ANALIZAR.'}
            </span>
          </div>
        </section>
      )
    }
    return (
      <section className="stu-practice" data-mode="lyrics" data-testid="studio-practice-lyrics" style={{ ['--stu-lyric-scale' as string]: String(size) }}>
        {head}
        <div className="stu-lyrics-wrap">
        <aside className="stu-chord-panel" aria-label="Acorde actual y siguiente" data-testid="studio-chord-panel">
          <div className="stu-seg" role="group" aria-label="Instrumento de los diagramas">
            <button type="button" className="stu-btn" data-size="small" data-on={instrument === 'guitar'} aria-pressed={instrument === 'guitar'} onClick={() => pickInstrument('guitar')} data-testid="studio-chord-guitar">
              GUITARRA
            </button>
            <button type="button" className="stu-btn" data-size="small" data-on={instrument === 'keys'} aria-pressed={instrument === 'keys'} onClick={() => pickInstrument('keys')} data-testid="studio-chord-keys">
              TECLADO
            </button>
          </div>
          {diagram.now ? (
            <>
              <div className="stu-chord-card" data-now="true" data-testid="studio-chord-now">
                <span className="stu-chord-card-label">Ahora</span>
                <span className="stu-chord-card-name">{diagram.now}</span>
                {instrument === 'guitar' ? <GuitarDiagram name={diagram.now} shape={guitarShape(diagram.now, defines)} /> : <KeyboardDiagram name={diagram.now} />}
              </div>
              {diagram.next && (
                <div className="stu-chord-card" data-testid="studio-chord-next">
                  <span className="stu-chord-card-label">Sigue</span>
                  <span className="stu-chord-card-name">{diagram.next}</span>
                  {instrument === 'guitar' ? <GuitarDiagram name={diagram.next} shape={guitarShape(diagram.next, defines)} size={104} /> : <KeyboardDiagram name={diagram.next} size={160} />}
                </div>
              )}
            </>
          ) : (
            <p className="stu-help">Sin acorde en este punto.</p>
          )}
        </aside>
        <ol className="stu-lyrics">
          {lines.map((line, index) => {
            const state = index === currentLine ? 'now' : index < currentLine ? 'past' : 'next'
            return (
              <li
                key={line.id}
                ref={index === currentLine ? (el) => { activeRef.current = el } : undefined}
                className="stu-lyric"
                data-state={state}
                data-testid="studio-lyric-line"
              >
                {line.sectionStart && <span className="stu-lyric-section">{line.sectionLabel}</span>}
                <button type="button" className="stu-lyric-line" onClick={() => controller.seek(line.startS)} title={`Ir al compás ${Math.floor(line.startBar)}`}>
                  {line.words.length === 0 ? (
                    <span className="stu-lyric-instrumental">Instrumental · {Math.round(line.endBar - line.startBar)} compases</span>
                  ) : line.text === '' ? (
                    // Linea solo de acordes (intro, solo): una fila de acordes separados.
                    <span className="stu-lyric-chips">
                      {line.words
                        .flat()
                        .filter((seg) => seg.chord)
                        .map((seg, c) => (
                          <span key={c} className="stu-lyric-chip">
                            {seg.chord}
                          </span>
                        ))}
                    </span>
                  ) : (
                    line.words.map((word, w) => (
                      <span key={w} className="stu-lyric-word">
                        {word.map((seg, s) => (
                          <span key={s} className="stu-lyric-seg">
                            <span className="stu-lyric-chord" aria-hidden={seg.chord ? undefined : true}>
                              {seg.chord || ' '}
                            </span>
                            <span className="stu-lyric-text">{seg.text}</span>
                          </span>
                        ))}
                      </span>
                    ))
                  )}
                </button>
              </li>
            )
          })}
        </ol>
        </div>
      </section>
    )
  }

  return (
    <section className="stu-practice" data-mode="bars" data-testid="studio-practice-bars">
      {head}
      {chords.length === 0 && (
        <p className="stu-help">
          Esta sesión no tiene acordes. Se cargan solos al crearla desde una canción con acordes, o con ANALIZAR (pestaña IA) sobre una grabación.
        </p>
      )}
      <ol className="stu-bars-grid" style={{ ['--stu-beats' as string]: String(session.beatsPerBar) }}>
        {bars.map((bar) => {
          const isNow = bar.n === currentBar
          const inLoop = loop !== null && bar.startS >= loop.startS - 0.001 && bar.endS <= loop.endS + 0.001
          return (
            <li
              key={bar.n}
              ref={isNow ? (el) => { activeRef.current = el } : undefined}
              className="stu-pbar"
              data-now={isNow ? 'true' : undefined}
              data-loop={inLoop ? 'true' : undefined}
              data-testid="studio-bar"
            >
              <span className="stu-pbar-num">
                {bar.n}
                {bar.sectionLabel && <span className="stu-pbar-section">{bar.sectionLabel}</span>}
              </span>
              <button
                type="button"
                className="stu-pbar-beats"
                onClick={() => toggleBarLoop(bar.startS, bar.endS)}
                aria-label={`Compás ${bar.n}${bar.beats.find(Boolean) ? `, ${bar.beats.filter(Boolean).join(' ')}` : ''}. Tocar para repetirlo.`}
                aria-pressed={inLoop}
              >
                {bar.beats.map((label, b) => (
                  <span key={b} className="stu-beat" data-now={isNow && b === beatInBar ? 'true' : undefined} data-first={b === 0 ? 'true' : undefined}>
                    {label}
                  </span>
                ))}
              </button>
              <span className="stu-pbar-lyric">{bar.lyric}</span>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
