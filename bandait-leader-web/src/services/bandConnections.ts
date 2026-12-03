/**
 * Conexiones del modelo de la banda: integrante <-> parte <-> equipo <-> salida del lider.
 *
 * - Estado de invitacion de cada integrante (Sin invitar / Invitado / Activo).
 * - Equipo con integrante (`memberId`) y salida del lider (`output`), WORKSPACE_V2.md 10.
 * - Avisos de coherencia de Voz y conteos cuando la voz sale solo al baterista.
 * - Resumen "Quien recibe que" (integrante -> equipo -> salida).
 * - "Sin mi parte" del Estudio: que pistas se silencian en la escucha local.
 *
 * Modulo puro (sin React ni DOM); se prueba con `node scripts/verify-band-connections.ts`.
 */
import { memberStemRole, memberStemRoleLabel } from './memberRoles.ts'
import type { BandMember, EquipmentItem, EquipmentOutput, VoiceConfig } from '../types/hub.ts'

// ---------------------------------------------------------------------------
// Salidas del lider

/** Orden en que se ofrecen las salidas en el formulario de equipo. */
export const EQUIPMENT_OUTPUTS: readonly EquipmentOutput[] = ['pa', 'click', 'aux', 'none']

const OUTPUT_LABELS: Record<EquipmentOutput, string> = {
  pa: 'Salidas 1-2 · PA',
  click: 'Salida 3 · clic del baterista',
  aux: 'Auxiliar / monitor',
  none: 'Sin salida del líder',
}

export function isEquipmentOutput(value: unknown): value is EquipmentOutput {
  return typeof value === 'string' && (EQUIPMENT_OUTPUTS as readonly string[]).includes(value)
}

export function equipmentOutputLabel(output: EquipmentOutput): string {
  return OUTPUT_LABELS[output]
}

/** Integrante al que esta asignado el equipo (por `memberId`), o null. */
export function equipmentMember(item: Pick<EquipmentItem, 'memberId'>, members: readonly BandMember[]): BandMember | null {
  if (!item.memberId) return null
  return members.find((m) => m.id === item.memberId) ?? null
}

/**
 * A quien esta asignado, en palabras: el nombre del integrante si hay `memberId` y existe; si no,
 * el texto libre de siempre (`assignedTo`, datos anteriores a 2026-12-03); si tampoco, "Sin asignar".
 */
export function equipmentAssigneeText(item: Pick<EquipmentItem, 'memberId' | 'assignedTo'>, members: readonly BandMember[]): string {
  const member = equipmentMember(item, members)
  if (member) return member.name
  const text = (item.assignedTo ?? '').trim()
  return text || 'Sin asignar'
}

/**
 * Al compartir una banda personal sus integrantes pasan a la tabla de la nube y su id cambia a
 * `mem_<correo>` (sharedBands.membersFromRows). Esto reescribe el `memberId` de cada equipo con
 * ese id; si el integrante no tiene correo (no queda invitado) se quita `memberId` y su nombre
 * queda en `assignedTo`, como antes de 2026-12-03.
 */
export function remapEquipmentMembers(equipment: readonly EquipmentItem[], members: readonly BandMember[]): EquipmentItem[] {
  return equipment.map((item) => {
    if (!item.memberId) return item
    const member = members.find((m) => m.id === item.memberId)
    const email = (member?.email ?? '').trim().toLowerCase()
    if (member && EMAIL_LIKE.test(email)) return { ...item, memberId: `mem_${email}` }
    const rest = { ...item }
    delete rest.memberId
    if (member && !(rest.assignedTo ?? '').trim()) rest.assignedTo = member.name
    return rest
  })
}

// ---------------------------------------------------------------------------
// Estado de invitacion

export type MemberInviteState = 'not_invited' | 'invited' | 'active'

export const INVITE_STATE_LABELS: Record<MemberInviteState, string> = {
  not_invited: 'Sin invitar',
  invited: 'Invitado',
  active: 'Activo',
}

export const INVITE_STATE_HINTS: Record<MemberInviteState, string> = {
  not_invited: 'Solo está en la lista: no tiene acceso al Hub.',
  invited: 'Tiene acceso con su correo. Bandait no ve si ya entró: si no ve la banda, reenvíale el enlace.',
  active: 'Ya entró al Hub con esta banda.',
}

const EMAIL_LIKE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Estado de invitacion de un integrante.
 * - Sin invitar: la banda no es compartida (la lista es de este navegador) o no tiene correo.
 * - Activo: es el usuario actual, o trae un id de cuenta real (quien creo la banda en su lista).
 * - Invitado: fila de invitacion de una banda compartida cuyo id es `email:<correo>`. La nube no
 *   expone ids de otras cuentas (sharedBands.membersFromRows), asi que desde el Hub no se puede
 *   saber si esa persona ya entro: "Invitado" significa "tiene acceso, sin confirmar que entro".
 */
