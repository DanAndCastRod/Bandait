import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { FlywheelClock } from '../services/flywheelClock'
import { guitarShape, parseChordDefines } from '../services/chordShapes'
import { chordIndexAtBar, chordsNowNext, sectionChordTimeline, type ChordInstrument, type TimedChord } from '../services/stageChords'
import { SongContent } from '../types/protocol'
import { GuitarDiagram, KeyboardDiagram } from './ChordDiagram'
import '../styles/chordDiagram.css'

interface Props {
  clock: FlywheelClock
  content: SongContent
  sectionIndex: number
  /** Bar while the transport is paused (null when stopped). */
  pausedBar: number | null
  instrument: ChordInstrument
}

/**
 * Current chord index inside the section, read from the scheduler with rAF. React state changes
 * only when the chord changes, and the bar is quantized to whole bars, so at most once per bar.
 */
function readChordIndex(clock: FlywheelClock, timeline: readonly TimedChord[], section: { startBar: number; bars: number } | null, pausedBar: number | null): number {
  if (!section) return timeline.length ? 0 : -1
  const visual = clock.getVisualBeat(performance.now())
  return chordIndexAtBar(timeline, section, visual ? visual.bar : pausedBar)
}

function useChordIndex(clock: FlywheelClock, timeline: readonly TimedChord[], section: { startBar: number; bars: number } | null, pausedBar: number | null): number {
  const [index, setIndex] = useState(() => readChordIndex(clock, timeline, section, pausedBar))
  const last = useRef(index)

  useEffect(() => {
    const read = () => readChordIndex(clock, timeline, section, pausedBar)
    const apply = (next: number) => {
      if (next !== last.current) {
        last.current = next
        setIndex(next)
      }
    }
    apply(read())
    if (typeof requestAnimationFrame !== 'function') return
    let raf = 0
    const frame = () => {
      apply(read())
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [clock, timeline, section, pausedBar])

  return index
}

/**
 * Current and next chord as diagrams under the stage prompter (opt-in in Settings). Hangs from the
 * section index the prompter already computes; inside the section, from the whole bar.
 */
function StageChordStrip({ clock, content, sectionIndex, pausedBar, instrument }: Props) {
  const section = content.sections[sectionIndex] ?? null
  const nextSection = content.sections[sectionIndex + 1] ?? null
  const timeline = useMemo(() => sectionChordTimeline(section?.chordpro ?? ''), [section?.chordpro])
  const nextTimeline = useMemo(() => sectionChordTimeline(nextSection?.chordpro ?? ''), [nextSection?.chordpro])
  // {define} in the song wins over the computed fingering.
  const defines = useMemo(() => parseChordDefines(content.sections.map((s) => s.chordpro).join('\n')), [content.sections])
  const span = useMemo(() => (section ? { startBar: section.startBar, bars: section.bars } : null), [section])
  const index = useChordIndex(clock, timeline, span, pausedBar)
  const { now, next } = chordsNowNext(timeline, index, nextTimeline)

  if (!now && !next) return null

  return (
    <div className="fd-strip" data-testid="stage-chord-strip" data-instrument={instrument} aria-label="Acorde actual y siguiente">
      {now && (
        <div className="fd-card fd-card-now" data-testid="stage-chord-now" data-chord={now}>
          <span className="fd-label">AHORA</span>
          <span className="fd-name">{now}</span>
          {instrument === 'guitar' ? <GuitarDiagram name={now} shape={guitarShape(now, defines)} size={96} /> : <KeyboardDiagram name={now} size={150} />}
        </div>
      )}
      {next && (
        <div className="fd-card" data-testid="stage-chord-next" data-chord={next}>
          <span className="fd-label">SIGUE</span>
          <span className="fd-name">{next}</span>
          {instrument === 'guitar' ? <GuitarDiagram name={next} shape={guitarShape(next, defines)} size={78} /> : <KeyboardDiagram name={next} size={124} />}
        </div>
      )}
    </div>
  )
}

export default memo(StageChordStrip)
