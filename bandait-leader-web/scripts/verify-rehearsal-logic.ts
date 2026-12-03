/**
 * Verificacion de la logica pura de ENSAYO (modo Setlist, "Sin mi parte" y diagramas):
 *   node --experimental-strip-types --no-warnings scripts/verify-rehearsal-logic.ts
 *
 * Cubre: src/services/rehearsalQueue.ts (orden, items tocables, que sigue, transicion de entrada,
 * pausa restante, golpes del conteo, fin natural), src/services/rehearsalWithoutMe.ts (parte del
 * integrante -> pistas a silenciar y por que no actua) y src/services/rehearsalChords.ts (acorde
 * actual y siguiente dentro de la seccion).
 *
 * Nada de esto toca la red, el navegador ni datos reales.
 */
import assert from 'node:assert/strict'
import {
  END_TOLERANCE_S,
  buildQueue,
  clampCountBars,
  clampGap,
  countInClicks,
  entryAfterEnd,
  entryOnPlay,
  isNaturalEnd,
  isPlayable,
  nextPlayableIndex,
  orderSetlist,
  previousPlayableIndex,
  remainingGap,
  resolveCurrent,
  transitionLabel,
  unplayableReason,
  upcoming,
  type QueueEntry,
} from '../src/services/rehearsalQueue.ts'
import { withoutMeMutedIds, withoutMeReason, withoutMeStatus } from '../src/services/rehearsalWithoutMe.ts'
import { chordIndexAt, chordsNowNext, sectionChordTimeline } from '../src/services/rehearsalChords.ts'
import type { BandMember, PlaylistSong, TransitionMode } from '../src/types/hub.ts'

const failures: string[] = []
let passed = 0
function check(name: string, fn: () => void) {
  try {
    fn()
    passed++
    console.log(`ok  ${name}`)
  } catch (err) {
    failures.push(name)
    console.log(`FALLA ${name}`)
    console.log(err)
  }
}

function item(id: string, orderIndex: number, transitionMode: TransitionMode = 'manual_cue', extra: Partial<PlaylistSong> = {}): PlaylistSong {
  return {
    id,
    songId: `song-${id}`,
    orderIndex,
    title: `Tema ${id}`,
    artist: '',
    bpm: 120,
    key: '',
    showKey: '',
    camelot: '',
    durationSec: 200,
    transitionMode,
    countInBars: 0,
    countInVoice: true,
    gapSec: 0,
    ...extra,
  }
}

function entry(patch: Partial<QueueEntry>): QueueEntry {
  return {
    itemId: 'x',
    songId: 'song-x',
    title: 'X',
    transitionMode: 'manual_cue',
    countInBars: 0,
    gapSec: 0,
    inLibrary: true,
    local: true,
    cloud: false,
    skipped: false,
    ...patch,
  }
}

check('orden del setlist: orderIndex ascendente y, ante empate, el orden del arreglo (no asume base 0 o 1)', () => {
  const ordered = orderSetlist([item('c', 3), item('a', 1), item('b2', 2), item('b1', 2)])
  assert.deepEqual(ordered.map((i) => i.id), ['a', 'b2', 'b1', 'c'])
})

check('cola: tocable = en la libreria + stems aqui + no saltada; acota pausa (0..30) y conteo (0..4)', () => {
  const items = [
    item('1', 0, 'manual_cue', { countInBars: 9, gapSec: 99 }),
    item('2', 1, 'auto_count_in'),
    item('3', 2, 'gapless'),
    item('4', 3),
  ]
  const q = buildQueue(items, {
    inLibrary: (id) => id !== 'song-4',
    local: (id) => id !== 'song-2',
    cloud: (id) => id === 'song-2',
    skipped: new Set(['3']),
  })
  assert.equal(q[0].countInBars, 4)
  assert.equal(q[0].gapSec, 30)
  assert.deepEqual(q.map(isPlayable), [true, false, false, false])
  assert.equal(unplayableReason(q[0]), null)
  assert.match(unplayableReason(q[1]) ?? '', /nube/)
  assert.equal(unplayableReason(q[2]), 'Saltada.')
  assert.match(unplayableReason(q[3]) ?? '', /librería/)
  assert.equal(clampGap(-3), 0)
  assert.equal(clampGap(Number.NaN), 0)
  assert.equal(clampCountBars(2.4), 2)
})

