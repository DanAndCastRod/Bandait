import React, { useEffect, useRef } from 'react'
import { AudioWaveform, Disc3, Ellipsis, Library, ListMusic, Mic, MicVocal, Pencil, X } from 'lucide-react'
import { useHub } from '../context/hubContextCore'
import { useMediaQuery } from '../hooks/useMediaQuery'
import type { HubView, SongsSegment } from './shell/hubViews'
import { colors, mono } from './hubStyles'
import '../styles/setlists.css'
import '../styles/writing.css'

interface Props {
  currentView: HubView
  studioEnabled: boolean
  onNavigate: (view: HubView, segment?: SongsSegment) => void
}

/**
 * Barra de la cancion activa: sus cuatro modos (Escribir, Componer, Grabar, Ensayar) a un toque y,
 * en "Mas", la ficha, los stems y los setlists. La cancion no se vuelve a buscar al cambiar.
 *
 * En el telefono el titulo y "Mas" van en una fila y los modos en la siguiente. Con dedo todo lo
 * pulsable mide 44 px de alto. Estilos en styles/setlists.css (.sub-*) y styles/writing.css.
 */
export const SongUniverseBar: React.FC<Props> = ({ currentView, studioEnabled, onNavigate }) => {
  const { activeSong, setActiveSongId } = useHub()
  const touch = useMediaQuery('(max-width: 767px), (pointer: coarse)', false)
  const more = useRef<HTMLDetailsElement | null>(null)

  // "Mas" se cierra al tocar fuera o con Escape.
  useEffect(() => {
    const close = (event: Event) => {
      const el = more.current
      if (!el?.open) return
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return
        el.open = false
        el.querySelector('summary')?.focus()
      } else if (!el.contains(event.target as Node)) el.open = false
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [])

  if (!activeSong) return null

  const modes: Array<{ view: HubView; label: string; icon: React.ReactNode }> = [
    { view: 'write', label: 'Escribir', icon: <Pencil size={14} aria-hidden="true" /> },
    ...(studioEnabled
      ? ([
          { view: 'studio', label: 'Componer', icon: <AudioWaveform size={14} aria-hidden="true" /> },
          { view: 'record', label: 'Grabar', icon: <Mic size={14} aria-hidden="true" /> },
        ] as const)
      : []),
    { view: 'rehearsal', label: 'Ensayar', icon: <MicVocal size={14} aria-hidden="true" /> },
  ]
  const pick = (go: () => void) => () => {
    if (more.current) more.current.open = false
    go()
  }

  return (
    <div role="region" aria-label="Canción activa" data-testid="song-universe-bar" className={`sub-bar${touch ? ' sub-touch' : ''}`}>
      <span className="sub-song" style={{ fontFamily: mono }}>
        <strong className="hub-ellipsis sub-title" style={{ color: colors.text }} title={activeSong.title}>
          {activeSong.title}
        </strong>
        <span style={{ flexShrink: 0 }}>{activeSong.bpm} BPM</span>
        {activeSong.key && <span style={{ flexShrink: 0 }}>{activeSong.key}</span>}
      </span>

      <nav className="sub-modes" aria-label="Modos de la canción">
        {modes.map((m) => (
          <button
            key={m.view}
            type="button"
            onClick={() => {
              if (m.view !== currentView) onNavigate(m.view)
            }}
            className={`sub-mode${m.view === currentView ? ' is-active' : ''}`}
            aria-current={m.view === currentView ? 'page' : undefined}
            data-testid={`song-mode-${m.view}`}
          >
            {m.icon} {m.label}
          </button>
        ))}
      </nav>

      <details ref={more} className="sub-more">
        <summary aria-label="Más de esta canción" data-testid="universe-more"><Ellipsis size={18} aria-hidden="true" /></summary>
        <div>
          <button type="button" onClick={pick(() => onNavigate('songs', 'library'))} data-testid="universe-jump-library"><Library size={16} /> Librería</button>
          <button type="button" onClick={pick(() => onNavigate('songs', 'stems'))} data-testid="universe-jump-stems"><Disc3 size={16} /> Stems</button>
          <button type="button" onClick={pick(() => onNavigate('setlists'))} data-testid="universe-jump-setlists"><ListMusic size={16} /> Setlists</button>
          <button type="button" onClick={pick(() => setActiveSongId(null))} data-testid="universe-close"><X size={16} /> Soltar la canción</button>
        </div>
      </details>
    </div>
  )
}
