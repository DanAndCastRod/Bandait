import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRightLeft } from 'lucide-react'
import type { CloudTarget } from '../../services/stemCloud'
import { stemCloudTarget } from '../../services/stemCloudConfig'
import type { Song } from '../../types/hub'
import { errorText, listSessionEntries, movePersonalSessionToBand, type SessionEntry } from './studioState'

interface Props {
  /** uuid de la banda compartida activa. */
  band: string
  bandName: string
  /** Nube del Estudio de la banda (no la personal). */
  cloud: CloudTarget
  songs: readonly Song[]
  /** Ids que ya estan en la lista de la banda: no se ofrecen. */
  bandSessionIds: ReadonlySet<string>
  /** Cambia cuando la lista de la banda se recarga: vuelve a leer las personales. */
  refreshKey: unknown
  /** Despues de trasladar una sesion: recargar la lista de la banda y avisar a los demas. */
  onMoved: (entry: SessionEntry) => void
}

function formatWhen(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? 'sin fecha' : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

/**
 * Sesiones del workspace personal ('me') que se pueden pasar a la banda compartida activa
 * (STUDIO_V2.md 3.2). Al compartir una banda el Hub le da un id nuevo: lo que el Estudio guardo
 * mientras era personal sigue en 'me' y los demas integrantes no lo ven. Solo se monta para quien
 * puede colaborar en el Estudio de la banda; no se muestra si no hay nada que trasladar.
 */
export const StudioPersonalSessions: React.FC<Props> = ({ band, bandName, cloud, songs, bandSessionIds, refreshKey, onMoved }) => {
  const personalCloud = useMemo(() => stemCloudTarget('me'), [])
  const [entries, setEntries] = useState<SessionEntry[]>([])
  const [movingId, setMovingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(
    () =>
      listSessionEntries('me', personalCloud).then(
        (result) => setEntries(result.entries),
        () => setEntries([])
      ),
    [personalCloud]
  )

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  const songIds = useMemo(() => new Set(songs.map((s) => s.id)), [songs])
  // Primero las que parten de una cancion de esta banda: son de ella con seguridad.
  const visible = useMemo(
    () =>
      entries
        .filter((e) => !bandSessionIds.has(e.id))
        .map((e) => ({ entry: e, ofBand: e.songId !== null && songIds.has(e.songId) }))
        .sort((a, b) => Number(b.ofBand) - Number(a.ofBand)),
    [entries, bandSessionIds, songIds]
  )

  if (visible.length === 0 && !notice && !error) return null

  const move = async (entry: SessionEntry) => {
    if (movingId) return
    setMovingId(entry.id)
    setError(null)
    setNotice(null)
    try {
      const result = await movePersonalSessionToBand(entry, band, cloud)
      setNotice(
        result.pendingUpload
          ? `"${entry.title}" pasó a ${bandName}. Solo estaba en este equipo: ábrela para que se suba a la nube de la banda.`
          : `"${entry.title}" pasó a ${bandName}: ya la ven los demás integrantes.`
      )
      onMoved(entry)
      await load()
    } catch (err) {
      setError(errorText(err, 'No se pudo pasar la sesión a la banda.'))
    } finally {
      setMovingId(null)
    }
  }

  return (
    <section className="stu-card" aria-label="Sesiones de tu espacio personal" data-testid="studio-personal" style={{ marginTop: '12px' }}>
      <span className="stu-label">En tu espacio personal</span>
      <p className="stu-help">
        Estas sesiones se guardaron cuando la banda todavía no era compartida (o en otra banda personal), así que solo las ves tú. Pásalas a {bandName} para que el resto de la banda las vea y colabore. Se trasladan con sus audios y su historial de versiones.
      </p>
      {error && (
        <div className="stu-notice" data-tone="error" role="alert">
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="stu-notice" data-tone="info" role="status" data-testid="studio-personal-notice">
          <span>{notice}</span>
        </div>
      )}
      {visible.length > 0 && (
        <ul className="stu-list">
          {visible.map(({ entry, ofBand }) => {
            const song = entry.songId ? songs.find((s) => s.id === entry.songId) : undefined
            return (
              <li key={entry.id} data-testid={`studio-personal-${entry.id}`}>
                <div className="stu-item">
                  <span className="stu-row" style={{ cursor: 'default' }}>
                    <span className="stu-row-title">{entry.title}</span>
                    <span className="stu-row-meta">
                      <span>{song ? song.title : entry.songId ? 'Canción de otra banda' : 'Maqueta libre'}</span>
                      <span>{formatWhen(entry.updatedAt)}</span>
                      {ofBand && (
                        <span className="stu-badge" data-tone="sel">
                          DE ESTA BANDA
                        </span>
                      )}
                      {entry.local && <span className="stu-badge">EQUIPO</span>}
                      {entry.cloud && <span className="stu-badge">NUBE PERSONAL</span>}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="stu-btn"
                    disabled={movingId !== null}
                    onClick={() => void move(entry)}
                    data-testid="studio-personal-move"
                    title={`Pasar a ${bandName}`}
                  >
                    <ArrowRightLeft size={13} />
                    {movingId === entry.id ? 'PASANDO...' : 'PASAR A LA BANDA'}
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
