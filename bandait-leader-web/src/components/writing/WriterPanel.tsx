import React, { useEffect, useState } from 'react'
import type { BandWriting, Song, SongPurpose } from '../../types/hub'
import { MAX_REFERENCES, PURPOSE_LABELS, songLyrics, type CoachLevel, type Cursor, type IdeaType, type PlacedIdea } from '../../services/writing/lyrics'
import type { SongDraft } from '../../services/writing/draft'
import type { Coach, CoachJob } from './useCoach'

const SLOW_MS = 15_000
const IDEA_LABEL: Record<IdeaType, string> = { continue: 'Para seguir', change: 'Para cambiar', structure: 'Estructura', question: 'Una pregunta' }

/** Lo que esta en curso: que hace, cuanto lleva y como cancelarlo. */
export const Working: React.FC<{ job: CoachJob; onCancel?: () => void; lines?: number }> = ({ job, onCancel, lines = 0 }) => {
  const [now, setNow] = useState(job.startedAt)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [job.startedAt])
  const elapsed = Math.max(0, now - job.startedAt)
  return (
    <div className="ws-working" data-testid="write-working" aria-busy="true">
      <div className="ws-row">
        <i className="ws-spin" aria-hidden="true" />
        <span role="status" className="ws-grow">{elapsed > SLOW_MS ? `${job.label}. Está tardando más de lo normal` : job.label}</span>
        <span className="ws-secs" aria-hidden="true">{Math.floor(elapsed / 1000)} s</span>
        {onCancel && <button type="button" className="ws-btn ws-quiet" onClick={onCancel}>Cancelar</button>}
      </div>
      {Array.from({ length: lines }, (_, i) => <i key={i} className="ws-bone" style={{ width: `${88 - (i % 3) * 17}%` }} aria-hidden="true" />)}
    </div>
  )
}

export type PanelTab = 'ideas' | 'loose' | 'essence'

interface Props {
  tab: PanelTab
  onTab: (tab: PanelTab) => void
  coach: Coach
  draft: SongDraft
  edit: (change: (d: SongDraft) => SongDraft) => void
  readOnly: boolean
  /** null: sin nube; el modo funciona igual, sin coescritora. */
  cloud: boolean
  canAsk: boolean
  isOwner: boolean
  personal: boolean
  cursor: Cursor | null
  cursorText: string
  expected: number | undefined
  songId: string
  library: readonly Song[]
  essence: BandWriting | undefined
  onEssence: (essence: BandWriting) => void
  onAccept: (idea: PlacedIdea) => void
  onUseOption: (text: string) => void
  onPlaceLoose: (index: number) => void
  onCompose: () => void
}

