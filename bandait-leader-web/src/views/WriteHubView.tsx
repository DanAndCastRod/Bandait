import React, { useState } from 'react'
import { Lightbulb, Mic, Pencil, Plus, Undo2 } from 'lucide-react'
import { useHub } from '../context/hubContextCore'
import type { SectionKind, Song } from '../types/hub'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { useStemCloudTarget } from '../hooks/useStemCloudTarget'
import { uuidv4 } from '../services/uuid'
import { SECTION_KINDS, SECTION_KIND_LABELS } from '../services/workspaceSchema'
import {
  applyIdea,
  applyLyric,
  lyricLines,
  lyricOf,
  placeVerse,
  sectionLines,
  sisterMeter,
  withLines,
  type Cursor,
  type PlacedIdea,
} from '../services/writing/lyrics'
import { HubModal } from '../components/HubModal'
import { SongEditorModal } from '../components/SongEditorModal'
import { LyricSheet } from '../components/writing/LyricSheet'
import { WriterPanel, Working, type PanelTab } from '../components/writing/WriterPanel'
import { useCoach } from '../components/writing/useCoach'
import { useSongDraft } from '../components/writing/useSongDraft'
import type { SongDraft } from '../services/writing/draft'
import '../styles/writing.css'

interface Props {
  onCompose: () => void
  onRecord: () => void
}

