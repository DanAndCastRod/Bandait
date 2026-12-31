import { sessionsForSong } from '../songLinks'
import { requestStudioSession } from './openRequest'

const MAX_WAIT_MS = 800

/**
 * Pide al Estudio abrir la sesion mas reciente de la cancion guardada en este equipo. Si no hay o
 * la lectura tarda, no pide nada y el Estudio muestra su lista. Nunca lanza.
 */
export async function requestLatestSongSession(songId: string, bandId: string, band: string, songIds: readonly string[]): Promise<void> {
  try {
    const find = import('../../components/studio/studioState').then(({ listSessionEntries }) => listSessionEntries(band, null, new Set(songIds)))
    const result = await Promise.race([find, new Promise<null>((done) => setTimeout(() => done(null), MAX_WAIT_MS))])
    if (!result) return
    const latest = sessionsForSong(songId, result.entries).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
    if (latest) requestStudioSession(latest.id, bandId)
  } catch {
    // Sin IndexedDB el Estudio explica el problema en su propia pantalla.
  }
}
