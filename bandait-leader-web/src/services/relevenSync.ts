/**
 * Sincronizacion de catalogo entre Bandait Web Hub y Releven (`/api/core/tracks/bandait-sync/`).
 *
 * Modulo puro para conversion, Diff Preview y parseo de ChordPro/JSON maestro, mas funciones
 * de red con `fetch` inyectable. Se verifica con `scripts/verify-releven-sync.ts`.
 */

import type { Song, SongOrigin, SongSection, SongStage } from '../types/hub.ts'
import { parseChordProSong } from './chordpro.ts'

export interface RelevenSyncSong {
  id: string
  relevenId?: number
  title: string
  artist?: string
  origin?: SongOrigin
  originalArtist?: string
  stage?: SongStage
  status?: string
  releaseFormat?: string
  bpm?: number
  key?: string
  timeSignature?: string
  tuning?: string
  durationSec?: number
  chordpro?: string
  lyrics?: string
  demoAudioUrl?: string
  masterAudioUrl?: string
  spotifyUrl?: string
  isrc?: string
  hasStems?: boolean
  notes?: string
  updatedAt?: string
}

export interface RelevenSyncPayload {
  band_slug?: string
  band_name?: string
  schema_version?: number
  count?: number
  songs: RelevenSyncSong[]
}

export interface RelevenPushResponse {
  dry_run: boolean
  summary: {
    added: number
    updated: number
    unchanged: number
    skipped: number
  }
  items: Array<{
    bandait_song_id: string
    title: string
    origin: string
    stage: string
    change_type: 'added' | 'updated' | 'unchanged'
    diff_fields: Record<string, { before: unknown; after: unknown }>
  }>
}

export interface RelevenImportDiffItem {
  songId: string
  title: string
  origin: SongOrigin
  stage: SongStage
  changeType: 'added' | 'updated' | 'unchanged'
  changedFields: string[]
  mergedSong: Song
}

export interface RelevenImportDiff {
  added: number
  updated: number
  unchanged: number
  items: RelevenImportDiffItem[]
}

export interface RelevenSyncConfig {
  apiBaseUrl: string
  bandSlug: string
  authToken?: string
}

const VALID_ORIGINS: ReadonlySet<string> = new Set(['original', 'cover'])
const VALID_STAGES: ReadonlySet<string> = new Set(['idea', 'maqueta', 'ensayo', 'grabada', 'publicada'])

function normalizeOrigin(value: unknown): SongOrigin {
  const s = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return VALID_ORIGINS.has(s) ? (s as SongOrigin) : 'original'
}

function normalizeStage(value: unknown, origin: SongOrigin): SongStage {
  const s = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (VALID_STAGES.has(s)) return s as SongStage
  return origin === 'cover' ? 'ensayo' : 'idea'
}

function clampBpm(value: unknown, fallback = 120): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(40, Math.min(260, Math.round(n)))
}

function parseTimeSignature(value: unknown): { beatsPerBar: number; beatUnit: number } {
  if (typeof value === 'string' && value.includes('/')) {
    const [top, bot] = value.split('/').map((p) => Number(p.trim()))
    if (Number.isInteger(top) && top >= 1 && top <= 16 && [2, 4, 8, 16].includes(bot)) {
      return { beatsPerBar: top, beatUnit: bot }
    }
  }
  return { beatsPerBar: 4, beatUnit: 4 }
}

/** Serializa las secciones de una cancion de Bandait a texto ChordPro unificado. */
export function sectionsToChordPro(sections: readonly SongSection[]): string {
  if (!sections.length) return ''
  return sections
    .map((sec) => {
      const label = (sec.label || sec.kind || 'Seccion').trim()
      const header = `{comment: ${label} (${sec.bars}c)}`
      const body = (sec.chordpro || '').trim()
      return body ? `${header}\n${body}` : header
    })
    .join('\n\n')
    .trim()
}

