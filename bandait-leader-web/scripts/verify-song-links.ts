/**
 * Verificacion de la logica pura de la ficha de la cancion y del panel de stems:
 *   node --experimental-strip-types --no-warnings scripts/verify-song-links.ts
 *
 * Cubre src/services/songLinks.ts: setlists donde aparece una cancion (con su posicion),
 * sesiones del Estudio de una cancion, acordes usados en el ChordPro e inventario de stems.
 * Nada de esto toca la red, el navegador ni datos reales.
 */
import assert from 'node:assert/strict'
import { positionsLabel, sessionsForSong, setlistAppearances, songChordNames, stemInventory } from '../src/services/songLinks.ts'
import { clearStudioSession, peekStudioSession, requestStudioSession } from '../src/services/studio/openRequest.ts'

let passed = 0
const failures: string[] = []
function check(name: string, fn: () => void) {
  try {
    fn()
    passed++
    console.log(`ok   ${name}`)
  } catch (err) {
    failures.push(name)
    console.log(`FAIL ${name}\n     ${err instanceof Error ? err.message : String(err)}`)
  }
}

const item = (songId: string, orderIndex: number) => ({ songId, orderIndex })

check('setlists: posicion segun orderIndex, no segun el indice del arreglo', () => {
  const playlists = [
    { id: 'p1', name: 'Show Pereira', songs: [item('b', 2), item('a', 1), item('c', 3)] },
    { id: 'p2', name: 'Acústico', songs: [item('x', 1)] },
  ]
  assert.deepEqual(setlistAppearances('b', playlists), [{ playlistId: 'p1', name: 'Show Pereira', positions: [2], total: 3 }])
  assert.deepEqual(setlistAppearances('zz', playlists), [])
})

check('setlists: una cancion repetida da varias posiciones y los setlists salen por nombre', () => {
  const playlists = [
    { id: 'p1', name: 'Zona', songs: [item('a', 1), item('b', 2), item('a', 3)] },
    { id: 'p2', name: 'Ápice', songs: [item('a', 1)] },
  ]
  const out = setlistAppearances('a', playlists)
  assert.deepEqual(
    out.map((o) => o.name),
    ['Ápice', 'Zona']
  )
  assert.deepEqual(out[1].positions, [1, 3])
  assert.equal(positionsLabel(out[0]), 'posición 1 de 1')
  assert.equal(positionsLabel(out[1]), 'posiciones 1 y 3 de 3')
  assert.equal(positionsLabel({ positions: [1, 4, 7], total: 9 }), 'posiciones 1, 4 y 7 de 9')
})

check('setlists: a igual orderIndex manda el orden del arreglo', () => {
  const out = setlistAppearances('b', [{ id: 'p', name: 'S', songs: [item('a', 0), item('b', 0)] }])
  assert.deepEqual(out[0].positions, [2])
})

check('sesiones: solo las de la cancion, la mas reciente primero', () => {
  const sessions = [
    { id: 's1', songId: 'a', updatedAt: '2026-11-01T10:00:00Z' },
    { id: 's2', songId: 'b', updatedAt: '2026-11-05T10:00:00Z' },
    { id: 's3', songId: 'a', updatedAt: '2026-11-03T10:00:00Z' },
    { id: 's4', songId: null, updatedAt: '2026-11-09T10:00:00Z' },
  ]
  assert.deepEqual(
    sessionsForSong('a', sessions).map((s) => s.id),
    ['s3', 's1']
  )
  assert.deepEqual(sessionsForSong('c', sessions), [])
})

check('acordes: distintos, en orden de aparicion, sin directivas ni N.C.', () => {
  const sections = [
    { chordpro: '{comment: Intro}\n[Am]Hoy [F]vuelvo a [C]casa\n[Am]otra [G/B]vez' },
    { chordpro: '{define: F base-fret 1 frets 1 3 3 2 1 1}\n[N.C.] silencio [F#m7]final [x] [|]' },
    { chordpro: '' },
  ]
  assert.deepEqual(songChordNames(sections), ['Am', 'F', 'C', 'G/B', 'F#m7'])
  assert.deepEqual(songChordNames(sections, 2), ['Am', 'F'])
  assert.deepEqual(songChordNames([]), [])
})

check('inventario: filas con stems primero, bytes y huerfanos aparte', () => {
  const songs = [
    { id: 'a', title: 'Bolero', artist: 'X' },
    { id: 'b', title: 'Alba', artist: 'Y' },
    { id: 'c', title: 'Cumbia', artist: 'Z' },
  ]
  const records = new Map([
    ['c', { songId: 'c', updatedAt: '2026-11-02', tracks: [{ size: 100 }, { size: 50 }] }],
    ['gone', { songId: 'gone', updatedAt: '2026-10-01', tracks: [{ size: 7 }] }],
  ])
  const inv = stemInventory(songs, records)
  assert.deepEqual(
    inv.rows.map((r) => `${r.title}:${r.localCount}:${r.localBytes}`),
    ['Cumbia:2:150', 'Alba:0:0', 'Bolero:0:0']
  )
  assert.equal(inv.rows[0].updatedAt, '2026-11-02')
  assert.equal(inv.rows[1].updatedAt, null)
  assert.deepEqual(inv.orphans, [{ songId: 'gone', count: 1, bytes: 7 }])
  assert.equal(inv.withStems, 1)
  assert.equal(inv.bandBytes, 150)
})

check('inventario: tamanos invalidos no suman', () => {
  const inv = stemInventory([{ id: 'a', title: 'A', artist: '' }], new Map([['a', { songId: 'a', updatedAt: 'x', tracks: [{ size: Number.NaN }, { size: -3 }, { size: 9 }] }]]))
  assert.equal(inv.rows[0].localBytes, 9)
})

check('abrir sesion desde la ficha: el pedido vale para su banda, caduca y se limpia', () => {
  requestStudioSession('ses_1', 'band_a', 1000)
  assert.equal(peekStudioSession('band_b', 1500), null, 'otra banda descarta el pedido')
  assert.equal(peekStudioSession('band_a', 1500), null, 'descartado no vuelve')
  requestStudioSession('ses_2', 'band_a', 2000)
  assert.equal(peekStudioSession('band_a', 2500)?.sessionId, 'ses_2')
  assert.equal(peekStudioSession('band_a', 2600)?.sessionId, 'ses_2', 'mirar no consume')
  assert.equal(peekStudioSession('band_a', 2000 + 61_000), null, 'pasado un minuto caduca')
  requestStudioSession('ses_3', null, 3000)
  clearStudioSession()
  assert.equal(peekStudioSession(null, 3100), null)
})

console.log(`\n${passed} ok, ${failures.length} con falla`)
if (failures.length > 0) process.exit(1)
