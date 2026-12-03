import React, { useEffect, useMemo, useState } from 'react'
import { AudioLines, FileAudio, HardDrive, Trash2, Upload } from 'lucide-react'
import { useHub } from '../context/hubContextCore'
import { StemDeleteModal } from '../components/song/StemDeleteModal'
import type { CloudSongState } from '../components/StemCloudBar'
import { manifestOf, useStemLibrary, type StemDeleteRequest } from '../hooks/useStemLibrary'
import { formatBytes } from '../services/stemImport'
import { stemInventory } from '../services/songLinks'
import { colors, labelStyle, mono, smallInputStyle, viewStyle } from '../components/hubStyles'
import '../styles/audio.css'
import '../styles/song-detail.css'

interface Props {
  /** Abre la ficha de la cancion; `stems` la lleva a su seccion Stems con el importador abierto. */
  onOpenSong: (songId: string, options?: { stems?: boolean }) => void
}

function cloudCell(state: CloudSongState | undefined, enabled: boolean): { text: string; tone: 'ok' | 'warn' | 'muted' } {
  if (!enabled) return { text: 'Sin nube', tone: 'muted' }
  if (!state) return { text: 'Consultando...', tone: 'muted' }
  switch (state.kind) {
    case 'none':
      return { text: 'No está en la nube', tone: 'muted' }
    case 'present':
      return { text: `En la nube · ${state.manifest.stems.length}`, tone: 'ok' }
    case 'uploading':
      return { text: `Subiendo ${state.done}/${state.total}`, tone: 'muted' }
    case 'downloading':
      return { text: `Descargando ${state.done}/${state.total}`, tone: 'muted' }
    case 'error':
      return { text: 'Error al consultar', tone: 'warn' }
  }
}

/**
 * STEMS Y PISTAS: panel de gestion de los stems de TODAS las canciones de la banda. Responde
 * que canciones tienen stems en este equipo y en la nube, cuanto ocupan, y deja borrarlos. Para
 * importar o separar se abre la ficha de la cancion (un solo lugar para los stems de una
 * cancion); para practicar con ellos, Ensayo. La CTA "Subir o separar audio" llega aqui.
 */
