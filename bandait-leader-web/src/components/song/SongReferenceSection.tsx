import React, { useState } from 'react'
import { Link2, Search, Trash2, MonitorPlay, RefreshCw } from 'lucide-react'
import type { Song, YoutubeRef } from '../../types/hub'
import { useStemCloudTarget } from '../../hooks/useStemCloudTarget'
import {
  defaultSearchQuery,
  normalizeYoutubeRef,
  parseYoutubeInput,
  searchYoutube,
  youtubeErrorMessage,
  type YoutubeHit,
} from '../../services/youtubeRef'
import { YoutubeStudyPlayer } from '../youtube/YoutubeStudyPlayer'

interface Props {
  song: Song
  onSave: (ref: YoutubeRef | null) => void
}

/**
 * Referencia para estudiar (docs/PLAN_REFERENCIA_COVERS_YOUTUBE.md): la version de YouTube que la
 * banda acordo tocar, una por cancion. Se busca desde Bandait (Worker -> YouTube Data API) o se
 * pega el enlace; se estudia con bucle A-B y velocidad. Viaja con el workspace a los demas
 * equipos y, por el lider, al telefono de cada musico.
 */
export const SongReferenceSection: React.FC<Props> = ({ song, onSave }) => {
  const ref = normalizeYoutubeRef(song.youtubeRef)
  const { target } = useStemCloudTarget()
  const [changing, setChanging] = useState(false)
  const [query, setQuery] = useState(() => defaultSearchQuery(song))
  const [hits, setHits] = useState<YoutubeHit[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [link, setLink] = useState('')
  const [linkError, setLinkError] = useState<string | null>(null)

  const editing = !ref || changing

  const choose = (next: YoutubeRef) => {
    onSave(next)
    setChanging(false)
    setHits(null)
    setLink('')
    setLinkError(null)
  }

  const search = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!target) return
    setSearching(true)
    setSearchError(null)
    try {
      setHits(await searchYoutube(target, query))
    } catch (err) {
      setHits(null)
      setSearchError(youtubeErrorMessage(err))
    } finally {
      setSearching(false)
    }
  }

  const paste = (e: React.FormEvent) => {
    e.preventDefault()
    const parsed = parseYoutubeInput(link)
    if (!parsed) {
      setLinkError('No es un enlace de YouTube válido (youtube.com/watch?v=..., youtu.be/... o /shorts/...).')
      return
    }
    const same = hits?.find((h) => h.videoId === parsed.videoId)
    choose({
      videoId: parsed.videoId,
      title: same?.title ?? (ref?.videoId === parsed.videoId ? ref.title : ''),
      channel: same?.channel ?? (ref?.videoId === parsed.videoId ? ref.channel : ''),
      ...(parsed.startS ? { startS: parsed.startS } : {}),
    })
  }

  return (
    <section className="sd-card" aria-labelledby="sd-ref-title" data-testid="song-detail-reference">
      <div className="sd-card-head">
        <h3 id="sd-ref-title" className="sd-card-title">
          <MonitorPlay size={16} aria-hidden="true" /> Referencia para estudiar
        </h3>
        {ref && !changing && (
          <div className="sd-actions">
            <button type="button" className="ga-pill" data-size="sm" onClick={() => setChanging(true)} data-testid="yt-ref-change">
              <RefreshCw size={12} /> CAMBIAR
            </button>
            <button type="button" className="ga-pill" data-size="sm" data-tone="ghost" onClick={() => onSave(null)} data-testid="yt-ref-remove">
              <Trash2 size={12} /> QUITAR
            </button>
          </div>
        )}
      </div>

      {ref && !changing && <YoutubeStudyPlayer key={ref.videoId} videoId={ref.videoId} startS={ref.startS} title={ref.title} channel={ref.channel} />}

      {editing && (
        <div className="sd-ref-edit">
          <p className="sd-note">
            La versión que la banda acordó tocar. Todos estudian la misma, con bucle y velocidad, en la ficha, en Ensayo y en el teléfono. No se descarga
            audio de YouTube.
          </p>

          {target ? (
            <form className="sd-ref-row" onSubmit={search} role="search" aria-label="Buscar en YouTube">
              <input
                className="sd-ref-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                maxLength={120}
                aria-label="Qué buscar en YouTube"
                data-testid="yt-search-input"
              />
              <button type="submit" className="ga-pill" data-tone="accent" disabled={searching || !query.trim()} data-testid="yt-search">
                <Search size={13} /> {searching ? 'BUSCANDO...' : 'BUSCAR'}
              </button>
            </form>
          ) : (
            <div className="sd-note">Entra con tu cuenta de nube para buscar en YouTube desde aquí. Mientras tanto, pega el enlace.</div>
          )}
          {searchError && (
            <div role="alert" className="sd-note sd-warn" data-testid="yt-search-error">
              {searchError}
            </div>
          )}
          {hits && hits.length === 0 && <div className="sd-note">Sin resultados. Prueba con otras palabras o pega el enlace.</div>}
          {hits && hits.length > 0 && (
            <ul className="sd-list sd-ref-hits" aria-label="Resultados de YouTube">
              {hits.map((h) => (
                <li key={h.videoId}>
                  <button
                    type="button"
                    className="sd-list-row sd-list-button sd-ref-hit"
                    onClick={() => choose({ videoId: h.videoId, title: h.title, channel: h.channel })}
                    data-testid="yt-search-hit"
                  >
                    {h.thumbnail ? <img src={h.thumbnail} alt="" width={96} height={54} loading="lazy" /> : <span className="sd-ref-thumb" aria-hidden="true" />}
                    <span className="sd-ref-hit-text">
                      <span className="sd-list-main">{h.title}</span>
                      <span className="sd-list-sub">{h.channel}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <form className="sd-ref-row" onSubmit={paste} aria-label="Pegar enlace de YouTube">
            <input
              className="sd-ref-input"
              value={link}
              onChange={(e) => {
                setLink(e.target.value)
                setLinkError(null)
              }}
              placeholder="https://youtu.be/..."
              aria-label="Enlace de YouTube"
              data-testid="yt-link-input"
            />
            <button type="submit" className="ga-pill" disabled={!link.trim()} data-testid="yt-link-save">
              <Link2 size={13} /> USAR ENLACE
            </button>
          </form>
          {linkError && (
            <div role="alert" className="sd-note sd-warn" data-testid="yt-link-error">
              {linkError}
            </div>
          )}
          {changing && (
            <div className="sd-actions sd-actions-end">
              <button type="button" className="ga-pill" data-tone="ghost" onClick={() => setChanging(false)}>
                CANCELAR
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
