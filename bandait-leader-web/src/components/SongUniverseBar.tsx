import React from 'react'
import { Disc3, Library, ListMusic, Mic, SlidersVertical, X } from 'lucide-react'
import { useHub } from '../context/hubContextCore'
import { useMediaQuery } from '../hooks/useMediaQuery'
import type { HubView, SongsSegment } from './shell/hubViews'
import { colors, mono } from './hubStyles'
import '../styles/setlists.css'

interface Props {
  currentView: HubView
  currentSegment: SongsSegment
  studioEnabled: boolean
  onNavigate: (view: HubView, segment?: SongsSegment) => void
}

/**
 * Barra contextual transversal del Universo de la Canción:
 * Mantiene el tema elegido en foco y permite saltar en 1 clic entre Librería, Stems, Ensayo,
 * Estudio DAW y Setlists sin volver a buscar la canción.
 *
 * Siempre una sola fila: en el telefono los saltos se deslizan en horizontal (scroll-snap) entre
 * el nombre de la cancion y el boton de cerrar, que quedan fijos. Con dedo cada pildora mide
 * 44 px de alto; con raton queda compacta (28 px). Estilos en styles/setlists.css (.sub-*).
 */
export const SongUniverseBar: React.FC<Props> = ({ currentView, currentSegment, studioEnabled, onNavigate }) => {
  const { activeSong, setActiveSongId } = useHub()
  const touch = useMediaQuery('(max-width: 767px), (pointer: coarse)', false)
  if (!activeSong) return null

  const jumps: Array<{ id: string; label: string; icon: React.ReactNode; active: boolean; go: () => void }> = [
    { id: 'library', label: 'LIBRERÍA', icon: <Library size={12} />, active: currentView === 'songs' && currentSegment === 'library', go: () => onNavigate('songs', 'library') },
    { id: 'stems', label: 'STEMS', icon: <Disc3 size={12} />, active: currentView === 'songs' && currentSegment === 'stems', go: () => onNavigate('songs', 'stems') },
    { id: 'rehearsal', label: 'ENSAYO', icon: <Mic size={12} />, active: currentView === 'rehearsal', go: () => onNavigate('rehearsal') },
    ...(studioEnabled
      ? [{ id: 'studio', label: 'ESTUDIO', icon: <SlidersVertical size={12} />, active: currentView === 'studio', go: () => onNavigate('studio') }]
      : []),
    { id: 'setlists', label: 'SETLISTS', icon: <ListMusic size={12} />, active: currentView === 'setlists', go: () => onNavigate('setlists') },
  ]

  return (
    <div
      role="region"
      aria-label="Canción activa en el universo Bandait"
      data-testid="song-universe-bar"
      className={`sub-bar${touch ? ' sub-touch' : ''}`}
    >
      <span className="sub-song" style={{ fontFamily: mono }}>
        <Disc3 size={14} style={{ color: 'var(--b-accent)', flexShrink: 0 }} />
        <strong className="hub-ellipsis" style={{ color: colors.text }} title={activeSong.title}>
          {activeSong.title}
        </strong>
        <span style={{ flexShrink: 0 }}>{activeSong.bpm} BPM</span>
        {activeSong.key && <span style={{ color: colors.cobalt, fontWeight: 700, flexShrink: 0 }}>{activeSong.key}</span>}
      </span>

      <nav className="sub-jumps" aria-label="Ir con la canción activa a">
        {jumps.map((j) => (
          <button
            key={j.id}
            type="button"
            onClick={j.go}
            className={`sub-pill hub-press${j.active ? ' is-active' : ''}`}
            aria-current={j.active ? 'page' : undefined}
            data-testid={`universe-jump-${j.id}`}
            style={{ fontFamily: mono }}
          >
            {j.icon} {j.label}
          </button>
        ))}
      </nav>

      <button
        type="button"
        onClick={() => setActiveSongId(null)}
        aria-label="Desfijar canción activa"
        title="Ocultar barra de canción activa"
        className="sub-close hub-press"
      >
        <X size={13} />
      </button>
    </div>
  )
}
