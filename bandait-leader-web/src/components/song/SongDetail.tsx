import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, GitBranch, Guitar, ListMusic, ListPlus, Music, Pencil, Piano, Play, SlidersVertical, AlertTriangle } from 'lucide-react'
import { useHub } from '../../context/hubContextCore'
import type { Song } from '../../types/hub'
import { formatDuration, playlistItemFromSong, songDurationSec, totalBars } from '../../services/workspaceSchema'
import { positionsLabel, setlistAppearances, songChordNames } from '../../services/songLinks'
import { guitarShape, parseChordDefines } from '../../services/chordShapes'
import { studioEnabled } from '../../services/studio/flag'
import { requestStudioSession } from '../../services/studio/openRequest'
import { useStemLibrary } from '../../hooks/useStemLibrary'
import { ChordProPreview } from '../ChordProPreview'
import { EntityHistoryModal } from '../EntityHistoryModal'
import { SongEditorModal } from '../SongEditorModal'
import { SongAnalysisPanel, type AcceptedDraft } from '../SongAnalysisPanel'
import { HubModal } from '../HubModal'
import { GuitarDiagram, KeyboardDiagram } from '../studio/ChordDiagram'
import { SongStemsSection } from './SongStemsSection'
import { SongReferenceSection } from './SongReferenceSection'
import { useSongStudioSessions } from './useSongStudioSessions'
import '../../styles/audio.css'
import '../../styles/song-detail.css'

export type SongDetailTarget = 'rehearsal' | 'studio' | 'setlists'

interface Props {
  song: Song
  /** Texto del boton de volver ("Volver a la librería" o "Volver a los stems"). */
  backLabel: string
  onBack: () => void
  /** Abre otra vista con esta cancion (Ensayo la toma como pedido explicito). */
  onNavigate: (target: SongDetailTarget, songId: string) => void
  /** Llegar directo a la seccion Stems (y abrir el importador). */
  focusStems?: boolean
}

const STUDIO_ENABLED = studioEnabled()
const INSTRUMENT_KEY = 'bandait_song_detail_instrument'

function readInstrument(): 'guitar' | 'keys' {
  try {
    return localStorage.getItem(INSTRUMENT_KEY) === 'keys' ? 'keys' : 'guitar'
  } catch {
    return 'guitar'
  }
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' })
}

/**
 * Ficha de la cancion (Canciones y Stems): todo lo de una cancion en una pagina. Datos, estructura
 * con letra y acordes, diagramas de los acordes usados, stems (este equipo y nube, importar,
 * separar, borrar), analisis con IA, sesiones del Estudio y setlists donde aparece. Desde aqui se
 * edita, se ensaya, se abre el Estudio o se agrega a un setlist.
 */
