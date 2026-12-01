/**
 * Al compartir una banda (HubContext.shareActiveBand) el Hub le da un id nuevo, y las sesiones del
 * Estudio que se guardaron mientras era personal quedan en el workspace 'me' de quien la creo,
 * invisibles para los demas integrantes. Aqui se pasan a la banda las que parten de una de sus
 * canciones: esas son de ella con seguridad. Las maquetas libres (o de otras bandas personales)
 * se quedan en 'me'; se pueden pasar a mano desde ESTUDIO > "En tu espacio personal".
 */
import { stemCloudTarget } from '../stemCloudConfig'
import { studioEnabled } from './flag'

export interface ShareMigrationResult {
  moved: number
  failed: number
}

export async function moveSongSessionsToBand(bandId: string, songIds: ReadonlySet<string>): Promise<ShareMigrationResult> {
  const result: ShareMigrationResult = { moved: 0, failed: 0 }
  if (!studioEnabled() || songIds.size === 0) return result
  const cloud = stemCloudTarget(bandId)
  if (!cloud) return result
  // Import dinamico: el modulo del Estudio es grande y solo hace falta en este momento.
  const { listSessionEntries, movePersonalSessionToBand } = await import('../../components/studio/studioState')
  const { entries } = await listSessionEntries('me', stemCloudTarget('me'))
  for (const entry of entries) {
    if (!entry.songId || !songIds.has(entry.songId)) continue
    try {
      await movePersonalSessionToBand(entry, bandId, cloud)
      result.moved++
    } catch {
      result.failed++
    }
  }
  return result
}
