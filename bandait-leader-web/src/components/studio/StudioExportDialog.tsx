import React, { useEffect, useMemo, useRef, useState } from 'react'
import { zipSync } from 'fflate'
import { AlertTriangle, CircleCheck, CloudUpload, Download, FileArchive, HardDriveDownload, ShieldCheck, Wrench, X } from 'lucide-react'
import { useHub } from '../../context/hubContextCore'
import { slugify } from '../../services/download'
import { CLOUD_MAX_FILE_BYTES, CLOUD_MAX_STEMS, getManifest, isCloudSongId, uploadStems } from '../../services/stemCloud'
import { cloudStemsChanged } from '../../services/stemCloudEvents'
import { formatBytes } from '../../services/stemImport'
import type { StemRole } from '../../services/stemNames'
import { saveStemSong, type StemSongRecord } from '../../services/stemStore'
import { bounce, bounceStageBuses } from '../../services/studio/bounce'
import { trackHasSound } from '../../services/studio/graph'
import { sessionToNewSong, studioToSongPatch } from '../../services/studio/songStudioBridge'
import {
  applyFlightCheckFixesToSession,
  detectPotentialBleedTracks,
  planStageBuses,
  type StageBusRouting,
  type StageFlightCheckReport,
} from '../../services/studio/stageFlightCheck'
import type { BounceFile, LoopRegionS, WavBitDepth } from '../../services/studio/types'
import { playlistItemFromSong } from '../../services/workspaceSchema'
import { HubModal } from '../HubModal'
import { errorText, formatTimecode, useStudio, type StudioPanelProps } from './studioState'

export type StudioExportMode = 'mix' | 'tracks' | 'buses'

interface Props extends StudioPanelProps {
  /** Cancion de la sesion (para "Publicar en la cancion"), o null si es una maqueta libre. */
  song: { id: string; title: string } | null
  /** Modo inicial al abrir el dialogo ('mix' por defecto; 'buses' al abrir desde Publicar al Show). */
  initialMode?: StudioExportMode
  onClose: () => void
}

interface ExportedFile {
  /** Nombre del archivo, con extension. */
  name: string
  label: string
  role: StemRole
  routing?: StageBusRouting
  file: BounceFile
}

interface Exported {
  mode: StudioExportMode
  /** true si cubre la sesion desde el segundo 0 (requisito para publicar como stems). */
  fullRange: boolean
  /** Audios de la sesion que no estaban cargados al exportar: sus clips no suenan en el resultado. */
  missingAudio: number
  files: ExportedFile[]
  flightCheck: StageFlightCheckReport | null
}

type Phase =
  | { kind: 'setup' }
  | { kind: 'rendering'; fraction: number }
  | { kind: 'done'; result: Exported }
  | { kind: 'checking'; result: Exported }
  | { kind: 'confirm'; result: Exported; cloudCount: number | null; resolvedSong: { id: string; title: string } }
  | { kind: 'publishing'; result: Exported; done: number; total: number }
  | { kind: 'published'; result: Exported; count: number; songTitle: string; localOnly?: boolean }
  | { kind: 'failed'; message: string; result: Exported | null }

function saveBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

function loudness(file: BounceFile): string {
  const lufs = Number.isFinite(file.lufs) ? `${file.lufs.toFixed(1)} LUFS` : 'silencio'
  const peak = Number.isFinite(file.truePeakDb) ? `pico real ${file.truePeakDb.toFixed(1)} dBTP` : 'sin pico'
  return `${lufs} · ${peak}`
}

/**
 * EXPORTAR Y PUBLICAR AL SHOW: mezcla estereo, pistas por separado o Buses de Escenario por rol
 * (Salidas 1-2 PA vs Salida 3 Clic/Guia In-Ear) con Flight Check Pre-Escenario (-16 LUFS uniforme,
 * compatibilidad Mono PA, aislamiento de Guia/Clic), sincronizacion de ficha de cancion y promocion
 * directa de maquetas libres en una sola operacion.
 */