/** Modo ESCRIBIR: la letra de la cancion activa. Sin cancion, se elige una o se empieza de cero. */
export const WriteHubView: React.FC<Props> = (props) => {
  const { activeSong, songs, setActiveSongId, createSong, activeBand, sharing } = useHub()
  if (activeSong) return <SongWriter key={activeSong.id} song={activeSong} {...props} />
  const start = () => {
    createSong({
      title: 'Canción sin título', artist: activeBand?.name ?? '', bpm: 120, beatsPerBar: 4, beatUnit: 4, key: '', stage: 'idea',
      sections: [{ id: uuidv4(), kind: 'verse', label: 'Estrofa 1', bars: 8, chordpro: '' }],
    })
  }
  return (
    <div className="ws-pick" data-testid="write-pick">
      <h2>¿Qué escribimos?</h2>
      {sharing.activeCanEdit && (
        <div className="ws-row">
          <button type="button" className="ws-btn ws-main" onClick={start} data-testid="write-new"><Plus size={16} /> Canción nueva</button>
          <button type="button" className="ws-btn" onClick={props.onRecord}><Mic size={16} /> Grabar una idea</button>
        </div>
      )}
      {songs.length > 0 && (
        <ul className="ws-songs">
          {songs.map((s) => {
            const verses = s.sections.reduce((n, x) => n + lyricLines(x).filter((l) => l.text).length, 0)
            return (
              <li key={s.id}>
                <button type="button" onClick={() => setActiveSongId(s.id)}>
                  <strong>{s.title}</strong>
                  <span>{verses === 0 ? 'Sin letra' : verses === 1 ? '1 verso' : `${verses} versos`}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

const SongWriter: React.FC<Props & { song: Song }> = ({ song, onCompose, onRecord }) => {
  const { songs, activeBand, activeBandRole, sharing, saveSong, updateBandWriting } = useHub()
  const { target, bandKey } = useStemCloudTarget()
  const readOnly = !sharing.activeCanEdit
  const personal = bandKey === 'me'
  const canAsk = personal || activeBandRole === 'Owner' || activeBandRole === 'MusicDirector'
  const { draft, edit, dirty, conflict, resolve, flush } = useSongDraft(song)
  const coach = useCoach({ song, draft, library: songs, essence: activeBand?.writing, target, canAsk })
  const [cursor, setCursor] = useState<Cursor | null>(null)
  const [tab, setTab] = useState<PanelTab>('ideas')
  const [sheetOpen, setSheetOpen] = useState(false)
  const [structure, setStructure] = useState(false)
  const [undo, setUndo] = useState<{ draft: SongDraft; text: string } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const wide = useMediaQuery('(min-width: 1100px)', true)

  const write = (change: (d: SongDraft) => SongDraft) => {
    coach.touched()
    setUndo(null)
    setNotice(null)
    edit(change)
  }
  /** Cambio que llega de una propuesta: siempre se puede deshacer. */
  const adopt = (next: Partial<SongDraft>, text: string) => {
    const before = draft
    write((d) => ({ ...d, ...next }))
    setUndo({ draft: before, text })
  }

  const section = cursor ? draft.sections.find((s) => s.id === cursor.sectionId) : undefined
  const line = section && cursor ? sectionLines(section)[cursor.line] : undefined
  const here = line === undefined ? null : cursor
  const cursorText = line === undefined ? '' : lyricOf(line).trim()
  const verse = section && cursor ? lyricLines(section).findIndex((l) => l.index === cursor.line) : -1
  const expected = section ? sisterMeter(draft.sections, draft.sections.indexOf(section))[Math.max(0, verse)] || undefined : undefined

  const accept = (idea: PlacedIdea) => {
    if (idea.type === 'question') {
      adopt({ intent: [draft.intent.trim(), idea.text].filter(Boolean).join('\n').slice(0, 1000) }, 'Pregunta anotada en la intención')
    } else {
      const sections = applyIdea(draft.sections, idea)
      if (!sections) {
        setNotice('Ese verso ya cambió, así que la idea no se aplicó.')
        coach.settle(idea, false)
        return
      }
      adopt({ sections }, 'Verso puesto en la hoja')
    }
    coach.settle(idea, true)
  }

  const useOption = (text: string) => {
    const o = coach.options
    if (!o) return
    const current = draft.sections.find((s) => s.id === o.cursor.sectionId)
    const raw = current ? sectionLines(current)[o.cursor.line] : undefined
    if (raw === undefined || lyricOf(raw).trim() !== o.anchor) {
      setNotice('Ese verso ya cambió, así que la opción no se aplicó.')
      coach.closeOptions()
      return
    }
    const sections = o.mode === 'continue'
      ? placeVerse(draft.sections, o.cursor.sectionId, o.cursor.line, text)
      : withLines(draft.sections, o.cursor.sectionId, (lines) => lines.map((l, i) => (i === o.cursor.line ? applyLyric(l, text) : l)))
    adopt({ sections }, 'Verso puesto en la hoja')
    coach.settleOptions(text)
    setSheetOpen(false)
  }

  const addSection = (kind: SectionKind) => {
    const count = draft.sections.filter((s) => s.kind === kind).length
    const label = count === 0 && kind !== 'verse' ? SECTION_KIND_LABELS[kind] : `${SECTION_KIND_LABELS[kind]} ${count + 1}`
    const id = uuidv4()
    write((d) => ({ ...d, sections: [...d.sections, { id, kind, label, bars: 8, chordpro: '' }] }))
    setCursor({ sectionId: id, line: 0 })
  }

  const panel = (
    <WriterPanel
      tab={tab}
      onTab={setTab}
      coach={coach}
      draft={draft}
      edit={write}
      readOnly={readOnly}
      cloud={target !== null}
      canAsk={canAsk && !readOnly}
      isOwner={personal || activeBandRole === 'Owner'}
      personal={personal}
      cursor={here}
      cursorText={cursorText}
      expected={expected}
      songId={song.id}
      library={songs}
      essence={activeBand?.writing}
      onEssence={(next) => {
        if (!readOnly) updateBandWriting(next)
      }}
      onAccept={accept}
      onUseOption={useOption}
      onPlaceLoose={(i) => {
        if (!here) return
        adopt(
          { sections: placeVerse(draft.sections, here.sectionId, here.line, draft.looseLines[i]), looseLines: draft.looseLines.filter((_, k) => k !== i) },
          'Verso puesto en la hoja',
        )
        setSheetOpen(false)
      }}
      onCompose={onCompose}
    />
  )
  const job = coach.jobs.lines ?? coach.jobs.read

  return (
    <div className="ws" data-testid="write-view" data-song-id={song.id}>
      <div className="ws-sheet">
        <div className="ws-row ws-top">
          <span className="ws-note ws-grow" role="status" data-testid="write-saved">
            {readOnly ? 'Solo lectura' : conflict ? 'Sin guardar' : dirty ? 'Guardando' : 'Guardado'}
          </span>
          {!readOnly && (
            <button type="button" className="ws-btn ws-quiet" onClick={() => { flush(); setStructure(true) }} data-testid="write-structure">
              <Pencil size={14} /> Acordes y estructura
            </button>
          )}
          {!wide && (
            <button type="button" className="ws-btn" onClick={() => setSheetOpen(true)} data-testid="write-open-panel">
              <Lightbulb size={14} /> Ideas{coach.ideas.length > 0 && <i className="ws-dot" aria-label="Hay ideas nuevas" />}
            </button>
          )}
        </div>
        {conflict && (
          <div className="ws-banner" role="alert">
            <p>Alguien más cambió esta canción mientras escribías. No se guarda nada hasta que elijas.</p>
            <div className="ws-row">
              <button type="button" className="ws-btn ws-main" onClick={() => resolve('mine')}>Dejar mi letra</button>
              <button type="button" className="ws-btn" onClick={() => resolve('theirs')}>Usar la otra</button>
            </div>
          </div>
        )}
        {draft.sections.length === 0 && <p className="ws-note">La canción aún no tiene secciones. Agrega la primera para escribir.</p>}
        <LyricSheet
          sections={draft.sections}
          onChange={(sections) => write((d) => ({ ...d, sections }))}
          cursor={here}
          onCursor={setCursor}
          readOnly={readOnly}
          ideas={coach.ideas}
          onAccept={accept}
          onReject={(idea) => coach.settle(idea, false)}
        />
        {!readOnly && (
          <div className="ws-row ws-end">
            <select className="ws-add" value="" aria-label="Agregar una sección" onChange={(e) => addSection(e.target.value as SectionKind)} data-testid="write-add-section">
              <option value="" disabled>Agregar sección</option>
              {SECTION_KINDS.map((k) => <option key={k} value={k}>{SECTION_KIND_LABELS[k]}</option>)}
            </select>
            <button type="button" className="ws-btn ws-quiet" onClick={onRecord}><Mic size={14} /> Grabar esta idea</button>
          </div>
        )}
      </div>

      {wide ? <aside className="ws-aside" aria-label="Ayudas para escribir">{panel}</aside> : sheetOpen && (
        <HubModal title="Ayudas para escribir" onClose={() => setSheetOpen(false)} testId="write-panel-modal">{panel}</HubModal>
      )}
      {!wide && !sheetOpen && job && <div className="ws-float"><Working job={job} /></div>}
      {(undo || notice) && (
        <div className="ws-toast" role="status">
          <span>{undo?.text ?? notice}</span>
          {undo && (
            <button type="button" className="ws-btn ws-quiet" onClick={() => { const back = undo.draft; write(() => back) }} data-testid="write-undo">
              <Undo2 size={14} /> Deshacer
            </button>
          )}
          {!undo && <button type="button" className="ws-btn ws-quiet" onClick={() => setNotice(null)}>Entendido</button>}
        </div>
      )}
      {structure && (
        <SongEditorModal
          initial={song}
          defaultArtist={activeBand?.name ?? ''}
          onCancel={() => setStructure(false)}
          onSave={(next) => {
            saveSong(next)
            setStructure(false)
          }}
        />
      )}
    </div>
  )
}
