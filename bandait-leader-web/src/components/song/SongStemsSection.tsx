import React, { useEffect, useState } from 'react'
import { AudioLines, Mic, Trash2, Upload, X } from 'lucide-react'
import type { Song } from '../../types/hub'
import { useGlobalAudioEngine } from '../../context/globalAudioContextCore'
import { deleteStemTrack, StemStoreError, updateStemMeta } from '../../services/stemStore'
import { defaultLabels, formatBytes } from '../../services/stemImport'
import { KNOWN_STEM_ROLES, type StemRole } from '../../services/stemNames'
import { StemImporter } from '../StemImporter'
import { StemCloudBar } from '../StemCloudBar'
import { SplitUpload } from '../SplitUpload'
import { StemDeleteModal } from './StemDeleteModal'
import { manifestOf, type StemDeleteRequest, type StemLibrary } from '../../hooks/useStemLibrary'
import { stemRoleLabel } from '../../services/stemNames'
import { leaderCanPlay, manifestMatchesRecord } from '../../services/stemCloud'

interface Props {
  song: Song
  lib: StemLibrary
  /** Abre Ensayo con esta cancion (alli se practica: mute, solo, repetir seccion). */
  onRehearse: () => void
  /** Abrir el importador aunque la cancion ya tenga stems (CTA "Subir o separar audio"). */
  startImporting?: boolean
}

/**
 * Stems de UNA cancion dentro de su ficha: lo que hay en este equipo y en la nube, importar,
 * separar con Music AI, subir, descargar y borrar. No reproduce: la practica es de Ensayo.
 */
