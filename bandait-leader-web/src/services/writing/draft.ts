/**
 * Borrador de la letra (sin React): que se edita, como se guarda en la cancion y que hacer cuando
 * la cancion cambia mientras alguien escribe. Se prueba en `scripts/verify-writing-logic.ts`.
 */
import type { Song, SongPurpose, SongSection } from '../../types/hub.ts'

export interface SongDraft {
  sections: SongSection[]
  looseLines: string[]
  intent: string
  purpose: SongPurpose | null
}

export function draftOf(song: Song): SongDraft {
  return { sections: song.sections, looseLines: song.looseLines ?? [], intent: song.intent ?? '', purpose: song.purpose ?? null }
}

/** La cancion con el borrador puesto; el resto de sus campos queda igual. */
export function songWith(song: Song, draft: SongDraft): Song {
  const next: Song = { ...song, sections: draft.sections }
  delete next.looseLines
  delete next.intent
  delete next.purpose
  if (draft.looseLines.length) next.looseLines = draft.looseLines
  if (draft.intent.trim()) next.intent = draft.intent
  if (draft.purpose) next.purpose = draft.purpose
  return next
}

/**
 * Huella del contenido, tal como se guardaria. Ordena las claves: Postgres (jsonb) las devuelve en
 * otro orden y la misma cancion no debe parecer cambiada por otra persona.
 */
export function print(song: Song, draft: SongDraft = draftOf(song)): string {
  return JSON.stringify(draftOf(songWith(song, draft)), (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value,
  )
}

export type Arrival = 'saved' | 'adopt' | 'keep' | 'conflict'

/**
 * Llego otra version de la cancion. `saved`: es lo que hay en pantalla; `adopt`: no hay nada sin
 * guardar, se muestra la nueva; `keep`: es nuestro guardado anterior o no toco la letra, se sigue
 * escribiendo; `conflict`: alguien mas cambio la letra y aqui hay algo sin guardar.
 */
export function onArrival(o: { incoming: Song; previous: Song; draft: SongDraft; dirty: boolean; lastSaved: string }): Arrival {
  const incoming = print(o.incoming)
  if (incoming === print(o.incoming, o.draft)) return 'saved'
  if (!o.dirty) return 'adopt'
  return incoming === o.lastSaved || incoming === print(o.previous) ? 'keep' : 'conflict'
}
