import { useCallback, useEffect, useRef, useState } from 'react'
import { useGlobalAudioEngine } from '../context/globalAudioContextCore'
import { useSplitLocalSaved } from '../context/splitQueueContextCore'
import type { CloudSongState } from '../components/StemCloudBar'
import { onCloudStemsChanged } from '../services/stemCloudEvents'
import { deleteStemSong, listStemSongs, loadStemSong, storageEstimate, StemStoreError, type StemSongRecord } from '../services/stemStore'
import { deleteCloudStems, downloadStems, getManifest, isCloudSongId, StemCloudError, uploadStems, type CloudManifest, type CloudTarget } from '../services/stemCloud'
import { useStemCloudTarget } from './useStemCloudTarget'

/** Pedido de borrado de stems (lo confirma components/song/StemDeleteModal.tsx). */
export interface StemDeleteRequest {
  songId: string
  title: string
  /** Hay stems en este equipo. */
  local: boolean
  /** Se pueden borrar tambien de la nube (editor y la nube los tiene). */
  cloud: boolean
}

export function manifestOf(state: CloudSongState | undefined): CloudManifest | null {
  if (!state || state.kind === 'none') return null
  return state.manifest
}

export function stemErrorText(err: unknown, fallback: string): string {
  if (err instanceof StemCloudError || err instanceof StemStoreError) return err.message
  return fallback
}

export interface StemLibrary {
  /** Stems de este equipo por cancion; null mientras se lee IndexedDB. */
  records: ReadonlyMap<string, StemSongRecord> | null
  listError: string | null
  /** Espacio usado por el hub en este navegador. */
  usage: { usage: number; quota: number } | null
  target: CloudTarget | null
  bandKey: string
  canEditCloud: boolean
  /** Estado de la nube de una cancion; undefined = sin consultar o consultando. */
  cloudStateOf: (songId: string) => CloudSongState | undefined
  /** La cancion puede tener stems en la nube (hay destino y su id es valido para el Worker). */
  songCloud: (songId: string) => boolean
  /** Consulta el manifiesto una vez por banda y cancion (`force` vuelve a consultar). */
  ensureCloudChecked: (songId: string, force?: boolean) => void
  uploadSong: (songId: string) => Promise<void>
  downloadSong: (songId: string) => Promise<void>
  setRecord: (songId: string, record: StemSongRecord | null) => void
  /** Borra (primero la nube, luego lo local). Lanza con mensaje legible si falla. */
  deleteStems: (req: StemDeleteRequest, alsoCloud: boolean) => Promise<void>
}

/**
 * Stems de la banda activa en este equipo y en la nube: lo comparten la ficha de la cancion
 * (gestion de una cancion) y el panel de stems de todas las canciones. La logica es la que tenia
 * la antigua vista "Estudio de Stems" (StemsHubView), sin el reproductor: la practica vive en
 * Ensayo.
 */
