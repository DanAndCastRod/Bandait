import React, { useState } from 'react'
import { useHub } from '../context/hubContextCore'
import { SongsHubView } from './SongsHubView'
import { StemsHubView } from './StemsHubView'
import { SegmentedControl } from '../components/SegmentedControl'
import { SongDetail, type SongDetailTarget } from '../components/song/SongDetail'
import type { SongFocusRequest, SongsSegment } from '../components/shell/hubViews'

interface Props {
  segment: SongsSegment
  onSegmentChange: (segment: SongsSegment) => void
  /** Cancion a abrir en el editor de la LIBRERIA (pedido desde Ensayo). */
  openSongId?: string | null
  /** Salto explicito a STEMS desde la barra del Universo de la Cancion: abre la ficha en Stems. */
  focusRequest?: SongFocusRequest | null
  /** Abre Ensayo, el Estudio o Setlists con esta cancion (acciones de la ficha). */
  onNavigateSong: (target: SongDetailTarget, songId: string) => void
}

/** Ficha abierta: de que segmento vino (para volver) y si se pidio ir a sus stems. */
interface DetailState {
  songId: string
  from: SongsSegment
  stems: boolean
  nonce: number
}

const SEGMENTS: ReadonlyArray<{ id: SongsSegment; label: string }> = [
  { id: 'library', label: 'LIBRERÍA' },
  { id: 'stems', label: 'STEMS Y PISTAS' },
]

function detailFromFocus(focus: SongFocusRequest | null): DetailState | null {
  return focus ? { songId: focus.songId, from: 'stems', stems: true, nonce: focus.nonce } : null
}

/**
 * Canciones y Stems: la LIBRERIA (tarjetas, edicion rapida) y STEMS Y PISTAS (gestion de los
 * stems de todas las canciones). Tocar una cancion abre su ficha dentro de la vista, con todo lo
 * de esa cancion; volver regresa al segmento de donde se abrio. La practica con stems es de Ensayo.
 */
export const SongsStemsHubView: React.FC<Props> = ({ segment, onSegmentChange, openSongId = null, focusRequest = null, onNavigateSong }) => {
  const { songs, setActiveSongId } = useHub()
  const [detail, setDetail] = useState<DetailState | null>(() => detailFromFocus(focusRequest))
  // Otro salto con la vista ya montada (patron "ajustar estado al cambiar una prop", sin efecto).
  const [seenFocus, setSeenFocus] = useState(focusRequest)
  if (focusRequest !== seenFocus) {
    setSeenFocus(focusRequest)
    if (focusRequest) setDetail(detailFromFocus(focusRequest))
  }

  const detailSong = detail ? songs.find((s) => s.id === detail.songId) ?? null : null

  const openDetail = (songId: string, from: SongsSegment, stems: boolean) => {
    // La ficha abierta es la cancion activa del Universo (Ensayo y el Estudio la retoman).
    setActiveSongId(songId)
    setDetail({ songId, from, stems, nonce: Date.now() })
  }

  const changeSegment = (next: SongsSegment) => {
    setDetail(null)
    onSegmentChange(next)
  }

  const closeDetail = () => {
    const from = detail?.from ?? segment
    setDetail(null)
    if (from !== segment) onSegmentChange(from)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <div className="hub-view-head">
        <div style={{ minWidth: 0 }}>
          <h1 className="hub-view-title">Canciones y Stems</h1>
          <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: 'var(--b-muted)', maxWidth: '72ch' }}>
            La librería de la banda y la ficha de cada canción: estructura, acordes, stems, sesiones del Estudio y setlists.
          </p>
        </div>
        <SegmentedControl
          ariaLabel="Canciones y Stems"
          value={segment}
          options={SEGMENTS}
          onChange={changeSegment}
          testIdPrefix="songs-segment"
          panelId="songs-stems-panel"
        />
      </div>
      <div
        id="songs-stems-panel"
        role="tabpanel"
        aria-label={detailSong ? `Ficha de ${detailSong.title}` : segment === 'library' ? 'Librería' : 'Stems y pistas'}
        style={{ minWidth: 0 }}
      >
        {detail && detailSong ? (
          <div style={{ padding: 'clamp(14px, 3vw, 28px) clamp(12px, 3vw, 32px)', minWidth: 0 }}>
            <SongDetail
              key={`${detail.songId}:${detail.nonce}`}
              song={detailSong}
              backLabel={detail.from === 'stems' ? 'Volver a los stems' : 'Volver a la librería'}
              onBack={closeDetail}
              onNavigate={onNavigateSong}
              focusStems={detail.stems}
            />
          </div>
        ) : segment === 'library' ? (
          <SongsHubView openSongId={openSongId} onOpenDetail={(songId) => openDetail(songId, 'library', false)} />
        ) : (
          <StemsHubView onOpenSong={(songId, options) => openDetail(songId, 'stems', !!options?.stems)} />
        )}
      </div>
    </div>
  )
}