export const StemsHubView: React.FC<Props> = ({ onOpenSong }) => {
  const { songs, activeSongId } = useHub()
  const lib = useStemLibrary()
  const { records, target, canEditCloud, ensureCloudChecked } = lib
  const [pickedSongId, setPickedSongId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<StemDeleteRequest | null>(null)

  const sortedSongs = useMemo(() => [...songs].sort((a, b) => a.title.localeCompare(b.title, 'es')), [songs])
  const inventory = useMemo(() => (records ? stemInventory(songs, records) : null), [songs, records])
  const uploadSongId =
    (pickedSongId && sortedSongs.some((s) => s.id === pickedSongId) ? pickedSongId : null) ??
    (activeSongId && sortedSongs.some((s) => s.id === activeSongId) ? activeSongId : null) ??
    sortedSongs[0]?.id ??
    ''

  // Estado de la nube de cada cancion: una consulta por banda y cancion (se recuerda).
  useEffect(() => {
    if (!target) return
    for (const song of songs) ensureCloudChecked(song.id)
  }, [target, songs, ensureCloudChecked])

  return (
    <div style={viewStyle} className="sp">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span className="ga-icon-dot" aria-hidden="true">
              <AudioLines size={18} />
            </span>
            <h2 style={{ margin: 0, fontSize: '22px', fontWeight: 650, letterSpacing: '-0.015em' }}>Stems de la banda</h2>
          </div>
          <p style={{ margin: '6px 0 0 0', fontSize: '13px', color: colors.muted, maxWidth: '72ch' }}>
            Qué canciones tienen stems en este equipo y en la nube, cuánto ocupan y dónde borrarlos. Se importan o separan en la ficha de cada
            canción y se practican en Ensayo.
          </p>
        </div>
        {lib.usage && (
          <div data-testid="stem-storage" title="Espacio usado por el hub en este navegador" className="ga-chip" style={{ height: '34px', padding: '0 12px', color: colors.muted, fontWeight: 500 }}>
            <HardDrive size={13} /> {formatBytes(lib.usage.usage)} de {formatBytes(lib.usage.quota)}
          </div>
        )}
      </div>

      {lib.listError && (
        <div role="alert" className="ga-alert">
          {lib.listError}
        </div>
      )}

      {songs.length === 0 ? (
        <div className="ga-panel" style={{ padding: '32px 16px', textAlign: 'center', color: colors.muted, fontSize: '13px' }}>
          La librería de esta banda está vacía. Crea la canción en la LIBRERÍA y abre su ficha para cargar sus stems.
        </div>
      ) : (
        <section className="ga-panel" data-tight="true" aria-labelledby="sp-upload-title">
          <h3 id="sp-upload-title" style={{ margin: 0, fontSize: '14px', fontWeight: 650 }}>
            Subir stems o separar audio
          </h3>
          <div className="sp-upload">
            <div className="sp-upload-field">
              <label htmlFor="stem-song" style={labelStyle}>
                CANCIÓN
              </label>
              <select
                id="stem-song"
                data-testid="stem-song-select"
                className="stx-field"
                value={uploadSongId}
                onChange={(e) => setPickedSongId(e.target.value)}
                style={{ ...smallInputStyle, width: '100%', marginTop: '4px', padding: '10px 12px', fontSize: '13px', minHeight: '44px' }}
              >
                {sortedSongs.map((s) => {
                  const r = records?.get(s.id)
                  return (
                    <option key={s.id} value={s.id}>
                      {s.title}
                      {r ? ` · ${r.tracks.length} stem${r.tracks.length === 1 ? '' : 's'}` : ''}
                    </option>
                  )
                })}
              </select>
            </div>
            <button
              type="button"
              className="ga-pill"
              data-tone="accent"
              data-testid="stem-open-upload"
              disabled={!uploadSongId}
              onClick={() => onOpenSong(uploadSongId, { stems: true })}
              style={{ height: '44px' }}
            >
              <Upload size={14} /> SUBIR O SEPARAR
            </button>
          </div>
          <p style={{ margin: 0, fontSize: '12px', color: colors.muted }}>
            Abre la ficha de la canción en su sección Stems: ZIP de Moises o archivos sueltos
            {target && canEditCloud ? ', o el audio completo para que Music AI lo separe' : ''}.
          </p>
        </section>
      )}

      {records === null && songs.length > 0 && <div style={{ fontFamily: mono, fontSize: '12px', color: colors.muted }}>LEYENDO STEMS GUARDADOS...</div>}

      {inventory && songs.length > 0 && (
        <section className="ga-panel" data-tight="true" aria-labelledby="sp-inventory-title" data-testid="stem-inventory">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '8px' }}>
            <h3 id="sp-inventory-title" style={{ margin: 0, fontSize: '14px', fontWeight: 650 }}>
              Todas las canciones
            </h3>
            <span data-testid="stem-inventory-summary" style={{ fontFamily: mono, fontSize: '11px', color: colors.muted }}>
              {inventory.withStems} de {songs.length} con stems en este equipo · {formatBytes(inventory.bandBytes)}
            </span>
          </div>
          <ul className="sp-table">
            <li className="sp-row sp-head" aria-hidden="true">
              <span>Canción</span>
              <span>Este equipo</span>
              <span>Nube</span>
              <span>Acciones</span>
            </li>
            {inventory.rows.map((row) => {
              const state = lib.cloudStateOf(row.songId)
              const songCloud = lib.songCloud(row.songId)
              const cloud = cloudCell(state, songCloud)
              const manifest = manifestOf(state)
              const canDeleteCloud = songCloud && canEditCloud && !!manifest
              const canDelete = row.localCount > 0 || canDeleteCloud
              return (
                <li key={row.songId} className="sp-row" data-testid="stem-inventory-row" data-song-title={row.title} data-local={row.localCount}>
                  <span className="sp-song">
                    <span className="sp-title">{row.title}</span>
                    <span className="sp-artist">{row.artist || 'Sin artista'}</span>
                  </span>
                  <span className="sp-local">
                    <span className="sp-label">Este equipo: </span>
                    {row.localCount > 0 ? `${row.localCount} ${row.localCount === 1 ? 'stem' : 'stems'} · ${formatBytes(row.localBytes)}` : 'Sin stems'}
                  </span>
                  <span className="sp-cloud" data-tone={cloud.tone} title={state?.kind === 'error' ? state.message : undefined}>
                    <span className="sp-label">Nube: </span>
                    {cloud.text}
                  </span>
                  <span className="sp-row-actions">
                    <button type="button" className="ga-pill" data-size="sm" data-testid="stem-row-open" onClick={() => onOpenSong(row.songId, { stems: true })}>
                      <FileAudio size={13} /> ABRIR FICHA
                    </button>
                    <button
                      type="button"
                      className="ga-pill"
                      data-size="sm"
                      data-tone="danger-ghost"
                      data-testid="stem-row-delete"
                      disabled={!canDelete}
                      aria-label={`Borrar stems de ${row.title}`}
                      onClick={() => setDeleting({ songId: row.songId, title: row.title, local: row.localCount > 0, cloud: canDeleteCloud })}
                    >
                      <Trash2 size={13} /> BORRAR
                    </button>
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {inventory && inventory.orphans.length > 0 && (
        <div className="ga-panel" data-tight="true" style={{ gap: '8px' }} data-testid="stem-orphans">
          <div style={{ fontFamily: mono, fontSize: '11px', color: colors.muted }}>STEMS DE CANCIONES QUE NO ESTÁN EN ESTA BANDA (otra banda o canción borrada)</div>
          {inventory.orphans.map((o) => {
            const record = records?.get(o.songId)
            return (
              <div key={o.songId} style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', fontSize: '12px', color: colors.text }}>
                <span style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}>
                  {record ? record.tracks.map((t) => t.label).join(', ') : `${o.count} stems`} · {formatBytes(o.bytes)}
                </span>
                <button
                  type="button"
                  className="ga-pill"
                  data-size="sm"
                  data-tone="danger-ghost"
                  onClick={() => setDeleting({ songId: o.songId, title: 'una canción que no está en esta banda', local: true, cloud: false })}
                >
                  <Trash2 size={12} /> BORRAR
                </button>
              </div>
            )
          })}
        </div>
      )}

      {deleting && <StemDeleteModal request={deleting} onConfirm={lib.deleteStems} onClose={() => setDeleting(null)} />}
    </div>
  )
}
