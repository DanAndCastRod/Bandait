import { useEffect, useMemo, useState } from 'react'
import { useSession } from '../hooks/useSession'
import { useSongContent } from '../hooks/usePrompter'
import { songContentStore } from '../services/songContent'
import { BookOpenIcon } from '../components/Icons'
import { YoutubeStudyPlayer } from '../components/youtube/YoutubeStudyPlayer'

interface Props {
  onBack: () => void
}

/**
 * Estudio de la cancion en el telefono (docs/PLAN_REFERENCIA_COVERS_YOUTUBE.md): la grabacion de
 * referencia de YouTube que la banda eligio en el Hub, con bucle A-B y velocidad.
 *
 * Es una vista aparte: el reproductor de YouTube nunca se monta en la tarima ni toca el camino del
 * metronomo (el click sigue en su AudioContext y no depende de esto). Necesita internet: servido
 * por el lider en la LAN sin salida a internet, el reproductor dice "sin conexion".
 */
export default function StudyView({ onBack }: Props) {
  const snap = useSession()
  const { state } = snap
  const setlist = useMemo(() => (state ? [...state.setlist].sort((a, b) => a.orderIndex - b.orderIndex) : []), [state])
  const currentSongId = state?.currentSongId ?? null
  const [picked, setPicked] = useState<string | null>(null)
  const selectedId = picked && setlist.some((s) => s.songId === picked) ? picked : currentSongId ?? setlist[0]?.songId ?? null

  useEffect(() => {
    if (state) songContentStore.sync(snap.url, state.setlist, selectedId)
  }, [snap.url, state, selectedId])
  const content = useSongContent(songContentStore, selectedId)
  const selected = setlist.find((s) => s.songId === selectedId) ?? null
  const ref = content?.youtubeRef ?? null

  return (
    <div className="library-view study-view" data-testid="study-view">
      <div className="library-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap', minWidth: 0 }}>
          <button type="button" className="btn-stage btn-stage-secondary" onClick={onBack} style={{ padding: '8px 14px', fontSize: '12px' }} data-testid="study-back">
            [VOLVER]
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
            <BookOpenIcon size={20} style={{ color: 'var(--accent-active)', flexShrink: 0 }} />
            <h1 className="library-title" style={{ margin: 0 }}>
              ESTUDIO // REFERENCIA
            </h1>
          </div>
        </div>
      </div>

      {setlist.length === 0 ? (
        <p className="study-note" data-testid="study-empty">
          Conéctate al líder para ver las canciones del setlist y su grabación de referencia.
        </p>
      ) : (
        <div className="study-songs" role="group" aria-label="Canciones del setlist">
          {setlist.map((s) => (
            <button
              key={s.songId}
              type="button"
              className="study-song"
              aria-pressed={s.songId === selectedId}
              onClick={() => setPicked(s.songId)}
              data-testid="study-song"
            >
              {s.title}
            </button>
          ))}
        </div>
      )}

      {selected && (
        <section className="study-body" aria-label={`Referencia de ${selected.title}`}>
          {ref ? (
            <YoutubeStudyPlayer key={ref.videoId} videoId={ref.videoId} startS={ref.startS} title={ref.title} channel={ref.channel} />
          ) : content ? (
            <p className="study-note" data-testid="study-no-ref">
              {selected.title} no tiene grabación de referencia. Se elige en el Hub, en la ficha de la canción.
            </p>
          ) : songContentStore.hasFailed(selected.songId) ? (
            <p className="study-note" data-testid="study-failed">
              No se pudo descargar la canción del líder. Vuelve a intentarlo cuando el líder la cargue de nuevo.
            </p>
          ) : (
            <p className="study-note" data-testid="study-loading">
              Descargando la canción del líder...
            </p>
          )}
        </section>
      )}
    </div>
  )
}