const Ideas: React.FC<Props> = (p) => {
  const { coach } = p
  if (!p.cloud) return <p className="ws-note">Para recibir ideas, entra al Hub con tu cuenta de nube. Todo lo demás funciona sin ella.</p>
  if (coach.allowed === null) return <Working job={{ label: 'Consultando el permiso de la banda', startedAt: 0 }} lines={2} />
  if (!coach.allowed) {
    return (
      <div className="ws-stack">
        <h4>La coescritora está apagada</h4>
        <p className="ws-note">
          Para proponer versos necesita leer esta canción y las que elijas como referencia. Se envían a Gemini, de Google, y Bandait no guarda la letra enviada.
        </p>
        {p.isOwner ? (
          <button type="button" className="ws-btn ws-main" onClick={() => void coach.changePermission(true)} data-testid="write-allow">
            {p.personal ? 'Permitir en mis bandas personales' : 'Permitir para la banda'}
          </button>
        ) : (
          <p className="ws-note">Pídele a quien administra la banda que la active.</p>
        )}
        {coach.permissionError && <p className="ws-error" role="alert">{coach.permissionError}</p>}
      </div>
    )
  }
  if (!p.canAsk) return <p className="ws-note">Solo el Owner o el Director musical pueden pedir ideas. Puedes escribir y guardar versos sueltos.</p>

  const { read, lines } = coach.jobs
  const n = p.expected
  return (
    <div className="ws-stack">
      {p.cursor && !p.readOnly && (
        <div className="ws-stack" role="group" aria-label="Sobre el verso elegido">
          <p className="ws-quote">{p.cursorText || 'Verso vacío'}</p>
          <div className="ws-row">
            <button type="button" className="ws-btn" disabled={!p.cursorText || !!lines} onClick={() => void coach.run('rewrite', p.cursor)} data-testid="write-rewrite">De otra forma</button>
            <button type="button" className="ws-btn" disabled={!!lines} onClick={() => void coach.run('continue', p.cursor)} data-testid="write-continue">Seguir desde aquí</button>
            {n ? <button type="button" className="ws-btn" disabled={!!lines} onClick={() => void coach.run('fit', p.cursor, n)}>En {n} sílabas</button> : null}
          </div>
        </div>
      )}
      {lines && <Working job={lines} onCancel={() => coach.cancel('lines')} lines={3} />}
      {!lines && coach.options && (
        <ul className="ws-list" data-testid="write-options" aria-label="Opciones">
          {coach.options.list.map((o) => (
            <li key={o.text}>
              <p className="ws-verse">{o.text}</p>
              {o.why && <p className="ws-note">{o.why}</p>}
              <button type="button" className="ws-btn ws-main" onClick={() => p.onUseOption(o.text)}>Usar</button>
            </li>
          ))}
          <li><button type="button" className="ws-btn ws-quiet" onClick={() => coach.settleOptions(null)}>Ninguna me sirve</button></li>
        </ul>
      )}
      {coach.error && <p className="ws-error" role="alert">{coach.error}</p>}

      {read ? (
        <Working job={read} onCancel={() => coach.cancel('read')} lines={3} />
      ) : (
        coach.reading && <p className="ws-reading" data-testid="write-reading">{coach.reading}</p>
      )}
      {!read && coach.ideas.length > 0 && (
        <ul className="ws-list" data-testid="write-ideas">
          {coach.ideas.map((idea) => (
            <li key={idea.id}>
              <span className="ws-kind">{IDEA_LABEL[idea.type]}</span>
              <p className="ws-verse">{idea.text}</p>
              {idea.why && <p className="ws-note">{idea.why}</p>}
              <div className="ws-row">
                {idea.type === 'structure' ? (
                  <button type="button" className="ws-btn" onClick={p.onCompose}>Probarla en Componer</button>
                ) : (
                  <button type="button" className="ws-btn ws-main" onClick={() => p.onAccept(idea)}>
                    {idea.type === 'question' ? 'Anotar en la intención' : idea.type === 'change' ? 'Cambiar el verso' : 'Usar'}
                  </button>
                )}
                <button type="button" className="ws-btn ws-quiet" onClick={() => coach.settle(idea, false)}>Descartar</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!read && (
        <div className="ws-row">
          <button type="button" className="ws-btn" disabled={!coach.hasLyrics} onClick={() => void coach.run('read', null)} data-testid="write-read">Leer la letra</button>
          <button type="button" className="ws-btn" disabled={!coach.hasLyrics} onClick={() => void coach.run('cliches', null)}>Buscar clichés</button>
        </div>
      )}
      <label className="ws-field">
        Ideas mientras escribo
        <select value={coach.level} onChange={(e) => coach.setLevel(e.target.value as CoachLevel)} data-testid="write-level">
          <option value="ask">Solo si las pido</option>
          <option value="one">Una a la vez</option>
          <option value="many">Varias</option>
        </select>
      </label>
    </div>
  )
}

const Loose: React.FC<Props> = ({ draft, edit, readOnly, cursor, onPlaceLoose }) => {
  const [text, setText] = useState('')
  const add = (event: React.FormEvent) => {
    event.preventDefault()
    const verse = text.trim().slice(0, 240)
    if (!verse) return
    edit((d) => ({ ...d, looseLines: [...d.looseLines, verse] }))
    setText('')
  }
  return (
    <div className="ws-stack">
      {!readOnly && (
        <form onSubmit={add} className="ws-row ws-nowrap">
          <input className="ws-input" value={text} onChange={(e) => setText(e.target.value)} maxLength={240} placeholder="Un verso sin lugar todavía" aria-label="Verso suelto" data-testid="write-loose-input" />
          <button type="submit" className="ws-btn" disabled={!text.trim()}>Guardar</button>
        </form>
      )}
      {draft.looseLines.length === 0 ? (
        <p className="ws-note">Guarda aquí lo que te guste y aún no sepas dónde va.</p>
      ) : (
        <ul className="ws-list" data-testid="write-loose">
          {draft.looseLines.map((line, i) => (
            <li key={`${i}:${line}`}>
              <p className="ws-verse">{line}</p>
              {!readOnly && (
                <div className="ws-row">
                  <button type="button" className="ws-btn" disabled={!cursor} title={cursor ? undefined : 'Elige primero un verso de la hoja'} onClick={() => onPlaceLoose(i)}>Poner tras el verso elegido</button>
                  <button type="button" className="ws-btn ws-quiet" onClick={() => edit((d) => ({ ...d, looseLines: d.looseLines.filter((_, k) => k !== i) }))}>Borrar</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const EMPTY: BandWriting = { style: '', avoid: '', references: [] }

const Essence: React.FC<Props> = (p) => {
  const { draft, edit, readOnly, coach } = p
  // Se guarda al salir del campo: cada tecla no debe sincronizar la banda entera.
  const [band, setBand] = useState<BandWriting>(p.essence ?? EMPTY)
  const candidates = p.library.filter((s) => s.id !== p.songId && songLyrics(s) !== '')
  const toggle = (id: string) => {
    const has = band.references.includes(id)
    const next = { ...band, references: has ? band.references.filter((r) => r !== id) : [...band.references, id].slice(-MAX_REFERENCES) }
    setBand(next)
    p.onEssence(next)
  }
  return (
    <div className="ws-stack">
      <h4>Esta canción</h4>
      <label className="ws-field">
        Qué quiere lograr
        <textarea className="ws-input" rows={3} maxLength={1000} readOnly={readOnly} value={draft.intent} onChange={(e) => edit((d) => ({ ...d, intent: e.target.value }))} data-testid="write-intent" />
      </label>
      <label className="ws-field">
        Para qué es
        <select disabled={readOnly} value={draft.purpose ?? ''} onChange={(e) => edit((d) => ({ ...d, purpose: (e.target.value || null) as SongPurpose | null }))}>
          <option value="">Sin definir</option>
          {Object.entries(PURPOSE_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <h4>La banda</h4>
      <label className="ws-field">
        Cómo escribimos
        <textarea className="ws-input" rows={3} maxLength={1000} readOnly={readOnly} value={band.style} onChange={(e) => setBand({ ...band, style: e.target.value })} onBlur={() => p.onEssence(band)} data-testid="write-style" />
      </label>
      <label className="ws-field">
        Qué evitamos
        <textarea className="ws-input" rows={2} maxLength={1000} readOnly={readOnly} value={band.avoid} onChange={(e) => setBand({ ...band, avoid: e.target.value })} onBlur={() => p.onEssence(band)} />
      </label>
      <fieldset className="ws-refs" disabled={readOnly}>
        <legend>Canciones de referencia (hasta {MAX_REFERENCES})</legend>
        {candidates.length === 0 && <p className="ws-note">Aún no hay otra canción con letra en la librería.</p>}
        {candidates.map((s) => (
          <label key={s.id}>
            <input type="checkbox" checked={band.references.includes(s.id)} onChange={() => toggle(s.id)} /> {s.title}
          </label>
        ))}
      </fieldset>
      {p.cloud && coach.allowed && p.isOwner && (
        <div className="ws-stack">
          <h4>Permiso</h4>
          <p className="ws-note">La coescritora puede leer las letras de {p.personal ? 'tus bandas personales' : 'la banda'}.</p>
          <button type="button" className="ws-btn" onClick={() => void coach.changePermission(false)} data-testid="write-deny">Quitar el permiso</button>
          {coach.permissionError && <p className="ws-error" role="alert">{coach.permissionError}</p>}
        </div>
      )}
    </div>
  )
}

const TABS: ReadonlyArray<{ id: PanelTab; label: string }> = [
  { id: 'ideas', label: 'Ideas' },
  { id: 'loose', label: 'Sueltos' },
  { id: 'essence', label: 'Esencia' },
]

export const WriterPanel: React.FC<Props> = (props) => (
  <div className="ws-panel" data-testid="write-panel">
    <div className="ws-tabs" role="group" aria-label="Ayudas para escribir">
      {TABS.map((t) => (
        <button key={t.id} type="button" aria-pressed={props.tab === t.id} onClick={() => props.onTab(t.id)} data-testid={`write-tab-${t.id}`}>
          {t.label}
          {t.id === 'loose' && props.draft.looseLines.length > 0 && <span className="ws-secs"> {props.draft.looseLines.length}</span>}
        </button>
      ))}
    </div>
    <div key={props.tab} className="ws-fade">
      {props.tab === 'ideas' ? <Ideas {...props} /> : props.tab === 'loose' ? <Loose {...props} /> : <Essence {...props} />}
    </div>
  </div>
)