export const StudioExportDialog: React.FC<Props> = ({ controller, song, initialMode = 'mix', onClose }) => {
  const {
    songs,
    playlists,
    sharing,
    saveSong,
    commitSongVersion,
    addSongToPlaylistById,
    setActiveSongId,
    registerSongStemsInWorkspace,
  } = useHub()
  const snap = useStudio(controller)
  const { session } = snap
  const loop = snap.engine.loop
  const [mode, setMode] = useState<StudioExportMode>(initialMode)
  const [bitDepth, setBitDepth] = useState<WavBitDepth>(24)
  const [onlyLoop, setOnlyLoop] = useState(false)
  const [includeMuted, setIncludeMuted] = useState(false)
  const [calibrateLoudness, setCalibrateLoudness] = useState(true)
  const [syncSongFicha, setSyncSongFicha] = useState(true)
  const [autoPopulateCues, setAutoPopulateCues] = useState(true)
  const [promoteArtist, setPromoteArtist] = useState('')
  const [targetPlaylistId, setTargetPlaylistId] = useState('')
  /** Con audios sin cargar, exportar pide una confirmacion explicita. */
  const [acceptIncomplete, setAcceptIncomplete] = useState(false)
  const missingAudio = snap.engine.missingAssetIds.length
  const [phase, setPhase] = useState<Phase>({ kind: 'setup' })
  const abortRef = useRef<AbortController | null>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  const linkedSong = useMemo(() => {
    const targetId = session.songId ?? song?.id ?? null
    if (!targetId) return null
    return songs.find((s) => s.id === targetId) ?? null
  }, [session.songId, song?.id, songs])

  const effectiveSongSummary = useMemo<{ id: string; title: string } | null>(
    () => (linkedSong ? { id: linkedSong.id, title: linkedSong.title } : song),
    [linkedSong, song],
  )

  useEffect(
    () => () => {
      abortRef.current?.abort()
    },
    [],
  )

  // La confirmacion de publicar pone el foco en CANCELAR: Enter no reemplaza nada por accidente.
  useEffect(() => {
    if (phase.kind === 'confirm') cancelRef.current?.focus({ preventScroll: true })
  }, [phase.kind])

  const busy = phase.kind === 'rendering' || phase.kind === 'checking' || phase.kind === 'publishing'
  const withAudio = session.tracks.filter(trackHasSound)
  const mutedCount = withAudio.filter((track) => track.mute).length
  const exportable = (mode === 'tracks' || mode === 'buses') && !includeMuted ? withAudio.filter((track) => !track.mute) : withAudio
  const audibleTracks = exportable.length
  const range: LoopRegionS | undefined = onlyLoop && loop ? loop : undefined

  const plannedBuses = useMemo(() => planStageBuses(session, { includeMuted }), [session, includeMuted])
  const preRenderBleeds = useMemo(() => detectPotentialBleedTracks(session, includeMuted), [session, includeMuted])

  const close = () => {
    abortRef.current?.abort()
    onClose()
  }

  const fixPreRenderBleeds = () => {
    if (preRenderBleeds.length === 0) return
    controller.run('Aislar guía/clic a Salida 3 In-Ear', (cur) => {
      const fixed = applyFlightCheckFixesToSession(cur, { bleedFindings: preRenderBleeds, monoOffenders: [] })
      return fixed.session
    })
    controller.notify('info', 'Pista(s) de guía/clic aisladas a Salida 3 / In-Ear.')
  }

  const run = async () => {
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setPhase({ kind: 'rendering', fraction: 0 })
    try {
      const current = controller.snapshot().session
      const base = slugify(current.title)

      if (mode === 'buses') {
        const busRes = await bounceStageBuses(current, controller.engine.getBuffers(), {
          bitDepth,
          sampleRate: current.sampleRate,
          range,
          includeMuted,
          calibrateLoudness,
          signal: ctrl.signal,
          onProgress: (fraction) => {
            if (!ctrl.signal.aborted) setPhase({ kind: 'rendering', fraction })
          },
        })
        if (ctrl.signal.aborted) return
        const files: ExportedFile[] = busRes.buses.map((b) => ({
          name: `${b.fileNameBase}.wav`,
          label: b.label,
          role: b.role,
          routing: b.routing,
          file: b,
        }))
        setPhase({
          kind: 'done',
          result: {
            mode: 'buses',
            fullRange: range === undefined || range.startS === 0,
            missingAudio: controller.snapshot().engine.missingAssetIds.length,
            files,
            flightCheck: busRes.flightCheck,
          },
        })
        return
      }

      const bounceResult = await bounce(current, controller.engine.getBuffers(), {
        mode,
        bitDepth,
        sampleRate: current.sampleRate,
        range,
        trackIds:
          mode === 'tracks'
            ? current.tracks.filter((track) => trackHasSound(track) && (includeMuted || !track.mute)).map((track) => track.id)
            : undefined,
        signal: ctrl.signal,
        onProgress: (fraction) => {
          if (!ctrl.signal.aborted) setPhase({ kind: 'rendering', fraction })
        },
      })
      if (ctrl.signal.aborted) return
      const files: ExportedFile[] =
        bounceResult.mode === 'mix'
          ? [{ name: `${base}_mezcla_${bitDepth}bit.wav`, label: 'Mezcla', role: 'unknown', file: bounceResult.mix }]
          : bounceResult.tracks.map((track, index) => ({
              name: `${String(index + 1).padStart(2, '0')}_${slugify(track.name)}.wav`,
              label: track.name,
              role: track.role,
              file: track,
            }))
      setPhase({
        kind: 'done',
        result: {
          mode: bounceResult.mode,
          fullRange: range === undefined || range.startS === 0,
          missingAudio: controller.snapshot().engine.missingAssetIds.length,
          files,
          flightCheck: null,
        },
      })
    } catch (err) {
      if (ctrl.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        setPhase({ kind: 'setup' })
        return
      }
      setPhase({ kind: 'failed', message: errorText(err, 'No se pudo exportar.'), result: null })
    }
  }

  const fixFlightCheckAndRerun = async (report: StageFlightCheckReport) => {
    const current = controller.snapshot().session
    const fixed = applyFlightCheckFixesToSession(current, report)
    if (fixed.appliedCount === 0) return
    controller.run('Corregir Flight Check FOH', () => fixed.session)
    controller.notify('info', fixed.summaries.join(' · '))
    await run()
  }

  const downloadAll = (result: Exported) => {
    if (result.files.length === 1) {
      saveBlob(result.files[0].name, result.files[0].file.blob)
      return
    }
    void (async () => {
      try {
        const entries: Record<string, [Uint8Array, { level: 0 }]> = {}
        for (const item of result.files) entries[item.name] = [new Uint8Array(await item.file.blob.arrayBuffer()), { level: 0 }]
        const zipped = zipSync(entries)
        const suffix = result.mode === 'buses' ? 'buses_show' : 'pistas'
        saveBlob(`${slugify(session.title)}_${suffix}.zip`, new Blob([zipped as Uint8Array<ArrayBuffer>], { type: 'application/zip' }))
      } catch {
        controller.notify('error', 'No se pudo armar el ZIP (puede faltar memoria). Descarga las pistas una por una.')
      }
    })()
  }

  const ensureSongAndSyncFicha = (): { id: string; title: string } | null => {
    const current = controller.snapshot().session
    if (linkedSong) {
      if (syncSongFicha && sharing.activeCanEdit) {
        const patch = studioToSongPatch(linkedSong, current, undefined, undefined, { autoPopulateCues })
        if (patch.changed && patch.lyricsRemoved.length === 0) {
          commitSongVersion(linkedSong.id, 'Antes de publicar stems desde el Estudio')
          saveSong(patch.updatedSong)
        }
        if (targetPlaylistId) {
          const pl = playlists.find((p) => p.id === targetPlaylistId)
          if (pl && !pl.songs.some((it) => it.songId === linkedSong.id)) {
            addSongToPlaylistById(pl.id, playlistItemFromSong(patch.updatedSong))
          }
        }
      }
      return { id: linkedSong.id, title: linkedSong.title }
    }
    if (effectiveSongSummary) {
      return effectiveSongSummary
    }
    if (!sharing.activeCanEdit) return null
    const created = sessionToNewSong(current, { artist: promoteArtist.trim(), autoPopulateCues })
    saveSong(created)
    if (targetPlaylistId) {
      const pl = playlists.find((p) => p.id === targetPlaylistId)
      if (pl) addSongToPlaylistById(pl.id, playlistItemFromSong(created))
    }
    controller.linkSongId(created.id)
    setActiveSongId(created.id)
    return { id: created.id, title: created.title }
  }

  const buildStemRecord = (result: Exported, songId: string): { record: StemSongRecord; blobs: Map<string, Blob> } => {
    const blobs = new Map<string, Blob>()
    const tracks = result.files.map((item, index) => {
      const id = `studio_${index}`
      blobs.set(id, item.file.blob)
      return { id, role: item.role, label: item.label, fileName: item.name, size: item.file.blob.size, mimeType: 'audio/wav' }
    })
    const record: StemSongRecord = { songId, offsetMs: 0, updatedAt: new Date().toISOString(), tracks }
    return { record, blobs }
  }

  const localStemBlock = (result: Exported): string | null => {
    if (!effectiveSongSummary && !sharing.activeCanEdit) return 'Solo Owner o Director musical pueden promover esta maqueta a canción.'
    if (result.missingAudio > 0) return 'Faltan audios por cargar en este equipo.'
    if (!result.fullRange) return 'Exporta desde el compás 1 para guardar como stems.'
    if (result.flightCheck?.bleedFindings && result.flightCheck.bleedFindings.length > 0) {
      return 'Corrige primero la fuga de Guía/Clic hacia FOH en el Flight Check.'
    }
    return null
  }

  /** Motivo por el que no se puede publicar este resultado en la nube R2, o null si se puede. */
  const publishBlock = (result: Exported): string | null => {
    const localReason = localStemBlock(result)
    if (localReason) return localReason
    if (!controller.cloud) return 'Entra con tu cuenta de nube para publicar stems.'
    if (!sharing.activeCanEdit) return 'Solo el Owner o el Director musical pueden publicar stems oficiales en la nube.'
    if (effectiveSongSummary && !isCloudSongId(effectiveSongSummary.id)) return 'Esta canción no se puede usar en la nube de stems.'
    if (result.files.length > CLOUD_MAX_STEMS) return `La nube admite hasta ${CLOUD_MAX_STEMS} stems por canción.`
    if (result.files.some((item) => item.file.blob.size > CLOUD_MAX_FILE_BYTES)) return 'Un archivo pasa de 200 MB. Exporta en 16 bits.'
    return null
  }

  const saveLocalStems = async (result: Exported) => {
    const targetSong = ensureSongAndSyncFicha()
    if (!targetSong) return
    setPhase({ kind: 'publishing', result, done: 0, total: result.files.length })
    try {
      const newTracks = result.files.map((item) => ({
        role: item.role,
        label: item.label,
        fileName: item.name,
        blob: item.file.blob,
      }))
      const saved = await saveStemSong(targetSong.id, newTracks, 'replace', 0)
      if (sharing.activeCanEdit) {
        registerSongStemsInWorkspace(targetSong.id, targetSong.title, session.bpm, saved.tracks)
      }
      setPhase({ kind: 'published', result, count: saved.tracks.length, songTitle: targetSong.title, localOnly: true })
    } catch (err) {
      setPhase({ kind: 'failed', message: errorText(err, 'No se pudieron guardar los stems en este equipo.'), result })
    }
  }

  const askPublish = async (result: Exported) => {
    const cloud = controller.cloud
    if (!cloud) return
    const targetSong = ensureSongAndSyncFicha()
    if (!targetSong) return
    setPhase({ kind: 'checking', result })
    let cloudCount: number | null = null
    try {
      cloudCount = (await getManifest(cloud, targetSong.id))?.stems.length ?? 0
    } catch {
      // Sin esa consulta la confirmacion avisa igual que puede reemplazar stems.
    }
    setPhase({ kind: 'confirm', result, cloudCount, resolvedSong: targetSong })
  }

  const publish = async (result: Exported, resolvedSong: { id: string; title: string }) => {
    const cloud = controller.cloud
    if (!cloud) return
    setPhase({ kind: 'publishing', result, done: 0, total: result.files.length })
    try {
      const { record, blobs } = buildStemRecord(result, resolvedSong.id)
      const newTracks = result.files.map((item) => ({
        role: item.role,
        label: item.label,
        fileName: item.name,
        blob: item.file.blob,
      }))
      await saveStemSong(resolvedSong.id, newTracks, 'replace', 0)
      const manifest = await uploadStems(cloud, resolvedSong.id, { record, blobs, existing: null }, (done, total) =>
        setPhase({ kind: 'publishing', result, done, total }),
      )
      registerSongStemsInWorkspace(resolvedSong.id, resolvedSong.title, session.bpm, record.tracks)
      cloudStemsChanged({ band: cloud.band, songId: resolvedSong.id, manifest })
      setPhase({ kind: 'published', result, count: manifest.stems.length, songTitle: resolvedSong.title, localOnly: false })
    } catch (err) {
      setPhase({ kind: 'failed', message: errorText(err, 'No se pudieron publicar los stems.'), result })
    }
  }

  const result = 'result' in phase ? phase.result : null
  const localBlock = result ? localStemBlock(result) : null
  const block = result ? publishBlock(result) : null
  const availablePlaylists = useMemo(
    () =>
      effectiveSongSummary
        ? playlists.filter((pl) => !pl.songs.some((it) => it.songId === effectiveSongSummary.id))
        : playlists,
    [playlists, effectiveSongSummary],
  )

  return (
    <HubModal title="EXPORTAR / PUBLICAR AL SHOW" onClose={close} maxWidth="600px" testId="studio-export" closeOnEscape={!busy}>
      <div className="stu stu-export">
        {(phase.kind === 'setup' || phase.kind === 'rendering') && (
          <>
            <div className="stu-form-row">
              <span className="stu-label" id="studio-export-mode">
                Qué exportar
              </span>
              <div className="stu-seg" role="group" aria-labelledby="studio-export-mode">
                <button
                  type="button"
                  className="stu-btn"
                  data-on={mode === 'mix'}
                  aria-pressed={mode === 'mix'}
                  disabled={busy}
                  onClick={() => setMode('mix')}
                  data-testid="studio-export-mix"
                >
                  MEZCLA ESTÉREO
                </button>
                <button
                  type="button"
                  className="stu-btn"
                  data-on={mode === 'tracks'}
                  aria-pressed={mode === 'tracks'}
                  disabled={busy}
                  onClick={() => setMode('tracks')}
                  data-testid="studio-export-tracks"
                >
                  PISTAS SEPARADAS
                </button>
                <button
                  type="button"
                  className="stu-btn"
                  data-on={mode === 'buses'}
                  aria-pressed={mode === 'buses'}
                  disabled={busy}
                  onClick={() => setMode('buses')}
                  data-testid="studio-export-buses"
                >
                  BUSES DE ESCENARIO
                </button>
              </div>
              <p className="stu-help">
                {mode === 'mix'
                  ? 'Un WAV estéreo con todo lo que suena: efectos, reverb y master incluidos. Respeta mute y solo.'
                  : mode === 'tracks'
                    ? `Un WAV por pista con sonido (${audibleTracks}), después del fader y el paneo, sin reverb ni master.`
                    : `Agrupa pistas por rol (${plannedBuses.length} buses), aisla Guía/Clic para Salida 3 / In-Ear y ejecuta Flight Check FOH (-16 LUFS uniforme / -1.0 dBTP).`}
              </p>

              {mode === 'buses' && plannedBuses.length > 0 && (
                <div className="stu-result" data-testid="studio-export-bus-plan">
                  <strong>PLAN DE RUTEO A ESCENARIO</strong>
                  <ul style={{ margin: '4px 0 0', paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    {plannedBuses.map((b) => (
                      <li key={b.id}>
                        <strong>{b.label}</strong> ({b.trackNames.join(' + ')}) —{' '}
                        <span>{b.routing === 'inear_out3' ? 'SALIDA 3 / IN-EAR EXCLUSIVO' : 'SALIDAS 1-2 PA / FOH'}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {mode === 'buses' && preRenderBleeds.length > 0 && (
                <div className="stu-notice" data-tone="warn" role="alert" data-testid="studio-export-bleed-warn">
                  <span>
                    Alerta FOH: {preRenderBleeds.map((f) => `"${f.trackName}"`).join(', ')} parece guía/clic pero saldría por PA (Salidas 1-2).
                  </span>
                  <button type="button" className="stu-btn" data-size="small" onClick={fixPreRenderBleeds} data-testid="studio-export-fix-bleed">
                    <Wrench size={12} />
                    AISLAR A SALIDA 3
                  </button>
                </div>
              )}

              {mode === 'buses' && (
                <label className="stu-check">
                  <input
                    type="checkbox"
                    checked={calibrateLoudness}
                    disabled={busy}
                    onChange={(e) => setCalibrateLoudness(e.target.checked)}
                    data-testid="studio-export-calibrate"
                  />
                  <span>Calibrar suma FOH con ganancia uniforme a -16.0 LUFS y techo -1.0 dBTP (mantiene tu balance de mezcla).</span>
                </label>
              )}

              {(mode === 'tracks' || mode === 'buses') && mutedCount > 0 && (
                <label className="stu-check">
                  <input
                    type="checkbox"
                    checked={includeMuted}
                    disabled={busy}
                    onChange={(event) => setIncludeMuted(event.target.checked)}
                    data-testid="studio-export-muted"
                  />
                  <span>Incluir {mutedCount === 1 ? 'la pista en mute' : `las ${mutedCount} pistas en mute`}</span>
                </label>
              )}
            </div>
            <div className="stu-form-row">
              <span className="stu-label" id="studio-export-bits">
                Resolución
              </span>
              <div className="stu-seg" role="group" aria-labelledby="studio-export-bits">
                {([16, 24] as const).map((bits) => (
                  <button
                    key={bits}
                    type="button"
                    className="stu-btn"
                    data-on={bitDepth === bits}
                    aria-pressed={bitDepth === bits}
                    disabled={busy}
                    onClick={() => setBitDepth(bits)}
                    data-testid={`studio-export-${bits}`}
                  >
                    {bits} BITS
                  </button>
                ))}
              </div>
              <p className="stu-help">WAV a {session.sampleRate} Hz. 24 bits para seguir trabajando el audio; 16 bits pesa un tercio menos.</p>
            </div>
            {loop && (
              <label className="stu-check">
                <input type="checkbox" checked={onlyLoop} disabled={busy} onChange={(event) => setOnlyLoop(event.target.checked)} />
                <span>
                  Solo el tramo en repetición ({formatTimecode(loop.startS)} - {formatTimecode(loop.endS)}). Un tramo no se puede publicar como stems.
                </span>
              </label>
            )}
            {phase.kind === 'rendering' ? (
              <div className="stu-form-row" aria-live="polite">
                <span className="stu-label" data-testid="studio-export-status">
                  EXPORTANDO {Math.round(phase.fraction * 100)} %
                </span>
                <div className="stu-progress" aria-hidden="true">
                  <div style={{ transform: `scaleX(${phase.fraction})` }} />
                </div>
              </div>
            ) : null}
            {missingAudio > 0 && (
              <div className="stu-notice" data-tone="warn" role="alert" data-testid="studio-export-missing">
                <span>
                  {missingAudio === 1 ? 'Falta 1 audio de esta sesión en este equipo' : `Faltan ${missingAudio} audios de esta sesión en este equipo`}: sus
                  clips NO van a sonar en lo que exportes, y no se podrá publicar. Recarga la sesión para volver a bajarlos.
                </span>
                <label className="stu-check">
                  <input
                    type="checkbox"
                    checked={acceptIncomplete}
                    disabled={busy}
                    onChange={(event) => setAcceptIncomplete(event.target.checked)}
                    data-testid="studio-export-incomplete"
                  />
                  <span>Exportar igual, sin esos audios</span>
                </label>
              </div>
            )}
            <div className="stu-actions" data-align="end">
              <button type="button" className="stu-btn" data-tone="ghost" onClick={close}>
                {busy ? 'CANCELAR' : 'CERRAR'}
              </button>
              <button
                type="button"
                className="stu-btn"
                data-tone="primary"
                disabled={busy || audibleTracks === 0 || (missingAudio > 0 && !acceptIncomplete)}
                onClick={() => void run()}
                data-testid="studio-export-run"
              >
                <Download size={13} />
                {mode === 'buses' ? 'PROCESAR BUSES Y FLIGHT CHECK' : 'EXPORTAR'}
              </button>
            </div>
            {audibleTracks === 0 && (
              <p className="stu-help">
                {withAudio.length === 0
                  ? 'La sesión no tiene clips activos ni notas: no hay nada que exportar.'
                  : 'Todas las pistas con sonido están en mute: marca la casilla para incluirlas.'}
              </p>
            )}
          </>
        )}

        {phase.kind === 'failed' && (
          <div className="stu-notice" data-tone="error" role="alert" data-testid="studio-export-error">
            <span>{phase.message}</span>
          </div>
        )}
        {phase.kind === 'failed' && !phase.result && (
          <div className="stu-actions" data-align="end">
            <button type="button" className="stu-btn" data-tone="ghost" onClick={close}>
              CERRAR
            </button>
            <button type="button" className="stu-btn" onClick={() => setPhase({ kind: 'setup' })}>
              VOLVER
            </button>
          </div>
        )}

        {result && (
          <>
            {result.flightCheck && (
              <div className="stu-result" data-testid="studio-flight-check">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                  <strong style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {result.flightCheck.overall === 'ok' ? <ShieldCheck size={14} /> : <AlertTriangle size={14} />}
                    FLIGHT CHECK PRE-ESCENARIO ({result.flightCheck.overall === 'ok' ? 'LISTO PARA FOH' : result.flightCheck.overall === 'warn' ? 'CON AVISOS' : 'BLOQUEADO'})
                  </strong>
                  {(result.flightCheck.bleedFindings.length > 0 || result.flightCheck.monoOffenders.length > 0) && (
                    <button
                      type="button"
                      className="stu-btn"
                      data-size="small"
                      data-tone="primary"
                      disabled={busy}
                      onClick={() => void fixFlightCheckAndRerun(result.flightCheck!)}
                      data-testid="studio-flight-check-fix"
                    >
                      <Wrench size={12} />
                      CORREGIR EN 1 CLIC Y RE-PROCESAR
                    </button>
                  )}
                </div>
                <ul style={{ margin: '6px 0 0', paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  {result.flightCheck.items.map((item) => (
                    <li key={item.id} data-testid={`studio-flight-item-${item.id}`}>
                      <strong>
                        [{item.severity === 'ok' ? 'OK' : item.severity === 'warn' ? 'AVISO' : 'BLOQUEO'}] {item.title}:
                      </strong>{' '}
                      {item.detail}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <ul className="stu-files" data-testid="studio-export-files">
              {result.files.map((item) => (
                <li key={item.name}>
                  <span className="stu-files-name">
                    <strong>
                      {item.label}
                      {item.routing ? ` · ${item.routing === 'inear_out3' ? 'SALIDA 3 / IN-EAR' : 'FOH 1-2'}` : ''}
                    </strong>
                    <span>
                      {formatTimecode(item.file.durationS)} · {formatBytes(item.file.blob.size)} · {loudness(item.file)}
                    </span>
                    {item.file.truePeakDb > 0 && (
                      <span data-tone="warn">Pasa de 0 dBFS: el archivo recorta. Baja el volumen o activa la calibración de sonoridad.</span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="stu-btn"
                    data-size="icon"
                    onClick={() => saveBlob(item.name, item.file.blob)}
                    aria-label={`Descargar ${item.label}`}
                    title={`Descargar ${item.name}`}
                  >
                    <Download size={13} />
                  </button>
                </li>
              ))}
            </ul>

            {result.fullRange && sharing.activeCanEdit && phase.kind === 'done' && (
              <div className="stu-section" data-testid="studio-export-show-sync">
                {effectiveSongSummary ? (
                  <>
                    <label className="stu-check">
                      <input
                        type="checkbox"
                        checked={syncSongFicha}
                        onChange={(e) => setSyncSongFicha(e.target.checked)}
                        data-testid="studio-export-sync-song"
                      />
                      <span>
                        Sincronizar tempo ({session.bpm} BPM), tonalidad ({session.key || 'sin definir'}), marcadores y acordes con la ficha de «
                        {effectiveSongSummary.title}».
                      </span>
                    </label>
                    {syncSongFicha && (
                      <label className="stu-check">
                        <input type="checkbox" checked={autoPopulateCues} onChange={(e) => setAutoPopulateCues(e.target.checked)} />
                        <span>Rellenar avisos de voz In-Ear faltantes por sección.</span>
                      </label>
                    )}
                  </>
                ) : (
                  <>
                    <span className="stu-label">Promover Maqueta Libre al Show al publicar</span>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      <input
                        className="stu-field"
                        style={{ flex: '1 1 180px' }}
                        placeholder="Artista o banda (opcional)"
                        value={promoteArtist}
                        onChange={(e) => setPromoteArtist(e.target.value)}
                        data-testid="studio-export-promote-artist"
                      />
                      {availablePlaylists.length > 0 && (
                        <select
                          className="stu-field"
                          style={{ flex: '1 1 180px' }}
                          value={targetPlaylistId}
                          onChange={(e) => setTargetPlaylistId(e.target.value)}
                          data-testid="studio-export-target-playlist"
                        >
                          <option value="">Solo guardar en Librería</option>
                          {availablePlaylists.map((pl) => (
                            <option key={pl.id} value={pl.id}>
                              Setlist: {pl.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {phase.kind === 'confirm' && (
              <div className="stu-confirm" role="alertdialog" aria-label="Reemplazar los stems de la canción" data-testid="studio-publish-confirm">
                <p>
                  {phase.cloudCount === null ? (
                    <>
                      No se pudo consultar qué stems tiene hoy <strong>{phase.resolvedSong.title}</strong> en la nube. Si tiene, se{' '}
                      <strong>reemplazan</strong> por
                    </>
                  ) : phase.cloudCount > 0 ? (
                    <>
                      Reemplaza los {phase.cloudCount} stems actuales de <strong>{phase.resolvedSong.title}</strong> en la nube de la banda por
                    </>
                  ) : (
                    <>
                      <strong>{phase.resolvedSong.title}</strong> no tiene stems en la nube de la banda. Se publican
                    </>
                  )}{' '}
                  {result.files.length === 1 ? 'este archivo' : `estos ${result.files.length} archivos`} del Estudio.
                </p>
                <p className="stu-help">
                  El Líder Desktop (Salidas 1-2 PA y Salida 3 Clic/Guía) y los Followers PWA reciben estos stems al sincronizar.
                </p>
                <div className="stu-actions" data-align="end">
                  <button ref={cancelRef} type="button" className="stu-btn" onClick={() => setPhase({ kind: 'done', result })} data-testid="studio-publish-cancel">
                    <X size={13} />
                    CANCELAR
                  </button>
                  <button
                    type="button"
                    className="stu-btn"
                    data-tone="danger"
                    onClick={() => void publish(result, phase.resolvedSong)}
                    data-testid="studio-publish-ok"
                  >
                    {phase.cloudCount === 0 ? 'PUBLICAR AL SHOW' : 'REEMPLAZAR Y PUBLICAR'}
                  </button>
                </div>
              </div>
            )}

            {(phase.kind === 'publishing' || phase.kind === 'checking') && (
              <div className="stu-form-row" aria-live="polite">
                <span className="stu-label">
                  {phase.kind === 'checking' ? 'CONSULTANDO LA NUBE...' : `SUBIENDO STEMS ${phase.done}/${phase.total}...`}
                </span>
                <div className="stu-progress" aria-hidden="true">
                  <div style={{ transform: `scaleX(${phase.kind === 'publishing' && phase.total > 0 ? phase.done / phase.total : 0.05})` }} />
                </div>
              </div>
            )}

            {phase.kind === 'published' && (
              <p className="stu-ok-note" role="status" data-testid="studio-publish-done">
                <CircleCheck size={14} aria-hidden="true" />
                <span>
                  {phase.count} {phase.count === 1 ? 'stem' : 'stems'}{' '}
                  {phase.localOnly ? 'guardados en este equipo para' : 'publicados en este equipo y en la nube R2 para'}{' '}
                  <strong>{phase.songTitle}</strong>.
                </span>
              </p>
            )}

            {phase.kind !== 'confirm' && (
              <div className="stu-actions" data-align="end">
                <button type="button" className="stu-btn" data-tone="ghost" disabled={busy} onClick={() => setPhase({ kind: 'setup' })}>
                  OTRA EXPORTACIÓN
                </button>
                {(effectiveSongSummary || sharing.activeCanEdit) && (
                  <button
                    type="button"
                    className="stu-btn"
                    disabled={busy || localBlock !== null || phase.kind === 'published'}
                    onClick={() => void saveLocalStems(result)}
                    title={localBlock ?? 'Guarda estos WAV en IndexedDB para Ensayo y Stems en este equipo'}
                    data-testid="studio-save-local-stems"
                  >
                    <HardDriveDownload size={13} />
                    STEMS LOCALES
                  </button>
                )}
                <button
                  type="button"
                  className="stu-btn"
                  disabled={busy || block !== null || phase.kind === 'published'}
                  onClick={() => void askPublish(result)}
                  title={block ?? 'Guarda en este equipo y sube los stems oficiales al Show en la nube R2'}
                  data-testid="studio-publish"
                >
                  <CloudUpload size={13} />
                  {effectiveSongSummary ? 'PUBLICAR AL SHOW' : 'PROMOVER Y PUBLICAR AL SHOW'}
                </button>
                <button
                  type="button"
                  className="stu-btn"
                  data-tone="primary"
                  disabled={busy}
                  onClick={() => downloadAll(result)}
                  data-testid="studio-export-download"
                >
                  {result.files.length > 1 ? <FileArchive size={13} /> : <Download size={13} />}
                  {result.files.length > 1 ? 'DESCARGAR ZIP' : 'DESCARGAR'}
                </button>
              </div>
            )}
            {block && phase.kind !== 'confirm' && <p className="stu-help">Publicar al Show: {block}</p>}
          </>
        )}
      </div>
    </HubModal>
  )
}
