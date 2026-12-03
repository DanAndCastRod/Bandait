import React, { useEffect, useRef } from 'react'
import { CloudDownload, CornerDownRight, EyeOff, ListMusic, RotateCcw, SkipBack, SkipForward } from 'lucide-react'
import { isPlayable, transitionLabel, unplayableReason, type QueueEntry } from '../../services/rehearsalQueue'
import type { Playlist } from '../../types/hub'

interface Props {
  playlists: readonly Playlist[]
  playlistId: string | null
  onPlaylist: (id: string) => void
  queue: readonly QueueEntry[]
  /** Indice del item que suena (o esta cargado), -1 si ninguno se puede tocar. */
  current: number
  onJump: (index: number) => void
  onPrev: (() => void) | null
  onNext: (() => void) | null
  onToggleSkip: (itemId: string) => void
  /** Bajar los stems de la nube (null si no hay nube de la banda). */
  onDownload: ((songId: string) => void) | null
  download: { songId: string; done: number; total: number } | null
  downloadError: string | null
  checkingCloud: boolean
}

/**
 * Cola del modo Setlist de ENSAYO: elegir el setlist, ver el orden (la actual marcada, las que
 * vienen con su transicion de entrada), bajar de la nube las que no tienen stems aqui y saltar
 * las que no se quieren ensayar. Tocar un item lleva la cola a el.
 */
export const SetlistQueuePanel: React.FC<Props> = ({
  playlists,
  playlistId,
  onPlaylist,
  queue,
  current,
  onJump,
  onPrev,
  onNext,
  onToggleSkip,
  onDownload,
  download,
  downloadError,
  checkingCloud,
}) => {
  const listRef = useRef<HTMLOListElement>(null)

  // El item actual queda a la vista dentro de la lista (sin mover la pagina).
  useEffect(() => {
    const list = listRef.current
    const item = list?.querySelector<HTMLElement>(`[data-index="${Math.max(0, current)}"]`)
    if (!list || !item) return
    const top = item.offsetTop - list.offsetTop - list.clientHeight / 2 + item.offsetHeight / 2
    list.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
  }, [current, queue.length])

  if (playlists.length === 0) {
    return (
      <section className="rq" data-testid="rehearsal-queue" aria-label="Cola del setlist">
        <p className="rq-empty">Esta banda no tiene setlists. Arma uno en Setlists y vuelve a ensayarlo en orden.</p>
      </section>
    )
  }

  const playable = queue.filter(isPlayable).length

  return (
    <section className="rq" data-testid="rehearsal-queue" aria-label="Cola del setlist">
      <div className="rq-head">
        <div className="rq-pick">
          <label htmlFor="rehearsal-setlist" className="rq-label">
            SETLIST
          </label>
          <select
            id="rehearsal-setlist"
            data-testid="rehearsal-setlist-select"
            className="stx-field rq-select"
            value={playlistId ?? ''}
            onChange={(e) => onPlaylist(e.target.value)}
          >
            {playlists.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.songs.length} {p.songs.length === 1 ? 'tema' : 'temas'}
              </option>
            ))}
          </select>
        </div>
        <div className="rq-nav" role="group" aria-label="Moverse en la cola">
          <button type="button" className="ga-pill rh-touch" data-testid="rehearsal-queue-prev" aria-label="Tema anterior" disabled={!onPrev} onClick={() => onPrev?.()}>
            <SkipBack size={14} />
          </button>
          <button type="button" className="ga-pill rh-touch" data-testid="rehearsal-queue-next" aria-label="Tema siguiente" disabled={!onNext} onClick={() => onNext?.()}>
            <SkipForward size={14} />
          </button>
        </div>
      </div>

      <p className="rq-summary" data-testid="rehearsal-queue-summary">
        {queue.length === 0
          ? 'Este setlist está vacío.'
          : `${playable} de ${queue.length} ${queue.length === 1 ? 'tema se puede' : 'temas se pueden'} ensayar aquí.${checkingCloud ? ' Consultando la nube...' : ''}`}
      </p>

      {queue.length > 0 && (
        <ol ref={listRef} className="rq-list">
          {queue.map((e, i) => {
            const state = i === current ? 'current' : current >= 0 && i < current ? 'past' : 'next'
            const ok = isPlayable(e)
            const reason = unplayableReason(e)
            const downloading = download?.songId === e.songId
            return (
              <li
                key={e.itemId}
                className="rq-item"
                data-index={i}
                data-state={state}
                data-playable={ok ? 'true' : 'false'}
                data-testid="rehearsal-queue-item"
                aria-current={state === 'current' ? 'true' : undefined}
              >
                <button type="button" className="rq-item-main" disabled={!ok || i === current} onClick={() => onJump(i)} aria-label={`${i + 1}. ${e.title}${ok ? '' : `: ${reason ?? ''}`}`}>
                  <span className="rq-num">{String(i + 1).padStart(2, '0')}</span>
                  <span className="rq-text">
                    <span className="rq-title">{e.title}</span>
                    <span className="rq-meta">
                      {i > 0 && <CornerDownRight size={11} aria-hidden="true" />}
                      {i === 0 ? 'Abre el setlist' : transitionLabel(e)}
                    </span>
                  </span>
                  {state === 'current' && <span className="ga-chip rq-now">AHORA</span>}
                </button>
                {!ok && (
                  <div className="rq-item-extra">
                    <span className="rq-reason" data-testid="rehearsal-queue-missing">
                      {reason}
                    </span>
                    {e.inLibrary && !e.local && e.cloud && onDownload && (
                      <button
                        type="button"
                        className="ga-pill rh-touch"
                        data-size="sm"
                        data-testid="rehearsal-queue-download"
                        disabled={!!download}
                        onClick={() => onDownload(e.songId)}
                      >
                        <CloudDownload size={13} /> {downloading ? `BAJANDO ${download?.done ?? 0}/${download?.total ?? 0}` : 'BAJAR'}
                      </button>
                    )}
                  </div>
                )}
                {e.inLibrary && e.local && (
                  <button
                    type="button"
                    className="ga-pill rh-touch rq-skip"
                    data-size="sm"
                    data-tone="ghost"
                    data-testid="rehearsal-queue-skip"
                    aria-pressed={e.skipped}
                    aria-label={e.skipped ? `Volver a incluir ${e.title}` : `Saltar ${e.title}`}
                    onClick={() => onToggleSkip(e.itemId)}
                  >
                    {e.skipped ? <RotateCcw size={13} /> : <EyeOff size={13} />} {e.skipped ? 'INCLUIR' : 'SALTAR'}
                  </button>
                )}
              </li>
            )
          })}
        </ol>
      )}
      {downloadError && (
        <div role="alert" className="rq-error">
          {downloadError}
        </div>
      )}
      {queue.length > 0 && playable === 0 && (
        <p className="rq-empty">
          <ListMusic size={14} aria-hidden="true" /> Ninguno de estos temas tiene stems en este equipo. Bájalos de la nube o cárgalos en Canciones y Stems.
        </p>
      )}
    </section>
  )
}