check('que sigue: salta los que no suenan; anterior; posicion pedida que no se puede tocar', () => {
  const q = [entry({ itemId: 'a' }), entry({ itemId: 'b', local: false }), entry({ itemId: 'c', skipped: true }), entry({ itemId: 'd' })]
  assert.equal(nextPlayableIndex(q, -1), 0)
  assert.equal(nextPlayableIndex(q, 0), 3)
  assert.equal(nextPlayableIndex(q, 3), -1)
  assert.equal(previousPlayableIndex(q, 3), 0)
  assert.equal(previousPlayableIndex(q, 0), -1)
  assert.equal(resolveCurrent(q, 1), 3, 'sin stems: el siguiente tocable')
  assert.equal(resolveCurrent(q, 99), 3, 'fuera de rango: se acota')
  assert.equal(resolveCurrent([entry({ itemId: 'a' }), entry({ itemId: 'b', local: false })], 1), 0, 'sin siguiente: el anterior')
  assert.equal(resolveCurrent([entry({ local: false })], 0), -1)
  assert.equal(resolveCurrent([], 0), -1)
  assert.deepEqual(upcoming(q, 0, 2).map((e) => e.itemId), ['b', 'c'])
  assert.deepEqual(upcoming(q, -1).map((e) => e.itemId), ['a', 'b', 'c', 'd'])
})

check('transicion al terminar: manual espera, auto_count_in pausa y cuenta, gapless sigue sin conteo', () => {
  assert.deepEqual(entryAfterEnd({ transitionMode: 'manual_cue', countInBars: 2, gapSec: 5 }), { kind: 'wait' })
  assert.deepEqual(entryAfterEnd({ transitionMode: 'auto_count_in', countInBars: 2, gapSec: 4 }), { kind: 'start', gapSec: 4, countBars: 2, atBarOne: true })
  assert.deepEqual(entryAfterEnd({ transitionMode: 'auto_count_in', countInBars: 0, gapSec: 0 }), { kind: 'start', gapSec: 0, countBars: 0, atBarOne: true })
  assert.deepEqual(entryAfterEnd({ transitionMode: 'gapless', countInBars: 4, gapSec: 10 }), { kind: 'start', gapSec: 0, countBars: 0, atBarOne: true })
  // Empezar o continuar a mano: sin pausa y con el conteo del item (PLAY en el lider).
  assert.deepEqual(entryOnPlay({ countInBars: 2 }), { kind: 'start', gapSec: 0, countBars: 2, atBarOne: true })
  assert.deepEqual(entryOnPlay({ countInBars: 0 }), { kind: 'start', gapSec: 0, countBars: 0, atBarOne: false })
})

check('pausa restante: bajar el audio de la siguiente consume la pausa; nunca negativa', () => {
  assert.equal(remainingGap(5, 0), 5)
  assert.equal(remainingGap(5, 1.5), 3.5)
  assert.equal(remainingGap(5, 9), 0)
  assert.equal(remainingGap(5, Number.NaN), 5)
  assert.equal(remainingGap(60, 0), 30, 'acotada a 30 s')
})

check('conteo: compases x tiempos al tempo por la velocidad de practica; acento en el 1; el compas 1 cae al final', () => {
  const { clicks, durationSec, beatSec } = countInClicks(2, 4, 120)
  assert.equal(clicks.length, 8)
  assert.equal(beatSec, 0.5)
  assert.equal(durationSec, 4)
  assert.deepEqual(clicks.slice(0, 5).map((c) => [c.at, c.bar, c.beat, c.accent]), [
    [0, 1, 0, true],
    [0.5, 1, 1, false],
    [1, 1, 2, false],
    [1.5, 1, 3, false],
    [2, 2, 0, true],
  ])
  const slow = countInClicks(1, 3, 120, 0.5)
  assert.equal(slow.beatSec, 1, 'a 0,50x el pulso dura el doble')
  assert.equal(slow.durationSec, 3)
  assert.deepEqual(countInClicks(0, 4, 120).clicks, [])
  assert.equal(countInClicks(1, 4, Number.NaN).beatSec, 0.5, 'tempo invalido: 120')
})

check('fin natural: de playing a stopped cerca del final; un STOP o una pausa a mitad no cuentan', () => {
  assert.equal(isNaturalEnd('playing', 'stopped', 199.9, 200), true)
  assert.equal(isNaturalEnd('playing', 'stopped', 200 - END_TOLERANCE_S + 0.01, 200), true)
  assert.equal(isNaturalEnd('playing', 'stopped', 120, 200), false, 'STOP a mitad')
  assert.equal(isNaturalEnd('playing', 'paused', 199.9, 200), false)
  assert.equal(isNaturalEnd('paused', 'stopped', 199.9, 200), false)
  assert.equal(isNaturalEnd('playing', 'stopped', 0, 0), false, 'sin audio')
})

check('texto de la transicion', () => {
  assert.equal(transitionLabel({ transitionMode: 'auto_count_in', countInBars: 2, gapSec: 4 }), 'Pausa 4 s y conteo de 2 compases')
  assert.equal(transitionLabel({ transitionMode: 'auto_count_in', countInBars: 1, gapSec: 0 }), 'Conteo de 1 compás')
  assert.equal(transitionLabel({ transitionMode: 'auto_count_in', countInBars: 0, gapSec: 2.5 }), 'Pausa 2,5 s y sin conteo')
  assert.equal(transitionLabel({ transitionMode: 'gapless', countInBars: 2, gapSec: 4 }), 'Sin pausa')
  assert.equal(transitionLabel({ transitionMode: 'manual_cue', countInBars: 0, gapSec: 0 }), 'Espera continuar')
  assert.equal(transitionLabel({ transitionMode: 'manual_cue', countInBars: 2, gapSec: 0 }), 'Espera continuar · conteo de 2 compases')
})

