/**
 * Verificacion de la logica pura del orden del setlist (src/services/setlistOrder.ts).
 *   node --experimental-strip-types scripts/verify-setlist-logic.ts   (parte de npm run verify:logic)
 *
 * Cubre: mover un item (misma regla que reorderSongs del contexto), destino de un arrastre segun
 * la posicion del puntero, linea de destino, teclas del asa y el resumen "para el escenario".
 */
import assert from 'node:assert/strict'
import {
  dropIndex,
  dropMarker,
  entrySummary,
  itemDuration,
  keyboardTarget,
  moveItem,
  songCount,
  stageReadiness,
  type RowBox,
} from '../src/services/setlistOrder.ts'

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

/** Filas de 60 px pegadas: centros en 30, 90, 150, 210, 270. */
const rows: RowBox[] = [0, 60, 120, 180, 240].map((top) => ({ top, height: 60 }))

console.log('Orden del setlist')

check('moveItem sube, baja y no muta la lista original', () => {
  const list = ['a', 'b', 'c', 'd']
  assert.deepEqual(moveItem(list, 3, 0), ['d', 'a', 'b', 'c'])
  assert.deepEqual(moveItem(list, 0, 2), ['b', 'c', 'a', 'd'])
  assert.deepEqual(moveItem(list, 1, 2), ['a', 'c', 'b', 'd'])
  assert.deepEqual(list, ['a', 'b', 'c', 'd'])
})

check('moveItem con indices fuera de rango o iguales devuelve una copia sin cambios', () => {
  const list = ['a', 'b']
  for (const [from, to] of [[0, 0], [-1, 1], [0, 2], [2, 0], [1, -1]]) {
    const out = moveItem(list, from, to)
    assert.deepEqual(out, list)
    assert.notEqual(out, list)
  }
})

check('dropIndex: soltar sobre su propia fila no lo mueve', () => {
  assert.equal(dropIndex(rows, 2, 150), 2)
  assert.equal(dropIndex(rows, 2, 125), 2)
  assert.equal(dropIndex(rows, 2, 175), 2)
})

check('dropIndex: arrastrar hacia abajo pasa una fila al cruzar su centro', () => {
  assert.equal(dropIndex(rows, 0, 89), 0)
  assert.equal(dropIndex(rows, 0, 91), 1)
  assert.equal(dropIndex(rows, 0, 211), 3)
  assert.equal(dropIndex(rows, 0, 9999), 4)
})

check('dropIndex: arrastrar hacia arriba', () => {
  assert.equal(dropIndex(rows, 4, 211), 4)
  assert.equal(dropIndex(rows, 4, 209), 3)
  assert.equal(dropIndex(rows, 4, 29), 0)
  assert.equal(dropIndex(rows, 4, -500), 0)
})

check('dropIndex con filas de alto distinto (tarjetas con detalle abierto)', () => {
  const mixed: RowBox[] = [
    { top: 0, height: 40 },
    { top: 40, height: 200 }, // centro 140
    { top: 240, height: 40 }, // centro 260
  ]
  assert.equal(dropIndex(mixed, 0, 139), 0)
  assert.equal(dropIndex(mixed, 0, 141), 1)
  assert.equal(dropIndex(mixed, 2, 141), 2)
  assert.equal(dropIndex(mixed, 2, 139), 1)
  assert.equal(dropIndex(mixed, 2, 19), 0)
})

check('dropIndex con from invalido o puntero no finito devuelve from', () => {
  assert.equal(dropIndex(rows, -1, 100), -1)
  assert.equal(dropIndex(rows, 9, 100), 9)
  assert.equal(dropIndex(rows, 1, Number.NaN), 1)
  assert.equal(dropIndex([], 0, 10), 0)
})

check('el destino de dropIndex aplicado con moveItem deja el item donde se solto', () => {
  const list = ['a', 'b', 'c', 'd', 'e']
  const to = dropIndex(rows, 1, 215) // centro de "d" (210) quedo por encima
  assert.deepEqual(moveItem(list, 1, to), ['a', 'c', 'd', 'b', 'e'])
})

check('dropMarker: linea antes si sube, despues si baja, nada si no se mueve', () => {
  assert.deepEqual(dropMarker(3, 1), { index: 1, edge: 'before' })
  assert.deepEqual(dropMarker(1, 3), { index: 3, edge: 'after' })
  assert.equal(dropMarker(2, 2), null)
})

