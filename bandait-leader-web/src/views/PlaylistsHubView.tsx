import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useHub } from '../context/hubContextCore'
import type { Song } from '../types/hub'
import { playlistItemFromSong } from '../services/workspaceSchema'
import { dropMarker, itemDuration, keyboardTarget, songCount, stageReadiness } from '../services/setlistOrder'
import { SetlistAddSongModal } from '../components/SetlistAddSongModal'
import { EntityHistoryModal } from '../components/EntityHistoryModal'
import { SetlistOptimizerModal } from '../components/SetlistOptimizerModal'
import { SongEditorModal } from '../components/SongEditorModal'
import { SetlistItemCard } from '../components/SetlistItemCard'
import { HubModal } from '../components/HubModal'
import { useSetlistDrag } from '../components/setlistDrag'
import { colors, inputStyle, labelStyle, mono, primaryButton, viewStyle } from '../components/hubStyles'
import { ListMusic, Plus, Trash2, Clock, Music, Radio, Lock, GitBranch, Sparkles, Copy } from 'lucide-react'
import '../styles/setlists.css'

type FocusTarget = 'handle' | 'up' | 'down'

/** Ancho (px) por debajo del cual la lista pasa a tarjetas; con dedo los controles piden mas. */
const CARDS_BELOW_PX = 860
const CARDS_BELOW_PX_COARSE = 1000

function prefersCoarse(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
}

