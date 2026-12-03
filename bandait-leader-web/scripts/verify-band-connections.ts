/**
 * Verificacion de las conexiones del modelo de la banda (src/services/bandConnections.ts y
 * src/services/memberRoles.ts).
 *   node --experimental-strip-types scripts/verify-band-connections.ts   (parte de npm run verify:logic)
 *
 * Cubre: estado de invitacion (Sin invitar / Invitado / Activo), parte del integrante y como se
 * fija, equipo con integrante y salida (texto viejo conservado, fixture canonico, remapeo al
 * compartir), avisos de Voz y conteos, resumen "Quien recibe que" y las pistas que silencia
 * "Sin mi parte" sin tocar la sesion.
 */
import assert from 'node:assert/strict'
import fixtureJson from '../../bandait-protocol/fixtures/workspace_v2.json' with { type: 'json' }
import {
  EQUIPMENT_OUTPUTS,
  equipmentAssigneeText,
  equipmentOutputLabel,
  isEquipmentOutput,
  memberInviteState,
  remapEquipmentMembers,
  routingSummary,
  tracksForPart,
  voiceRoutingWarnings,
  withListenMutes,
} from '../src/services/bandConnections.ts'
import { instrumentForStemRole, memberStemRole } from '../src/services/memberRoles.ts'
import { membersFromRows } from '../src/services/sharedBands.ts'
import { loadWorkspaceDocument, migrateWorkspace, validateWorkspace } from '../src/services/workspaceSchema.ts'
import { stableStringify } from '../src/services/workspaceSync.ts'
import type { BandMember, EquipmentItem, WorkspaceStore } from '../src/types/hub.ts'

