import React, { useState } from 'react'
import { ChevronDown, ChevronUp, MonitorPlay } from 'lucide-react'
import type { Song } from '../../types/hub'
import { normalizeYoutubeRef } from '../../services/youtubeRef'
import { YoutubeStudyPlayer } from '../youtube/YoutubeStudyPlayer'

/**
 * Ensayo: la grabacion de referencia de YouTube de la cancion (docs/PLAN_REFERENCIA_COVERS_YOUTUBE.md).
 * Cerrada por defecto: el iframe solo se monta al abrirla, y no se sincroniza con los stems ni con
 * el click. Sin referencia no se muestra (se elige en la ficha de la cancion).
 */
export const RehearsalReference: React.FC<{ song: Song }> = ({ song }) => {
  const ref = normalizeYoutubeRef(song.youtubeRef)
  const [open, setOpen] = useState(false)
  if (!ref) return null
  return (
    <section className="ga-panel" data-testid="rehearsal-reference" aria-label="Referencia para estudiar" style={{ maxWidth: '720px' }}>
      <button
        type="button"
        className="ga-pill"
        aria-expanded={open}
        aria-controls="rehearsal-reference-body"
        onClick={() => setOpen((v) => !v)}
        data-testid="rehearsal-reference-toggle"
        style={{ alignSelf: 'flex-start' }}
      >
        <MonitorPlay size={14} aria-hidden="true" /> {open ? 'CERRAR LA REFERENCIA' : 'ESTUDIAR LA REFERENCIA'}
        {open ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
      </button>
      {open && (
        <div id="rehearsal-reference-body" className="stx-fade-in">
          <YoutubeStudyPlayer key={ref.videoId} videoId={ref.videoId} startS={ref.startS} title={ref.title} channel={ref.channel} />
        </div>
      )}
    </section>
  )
}