export function useStemLibrary(): StemLibrary {
  const audio = useGlobalAudioEngine()
  const { target, bandKey, canEdit: canEditCloud } = useStemCloudTarget()
  const [records, setRecords] = useState<Map<string, StemSongRecord> | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [usage, setUsage] = useState<{ usage: number; quota: number } | null>(null)
  const [usageTick, setUsageTick] = useState(0)
  const [cloudStates, setCloudStates] = useState<Record<string, CloudSongState>>({})
  const checkedRef = useRef(new Set<string>())
  // Lo ultimo conocido de la nube, para subir sobre el manifiesto vigente sin cerrar sobre estado viejo.
  const cloudRef = useRef(cloudStates)
  useEffect(() => {
    cloudRef.current = cloudStates
  }, [cloudStates])

  useEffect(() => {
    let cancelled = false
    listStemSongs()
      .then((list) => {
        if (!cancelled) setRecords(new Map(list.map((r) => [r.songId, r])))
      })
      .catch((err) => {
        if (cancelled) return
        setRecords(new Map())
        setListError(err instanceof StemStoreError ? err.message : 'No se pudo leer el almacenamiento local.')
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void storageEstimate().then((u) => {
      if (!cancelled) setUsage(u)
    })
    return () => {
      cancelled = true
    }
  }, [usageTick])

  const cloudKey = useCallback((songId: string) => `${bandKey}:${songId}`, [bandKey])

  const setCloud = useCallback((key: string, state: CloudSongState | null) => {
    setCloudStates((prev) => {
      const next = { ...prev }
      if (state) next[key] = state
      else delete next[key]
      return next
    })
  }, [])

  const songCloud = useCallback((songId: string) => !!target && isCloudSongId(songId), [target])

  const checkCloud = useCallback(
    (songId: string) => {
      if (!target || !isCloudSongId(songId)) return
      const key = cloudKey(songId)
      getManifest(target, songId)
        .then((manifest) => setCloud(key, manifest ? { kind: 'present', manifest } : { kind: 'none' }))
        .catch((err) => setCloud(key, { kind: 'error', message: stemErrorText(err, 'No se pudo consultar la nube.'), manifest: null }))
    },
    [target, cloudKey, setCloud]
  )

  const ensureCloudChecked = useCallback(
    (songId: string, force = false) => {
      if (!target || !isCloudSongId(songId)) return
      const key = cloudKey(songId)
      if (force) {
        setCloud(key, null)
      } else if (checkedRef.current.has(key)) {
        return
      }
      checkedRef.current.add(key)
      checkCloud(songId)
    },
    [target, cloudKey, setCloud, checkCloud]
  )

  // La nube cambio por otro camino (separar con Music AI): se usa el manifiesto nuevo o se consulta.
  useEffect(
    () =>
      onCloudStemsChanged((change) => {
        if (change.band !== bandKey) return
        const key = cloudKey(change.songId)
        if (change.manifest) {
          setCloud(key, { kind: 'present', manifest: change.manifest })
        } else {
          setCloud(key, null)
          checkCloud(change.songId)
        }
      }),
    [bandKey, cloudKey, setCloud, checkCloud]
  )

  const setRecord = useCallback((songId: string, next: StemSongRecord | null) => {
    setRecords((prev) => {
      const map = new Map(prev ?? [])
      if (next) map.set(songId, next)
      else map.delete(songId)
      return map
    })
    setUsageTick((n) => n + 1)
  }, [])

  // La cola global guardo stems nuevos en este equipo (aunque la ficha no este a la vista).
  useSplitLocalSaved(bandKey, (event) => setRecord(event.songId, event.record))

  const uploadSong = useCallback(
    async (songId: string) => {
      if (!target || !canEditCloud || !isCloudSongId(songId)) return
      const key = cloudKey(songId)
      const existing = manifestOf(cloudRef.current[key])
      setCloud(key, { kind: 'uploading', done: 0, total: 0, manifest: existing })
      try {
        const loaded = await loadStemSong(songId)
        if (!loaded) throw new StemCloudError('missing_local', 0)
        const manifest = await uploadStems(target, songId, { record: loaded.record, blobs: loaded.blobs, existing }, (done, total) =>
          setCloud(key, { kind: 'uploading', done, total, manifest: existing })
        )
        setCloud(key, { kind: 'present', manifest })
      } catch (err) {
        setCloud(key, { kind: 'error', message: stemErrorText(err, 'No se pudieron subir los stems.'), manifest: existing })
      }
    },
    [target, canEditCloud, cloudKey, setCloud]
  )

  const downloadSong = useCallback(
    async (songId: string) => {
      if (!target) return
      const key = cloudKey(songId)
      const existing = manifestOf(cloudRef.current[key])
      setCloud(key, { kind: 'downloading', done: 0, total: existing?.stems.length ?? 0, manifest: existing })
      try {
        const { record, manifest } = await downloadStems(target, songId, (done, total) => setCloud(key, { kind: 'downloading', done, total, manifest: existing }))
        setRecord(songId, record)
        setCloud(key, { kind: 'present', manifest })
      } catch (err) {
        setCloud(key, { kind: 'error', message: stemErrorText(err, 'No se pudieron descargar los stems.'), manifest: existing })
      }
    },
    [target, cloudKey, setCloud, setRecord]
  )

  const deleteStems = useCallback(
    async (req: StemDeleteRequest, alsoCloud: boolean) => {
      // Primero la nube: si falla, lo local queda intacto y se puede reintentar.
      if (alsoCloud && req.cloud && target) {
        await deleteCloudStems(target, req.songId)
        setCloud(cloudKey(req.songId), { kind: 'none' })
      }
      if (req.local) {
        await deleteStemSong(req.songId)
        // Sin archivos no hay nada que reproducir: el audio global suelta esa cancion.
        audio.releaseStem(req.songId)
        setRecord(req.songId, null)
      }
    },
    [target, cloudKey, setCloud, audio, setRecord]
  )

  const cloudStateOf = useCallback((songId: string) => cloudStates[cloudKey(songId)], [cloudStates, cloudKey])

  return {
    records,
    listError,
    usage,
    target,
    bandKey,
    canEditCloud,
    cloudStateOf,
    songCloud,
    ensureCloudChecked,
    uploadSong,
    downloadSong,
    setRecord,
    deleteStems,
  }
}
