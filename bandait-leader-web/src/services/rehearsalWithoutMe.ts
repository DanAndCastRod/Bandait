/**
 * "Sin mi parte" en ENSAYO: silenciar el stem de la parte del integrante actual para tocar encima.
 * La parte sale del texto de su instrumento (memberRoles.ts). El silencio se suma al mute manual:
 * no lo cambia, asi que al apagarlo la mezcla vuelve exactamente como estaba.
 *
 * Modulo puro: sin DOM, sin React.
 */
import { currentMember, memberStemRole, memberStemRoleLabel, type MemberStemRole } from './memberRoles.ts'
import type { BandMember, UserProfile } from '../types/hub.ts'

export type WithoutMeStatus =
  | { kind: 'ok'; role: MemberStemRole; label: string; trackIds: string[] }
  | { kind: 'no_stem'; role: MemberStemRole; label: string }
  | { kind: 'no_part'; instrument: string }
  | { kind: 'no_member' }

export function withoutMeStatus(
  members: readonly BandMember[],
  user: Pick<UserProfile, 'id' | 'email'> | null | undefined,
  tracks: readonly { id: string; role: string }[]
): WithoutMeStatus {
  const member = currentMember(members, user)
  if (!member) return { kind: 'no_member' }
  const role = memberStemRole(member)
  if (!role) return { kind: 'no_part', instrument: (member.instrument ?? '').trim() }
  const label = memberStemRoleLabel(role)
  const trackIds = tracks.filter((t) => t.role === role).map((t) => t.id)
  return trackIds.length > 0 ? { kind: 'ok', role, label, trackIds } : { kind: 'no_stem', role, label }
}

/** Pistas a silenciar: solo con el interruptor encendido y una parte con stem en esta cancion. */
export function withoutMeMutedIds(status: WithoutMeStatus, enabled: boolean): string[] {
  return enabled && status.kind === 'ok' ? status.trackIds : []
}

/** Por que el interruptor no puede actuar (para el texto junto a el), o null si puede. */
export function withoutMeReason(status: WithoutMeStatus): string | null {
  switch (status.kind) {
    case 'ok':
      return null
    case 'no_stem':
      return `Esta canción no tiene un stem de ${status.label}.`
    case 'no_part':
      return status.instrument
        ? `Tu instrumento en Banda ("${status.instrument}") no corresponde a una parte con stem. Escríbelo como Voz, Coros, Batería, Bajo, Guitarra, Teclados, Cuerdas o Vientos.`
        : 'No tienes instrumento en Banda. Escribe tu parte (Voz, Bajo, Guitarra...) en tu ficha de integrante.'
    case 'no_member':
      return 'No apareces como integrante de esta banda con tu cuenta, así que no se sabe cuál es tu parte.'
  }
}
