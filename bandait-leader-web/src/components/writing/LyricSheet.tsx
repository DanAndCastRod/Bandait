import React, { useLayoutEffect, useRef } from 'react'
import type { SongSection } from '../../types/hub'
import {
  anchorLine,
  applyLyric,
  chordsOf,
  lineKind,
  lyricOf,
  sectionLines,
  sisterMeter,
  splitLine,
  syllableNote,
  withLines,
  type Cursor,
  type PlacedIdea,
} from '../../services/writing/lyrics'

interface Props {
  sections: SongSection[]
  onChange: (sections: SongSection[]) => void
  cursor: Cursor | null
  onCursor: (cursor: Cursor) => void
  readOnly: boolean
  ideas: PlacedIdea[]
  onAccept: (idea: PlacedIdea) => void
  onReject: (idea: PlacedIdea) => void
}

const lineId = (sectionId: string, line: number) => `ws-line-${sectionId}-${line}`

/** Ajusta el alto al texto donde el navegador no tiene `field-sizing: content`. */
function fit(el: HTMLTextAreaElement | null): void {
  if (!el || (typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content'))) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight}px`
}

/** Acordes encima de su silaba: el texto invisible ocupa el mismo ancho que el verso. En el telefono van seguidos. */
const Chords: React.FC<{ chords: Array<{ name: string; pos: number }>; text: string }> = ({ chords, text }) => (
  <span className="ws-chords" role="img" aria-label={`Acordes: ${chords.map((c) => c.name).join(', ')}`}>
    {chords.map((c, i) => {
      const next = chords[i + 1]
      const tight = next !== undefined && next.pos - c.pos <= c.name.length + 1
      return (
        <React.Fragment key={i}>
          <i>{text.slice(i === 0 ? 0 : chords[i - 1].pos, c.pos)}</i>
          <b className={tight ? 'is-tight' : undefined}>{c.name}</b>
        </React.Fragment>
      )
    })}
  </span>
)

/** Idea bajo su verso: una linea que se abre para usarla o descartarla. */
const InlineIdea: React.FC<{ idea: PlacedIdea; onAccept: () => void; onReject: () => void }> = ({ idea, onAccept, onReject }) => (
  <details className="ws-idea" data-testid="write-inline-idea">
    <summary>
      <span className="ws-visually-hidden">{idea.type === 'change' ? 'Idea para cambiar este verso: ' : 'Idea para seguir: '}</span>
      {idea.text}
    </summary>
    {idea.why && <p>{idea.why}</p>}
    <div className="ws-row">
      <button type="button" className="ws-btn ws-main" onClick={onAccept}>{idea.type === 'change' ? 'Cambiar el verso' : 'Poner aquí'}</button>
      <button type="button" className="ws-btn" onClick={onReject}>Descartar</button>
    </div>
  </details>
)

/**
 * Hoja continua de la letra. Cada verso es un campo de texto; los acordes se ven encima y se mueven
 * con su silaba. Enter parte el verso, Retroceso al inicio lo une con el anterior y pegar varias
 * lineas crea varios versos.
 */
export const LyricSheet: React.FC<Props> = ({ sections, onChange, cursor, onCursor, readOnly, ideas, onAccept, onReject }) => {
  const focusNext = useRef<{ id: string; pos: number } | null>(null)
  const root = useRef<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    root.current?.querySelectorAll('textarea').forEach(fit)
    const next = focusNext.current
    if (!next) return
    focusNext.current = null
    const el = document.getElementById(next.id) as HTMLTextAreaElement | null
    el?.focus()
    el?.setSelectionRange(next.pos, next.pos)
  }, [sections])

  const type = (section: SongSection, index: number, raw: string, el: HTMLTextAreaElement) => {
    const value = el.value.replace(/\r/g, '')
    const breaks = value.split('\n').length - 1
    let parts: string[]
    if (breaks === 0) parts = [applyLyric(raw, value)]
    else {
      const at = value.indexOf('\n')
      const plainSplit = breaks === 1 && value.replace('\n', '') === lyricOf(raw)
      parts = plainSplit ? splitLine(raw, at) : applyLyric(raw, value).split('\n')
      const caret = value.slice(0, el.selectionStart)
      const row = caret.split('\n').length - 1
      focusNext.current = { id: lineId(section.id, index + row), pos: caret.length - caret.lastIndexOf('\n') - 1 }
      onCursor({ sectionId: section.id, line: index + row })
    }
    onChange(withLines(sections, section.id, (lines) => [...lines.slice(0, index), ...parts, ...lines.slice(index + 1)]))
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>, section: SongSection, index: number, raw: string) => {
    const el = event.currentTarget
    if (event.key === 'Backspace' && el.selectionStart === 0 && el.selectionEnd === 0 && index > 0) {
      const previous = sectionLines(section)[index - 1]
      if (lineKind(previous) === 'directive') return
      event.preventDefault()
      focusNext.current = { id: lineId(section.id, index - 1), pos: lyricOf(previous).length }
      onCursor({ sectionId: section.id, line: index - 1 })
      onChange(withLines(sections, section.id, (lines) => [...lines.slice(0, index - 1), previous + raw, ...lines.slice(index + 1)]))
      return
    }
    const up = event.key === 'ArrowUp' && el.selectionStart === 0
    const down = event.key === 'ArrowDown' && el.selectionEnd === el.value.length
    if (!up && !down) return
    const fields = Array.from(root.current?.querySelectorAll('textarea') ?? [])
    const target = fields[fields.indexOf(el) + (up ? -1 : 1)]
    if (!target) return
    event.preventDefault()
    target.focus()
  }

  return (
    <div ref={root} className="ws-lines" data-testid="write-sheet">
      {sections.map((section, sectionIndex) => {
        const meter = sisterMeter(sections, sectionIndex)
        const placed = ideas.filter((i) => i.sectionId === section.id && (i.type === 'continue' || i.type === 'change'))
          .map((idea) => ({ idea, at: anchorLine(sections, idea) }))
        const lines = sectionLines(section)
        // Posicion de cada linea entre los versos cantados: contra ella se compara la medida.
        const verseAt = lines.map((_, i) => lines.slice(0, i).filter((l) => lineKind(l) === 'lyric').length)
        return (
          <section key={section.id} className="ws-section" aria-label={section.label} data-testid="write-section">
            <h3>
              {section.label} <span>{section.bars} {section.bars === 1 ? 'compás' : 'compases'}</span>
            </h3>
            {lines.map((raw, index) => {
              const kind = lineKind(raw)
              const here = placed.filter((p) => p.at === index || (p.at === null && index === lines.length - 1))
              const chords = chordsOf(raw)
              if (kind === 'directive') return <p key={index} className="ws-directive">{raw.replace(/^\s*\{(?:c|ci|comment)\s*:\s*|\}\s*$/g, '')}</p>
              const text = lyricOf(raw)
              const active = cursor?.sectionId === section.id && cursor.line === index
              const note = syllableNote(text, meter[verseAt[index]])
              return (
                <React.Fragment key={index}>
                  <div className={`ws-line${active ? ' is-active' : ''}`}>
                    {chords.length > 0 && <Chords chords={chords} text={text} />}
                    <textarea
                      id={lineId(section.id, index)}
                      rows={1}
                      value={text}
                      readOnly={readOnly}
                      aria-label={`${section.label}, verso ${verseAt[index] + 1}`}
                      placeholder={section.chordpro === '' ? 'Sin letra. Escribe aquí.' : active ? 'Escribe el verso' : ''}
                      onChange={(e) => type(section, index, raw, e.currentTarget)}
                      onKeyDown={(e) => onKeyDown(e, section, index, raw)}
                      onFocus={() => onCursor({ sectionId: section.id, line: index })}
                      autoCapitalize="none"
                      spellCheck
                    />
                    {note.text && (
                      <span className={`ws-count${note.off ? ' is-off' : ''}`} title={note.off ? 'Comparado con la primera sección del mismo tipo' : 'Sílabas al cantar'}>
                        {note.text}
                        {!note.off && <span className="ws-visually-hidden"> sílabas</span>}
                      </span>
                    )}
                  </div>
                  {here.map(({ idea }) => <InlineIdea key={idea.id} idea={idea} onAccept={() => onAccept(idea)} onReject={() => onReject(idea)} />)}
                </React.Fragment>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}
