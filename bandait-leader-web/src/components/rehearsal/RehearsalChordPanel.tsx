import React, { useEffect, useMemo, useRef, useState } from 'react'
import { GuitarDiagram, KeyboardDiagram } from '../studio/ChordDiagram'
import { guitarShape, type GuitarShape } from '../../services/chordShapes'
import { chordIndexAt, chordsNowNext, sectionChordTimeline } from '../../services/rehearsalChords'
import { barAtTime, type SectionSpan } from '../../services/stemTiming'
import { useStudioApi } from '../studioApi'
import type { ChordInstrument } from './chordInstrument'

interface Props {
  /** ChordPro (ya transpuesto) de la seccion actual y de la siguiente. */
  currentBody: string
  nextBody: string
  /** Seccion actual (null antes del compas 1 o al final). */
  span: SectionSpan | null
  bpm: number
  beatsPerBar: number
  offsetMs: number
  /** Digitaciones {define} de la cancion: mandan sobre las calculadas. */
  defines: ReadonlyMap<string, GuitarShape>
  instrument: ChordInstrument
  onInstrument: (value: ChordInstrument) => void
  focus: boolean
}

/**
 * Acorde actual y siguiente en diagrama, junto a la letra del prompter de ENSAYO. Lee la posicion
 * con rAF y solo vuelve a pintar cuando cambia el acorde dentro de la seccion (unas pocas veces
 * por seccion), nunca por cuadro ni por pulso. Se monta de nuevo con cada seccion (key del padre).
 */
export const RehearsalChordPanel: React.FC<Props> = ({ currentBody, nextBody, span, bpm, beatsPerBar, offsetMs, defines, instrument, onInstrument, focus }) => {
  const api = useStudioApi()
  const timeline = useMemo(() => sectionChordTimeline(currentBody), [currentBody])
  const nextTimeline = useMemo(() => sectionChordTimeline(nextBody), [nextBody])
  const [index, setIndex] = useState(() => (timeline.length ? 0 : -1))
  const indexRef = useRef(index)
  const positionRef = useRef(api.position)

  useEffect(() => {
    positionRef.current = api.position
  }, [api.position])

  useEffect(() => {
    if (!span || timeline.length === 0) return
    let raf = 0
    const tick = () => {
      const bar = barAtTime(positionRef.current(), bpm, beatsPerBar, offsetMs)
      const fraction = span.bars > 0 ? (bar - span.startBar) / span.bars : 0
      const next = chordIndexAt(timeline, fraction)
      if (next !== indexRef.current) {
        indexRef.current = next
        setIndex(next)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [span, timeline, bpm, beatsPerBar, offsetMs])

  const { now, next } = chordsNowNext(timeline, index, nextTimeline)
  const big = focus ? 140 : 118
  const small = focus ? 104 : 88

  return (
    <aside className="rh-chords" aria-label="Acorde actual y siguiente" data-testid="rehearsal-chord-panel" data-instrument={instrument}>
      <div className="rh-chords-seg" role="group" aria-label="Instrumento de los diagramas">
        {(['guitar', 'keys'] as const).map((value) => (
          <button
            key={value}
            type="button"
            className="rh-chords-pick"
            aria-pressed={instrument === value}
            data-testid={`rehearsal-chord-${value}`}
            onClick={() => onInstrument(value)}
          >
            {value === 'guitar' ? 'GUITARRA' : 'TECLADO'}
          </button>
        ))}
      </div>
      {now || next ? (
        <div className="rh-chords-cards">
          {now && (
            <div className="rh-chord-card" data-now="true" data-testid="rehearsal-chord-now" data-chord={now}>
              <span className="rh-chord-label">Ahora</span>
              <span className="rh-chord-name">{now}</span>
              {instrument === 'guitar' ? <GuitarDiagram name={now} shape={guitarShape(now, defines)} size={big} /> : <KeyboardDiagram name={now} size={big + 52} />}
            </div>
          )}
          {next && (
            <div className="rh-chord-card" data-testid="rehearsal-chord-next" data-chord={next}>
              <span className="rh-chord-label">Sigue</span>
              <span className="rh-chord-name">{next}</span>
              {instrument === 'guitar' ? <GuitarDiagram name={next} shape={guitarShape(next, defines)} size={small} /> : <KeyboardDiagram name={next} size={small + 44} />}
            </div>
          )}
        </div>
      ) : (
        <p className="rh-chords-empty">Sin acordes en esta sección.</p>
      )}
    </aside>
  )
}