let passed = 0
const failures: string[] = []
function check(name: string, fn: () => void) {
  try {
    fn()
    passed++
    console.log(`  ok   ${name}`)
  } catch (err) {
    failures.push(name)
    console.log(`  FAIL ${name}\n       ${err instanceof Error ? err.message : String(err)}`)
  }
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

const member = (id: string, instrument: string, extra: Partial<BandMember> = {}): BandMember => ({
  id,
  bandId: 'b',
  userId: `usr_${id}`,
  name: `Nombre ${id}`,
  email: `${id}@x.co`,
  role: 'Musician',
  instrument,
  joinedAt: '',
  ...extra,
})

const gear = (id: string, extra: Partial<EquipmentItem> = {}): EquipmentItem => ({
  id,
  bandId: 'b',
  category: 'interface',
  name: `Equipo ${id}`,
  model: 'M',
  assignedTo: '',
  channelRouting: '',
  ...extra,
})

function main() {
  console.log('Estado de invitacion')

  check('banda no compartida: Sin invitar, salvo el usuario actual (Activo)', () => {
    assert.equal(memberInviteState({ userId: 'usr_invited_1', email: 'a@x.co' }, { shared: false, currentUserId: 'me' }), 'not_invited')
    assert.equal(memberInviteState({ userId: 'me', email: 'me@x.co' }, { shared: false, currentUserId: 'me' }), 'active')
  })

  check('banda compartida: filas email: son Invitado; el usuario actual y un id real son Activo; sin correo es Sin invitar', () => {
    const rows = [
      { band_id: 'B', email: 'Yo@X.co', role: 'Owner', name: 'Yo', instrument: 'Voz', created_at: '' },
      { band_id: 'B', email: 'otro@x.co', role: 'Musician', name: 'Otro', instrument: 'Bajo', created_at: '' },
    ]
    const members = membersFromRows(rows, 'B', 'owner-id', 'me', 'yo@x.co')
    assert.equal(memberInviteState(members[0], { shared: true, currentUserId: 'me' }), 'active')
    assert.equal(memberInviteState(members[1], { shared: true, currentUserId: 'me' }), 'invited')
    assert.equal(memberInviteState({ userId: 'real-uuid', email: 'x@x.co' }, { shared: true, currentUserId: 'me' }), 'active')
    assert.equal(memberInviteState({ userId: 'email:x@x.co', email: '' }, { shared: true, currentUserId: 'me' }), 'not_invited')
    assert.equal(memberInviteState({ userId: 'email:x@x.co', email: 'x@x.co' }, { shared: true, currentUserId: null }), 'invited')
  })

  check('joined_at: quien ya entro al Hub sale Activo; sin la columna (base anterior) sigue Invitado', () => {
    const rows = [
      { band_id: 'B', email: 'yo@x.co', role: 'Owner', name: 'Yo', instrument: 'Voz', created_at: '' },
      { band_id: 'B', email: 'entro@x.co', role: 'Musician', name: 'Entro', instrument: 'Bajo', created_at: '', joined_at: '2026-12-03T20:00:00Z' },
      { band_id: 'B', email: 'falta@x.co', role: 'Musician', name: 'Falta', instrument: 'Batería', created_at: '', joined_at: null },
    ]
    const members = membersFromRows(rows, 'B', 'owner-id', 'me', 'yo@x.co')
    assert.equal(members[1].hubJoinedAt, '2026-12-03T20:00:00Z')
    assert.equal(memberInviteState(members[1], { shared: true, currentUserId: 'me' }), 'active')
    assert.equal(members[2].hubJoinedAt, undefined)
    assert.equal(memberInviteState(members[2], { shared: true, currentUserId: 'me' }), 'invited')
    // En una banda personal la fecha no aplica: la lista es de este navegador.
    assert.equal(memberInviteState(members[1], { shared: false, currentUserId: 'me' }), 'not_invited')
  })

  console.log('Parte del integrante')

  check('fijar una parte: conserva un texto que ya la dice, antepone si no dice ninguna y reemplaza si dice otra', () => {
    assert.equal(instrumentForStemRole('Batería Principal', 'drums'), 'Batería Principal')
    assert.equal(instrumentForStemRole('Director', 'keys'), 'Teclados · Director')
    assert.equal(instrumentForStemRole('Ingeniero FOH & Monitores', 'vocals'), 'Voz · Ingeniero FOH & Monitores')
    // Antes: "Guitarra · Bajo", que recognizeStem lee como bajo (la palabra que termina mas tarde gana).
    assert.equal(instrumentForStemRole('Bajo', 'guitar'), 'Guitarra')
    assert.equal(instrumentForStemRole('Voz Líder', 'drums'), 'Batería')
    for (const [text, role] of [
      ['Bajo Eléctrico', 'guitar'],
      ['Director / Teclados', 'vocals'],
      ['', 'wind'],
      ['FOH', 'backing_vocals'],
    ] as const) {
      assert.equal(memberStemRole({ instrument: instrumentForStemRole(text, role) }), role, `${text} -> ${role}`)
    }
    assert.ok(instrumentForStemRole('x'.repeat(118), 'keys').length <= 120, 'nunca pasa de 120 (limite de la tabla)')
  })

  console.log('Equipo: integrante y salida')

  check('salidas: lista documentada, etiquetas y reconocimiento', () => {
    assert.deepEqual([...EQUIPMENT_OUTPUTS], ['pa', 'click', 'aux', 'none'])
    assert.equal(equipmentOutputLabel('click'), 'Salida 3 · clic del baterista')
    assert.equal(isEquipmentOutput('pa'), true)
    assert.equal(isEquipmentOutput('monitor'), false)
    assert.equal(isEquipmentOutput(undefined), false)
  })

  check('asignado a: nombre del integrante con memberId; si no (o si ya no existe), el texto libre de siempre', () => {
    const members = [member('m1', 'Batería')]
    assert.equal(equipmentAssigneeText(gear('e', { memberId: 'm1', assignedTo: 'texto viejo' }), members), 'Nombre m1')
    assert.equal(equipmentAssigneeText(gear('e', { assignedTo: 'FOH Soundcraft' }), members), 'FOH Soundcraft')
    assert.equal(equipmentAssigneeText(gear('e', { memberId: 'quitado', assignedTo: 'Mateo (Batería)' }), members), 'Mateo (Batería)')
    assert.equal(equipmentAssigneeText(gear('e'), members), 'Sin asignar')
  })

  check('fixture canonico: el equipo con memberId y output valida, la migracion no lo cambia y la carga lo conserva', () => {
    const fx = clone(fixtureJson) as unknown as WorkspaceStore
    assert.deepEqual(validateWorkspace(fx).errors, [])
    assert.equal(migrateWorkspace(fx), fx)
    const loaded = loadWorkspaceDocument(clone(fixtureJson)) as WorkspaceStore
    const [click, foh] = loaded.equipmentMap.band_01
    assert.equal(click.memberId, 'mem_01')
    assert.equal(click.output, 'click')
    assert.equal('memberId' in foh || 'output' in foh, false, 'el equipo viejo sigue sin los campos')
    assert.equal(stableStringify(loaded.equipmentMap), stableStringify(fx.equipmentMap))
  })

  check('un valor de output desconocido se conserva (hub mas nuevo) y no es un error', () => {
    const fx = clone(fixtureJson) as unknown as WorkspaceStore
    ;(fx.equipmentMap.band_01[0] as unknown as Record<string, unknown>).output = 'stage_left'
    const loaded = loadWorkspaceDocument(fx) as WorkspaceStore
    assert.equal(loaded.equipmentMap.band_01[0].output as string, 'stage_left')
    assert.deepEqual(validateWorkspace(loaded).errors, [])
  })

  check('al compartir: memberId pasa a mem_<correo>; sin correo se quita y el nombre queda en assignedTo', () => {
    const members = [member('m1', 'Batería', { email: 'Drum@X.co' }), member('m2', 'Bajo', { email: '' })]
    const out = remapEquipmentMembers(
      [gear('a', { memberId: 'm1', assignedTo: 'Nombre m1' }), gear('b', { memberId: 'm2' }), gear('c', { assignedTo: 'FOH' }), gear('d', { memberId: 'nadie', assignedTo: 'x' })],
      members
    )
    assert.equal(out[0].memberId, 'mem_drum@x.co')
    assert.equal('memberId' in out[1], false)
    assert.equal(out[1].assignedTo, 'Nombre m2')
    assert.equal(out[2].memberId, undefined)
    assert.equal('memberId' in out[3], false)
    assert.equal(out[3].assignedTo, 'x')
    // Y la fila de la nube produce ese mismo id.
    const rows = [{ band_id: 'B', email: 'drum@x.co', role: 'Musician', name: 'D', instrument: 'Batería', created_at: '' }]
    assert.equal(membersFromRows(rows, 'B', 'o', 'me', 'me@x.co')[0].id, out[0].memberId)
  })

  console.log('Voz y conteos: coherencia')

  check('voz "todos los in-ear": sin avisos', () => {
    assert.deepEqual(voiceRoutingWarnings({ output: 'all_in_ear' }, [], []), [])
  })

  check('voz "solo baterista": avisa sin baterista, sin equipo de clic asignado y sin salida 3', () => {
    const ids = (w: Array<{ id: string }>) => w.map((x) => x.id)
    assert.deepEqual(ids(voiceRoutingWarnings({ output: 'drummer' }, [member('v', 'Voz')], [])), ['no_drummer', 'no_click_output'])
    const drummer = member('d', 'Batería Principal')
    assert.deepEqual(ids(voiceRoutingWarnings({ output: 'drummer' }, [drummer], [gear('x', { output: 'click' })])), ['drummer_no_gear'])
    const w = voiceRoutingWarnings({ output: 'drummer' }, [drummer], [gear('x', { category: 'in_ear', memberId: 'd', output: 'aux' })])
    assert.deepEqual(ids(w), ['no_click_output'])
    assert.deepEqual(ids(voiceRoutingWarnings({ output: 'drummer' }, [drummer], [gear('x', { category: 'cabling', memberId: 'd', output: 'click' })])), [])
    assert.match(voiceRoutingWarnings({ output: 'drummer' }, [drummer], [])[0].text, /Nombre d/)
  })

  check('fixture canonico: el baterista con su cable de clic no genera avisos', () => {
    const fx = loadWorkspaceDocument(clone(fixtureJson)) as WorkspaceStore
    assert.deepEqual(voiceRoutingWarnings({ output: 'drummer' }, fx.membersMap.band_01, fx.equipmentMap.band_01), [])
  })

  check('quien recibe que: por integrante, en orden, con su parte; al final los equipos sin integrante', () => {
    const members = [member('d', 'Batería'), member('f', 'Ingeniero FOH')]
    const rows = routingSummary(members, [gear('a', { memberId: 'd', output: 'click' }), gear('b', { assignedTo: 'FOH', output: 'pa' }), gear('c', { memberId: 'ya-no' })])
    assert.deepEqual(
      rows.map((r) => [r.label, r.part, r.items.map((i) => `${i.item.id}:${i.output}`)]),
      [
        ['Nombre d', 'Batería', ['a:click']],
        ['Nombre f', null, []],
        ['Sin integrante', null, ['b:pa', 'c:null']],
      ]
    )
    assert.equal(routingSummary(members, []).length, 2, 'sin equipos no hay fila de sueltos')
  })

  console.log('Sin mi parte (Estudio)')

  check('pistas de la parte: solo las de ese rol exacto; sin parte, ninguna', () => {
    const tracks = [
      { id: 't1', role: 'vocals', mute: false },
      { id: 't2', role: 'backing_vocals', mute: false },
      { id: 't3', role: 'vocals', mute: true },
      { id: 't4', role: 'drums', mute: false },
    ]
    assert.deepEqual(tracksForPart(tracks, 'vocals'), ['t1', 't3'])
    assert.deepEqual(tracksForPart(tracks, null), [])
  })

  check('escucha local: silencia las pistas del rol sin tocar la sesion original; sin nada que cambiar devuelve el mismo objeto', () => {
    const session = { id: 's', tracks: [{ id: 't1', role: 'drums', mute: false, solo: true }, { id: 't2', role: 'bass', mute: false, solo: false }] }
    const before = JSON.stringify(session)
    const heard = withListenMutes(session, 'drums')
    assert.notEqual(heard, session)
    assert.equal(heard.tracks[0].mute, true)
    assert.equal(heard.tracks[0].solo, true, 'el resto de la pista no cambia')
    assert.equal(heard.tracks[1], session.tracks[1], 'las otras pistas son las mismas')
    assert.equal(JSON.stringify(session), before, 'la sesion (lo que se guarda y comparte) queda igual')
    assert.equal(withListenMutes(session, null), session)
    assert.equal(withListenMutes(session, 'keys'), session)
    const muted = { id: 's', tracks: [{ id: 't1', role: 'drums', mute: true }] }
    assert.equal(withListenMutes(muted, 'drums'), muted, 'ya en mute: nada que cambiar')
  })

  console.log(`\n${passed} ok, ${failures.length} fallas`)
  if (failures.length > 0) process.exit(1)
}

main()