export const PlaylistsHubView: React.FC = () => {
  const {
    activeBand,
    playlists,
    activePlaylist,
    songs,
    setActiveSongId,
    createPlaylist,
    setActivePlaylist,
    updatePlaylistSong,
    reorderSongs,
    addSongToPlaylist,
    removeSongFromPlaylist,
    createSong,
    saveSong,
    bands,
    sharing,
    syncStatus,
    copyPlaylistToBand,
    deletePlaylist,
  } = useHub()

  const [showAddSongModal, setShowAddSongModal] = useState(false)
  const [showOptimizer, setShowOptimizer] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [showCopy, setShowCopy] = useState(false)
  const [copyTarget, setCopyTarget] = useState('')
  const [copyResult, setCopyResult] = useState<{ ok: boolean; message: string } | null>(null)
  const copyTargets = bands.filter((b) => b.id !== activeBand?.id && sharing.editableBandIds.includes(b.id))
  const [deleteMessage, setDeleteMessage] = useState<{ ok: boolean; message: string } | null>(null)
  const [editingSong, setEditingSong] = useState<Song | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [announcement, setAnnouncement] = useState('')
  const handleDeletePlaylist = () => {
    if (!activePlaylist) return
    if (!window.confirm(`¿Borrar el setlist "${activePlaylist.name}"? Las canciones siguen en la librería.`)) return
    setDeleteMessage(deletePlaylist(activePlaylist.id))
  }
  const handleCopy = () => {
    if (!activePlaylist) return
    const target = copyTarget || copyTargets[0]?.id
    if (!target) return
    setCopyResult(copyPlaylistToBand(activePlaylist.id, target))
  }
  const [showNewPlaylistModal, setShowNewPlaylistModal] = useState(false)
  const [newPlaylistName, setNewPlaylistName] = useState('')

  const songsById = useMemo(() => new Map(songs.map((s) => [s.id, s])), [songs])
  const items = useMemo(() => activePlaylist?.songs ?? [], [activePlaylist])
  const canEdit = sharing.activeCanEdit
  const readiness = useMemo(() => stageReadiness(items, songsById), [items, songsById])

  const totalDurationSec = items.reduce((acc, item) => {
    const song = songsById.get(item.songId)
    let sec = itemDuration(item, song).sec
    if (item.transitionMode !== 'gapless' && item.bpm > 0) sec += (item.countInBars * (song?.beatsPerBar ?? 4) * 60) / item.bpm
    if (item.transitionMode === 'auto_count_in') sec += item.gapSec || 0
    return acc + sec
  }, 0)
  const totalRounded = Math.round(totalDurationSec)
  const hours = Math.floor(totalRounded / 3600)
  const minutes = Math.floor((totalRounded % 3600) / 60)
  const seconds = totalRounded % 60
  const formattedDuration = `${hours > 0 ? `${hours}h ` : ''}${minutes}m ${seconds}s`

  // ---------------------------------------------------------------- reordenar
  // Tras mover, React recoloca el nodo y el foco se pierde: se devuelve al mismo control del
  // item movido (o a su asa si ese control quedo deshabilitado en el extremo).
  const controls = useRef(new Map<string, HTMLButtonElement>())
  const pendingFocus = useRef<{ id: string; target: FocusTarget } | null>(null)

  const move = (from: number, to: number, focus: FocusTarget | null) => {
    if (!canEdit || to < 0 || to >= items.length || from === to) return
    const item = items[from]
    reorderSongs(from, to)
    if (focus) pendingFocus.current = { id: item.id, target: focus }
    setAnnouncement(`${item.title}: posición ${to + 1} de ${items.length}`)
  }

  useLayoutEffect(() => {
    const pending = pendingFocus.current
    if (!pending) return
    pendingFocus.current = null
    const el = controls.current.get(`${pending.id}:${pending.target}`)
    const target = el && !el.disabled ? el : controls.current.get(`${pending.id}:handle`)
    target?.focus()
  }, [items])

  const { drag, registerRow, handleProps } = useSetlistDrag(items.length, canEdit, (from, to) => move(from, to, null))
  const marker = drag ? dropMarker(drag.from, drag.target) : null

  // ---------------------------------------------------------------- tarjetas o filas
  const listRef = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState(() => {
    const coarse = prefersCoarse()
    const width = typeof window !== 'undefined' ? window.innerWidth : 1280
    return { cards: width < (coarse ? CARDS_BELOW_PX_COARSE : CARDS_BELOW_PX), coarse }
  })
  useEffect(() => {
    const el = listRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? el.clientWidth
      const coarse = prefersCoarse()
      const cards = width < (coarse ? CARDS_BELOW_PX_COARSE : CARDS_BELOW_PX)
      setLayout((prev) => (prev.cards === cards && prev.coarse === coarse ? prev : { cards, coarse }))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const toggleExpanded = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const handleCreateNewPlaylist = (e: React.FormEvent) => {
    e.preventDefault()
    if (!newPlaylistName.trim()) return
    createPlaylist(newPlaylistName.trim(), 'Setlist programado en el Web Hub')
    setNewPlaylistName('')
    setShowNewPlaylistModal(false)
  }

  const addFromLibrary = (song: Song) => {
    addSongToPlaylist(playlistItemFromSong(song))
  }

  const quickCreate = (data: { title: string; artist: string; bpm: number; key: string }) => {
    const song = createSong({ ...data, beatsPerBar: 4, beatUnit: 4, sections: [] })
    if (song) addSongToPlaylist(playlistItemFromSong(song))
  }

  const localOnly = syncStatus.state === 'local_only'

  return (
    <div style={viewStyle}>
      {/* CABECERA */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '16px', paddingBottom: '4px' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ListMusic size={22} style={{ color: 'var(--b-accent)', flexShrink: 0 }} />
            <h2 style={{ margin: 0, fontSize: '22px', fontWeight: 800, letterSpacing: '-0.5px' }}>Setlists</h2>
          </div>
          <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: 'var(--b-muted)' }}>
            El orden del show de {activeBand?.name}: BPM y tono de cada tema, cómo se entra a cada uno y sus conteos.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', minWidth: 0 }}>
          {playlists.length > 0 && (
            <select
              aria-label="Setlist activo"
              value={activePlaylist?.id || ''}
              onChange={(e) => {
                const found = playlists.find((p) => p.id === e.target.value)
                if (found) setActivePlaylist(found)
              }}
              className="sl-touch"
              style={{
                background: 'var(--b-elevated)',
                border: '1px solid var(--b-border)',
                borderRadius: 'var(--b-radius-field)',
                padding: '8px 12px',
                color: 'var(--b-text)',
                fontFamily: mono,
                fontSize: '12px',
                fontWeight: 700,
                maxWidth: '100%',
                minWidth: 0,
              }}
            >
              {playlists.map((pl) => (
                <option key={pl.id} value={pl.id}>
                  {pl.name} ({songCount(pl.songs.length)})
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => setShowAddSongModal(true)}
            disabled={!activePlaylist}
            title={activePlaylist ? undefined : 'Crea primero un setlist'}
            className="sl-btn sl-btn-primary hub-press"
          >
            <Plus size={14} />
            <span>AÑADIR CANCIÓN</span>
          </button>

          <button type="button" onClick={() => setShowNewPlaylistModal(true)} className="sl-btn hub-press">
            <Plus size={14} />
            <span>NUEVO SETLIST</span>
          </button>

          <button
            type="button"
            data-testid="open-setlist-optimizer"
            onClick={() => setShowOptimizer(true)}
            disabled={!activePlaylist || activePlaylist.songs.length < 2}
            title={
              !activePlaylist
                ? 'Crea primero un setlist'
                : activePlaylist.songs.length < 2
                  ? 'Añade al menos 2 canciones para optimizar el orden'
                  : 'Optimizar orden por Camelot, BPM, fatiga vocal y arco dramático (Simulated Annealing)'
            }
            className="sl-btn hub-press"
          >
            <Sparkles size={14} />
            <span>OPTIMIZAR (IA/IO)</span>
          </button>

          <button
            type="button"
            data-testid="open-setlist-versions"
            onClick={() => setShowHistory(true)}
            disabled={!activePlaylist}
            title={activePlaylist ? 'Ramas, variantes y snapshots de este setlist' : 'Crea primero un setlist'}
            className="sl-btn hub-press"
          >
            <GitBranch size={14} />
            <span>VERSIONES</span>
          </button>

          <button
            type="button"
            data-testid="copy-setlist-toggle"
            onClick={() => {
              setShowCopy((v) => !v)
              setCopyResult(null)
            }}
            disabled={!activePlaylist}
            aria-expanded={showCopy}
            title={activePlaylist ? 'Copiar este setlist, con sus canciones, a otra banda' : 'Crea primero un setlist'}
            className="sl-btn hub-press"
          >
            <Copy size={14} />
            <span>COPIAR A OTRA BANDA</span>
          </button>

          <button
            type="button"
            data-testid="delete-setlist"
            onClick={handleDeletePlaylist}
            disabled={!activePlaylist || !canEdit}
            title={!activePlaylist ? 'No hay setlist' : canEdit ? 'Borrar este setlist' : 'Tu rol es de solo lectura'}
            className="sl-btn sl-btn-danger hub-press"
          >
            <Trash2 size={14} />
            <span>BORRAR SETLIST</span>
          </button>
        </div>
      </div>

      {deleteMessage && (
        <div
          role="status"
          data-testid="delete-setlist-result"
          style={{ fontSize: '12px', fontFamily: mono, color: deleteMessage.ok ? 'var(--b-success)' : 'var(--b-danger-text)' }}
        >
          {deleteMessage.message}
        </div>
      )}

      {!canEdit && (
        <div
          role="note"
          data-testid="read-only-banner"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            background: 'color-mix(in srgb, var(--b-warning) 10%, transparent)',
            border: '1px solid color-mix(in srgb, var(--b-warning) 40%, transparent)',
            borderRadius: 'var(--b-radius-field)',
            padding: '10px 14px',
            color: 'var(--b-warning-text)',
            fontSize: '12px',
            fontFamily: mono,
          }}
        >
          <Lock size={14} />
          SOLO LECTURA: en esta banda compartida tu rol no edita. Puedes estudiar el repertorio y copiar setlists a una banda tuya.
        </div>
      )}

      {showCopy && activePlaylist && (
        <div
          data-testid="copy-setlist-panel"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '10px',
            background: 'var(--b-card)',
            borderRadius: 'var(--b-radius-card)',
            padding: '12px 16px',
            fontSize: '12px',
            fontFamily: mono,
          }}
        >
          {copyTargets.length === 0 ? (
            <span style={{ color: 'var(--b-muted)' }}>
              No tienes otra banda donde puedas editar. Crea una banda o pide rol de director en una compartida.
            </span>
          ) : (
            <>
              <label htmlFor="copy-target" style={{ color: 'var(--b-muted)' }}>
                COPIAR "{activePlaylist.name}" A
              </label>
              <select
                id="copy-target"
                value={copyTarget || copyTargets[0].id}
                onChange={(e) => setCopyTarget(e.target.value)}
                className="sl-touch"
                style={{
                  background: 'var(--b-input)',
                  border: '1px solid var(--b-border)',
                  borderRadius: 'var(--b-radius-field)',
                  padding: '6px 10px',
                  color: 'var(--b-text)',
                  fontFamily: mono,
                  fontSize: '12px',
                }}
              >
                {copyTargets.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                    {sharing.sharedBandIds.includes(b.id) ? ' (compartida)' : ''}
                  </option>
                ))}
              </select>
              <button type="button" data-testid="copy-setlist-confirm" onClick={handleCopy} className="sl-btn sl-btn-primary hub-press">
                COPIAR
              </button>
              <span style={{ color: 'var(--b-faint)', flexBasis: '100%' }}>
                Las canciones que ya existan en la banda de destino (mismo título y artista) se reutilizan; las demás se copian.
              </span>
            </>
          )}
          {copyResult && (
            <span role="status" style={{ flexBasis: '100%', color: copyResult.ok ? 'var(--b-success)' : 'var(--b-danger-text)' }}>
              {copyResult.message}
            </span>
          )}
        </div>
      )}

      {/* METRICAS */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '12px' }}>
        <div style={{ background: 'var(--b-card)', borderRadius: 'var(--b-radius-card)', padding: '12px 16px' }}>
          <div style={{ fontSize: '11px', color: 'var(--b-muted)', fontFamily: mono }}>DURACIÓN ESTIMADA DEL SHOW</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
            <Clock size={18} style={{ color: 'var(--b-cobalt)' }} />
            <span style={{ fontSize: '20px', fontWeight: 800, fontFamily: mono }}>{formattedDuration}</span>
          </div>
          <div style={{ fontSize: '11px', color: 'var(--b-muted)', marginTop: '4px' }}>Incluye conteos y pausas.</div>
        </div>

        <div style={{ background: 'var(--b-card)', borderRadius: 'var(--b-radius-card)', padding: '12px 16px' }}>
          <div style={{ fontSize: '11px', color: 'var(--b-muted)', fontFamily: mono }}>CANCIONES EN EL SETLIST</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
            <Music size={18} style={{ color: 'var(--b-accent)' }} />
            <span style={{ fontSize: '20px', fontWeight: 800, fontFamily: mono }}>{items.length}</span>
          </div>
        </div>

        <div data-testid="setlist-stage-card" style={{ background: 'var(--b-card)', borderRadius: 'var(--b-radius-card)', padding: '12px 16px' }}>
          <div style={{ fontSize: '11px', color: 'var(--b-muted)', fontFamily: mono }}>PARA EL ESCENARIO</div>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', marginTop: '6px', fontSize: '13px', lineHeight: 1.4 }}>
            <Radio
              size={18}
              style={{
                flexShrink: 0,
                color: readiness.missing.length > 0 ? colors.danger : readiness.withoutSections.length > 0 ? colors.warning : colors.success,
              }}
            />
            <div data-testid="setlist-stage-status" style={{ minWidth: 0 }}>
              {readiness.total === 0 ? (
                <span style={{ color: 'var(--b-muted)' }}>Añade canciones para ver qué necesita el líder.</span>
              ) : (
                <>
                  {readiness.missing.length > 0 && (
                    <div style={{ color: 'var(--b-danger-text)' }}>{songCount(readiness.missing.length)} {readiness.missing.length === 1 ? 'ya no está' : 'ya no están'} en la librería.</div>
                  )}
                  {readiness.withoutSections.length > 0 && (
                    <div style={{ color: 'var(--b-warning-text)' }}>
                      {songCount(readiness.withoutSections.length)} sin secciones: el líder no conoce su final y entra a la siguiente con MANUAL CUE.
                    </div>
                  )}
                  {readiness.missing.length === 0 && readiness.withoutSections.length === 0 && (
                    <div style={{ color: 'var(--b-success-text)' }}>Todas tienen secciones: el líder respeta estas transiciones y conteos.</div>
                  )}
                </>
              )}
            </div>
          </div>
          <div style={{ fontSize: '11px', color: 'var(--b-muted)', marginTop: '6px', lineHeight: 1.4 }}>
            {localOnly
              ? 'Este Hub guarda solo en este navegador: el líder no recibe el setlist hasta que el Hub sincronice con la nube.'
              : 'El líder trae el setlist de la nube al arrancar con sesión iniciada o con «Sincronizar ahora»; sin red usa su última copia.'}
          </div>
        </div>
      </div>

      {/* LISTA DEL SETLIST: filas compactas en escritorio, tarjetas en pantallas angostas */}
      <div ref={listRef} className={`sl-list-wrap${layout.cards ? ' is-cards' : ''}${layout.coarse ? ' is-coarse' : ''}`} data-testid="setlist-list">
        {!activePlaylist || items.length === 0 ? (
          <div style={{ padding: '40px 16px', textAlign: 'center', color: 'var(--b-muted)', fontSize: '13px' }}>
            {playlists.length === 0
              ? 'Todavía no hay setlists. Pulsa NUEVO SETLIST para crear el primero.'
              : 'No hay canciones en este setlist. Pulsa AÑADIR CANCIÓN para elegirlas de la librería.'}
          </div>
        ) : (
          <>
            <div className="sl-head" aria-hidden="true">
              <span />
              <span>#</span>
              <span>CANCIÓN</span>
              <span>BPM SHOW</span>
              <span>TONO SHOW</span>
              <span>ENTRADA</span>
              <span>DURACIÓN</span>
              <span>ACCIONES</span>
            </div>
            <ol className="sl-list" aria-label={`Canciones de ${activePlaylist.name}`}>
              {items.map((item, index) => (
                <SetlistItemCard
                  key={item.id}
                  item={item}
                  index={index}
                  count={items.length}
                  song={songsById.get(item.songId)}
                  prevSong={index > 0 ? songsById.get(items[index - 1].songId) : null}
                  canEdit={canEdit}
                  expanded={expanded.has(item.id)}
                  onToggle={() => toggleExpanded(item.id)}
                  dragging={drag?.from === index}
                  dropEdge={marker?.index === index ? marker.edge : null}
                  rowRef={(el) => registerRow(index, el)}
                  handleProps={handleProps(index)}
                  onMove={(from, to, focus) => move(from, to, focus)}
                  onHandleKeyDown={(e) => {
                    const to = keyboardTarget(e.key, index, items.length)
                    if (to === null) return
                    e.preventDefault()
                    move(index, to, 'handle')
                  }}
                  registerControl={(name, el) => {
                    const k = `${item.id}:${name}`
                    if (el) controls.current.set(k, el)
                    else controls.current.delete(k)
                  }}
                  onUpdate={(updates) => updatePlaylistSong(item.id, updates)}
                  onRemove={() => removeSongFromPlaylist(item.id)}
                  onPickSong={(song) => setActiveSongId(song.id)}
                  onCompleteSections={(song) => setEditingSong(song)}
                />
              ))}
            </ol>
          </>
        )}
      </div>
      <div className="hub-sr-only" role="status" aria-live="polite">
        {announcement}
      </div>

      {/* AÑADIR DESDE LA LIBRERIA */}
      {showAddSongModal && activePlaylist && (
        <SetlistAddSongModal
          songs={songs}
          inSetlist={new Set(items.map((it) => it.songId))}
          defaultArtist={activeBand?.name ?? ''}
          onAdd={addFromLibrary}
          onQuickCreate={quickCreate}
          onClose={() => setShowAddSongModal(false)}
        />
      )}

      {/* COMPLETAR SECCIONES DE UNA CANCION DEL SETLIST, sin salir de Setlists */}
      {editingSong && (
        <SongEditorModal
          initial={editingSong}
          defaultArtist={activeBand?.name ?? ''}
          onCancel={() => setEditingSong(null)}
          onSave={(song) => {
            saveSong(song)
            setEditingSong(null)
          }}
        />
      )}

      {/* NUEVO SETLIST */}
      {showNewPlaylistModal && (
        <HubModal title={`Nuevo setlist para ${activeBand?.name ?? 'la banda'}`} onClose={() => setShowNewPlaylistModal(false)} maxWidth="420px" testId="new-playlist-modal">
          <form onSubmit={handleCreateNewPlaylist} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div>
              <label htmlFor="new-playlist-name" style={labelStyle}>
                NOMBRE DEL SETLIST
              </label>
              <input
                id="new-playlist-name"
                type="text"
                value={newPlaylistName}
                onChange={(e) => setNewPlaylistName(e.target.value)}
                placeholder="Ej: Acústico Teatros 2026"
                required
                autoFocus
                style={{ ...inputStyle, padding: '10px' }}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
              <button type="button" onClick={() => setShowNewPlaylistModal(false)} className="sl-btn hub-press" style={{ background: 'transparent', color: 'var(--b-muted)' }}>
                CANCELAR
              </button>
              <button type="submit" className="hub-press sl-touch sl-primary" style={primaryButton()}>
                CREAR SETLIST
              </button>
            </div>
          </form>
        </HubModal>
      )}

      {showOptimizer && activePlaylist && <SetlistOptimizerModal playlist={activePlaylist} onClose={() => setShowOptimizer(false)} />}

      {showHistory && activePlaylist && (
        <EntityHistoryModal target={{ kind: 'playlist', entity: activePlaylist }} onClose={() => setShowHistory(false)} />
      )}
    </div>
  )
}