/** Convierte una cancion de Bandait al contrato de `POST /api/core/tracks/bandait-sync/`. */
export function songToRelevenPayload(song: Song, bandName = ''): RelevenSyncSong {
  const origin: SongOrigin =
    song.origin ??
    (song.id.startsWith('cover-') || (bandName && song.artist && song.artist.trim().toLowerCase() !== bandName.trim().toLowerCase())
      ? 'cover'
      : 'original')
  const stage: SongStage = song.stage ?? (song.demoAudioUrl ? 'maqueta' : origin === 'cover' ? 'ensayo' : 'idea')
  return {
    id: song.id,
    title: song.title,
    artist: song.artist || bandName,
    origin,
    originalArtist: origin === 'cover' ? song.artist : '',
    stage,
    bpm: clampBpm(song.bpm),
    key: song.key || '',
    timeSignature: `${song.beatsPerBar || 4}/${song.beatUnit || 4}`,
    tuning: song.tuning || '',
    durationSec: song.durationSec ?? 0,
    chordpro: sectionsToChordPro(song.sections),
    demoAudioUrl: song.demoAudioUrl || '',
    spotifyUrl: song.spotifyUrl || '',
    hasStems: Boolean(song.hasStems),
    notes: song.notes || '',
    updatedAt: song.updatedAt,
  }
}

/** Fusiona una entrada proveniente de Releven o JSON maestro hacia un `Song` de Bandait. */
export function relevenSongToBandaitSong(
  incoming: RelevenSyncSong,
  existing?: Song,
  nowIso: string = new Date().toISOString(),
): Song {
  const origin = normalizeOrigin(incoming.origin ?? existing?.origin)
  const stage = normalizeStage(incoming.stage ?? existing?.stage, origin)
  const ts = parseTimeSignature(incoming.timeSignature)
  const chordproText = (incoming.chordpro || '').trim()

  let sections: SongSection[] = existing?.sections ?? []
  if (chordproText && (!existing || existing.sections.length === 0)) {
    const parsed = parseChordProSong(chordproText)
    if (parsed.sections.length > 0) {
      sections = parsed.sections.map((s, idx) => ({
        id: `${incoming.id}-sec-${idx + 1}`,
        kind: s.kind,
        label: s.label,
        bars: Math.max(1, s.bars || 4),
        chordpro: s.chordpro,
      }))
    } else {
      sections = [
        {
          id: `${incoming.id}-sec-1`,
          kind: 'verse',
          label: 'Letra / Acordes',
          bars: 8,
          chordpro: chordproText,
        },
      ]
    }
  }

  const incomingDur = typeof incoming.durationSec === 'number' && incoming.durationSec > 0 ? Math.round(incoming.durationSec) : undefined

  return {
    id: incoming.id || existing?.id || `song-${Date.now()}`,
    title: (incoming.title || existing?.title || 'Sin titulo').trim(),
    artist: (incoming.originalArtist || incoming.artist || existing?.artist || '').trim(),
    bpm: clampBpm(incoming.bpm ?? existing?.bpm, existing?.bpm ?? 120),
    beatsPerBar: existing?.beatsPerBar ?? ts.beatsPerBar,
    beatUnit: existing?.beatUnit ?? ts.beatUnit,
    key: (incoming.key || existing?.key || '').trim(),
    camelot: existing?.camelot,
    durationSec: incomingDur ?? existing?.durationSec,
    sections,
    notes: (incoming.notes || existing?.notes || '').trim() || undefined,
    origin,
    stage,
    tuning: (incoming.tuning || existing?.tuning || '').trim() || undefined,
    demoAudioUrl: (incoming.demoAudioUrl || existing?.demoAudioUrl || '').trim() || undefined,
    spotifyUrl: (incoming.spotifyUrl || existing?.spotifyUrl || '').trim() || undefined,
    hasStems: incoming.hasStems ?? existing?.hasStems ?? false,
    updatedAt: incoming.updatedAt || nowIso,
  }
}

