/**
 * Montaje del resultado de `accompany` en la sesion (STUDIO_V2.md 4.9), funcion pura.
 *
 * - Las mezclas de las variantes entran como tomas de un mismo `takeGroup` en una pista nueva
 *   "Acompanamiento": suena la primera (la de indice menor), las demas quedan como tomas para
 *   elegir con el comping.
 * - La bateria y el bajo de cada variante entran en pistas propias con `role` drums/bass, en
 *   silencio: la mezcla ya los trae, y sonar los dos duplicaria. Se activan a mano para mezclar.
 * - Si la tonalidad de una mezcla es dudosa, la etiqueta del audio lleva KEY_DOUBT_LABEL (el
 *   timeline la muestra sobre el clip). No se borra nada.
 *
 * Lo prueba scripts/verify-studio-accompany.ts.
 */

import { KEY_DOUBT_LABEL } from './keyCheck.ts'
import {
  STUDIO_MAX_ASSET_LABEL,
  STUDIO_MAX_SESSION_SECONDS,
  STUDIO_MAX_TRACKS,
  STUDIO_MAX_TRACK_NAME,
  STUDIO_MIN_CLIP_SECONDS,
  defaultTrack,
  newStudioId,
  type StudioAsset,
  type StudioClip,
  type StudioSession,
} from './session.ts'
import { addAsset, addClip, addTrack } from './sessionOps.ts'
import type { StudioJobAsset } from './types.ts'

export interface AccompanyMountItem {
  /** Audio ya traido a este equipo (adoptCloudAsset). */
  asset: StudioAsset
  /** El del trabajo, con su `variant`. */
  job: StudioJobAsset
  /** Solo mezclas: true si la tonalidad estimada no encaja con la pedida. */
  keyDoubtful?: boolean
}

export interface AccompanyMountOptions {
  /** Donde empieza el tramo de referencia en la sesion. */
  startS: number
  trackName?: string
  newId?: (prefix: 'trk' | 'clp' | 'tk') => string
}

export interface AccompanyMountResult {
  session: StudioSession
  takeGroup: string | null
  mixTrackId: string | null
  stemTrackIds: string[]
}

function stemOf(item: AccompanyMountItem): 'mix' | 'drums' | 'bass' {
  return item.job.variant?.stem ?? 'mix'
}

function clipFor(asset: StudioAsset, startS: number, id: string, takeGroup: string | null, active: boolean): StudioClip | null {
  const start = Math.max(0, Math.min(startS, STUDIO_MAX_SESSION_SECONDS - STUDIO_MIN_CLIP_SECONDS))
  const lengthS = Math.min(asset.durationS, STUDIO_MAX_SESSION_SECONDS - start)
  if (!(lengthS >= STUDIO_MIN_CLIP_SECONDS)) return null
  return { id, assetId: asset.id, startS: start, offsetS: 0, lengthS, gainDb: 0, fadeInS: 0, fadeOutS: 0, takeGroup, active }
}

/** Cuantas pistas nuevas necesita el montaje (1 por las mezclas + 1 por cada stem). */
export function accompanyTracksNeeded(items: readonly AccompanyMountItem[]): number {
  const mixes = items.some((i) => stemOf(i) === 'mix') ? 1 : 0
  return mixes + items.filter((i) => stemOf(i) !== 'mix').length
}

export function mountAccompany(session: StudioSession, items: readonly AccompanyMountItem[], options: AccompanyMountOptions): AccompanyMountResult {
  const newId = options.newId ?? ((p) => newStudioId(p))
  const needed = accompanyTracksNeeded(items)
  if (session.tracks.length + needed > STUDIO_MAX_TRACKS) {
    throw new Error(`El acompañamiento necesita ${needed} pistas y la sesión admite hasta ${STUDIO_MAX_TRACKS}. Quita pistas o pide menos variantes.`)
  }
  const ordered = [...items].sort((a, b) => (a.job.variant?.index ?? 0) - (b.job.variant?.index ?? 0))
  const mixes = ordered.filter((i) => stemOf(i) === 'mix')
  const stems = ordered.filter((i) => stemOf(i) !== 'mix')
  let next = session
  for (const item of ordered) {
    const label = item.keyDoubtful && !item.asset.label.endsWith(KEY_DOUBT_LABEL)
      ? `${item.asset.label}${KEY_DOUBT_LABEL}`.slice(0, STUDIO_MAX_ASSET_LABEL)
      : item.asset.label
    next = addAsset(next, { asset: { ...item.asset, label } })
  }
  let takeGroup: string | null = null
  let mixTrackId: string | null = null
  if (mixes.length) {
    mixTrackId = newId('trk')
    takeGroup = mixes.length > 1 ? newId('tk') : null
    const name = (options.trackName ?? 'Acompanamiento').trim().slice(0, STUDIO_MAX_TRACK_NAME) || 'Acompanamiento'
    next = addTrack(next, { track: defaultTrack({ id: mixTrackId, name, role: 'other' }) })
    mixes.forEach((item, i) => {
      const clip = clipFor(item.asset, options.startS, newId('clp'), takeGroup, i === 0)
      if (clip) next = addClip(next, { trackId: mixTrackId!, clip })
    })
  }
  const stemTrackIds: string[] = []
  for (const item of stems) {
    const id = newId('trk')
    const stem = stemOf(item) as 'drums' | 'bass'
    const name = (item.job.label || (stem === 'drums' ? 'Bateria' : 'Bajo')).slice(0, STUDIO_MAX_TRACK_NAME)
    next = addTrack(next, { track: { ...defaultTrack({ id, name, role: stem }), mute: true } })
    const clip = clipFor(item.asset, options.startS, newId('clp'), null, true)
    if (clip) next = addClip(next, { trackId: id, clip })
    stemTrackIds.push(id)
  }
  return { session: next, takeGroup, mixTrackId, stemTrackIds }
}