export function memberInviteState(
  member: Pick<BandMember, 'userId' | 'email'>,
  ctx: { shared: boolean; currentUserId: string | null | undefined }
): MemberInviteState {
  if (ctx.currentUserId && member.userId === ctx.currentUserId) return 'active'
  if (!ctx.shared) return 'not_invited'
  if (!EMAIL_LIKE.test((member.email ?? '').trim())) return 'not_invited'
  const id = member.userId ?? ''
  if (!id || id.startsWith('email:') || id.startsWith('usr_invited_')) return 'invited'
  return 'active'
}

// ---------------------------------------------------------------------------
// Voz y conteos: coherencia con integrantes y equipo

export type VoiceWarningId = 'no_drummer' | 'drummer_no_gear' | 'no_click_output'

export interface VoiceWarning {
  id: VoiceWarningId
  text: string
}

/** Equipo que le lleva el clic a alguien: in-ear, cable o salida de clic. */
function carriesClick(item: EquipmentItem): boolean {
  return item.output === 'click' || item.category === 'in_ear' || item.category === 'cabling'
}

/** Integrantes cuya parte reconocida es la bateria. */
export function drummers(members: readonly BandMember[]): BandMember[] {
  return members.filter((m) => memberStemRole(m) === 'drums')
}

/**
 * Avisos cuando la voz sale "solo al baterista" (salida de clic) y la banda no tiene como
 * llevarsela: nadie toca bateria, el baterista no tiene in-ear o cable asignado (con `memberId`),
 * o ningun equipo usa la salida 3 de clic. Con "todos los in-ear" no hay avisos.
 */
export function voiceRoutingWarnings(
  voice: Pick<VoiceConfig, 'output'>,
  members: readonly BandMember[],
  equipment: readonly EquipmentItem[]
): VoiceWarning[] {
  if (voice.output !== 'drummer') return []
  const out: VoiceWarning[] = []
  const players = drummers(members)
  if (players.length === 0) {
    out.push({
      id: 'no_drummer',
      text: 'La voz sale solo al baterista, pero ningún integrante tiene la parte Batería. Asígnala en Integrantes.',
    })
  } else {
    const withGear = players.filter((p) => equipment.some((item) => item.memberId === p.id && carriesClick(item)))
    if (withGear.length === 0) {
      const names = players.map((p) => p.name).join(', ')
      out.push({
        id: 'drummer_no_gear',
        text: `${names} no tiene un in-ear o cable de clic asignado. Asígnaselo en Equipo y rider.`,
      })
    }
  }
  if (!equipment.some((item) => item.output === 'click')) {
    out.push({
      id: 'no_click_output',
      text: 'Ningún equipo usa la salida 3 (clic del baterista): la voz no tendría por dónde salir.',
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// Quien recibe que

export interface RoutingRow {
  /** null: fila de los equipos sin integrante. */
  member: BandMember | null
  /** Nombre del integrante, o "Sin integrante". */
  label: string
  /** Parte reconocida del integrante ("Batería"), o null. */
  part: string | null
  items: Array<{ item: EquipmentItem; output: EquipmentOutput | null }>
}

/**
 * Integrante -> equipo -> salida, en el orden de la lista de integrantes. Al final, si hay, los
 * equipos sin `memberId` (con su texto libre en `assignedTo`).
 */
export function routingSummary(members: readonly BandMember[], equipment: readonly EquipmentItem[]): RoutingRow[] {
  const ids = new Set(members.map((m) => m.id))
  const rows: RoutingRow[] = members.map((member) => {
    const role = memberStemRole(member)
    return {
      member,
      label: member.name,
      part: role ? memberStemRoleLabel(role) : null,
      items: equipment.filter((item) => item.memberId === member.id).map((item) => ({ item, output: item.output ?? null })),
    }
  })
  const loose = equipment.filter((item) => !item.memberId || !ids.has(item.memberId))
  if (loose.length > 0) {
    rows.push({ member: null, label: 'Sin integrante', part: null, items: loose.map((item) => ({ item, output: item.output ?? null })) })
  }
  return rows
}

// ---------------------------------------------------------------------------
// "Sin mi parte" (Estudio)

interface ListenTrack {
  id: string
  role: string
  mute: boolean
}

/** Pistas cuyo rol es la parte del integrante (las que se silencian con "Sin mi parte"). */
export function tracksForPart(tracks: readonly ListenTrack[], role: string | null | undefined): string[] {
  if (!role) return []
  return tracks.filter((t) => t.role === role).map((t) => t.id)
}

/**
 * La sesion tal como debe sonar con "Sin mi parte": las pistas del rol quedan en mute. Es solo
 * para el motor de audio de este navegador; el documento de la sesion no cambia. Si no hay nada
 * que silenciar devuelve el mismo objeto (el motor no ve un cambio).
 */
export function withListenMutes<S extends { tracks: readonly ListenTrack[] }>(session: S, role: string | null | undefined): S {
  if (!role) return session
  if (!session.tracks.some((t) => t.role === role && !t.mute)) return session
  return { ...session, tracks: session.tracks.map((t) => (t.role === role && !t.mute ? { ...t, mute: true } : t)) } as S
}