/** Calcula Diff Preview antes de importar canciones de Releven / JSON maestro en Bandait. */
export function diffRelevenImport(
  currentSongs: readonly Song[],
  incomingSongs: readonly RelevenSyncSong[],
  nowIso: string = new Date().toISOString(),
): RelevenImportDiff {
  const byId = new Map<string, Song>()
  const byTitle = new Map<string, Song>()
  for (const s of currentSongs) {
    byId.set(s.id, s)
    byTitle.set(s.title.trim().toLowerCase(), s)
  }

  const items: RelevenImportDiffItem[] = []
  let added = 0
  let updated = 0
  let unchanged = 0

  for (const inc of incomingSongs) {
    if (!inc || !inc.title?.trim()) continue
    const existing = byId.get(inc.id) ?? byTitle.get(inc.title.trim().toLowerCase())
    const merged = relevenSongToBandaitSong(inc, existing, nowIso)
    const origin = merged.origin ?? 'original'
    const stage = merged.stage ?? 'idea'

    if (!existing) {
      added += 1
      items.push({
        songId: merged.id,
        title: merged.title,
        origin,
        stage,
        changeType: 'added',
        changedFields: [],
        mergedSong: merged,
      })
      continue
    }

    const changedFields: string[] = []
    if (existing.title !== merged.title) changedFields.push('title')
    if (existing.artist !== merged.artist) changedFields.push('artist')
    if (existing.bpm !== merged.bpm) changedFields.push('bpm')
    if (existing.key !== merged.key) changedFields.push('key')
    if ((existing.durationSec ?? 0) !== (merged.durationSec ?? 0)) changedFields.push('durationSec')
    if ((existing.origin ?? 'original') !== origin) changedFields.push('origin')
    if ((existing.stage ?? 'idea') !== stage) changedFields.push('stage')
    if ((existing.tuning ?? '') !== (merged.tuning ?? '')) changedFields.push('tuning')
    if ((existing.demoAudioUrl ?? '') !== (merged.demoAudioUrl ?? '')) changedFields.push('demoAudioUrl')
    if ((existing.spotifyUrl ?? '') !== (merged.spotifyUrl ?? '')) changedFields.push('spotifyUrl')
    if (Boolean(existing.hasStems) !== Boolean(merged.hasStems)) changedFields.push('hasStems')
    if (sectionsToChordPro(existing.sections) !== sectionsToChordPro(merged.sections)) changedFields.push('chordpro')

    if (changedFields.length > 0) {
      updated += 1
      items.push({
        songId: merged.id,
        title: merged.title,
        origin,
        stage,
        changeType: 'updated',
        changedFields,
        mergedSong: merged,
      })
    } else {
      unchanged += 1
      items.push({
        songId: existing.id,
        title: existing.title,
        origin,
        stage,
        changeType: 'unchanged',
        changedFields: [],
        mergedSong: existing,
      })
    }
  }

  return { added, updated, unchanged, items }
}

function buildRelevenHeaders(config: RelevenSyncConfig): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Band-Slug': config.bandSlug.trim(),
  }
  if (config.authToken?.trim()) {
    headers.Authorization = `Bearer ${config.authToken.trim()}`
  }
  return headers
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

export async function fetchRelevenCatalog(
  config: RelevenSyncConfig,
  fetchFn: typeof fetch = fetch,
): Promise<RelevenSyncPayload> {
  const endpoint = `${normalizeBaseUrl(config.apiBaseUrl)}/api/core/tracks/bandait-sync/`
  const res = await fetchFn(endpoint, {
    method: 'GET',
    headers: buildRelevenHeaders(config),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Releven respondio ${res.status}: ${body.slice(0, 180) || res.statusText}`)
  }
  return (await res.json()) as RelevenSyncPayload
}

export async function pushBandaitCatalogToReleven(
  config: RelevenSyncConfig,
  songs: readonly Song[],
  options: { dryRun?: boolean; bandName?: string; fetchFn?: typeof fetch } = {},
): Promise<RelevenPushResponse> {
  const { dryRun = false, bandName = '', fetchFn = fetch } = options
  const qs = dryRun ? '?dry_run=1' : ''
  const endpoint = `${normalizeBaseUrl(config.apiBaseUrl)}/api/core/tracks/bandait-sync/${qs}`
  const payload = {
    dry_run: dryRun,
    songs: songs.map((s) => songToRelevenPayload(s, bandName)),
  }
  const res = await fetchFn(endpoint, {
    method: 'POST',
    headers: buildRelevenHeaders(config),
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Releven respondio ${res.status}: ${body.slice(0, 180) || res.statusText}`)
  }
  return (await res.json()) as RelevenPushResponse
}
