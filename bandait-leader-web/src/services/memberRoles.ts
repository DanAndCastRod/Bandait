/**
 * Integrante <-> parte de la cancion (rol de stem). La fuente es el texto del instrumento del
 * integrante ("Batería Principal", "Voz Líder", "Director / Teclados"): se reconoce con las mismas
 * palabras clave que los nombres de stems (stemNames.ts). No hay campo nuevo: en una banda
 * compartida los integrantes viven en la tabla bandait_band_members (email, role, name,
 * instrument) y un campo mas exigiria migrar Supabase. Para fijar la parte, se escribe el
 * instrumento con su nombre (instrumentForStemRole).
 */
import { recognizeStem, type StemRole } from './stemNames.ts'
import type { BandMember, UserProfile } from '../types/hub.ts'

/** Partes que un integrante puede tocar o cantar (las que tienen stem propio). */
export const MEMBER_STEM_ROLES = ['vocals', 'backing_vocals', 'drums', 'bass', 'guitar', 'keys', 'strings', 'wind'] as const
export type MemberStemRole = (typeof MEMBER_STEM_ROLES)[number]

const LABELS: Record<MemberStemRole, string> = {
  vocals: 'Voz',
  backing_vocals: 'Coros',
  drums: 'Batería',
  bass: 'Bajo',
  guitar: 'Guitarra',
  keys: 'Teclados',
  strings: 'Cuerdas',
  wind: 'Vientos',
}

export function memberStemRoleLabel(role: MemberStemRole): string {
  return LABELS[role]
}

/** Parte del integrante segun su instrumento, o null si no se reconoce (FOH, director sin instrumento...). */
export function memberStemRole(member: Pick<BandMember, 'instrument'> | null | undefined): MemberStemRole | null {
  const text = (member?.instrument ?? '').trim()
  if (!text) return null
  // recognizeStem trabaja sobre nombres de archivo de audio: se le da uno con el texto.
  const role: StemRole | null = recognizeStem(`${text.replace(/[\\/:]+/g, ' ')}.wav`)
  return role && (MEMBER_STEM_ROLES as readonly string[]).includes(role) ? (role as MemberStemRole) : null
}

/**
 * Texto de instrumento para fijar una parte: si el texto actual ya la reconoce se deja como esta
 * (no se pisa "Batería Principal"); si no reconoce ninguna, se antepone el nombre de la parte
 * ("Teclados · Director"). Si reconoce OTRA parte, se reemplaza por el nombre de la nueva: al
 * anteponer, la palabra vieja seguiria ganando ("Guitarra · Bajo" se lee como bajo, porque
 * recognizeStem prefiere la palabra clave que termina mas tarde).
 */
export function instrumentForStemRole(current: string, role: MemberStemRole): string {
  const text = current.trim()
  const now = memberStemRole({ instrument: text })
  if (now === role) return text
  if (now === null && text) {
    const combined = `${LABELS[role]} · ${text}`
    if (memberStemRole({ instrument: combined }) === role && combined.length <= 120) return combined
  }
  return LABELS[role]
}

/** Integrante que corresponde al usuario (por id y, si no, por correo), o null. */
export function currentMember(members: readonly BandMember[], user: Pick<UserProfile, 'id' | 'email'> | null | undefined): BandMember | null {
  if (!user) return null
  const email = (user.email ?? '').trim().toLowerCase()
  return members.find((m) => m.userId === user.id) ?? (email ? members.find((m) => (m.email ?? '').trim().toLowerCase() === email) : undefined) ?? null
}