check('keyboardTarget: flechas, Inicio y Fin; null en los extremos y con otras teclas', () => {
  assert.equal(keyboardTarget('ArrowUp', 2, 5), 1)
  assert.equal(keyboardTarget('ArrowDown', 2, 5), 3)
  assert.equal(keyboardTarget('Home', 2, 5), 0)
  assert.equal(keyboardTarget('End', 2, 5), 4)
  assert.equal(keyboardTarget('ArrowUp', 0, 5), null)
  assert.equal(keyboardTarget('ArrowDown', 4, 5), null)
  assert.equal(keyboardTarget('Home', 0, 5), null)
  assert.equal(keyboardTarget('End', 4, 5), null)
  assert.equal(keyboardTarget('Enter', 2, 5), null)
  assert.equal(keyboardTarget('ArrowUp', 0, 1), null)
})

console.log('Para el escenario')

check('stageReadiness separa canciones fuera de la libreria y sin secciones', () => {
  const songs = new Map([
    ['s1', { id: 's1', title: 'Con secciones', sections: [{}] }],
    ['s2', { id: 's2', title: 'Sin secciones', sections: [] }],
  ])
  const items = [
    { id: 'i1', songId: 's1', title: 'Con secciones' },
    { id: 'i2', songId: 's2', title: 'Sin secciones' },
    { id: 'i3', songId: 'borrada', title: 'Borrada' },
    { id: 'i4', songId: 's2', title: 'Sin secciones (repetida)' },
  ]
  const r = stageReadiness(items, songs)
  assert.equal(r.total, 4)
  assert.deepEqual(r.missing.map((i) => i.id), ['i3'])
  assert.deepEqual(r.withoutSections.map((i) => i.id), ['i2', 'i4'])
})

check('stageReadiness de un setlist vacio', () => {
  assert.deepEqual(stageReadiness([], new Map()), { total: 0, missing: [], withoutSections: [] })
})

check('songCount en singular y plural', () => {
  assert.equal(songCount(1), '1 canción')
  assert.equal(songCount(0), '0 canciones')
  assert.equal(songCount(3), '3 canciones')
})

console.log('Resumen de la entrada y duracion')

check('entrySummary resume conteo, voz, pausa y nota sin abrir el detalle', () => {
  const base = { transitionMode: 'auto_count_in' as const, countInBars: 2, countInVoice: true, gapSec: 3, notes: '' }
  assert.equal(entrySummary(base), 'Conteo 2 · voz · pausa 3 s')
  assert.equal(entrySummary({ ...base, countInVoice: false, gapSec: 0 }), 'Conteo 2')
  assert.equal(entrySummary({ ...base, countInBars: 0 }), 'Sin conteo · pausa 3 s')
  assert.equal(entrySummary({ ...base, transitionMode: 'manual_cue', notes: 'corte seco' }), 'Conteo 2 · voz · nota')
  assert.equal(entrySummary({ ...base, transitionMode: 'gapless' }), 'Sin conteo')
})

check('itemDuration usa los compases con el BPM del show; sin secciones, la duracion guardada', () => {
  const song = {
    id: 's1',
    title: 'T',
    artist: '',
    bpm: 120,
    beatsPerBar: 4,
    beatUnit: 4,
    key: '',
    sections: [{ id: 'a', kind: 'verse' as const, label: 'Estrofa', bars: 8, chordpro: '' }],
    updatedAt: '2026-12-03T00:00:00Z',
  }
  const item = { id: 'i', songId: 's1', orderIndex: 1, title: 'T', artist: '', bpm: 60, key: '', showKey: '', camelot: '', durationSec: 99, transitionMode: 'manual_cue' as const, countInBars: 1, countInVoice: true, gapSec: 0 }
  assert.deepEqual(itemDuration(item, song), { sec: 32, byBars: true }) // 8 compases * 4 tiempos a 60 BPM
  assert.deepEqual(itemDuration(item, { ...song, sections: [] }), { sec: 99, byBars: false })
  assert.deepEqual(itemDuration(item, undefined), { sec: 99, byBars: false })
})

console.log(`\n${passed} ok, ${failures.length} fallas`)
if (failures.length > 0) process.exit(1)