check('sin mi parte: la parte del integrante silencia sus stems; sin parte o sin integrante explica por que', () => {
  const members = [
    { id: 'm1', bandId: 'b', userId: 'u1', name: 'A', email: 'a@x.co', role: 'Owner', instrument: 'Bajo Eléctrico', joinedAt: '' },
    { id: 'm2', bandId: 'b', userId: 'u2', name: 'B', email: 'b@x.co', role: 'SoundEngineer', instrument: 'Ingeniero FOH', joinedAt: '' },
    { id: 'm3', bandId: 'b', userId: 'u3', name: 'C', email: 'c@x.co', role: 'Musician', instrument: '', joinedAt: '' },
  ] as BandMember[]
  const tracks = [
    { id: 't1', role: 'bass' },
    { id: 't2', role: 'drums' },
    { id: 't3', role: 'bass' },
  ]
  const ok = withoutMeStatus(members, { id: 'u1', email: 'a@x.co' }, tracks)
  assert.equal(ok.kind, 'ok')
  assert.deepEqual(withoutMeMutedIds(ok, true), ['t1', 't3'])
  assert.deepEqual(withoutMeMutedIds(ok, false), [], 'apagado: no toca la mezcla')
  assert.equal(withoutMeReason(ok), null)

  const noStem = withoutMeStatus(members, { id: 'u1', email: '' }, [{ id: 't2', role: 'drums' }])
  assert.equal(noStem.kind, 'no_stem')
  assert.deepEqual(withoutMeMutedIds(noStem, true), [])
  assert.match(withoutMeReason(noStem) ?? '', /stem de Bajo/)

  const noPart = withoutMeStatus(members, { id: 'u2', email: '' }, tracks)
  assert.equal(noPart.kind, 'no_part')
  assert.match(withoutMeReason(noPart) ?? '', /Ingeniero FOH/)
  assert.match(withoutMeReason(withoutMeStatus(members, { id: 'u3', email: '' }, tracks)) ?? '', /No tienes instrumento/)

  const stranger = withoutMeStatus(members, { id: 'zz', email: 'otro@x.co' }, tracks)
  assert.equal(stranger.kind, 'no_member')
  assert.match(withoutMeReason(stranger) ?? '', /integrante/)
  assert.equal(withoutMeStatus(members, null, tracks).kind, 'no_member')
})

check('acordes de la seccion: cada linea una parte igual; dentro de la linea, partes iguales', () => {
  const tl = sectionChordTimeline('[Am]Hoy vuel[F]vo\n\n{c: puente}\n[C]Otra [G]vez [E7]ya\nSin acordes')
  assert.deepEqual(tl.map((c) => c.name), ['Am', 'F', 'C', 'G', 'E7'])
  // Tres lineas con palabras: 0..1/3, 1/3..2/3, 2/3..1 (la ultima sin acordes).
  assert.deepEqual(
    tl.map((c) => Math.round(c.at * 1000) / 1000),
    [0, 0.167, 0.333, 0.444, 0.556]
  )
  assert.deepEqual(sectionChordTimeline(''), [])
  assert.deepEqual(sectionChordTimeline('Solo letra\notra linea'), [])
})

check('acorde actual y siguiente distinto; al final de la seccion, el primero distinto de la siguiente', () => {
  const tl = sectionChordTimeline('[Am]uno [Am]dos\n[F]tres')
  const nextTl = sectionChordTimeline('[F]cuatro [G]cinco')
  assert.equal(chordIndexAt(tl, 0), 0)
  assert.equal(chordIndexAt(tl, 0.3), 1)
  assert.equal(chordIndexAt(tl, 0.6), 2)
  assert.equal(chordIndexAt(tl, -1), 0, 'antes del inicio: el primero')
  assert.equal(chordIndexAt([], 0.5), -1)
  assert.deepEqual(chordsNowNext(tl, 0, nextTl), { now: 'Am', next: 'F' })
  assert.deepEqual(chordsNowNext(tl, 2, nextTl), { now: 'F', next: 'G' }, 'salta el F repetido de la siguiente')
  assert.deepEqual(chordsNowNext(tl, 2), { now: 'F', next: null })
  assert.deepEqual(chordsNowNext([], -1, nextTl), { now: null, next: 'F' })
})

console.log(`\n${passed} ok, ${failures.length} con falla`)
if (failures.length > 0) process.exit(1)