export const SongStemsSection: React.FC<Props> = ({ song, lib, onRehearse, startImporting = false }) => {
  const { records, target, canEditCloud } = lib
  const [importing, setImporting] = useState(startImporting)
  const [deleting, setDeleting] = useState<StemDeleteRequest | null>(null)
  const record = records ? records.get(song.id) ?? null : null
  const songCloud = lib.songCloud(song.id)
  const cloudState = lib.cloudStateOf(song.id)
  const cloudManifest = manifestOf(cloudState)
  const { ensureCloudChecked } = lib
  const audio = useGlobalAudioEngine()
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)
  const [metaError, setMetaError] = useState<string | null>(null)

  // Rol y quitar una pista: lo que hacia el viejo reproductor de STEMS Y PISTAS, sin reescribir el audio.
  const changeRole = (trackId: string, role: StemRole) => {
    if (!record) return
    const others = record.tracks.filter((t) => t.id !== trackId).map((t) => t.label)
    const [label] = defaultLabels([role], others)
    setMetaError(null)
    void updateStemMeta(song.id, { tracks: [{ id: trackId, role, label }] })
      .then((next) => {
        if (next) lib.setRecord(song.id, next)
      })
      .catch((err) => setMetaError(err instanceof StemStoreError ? err.message : 'No se pudo cambiar el rol.'))
  }

  const removeTrack = (trackId: string) => {
    setConfirmRemove(null)
    setMetaError(null)
    void deleteStemTrack(song.id, trackId)
      .then((next) => {
        // El reproductor global tenia la lista vieja: se suelta y Ensayo la vuelve a cargar.
        audio.releaseStem(song.id)
        lib.setRecord(song.id, next)
      })
      .catch((err) => setMetaError(err instanceof StemStoreError ? err.message : 'No se pudo quitar la pista.'))
  }

  useEffect(() => {
    ensureCloudChecked(song.id)
  }, [ensureCloudChecked, song.id])

  const showImporter = records !== null && (importing || !record)
  const inSync = !!cloudManifest && !!record && manifestMatchesRecord(cloudManifest, record)
  const leaderUnplayable = record ? record.tracks.filter((t) => !leaderCanPlay(t.fileName)).map((t) => t.fileName) : []
  const totalBytes = record ? record.tracks.reduce((n, t) => n + t.size, 0) : 0
  const importerCloudNote = songCloud
    ? canEditCloud
      ? 'Al guardar se suben también a la nube de la banda. El líder solo reproduce MP3, WAV, FLAC u OGG (no M4A).'
      : 'Solo el Owner o el Director musical pueden subir stems a la nube de esta banda: estos quedan en este equipo.'
    : null

  return (
    <section className="sd-card" aria-labelledby="sd-stems-title" data-testid="song-detail-stems">
      <div className="sd-card-head">
        <h3 id="sd-stems-title" className="sd-card-title">
          <AudioLines size={16} aria-hidden="true" /> Stems
        </h3>
        <span className="sd-card-meta" data-testid="song-detail-stems-summary">
          {records === null
            ? 'Leyendo stems guardados...'
            : record
              ? `${record.tracks.length} ${record.tracks.length === 1 ? 'stem' : 'stems'} en este equipo · ${formatBytes(totalBytes)}`
              : 'Sin stems en este equipo'}
        </span>
      </div>
      <p className="sd-note">
        {target
          ? 'Se guardan en este navegador y en la nube de la banda, de donde los descargan los demás integrantes y el líder.'
          : 'Los archivos quedan solo en este navegador.'}{' '}
        Para practicar con ellos (silenciar, solo, repetir una sección) usa Ensayo.
      </p>

      {lib.listError && (
        <div role="alert" className="ga-alert">
          {lib.listError}
        </div>
      )}

      {songCloud && records !== null && (
        <StemCloudBar
          state={cloudState}
          hasLocal={!!record}
          inSync={inSync}
          canEdit={canEditCloud}
          leaderUnplayable={leaderUnplayable}
          onUpload={() => void lib.uploadSong(song.id)}
          onDownload={() => void lib.downloadSong(song.id)}
          onRetry={() => ensureCloudChecked(song.id, true)}
          onDeleteCloud={() => setDeleting({ songId: song.id, title: song.title, local: false, cloud: true })}
        />
      )}

      {record && (
        <>
          <ul className="sd-stem-list" aria-label="Stems guardados en este equipo">
            {record.tracks.map((t) => (
              <li key={t.id} className="sd-stem-row" data-testid="song-stem-row" data-role={t.role} data-file={t.fileName}>
                <select
                  className="stx-field sd-stem-role"
                  value={t.role}
                  aria-label={`Rol de ${t.label}`}
                  data-testid="song-stem-role"
                  onChange={(e) => changeRole(t.id, e.target.value as StemRole)}
                >
                  {t.role === 'unknown' && <option value="unknown">{stemRoleLabel('unknown')}</option>}
                  {KNOWN_STEM_ROLES.map((role) => (
                    <option key={role} value={role}>
                      {stemRoleLabel(role)}
                    </option>
                  ))}
                </select>
                <span className="sd-stem-name">{t.label}</span>
                <span className="sd-stem-file">{t.fileName}</span>
                <span className="sd-stem-size">{formatBytes(t.size)}</span>
                {confirmRemove === t.id ? (
                  <span className="sd-stem-confirm">
                    <button type="button" className="ga-pill" data-size="sm" data-tone="danger" data-testid="song-stem-remove-confirm" onClick={() => removeTrack(t.id)}>
                      QUITAR
                    </button>
                    <button type="button" className="ga-pill" data-size="sm" data-tone="ghost" onClick={() => setConfirmRemove(null)}>
                      CANCELAR
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="ga-pill sd-stem-remove"
                    data-size="sm"
                    data-tone="danger-ghost"
                    aria-label={`Quitar ${t.label}`}
                    data-testid="song-stem-remove"
                    onClick={() => setConfirmRemove(t.id)}
                  >
                    <X size={13} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {metaError && (
            <div role="alert" className="ga-alert" data-testid="song-stem-error">
              {metaError}
            </div>
          )}
          <div className="sd-actions">
            <button type="button" className="ga-pill" data-tone="accent" onClick={onRehearse} data-testid="song-detail-stems-rehearse">
              <Mic size={14} /> PRACTICAR EN ENSAYO
            </button>
            <button type="button" className="ga-pill" onClick={() => setImporting((v) => !v)} aria-expanded={importing} data-testid="stem-import-more">
              <Upload size={14} /> {importing ? 'CERRAR IMPORTACIÓN' : 'IMPORTAR MÁS'}
            </button>
            <button
              type="button"
              className="ga-pill"
              data-tone="danger-ghost"
              data-testid="stem-delete-song"
              onClick={() =>
                setDeleting({
                  songId: song.id,
                  title: song.title,
                  local: true,
                  cloud: songCloud && canEditCloud && !!cloudManifest,
                })
              }
            >
              <Trash2 size={14} /> BORRAR STEMS
            </button>
          </div>
        </>
      )}

      {showImporter && (
        <StemImporter
          key={song.id}
          song={song}
          existingLabels={record?.tracks.map((t) => t.label) ?? []}
          cloudNote={importerCloudNote}
          onSaved={(next) => {
            lib.setRecord(song.id, next)
            setImporting(false)
            if (songCloud && canEditCloud) void lib.uploadSong(song.id)
          }}
          onCancel={record ? () => setImporting(false) : undefined}
        />
      )}

      {showImporter && songCloud && canEditCloud && target && (
        <SplitUpload
          key={`split:${song.id}`}
          song={song}
          target={target}
          cloudStemCount={cloudState === undefined ? null : cloudManifest ? cloudManifest.stems.length : 0}
          hasLocal={!!record}
          // Sin stems en este equipo, la cola los baja e importa al terminar.
          importLocal={!record}
          hint="¿No tienes los stems? Sube el audio completo y Music AI lo separa en voz, batería, bajo, guitarras, teclados y otros."
          onLocalReplaced={(next) => {
            lib.setRecord(song.id, next)
            setImporting(false)
          }}
        />
      )}

      {deleting && <StemDeleteModal request={deleting} onConfirm={lib.deleteStems} onClose={() => setDeleting(null)} />}
    </section>
  )
}
