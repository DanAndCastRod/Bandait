import { useEffect, useMemo, useState } from 'react'
import type { CloudTarget } from '../../services/stemCloud'
import { sessionsForSong } from '../../services/songLinks'

/** Una sesion del Estudio de la cancion, en este equipo, en la nube o en ambos. */
export interface SongSession {
  id: string
  title: string
  updatedAt: string
  local: boolean
  cloud: boolean
}

export interface SongSessionsState {
  /** null mientras se leen. */
  sessions: SongSession[] | null
  /** La nube del Estudio no respondio (las de este equipo salen igual). */
  cloudError: string | null
  /** No se pudo leer nada. */
  error: string | null
}

/**
 * Sesiones del Estudio que guardan `songId`: las de este equipo y, con nube, las de la banda. Usa
 * el mismo catalogo que la pantalla de inicio del Estudio (listSessionEntries), cargado bajo
 * demanda para no meter el codigo del Estudio en el arranque del Hub.
 */
export function useSongStudioSessions(
  songId: string,
  band: string,
  cloud: CloudTarget | null,
  bandSongIds: readonly string[],
  enabled: boolean
): SongSessionsState {
  const [state, setState] = useState<SongSessionsState & { key: string }>({ sessions: null, cloudError: null, error: null, key: '' })
  const idsKey = useMemo(() => [...bandSongIds].sort().join('\0'), [bandSongIds])
  const key = `${songId}|${band}|${cloud ? 'cloud' : 'local'}|${idsKey}`

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    const ids = new Set(idsKey ? idsKey.split('\0') : [])
    import('../studio/studioState')
      .then(({ listSessionEntries }) => listSessionEntries(band, cloud, ids))
      .then((result) => {
        if (cancelled) return
        const sessions = sessionsForSong(songId, result.entries).map((e) => ({
          id: e.id,
          title: e.title,
          updatedAt: e.updatedAt,
          local: e.local !== null,
          cloud: e.cloud !== null,
        }))
        setState({ sessions, cloudError: result.cloudError, error: result.localError ?? null, key })
      })
      .catch(() => {
        if (!cancelled) setState({ sessions: [], cloudError: null, error: 'No se pudieron leer las sesiones del Estudio.', key })
      })
    return () => {
      cancelled = true
    }
  }, [enabled, songId, band, cloud, idsKey, key])

  // Mientras llega la lista de otra cancion o banda, no se muestra la anterior.
  if (state.key !== key) return { sessions: null, cloudError: null, error: null }
  return state
}