export const SongDetail: React.FC<Props> = ({ song, backLabel, onBack, onNavigate, focusStems = false }) => {
  const { activeBand, songs, playlists, saveSong, setActiveSongId, setActivePlaylist, addSongToPlaylistById } = useHub()
  const lib = useStemLibrary()
  const [editing, setEditing] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [addingToSetlist, setAddingToSetlist] = useState(false)
  const [instrument, setInstrument] = useState<'guitar' | 'keys'>(readInstrument)
  const stemsRef = useRef<HTMLDivElement | null>(null)
  const backRef = useRef<HTMLButtonElement | null>(null)

  // Al abrir: el foco va al boton de volver (o a los stems si se pidio ir alli).
  useEffect(() => {
    if (focusStems && stemsRef.current) {
      const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
      stemsRef.current.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
    } else if (backRef.current) {
      // La libreria pudo quedar desplazada: la ficha empieza a la vista.
      backRef.current.scrollIntoView({ block: 'nearest' })
      backRef.current.focus({ preventScroll: true })
    }
  }, [focusStems, song.id])

  const bars = totalBars(song.sections)
  const dur = songDurationSec(song)
  const appearances = useMemo(() => setlistAppearances(song.id, playlists), [song.id, playlists])
  const chordNames = useMemo(() => songChordNames(song.sections), [song.sections])
  const defines = useMemo(() => parseChordDefines(song.sections.map((s) => s.chordpro ?? '').join('\n')), [song.sections])
  const bandSongIds = useMemo(() => songs.map((s) => s.id), [songs])
  const studio = useSongStudioSessions(song.id, lib.bandKey, lib.target, bandSongIds, STUDIO_ENABLED)

  const pickInstrument = (next: 'guitar' | 'keys') => {
    setInstrument(next)
    try {
      localStorage.setItem(INSTRUMENT_KEY, next)
    } catch {
      // Sin almacenamiento: solo dura mientras la ficha este abierta.
    }
  }

  const go = (target: SongDetailTarget) => {
    setActiveSongId(song.id)
    onNavigate(target, song.id)
  }

  /** Abre esa sesion en el Estudio: deja el pedido (lo toma la lista del Estudio) y navega. */
  const openSession = (sessionId: string) => {
    requestStudioSession(sessionId, activeBand?.id ?? null)
    go('studio')
  }

  const applyAnalysis = (accepted: AcceptedDraft) => {
    saveSong({
      ...song,
      sections: accepted.sections,
      ...(accepted.bpm !== undefined ? { bpm: accepted.bpm } : {}),
      ...(accepted.key !== undefined ? { key: accepted.key } : {}),
    })
  }

  const facts: Array<{ label: string; value: string; testId?: string }> = [
    { label: 'BPM', value: String(song.bpm) },
    { label: 'Compás', value: `${song.beatsPerBar}/${song.beatUnit}` },
    { label: 'Tono', value: song.key || 'Sin tono' },
    ...(song.camelot ? [{ label: 'Camelot', value: song.camelot }] : []),
    { label: 'Duración', value: dur !== null ? formatDuration(dur) : 'Sin calcular' },
    { label: 'Secciones', value: String(song.sections.length), testId: 'song-detail-section-count' },
    { label: 'Compases', value: String(bars) },
  ]

  return (
    <div className="sd" data-testid="song-detail" data-song-id={song.id}>
      <button ref={backRef} type="button" className="ga-pill sd-back" data-tone="ghost" onClick={onBack} data-testid="song-detail-back">
        <ArrowLeft size={14} /> {backLabel}
      </button>

      <header className="sd-hero">
        <div className="sd-hero-text">
          <span className="sd-eyebrow">Ficha de la canción</span>
          <h2 className="sd-title" data-testid="song-detail-title">
            {song.title}
          </h2>
          <span className="sd-artist">{song.artist || 'Sin artista'}</span>
        </div>
        <dl className="sd-facts" data-testid="song-detail-facts">
          {facts.map((f) => (
            <div key={f.label} className="sd-fact">
              <dt>{f.label}</dt>
              <dd data-testid={f.testId}>{f.value}</dd>
            </div>
          ))}
        </dl>
        <div className="sd-actions" role="group" aria-label="Acciones de la canción">
          <button type="button" className="ga-pill sd-primary" data-tone="accent" onClick={() => go('rehearsal')} data-testid="song-detail-rehearse">
            <Play size={14} /> ENSAYAR
          </button>
          <button type="button" className="ga-pill" onClick={() => setEditing(true)} data-testid="song-detail-edit">
            <Pencil size={14} /> EDITAR
          </button>
          {STUDIO_ENABLED && (
            <button type="button" className="ga-pill" onClick={() => go('studio')} data-testid="song-detail-studio">
              <SlidersVertical size={14} /> ABRIR EN EL ESTUDIO
            </button>
          )}
          <button type="button" className="ga-pill" onClick={() => setAddingToSetlist(true)} data-testid="song-detail-add-setlist">
            <ListPlus size={14} /> AGREGAR A UN SETLIST
          </button>
          <button type="button" className="ga-pill" onClick={() => setShowHistory(true)} data-testid="song-detail-versions">
            <GitBranch size={14} /> VERSIONES
          </button>
        </div>
      </header>

      <div className="sd-grid">
        <div className="sd-col">
          <section className="sd-card" aria-labelledby="sd-structure-title" data-testid="song-detail-structure">
            <div className="sd-card-head">
              <h3 id="sd-structure-title" className="sd-card-title">
                <Music size={16} aria-hidden="true" /> Estructura
              </h3>
              <span className="sd-card-meta">
                {song.sections.length} {song.sections.length === 1 ? 'sección' : 'secciones'} · {bars} compases
              </span>
            </div>
            {song.sections.length === 0 ? (
              <div className="sd-empty">
                <AlertTriangle size={14} aria-hidden="true" /> Sin secciones: el líder no conoce su final. Pulsa EDITAR para pegar el ChordPro o
                usa el análisis con IA.
              </div>
            ) : (
              <ol className="sd-sections">
                {song.sections.map((section) => (
                  <li key={section.id} className="sd-section" data-testid="song-detail-section">
                    <div className="sd-section-head">
                      <span className="sd-section-label">{section.label}</span>
                      <span className="sd-section-bars">
                        {section.bars} {section.bars === 1 ? 'compás' : 'compases'}
                      </span>
                    </div>
                    <ChordProPreview chordpro={section.chordpro} emptyText="Sin letra ni acordes." testId="song-detail-chordpro" />
                  </li>
                ))}
              </ol>
            )}
          </section>

          <div ref={stemsRef} className="sd-anchor">
            <SongStemsSection key={song.id} song={song} lib={lib} onRehearse={() => go('rehearsal')} startImporting={focusStems} />
          </div>

          <section className="sd-analysis" aria-label="Análisis con IA">
            <SongAnalysisPanel
              key={`${song.id}:${lib.records?.get(song.id)?.updatedAt ?? 'none'}`}
              song={song}
              beatsPerBar={song.beatsPerBar}
              onAccept={applyAnalysis}
              context="detail"
            />
          </section>
        </div>

        <aside className="sd-col sd-side">
          <SongReferenceSection
            song={song}
            onSave={(ref) => {
              const { youtubeRef: _old, ...rest } = song
              void _old
              saveSong(ref ? { ...rest, youtubeRef: ref } : rest)
            }}
          />

          <section className="sd-card" aria-labelledby="sd-chords-title" data-testid="song-detail-chords">
            <div className="sd-card-head">
              <h3 id="sd-chords-title" className="sd-card-title">
                <Guitar size={16} aria-hidden="true" /> Acordes
              </h3>
              {chordNames.length > 0 && (
                <div className="sd-toggle" role="group" aria-label="Instrumento de los diagramas">
                  <button type="button" aria-pressed={instrument === 'guitar'} onClick={() => pickInstrument('guitar')}>
                    <Guitar size={13} /> GUITARRA
                  </button>
                  <button type="button" aria-pressed={instrument === 'keys'} onClick={() => pickInstrument('keys')}>
                    <Piano size={13} /> TECLADO
                  </button>
                </div>
              )}
            </div>
            {chordNames.length === 0 ? (
              <div className="sd-empty">La letra no tiene acordes en ChordPro ([Am], [G/B]...).</div>
            ) : (
              <ul className="sd-chords" aria-label="Acordes de la canción">
                {chordNames.map((name) => (
                  <li key={name} className="sd-chord" data-testid="song-detail-chord">
                    <span className="sd-chord-name">{name}</span>
                    {instrument === 'guitar' ? <GuitarDiagram name={name} shape={guitarShape(name, defines)} size={96} /> : <KeyboardDiagram name={name} size={128} />}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {STUDIO_ENABLED && (
            <section className="sd-card" aria-labelledby="sd-sessions-title" data-testid="song-detail-sessions">
              <div className="sd-card-head">
                <h3 id="sd-sessions-title" className="sd-card-title">
                  <SlidersVertical size={16} aria-hidden="true" /> Sesiones del Estudio
                </h3>
              </div>
              {studio.sessions === null ? (
                <div className="sd-note">Buscando sesiones...</div>
              ) : studio.sessions.length === 0 ? (
                <div className="sd-note">Ninguna sesión del Estudio usa esta canción.</div>
              ) : (
                <ul className="sd-list">
                  {studio.sessions.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        className="sd-list-row sd-list-button"
                        onClick={() => openSession(s.id)}
                        aria-label={`Abrir la sesión ${s.title} en el Estudio`}
                        data-testid="song-detail-session"
                      >
                        <span className="sd-list-main">{s.title}</span>
                        <span className="sd-list-sub">
                          {formatDate(s.updatedAt)}
                          {' · '}
                          {s.local && s.cloud ? 'este equipo y nube' : s.cloud ? 'nube' : 'este equipo'}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {studio.cloudError && <div className="sd-note sd-warn">{studio.cloudError}</div>}
              {studio.error && <div className="sd-note sd-warn">{studio.error}</div>}
              <p className="sd-note">Toca una sesión para abrirla en el Estudio. NUEVA SESIÓN abre el Estudio con esta canción elegida.</p>
              <div className="sd-actions">
                <button type="button" className="ga-pill" onClick={() => go('studio')} data-testid="song-detail-sessions-open">
                  <SlidersVertical size={14} /> NUEVA SESIÓN
                </button>
              </div>
            </section>
          )}

          <section className="sd-card" aria-labelledby="sd-setlists-title" data-testid="song-detail-setlists">
            <div className="sd-card-head">
              <h3 id="sd-setlists-title" className="sd-card-title">
                <ListMusic size={16} aria-hidden="true" /> Setlists
              </h3>
            </div>
            {appearances.length === 0 ? (
              <div className="sd-note">No está en ningún setlist.</div>
            ) : (
              <ul className="sd-list">
                {appearances.map((a) => {
                  const pl = playlists.find((p) => p.id === a.playlistId)
                  return (
                    <li key={a.playlistId}>
                      <button
                        type="button"
                        className="sd-list-row sd-list-button"
                        data-testid="song-detail-setlist"
                        onClick={() => {
                          if (pl) setActivePlaylist(pl)
                          go('setlists')
                        }}
                      >
                        <span className="sd-list-main">{a.name}</span>
                        <span className="sd-list-sub">{positionsLabel(a)}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
            <div className="sd-actions">
              <button type="button" className="ga-pill" onClick={() => setAddingToSetlist(true)}>
                <ListPlus size={14} /> AGREGAR A UN SETLIST
              </button>
              <button type="button" className="ga-pill" data-tone="ghost" onClick={() => go('setlists')} data-testid="song-detail-go-setlists">
                IR A SETLISTS
              </button>
            </div>
          </section>
        </aside>
      </div>

      {editing && (
        <SongEditorModal
          initial={song}
          defaultArtist={activeBand?.name ?? ''}
          onCancel={() => setEditing(false)}
          onSave={(next) => {
            saveSong(next)
            setEditing(false)
          }}
        />
      )}

      {showHistory && <EntityHistoryModal target={{ kind: 'song', entity: song }} onClose={() => setShowHistory(false)} />}

      {addingToSetlist && (
        <AddToSetlistModal
          song={song}
          onAdd={(playlistId) => addSongToPlaylistById(playlistId, playlistItemFromSong(song))}
          onGoToSetlists={() => {
            setAddingToSetlist(false)
            go('setlists')
          }}
          onClose={() => setAddingToSetlist(false)}
        />
      )}
    </div>
  )
}

const AddToSetlistModal: React.FC<{
  song: Song
  onAdd: (playlistId: string) => void
  onGoToSetlists: () => void
  onClose: () => void
}> = ({ song, onAdd, onGoToSetlists, onClose }) => {
  const { playlists } = useHub()
  const [added, setAdded] = useState<string | null>(null)
  const appearances = useMemo(() => new Map(setlistAppearances(song.id, playlists).map((a) => [a.playlistId, a])), [song.id, playlists])
  const sorted = useMemo(() => [...playlists].sort((a, b) => a.name.localeCompare(b.name, 'es')), [playlists])

  return (
    <HubModal title="AGREGAR A UN SETLIST" onClose={onClose} maxWidth="480px" testId="song-add-setlist">
      <div className="sd-modal">
        <p className="sd-note">
          <strong>{song.title}</strong> se agrega al final del setlist que elijas. Una canción puede repetirse.
        </p>
        {sorted.length === 0 ? (
          <div className="sd-note">La banda aún no tiene setlists.</div>
        ) : (
          <ul className="sd-list">
            {sorted.map((pl) => {
              const already = appearances.get(pl.id)
              return (
                <li key={pl.id}>
                  <button
                    type="button"
                    className="sd-list-row sd-list-button"
                    data-testid="song-add-setlist-option"
                    onClick={() => {
                      onAdd(pl.id)
                      setAdded(pl.name)
                    }}
                  >
                    <span className="sd-list-main">{pl.name}</span>
                    <span className="sd-list-sub">
                      {pl.songs.length} {pl.songs.length === 1 ? 'canción' : 'canciones'}
                      {already ? ` · ya está (${positionsLabel(already)})` : ''}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        {added && (
          <div role="status" className="sd-note sd-ok" data-testid="song-add-setlist-done">
            <Check size={14} aria-hidden="true" /> Agregada a {added}.
          </div>
        )}
        <div className="sd-actions sd-actions-end">
          <button type="button" className="ga-pill" data-tone="ghost" onClick={onGoToSetlists}>
            <ListMusic size={14} /> IR A SETLISTS
          </button>
          <button type="button" className="ga-pill" data-tone="accent" onClick={onClose}>
            LISTO
          </button>
        </div>
      </div>
    </HubModal>
  )
}
