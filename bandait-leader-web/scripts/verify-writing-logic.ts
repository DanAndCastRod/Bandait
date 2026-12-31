/**
 * Modo Escribir (src/services/writing): letra sin perdida, silabas, ideas y pedido a la
 * coescritora. Los versos son de ejemplo, escritos para esta prueba.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { Song, SongSection } from '../src/types/hub.ts'
import {
  anchorLine, applyIdea, applyLyric, buildWriteRequest, chordsOf, countSyllables, lineKind, lyricLines, lyricOf, nextReadIn,
  placeIdeas, placeVerse, sectionLines, sisterMeter, splitLine, syllableNote,
} from '../src/services/writing/lyrics.ts'
import { draftOf, onArrival, songWith } from '../src/services/writing/draft.ts'
import { getPermission, requestWrite, setPermission, WritingError } from '../src/services/writing/writingCloud.ts'

let passed = 0
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  await fn()
  passed++
  console.log(`  ok  ${name}`)
}

const sec = (id: string, kind: SongSection['kind'], chordpro: string, extra: Partial<SongSection> = {}): SongSection => ({ id, kind, label: id, bars: 8, chordpro, ...extra })
const song = (sections: SongSection[], extra: Partial<Song> = {}): Song => ({
  id: 's1', title: 'Prueba', artist: '', bpm: 130, beatsPerBar: 4, beatUnit: 4, key: 'F#m', sections, updatedAt: '2026-12-31T00:00:00.000Z', ...extra,
})

await check('la hoja no altera la letra: leer y volver a unir da el mismo ChordPro', () => {
  for (const text of ['', '\n', '[Am]uno [G]dos\n\n{c: sube}\n[F] [G]\n  sangría ', 'a\n']) assert.equal(sectionLines({ chordpro: text }).join('\n'), text)
})

await check('editar el texto conserva los acordes en su silaba', () => {
  const raw = '[F#m]queda una [D]luz en la [A]mesa'
  assert.equal(applyLyric(raw, lyricOf(raw)), raw)
  assert.equal(applyLyric(raw, 'queda una luz sobre la mesa'), '[F#m]queda una [D]luz sobre la [A]mesa')
  assert.equal(applyLyric(raw, 'ya queda una luz en la mesa'), '[F#m]ya queda una [D]luz en la [A]mesa')
  assert.equal(applyLyric('sin acordes', 'otra'), 'otra')
  for (const next of ['', 'x', 'mesa', 'queda', 'todo distinto y bastante más largo que antes']) {
    const out = applyLyric(raw, next)
    assert.equal(lyricOf(out), next, 'el texto queda exacto')
    assert.deepEqual(chordsOf(out).map((c) => c.name), ['F#m', 'D', 'A'], 'ningún acorde se pierde ni cambia de orden')
  }
})

await check('partir una linea reparte texto y acordes; unir las partes da la original', () => {
  const raw = '[Am]uno dos [G]tres'
  assert.deepEqual(splitLine(raw, 8), ['[Am]uno dos ', '[G]tres'])
  for (let i = 0; i <= lyricOf(raw).length; i++) assert.equal(splitLine(raw, i).join(''), raw)
})

await check('tipos de linea: directivas y lineas de acordes no son versos', () => {
  assert.equal(lineKind('{c: sube}'), 'directive')
  assert.equal(lineKind('[Am] [G]'), 'chords')
  assert.equal(lineKind(''), 'lyric')
  assert.deepEqual(lyricLines(sec('a', 'verse', '{c: x}\n[Am]\n[Am]hola\nmundo')), [{ index: 2, text: 'hola' }, { index: 3, text: 'mundo' }])
  assert.deepEqual(lyricLines(sec('a', 'intro', '')), [])
})

await check('silabas cantables en espanol', () => {
  const cases: Array<[string, number]> = [
    ['', 0], ['luz', 1], ['mesa', 2], ['ruido', 2], ['guitarra', 3], ['quien', 1], ['había', 3], ['la hora', 2], ['y el aire', 3], ['pingüino', 3], ['voy', 1], ['ahora', 3],
  ]
  for (const [text, n] of cases) assert.equal(countSyllables(text), n, text)
})

await check('la medida se compara con la primera seccion hermana con letra', () => {
  const sections = [sec('v0', 'verse', ''), sec('v1', 'verse', 'queda una luz\nsobre la mesa'), sec('c', 'chorus', 'eh'), sec('v2', 'verse', 'x')]
  assert.deepEqual(sisterMeter(sections, 3), [countSyllables('queda una luz'), countSyllables('sobre la mesa')])
  assert.deepEqual(sisterMeter(sections, 2), [])
  assert.deepEqual(syllableNote('mesa', 5), { text: 'faltan 3', off: true })
  assert.deepEqual(syllableNote('mesa', 3), { text: '2', off: false })
  assert.deepEqual(syllableNote('', 5), { text: '', off: false })
})

await check('poner un verso llena el hueco o se inserta, sin tocar otras secciones', () => {
  const sections = [sec('a', 'verse', 'uno\n\ntres'), sec('b', 'outro', '')]
  assert.equal(placeVerse(sections, 'a', 0, 'dos')[0].chordpro, 'uno\ndos\ntres')
  assert.equal(placeVerse(sections, 'a', 2, 'cuatro')[0].chordpro, 'uno\n\ntres\ncuatro')
  assert.equal(placeVerse(sections, 'b', null, 'fin')[1].chordpro, 'fin')
  assert.equal(placeVerse(sections, 'b', null, 'fin')[0], sections[0])
})

await check('una idea solo se aplica sobre el verso que leyo', () => {
  const sections = [sec('a', 'verse', '{c: x}\n[Am]uno\ndos')]
  let n = 0
  const ideas = placeIdeas([
    { type: 'change', section: 0, line: 0, text: 'otro', why: 'w' },
    { type: 'continue', section: 0, line: 1, text: 'tres', why: '' },
    { type: 'structure', section: 0, line: null, text: 'corta aquí', why: '' },
    { type: 'raro', section: 0, line: 0, text: 'x' }, { type: 'change', section: 9, line: 0, text: 'x' }, null,
  ], sections, () => `i${++n}`)
  assert.equal(ideas.length, 3)
  assert.equal(ideas[0].line, 1, 'indice real, contando la directiva')
  assert.equal(applyIdea(sections, ideas[0])![0].chordpro, '{c: x}\n[Am]otro\ndos')
  assert.equal(applyIdea(sections, ideas[1])![0].chordpro, '{c: x}\n[Am]uno\ndos\ntres')
  assert.equal(applyIdea(sections, ideas[2]), null)
  const moved = [sec('a', 'verse', 'nuevo\n{c: x}\n[Am]uno\ndos')]
  assert.equal(anchorLine(moved, ideas[0]), 2, 'sigue al verso si se corrio')
  assert.equal(applyIdea([sec('a', 'verse', 'reescrito')], ideas[0]), null)
  assert.equal(applyIdea([], ideas[0]), null)
})

const FIXTURE = JSON.parse(readFileSync(new URL('../../bandait-protocol/fixtures/studio_write_v1.json', import.meta.url), 'utf8'))

await check('el pedido cumple la forma del contrato y solo lleva la cancion y las referencias elegidas', () => {
  const s = song([sec('Estrofa 1', 'verse', '[Am]primer verso\n{c: x}\nsegundo'), sec('Final', 'outro', '')], { intent: 'algo', purpose: 'hit_live', looseLines: ['suelto'], notes: 'nota privada' })
  const other = song([sec('v', 'verse', '[G]letra elegida')], { id: 's2', title: 'Elegida' })
  const third = song([sec('v', 'verse', 'letra no elegida')], { id: 's3', title: 'Otra' })
  const req = buildWriteRequest({ song: s, songId: 's1', mode: 'rewrite', cursor: { sectionId: 'Estrofa 1', line: 2 }, syllables: null, essence: { style: 'e', avoid: '', references: ['s2', 's1', 'no-existe'] }, library: [s, other, third], accepted: [], rejected: [] }) as typeof FIXTURE.request
  const shape = (v: Record<string, unknown>) => Object.keys(v).sort()
  assert.deepEqual(shape(req), shape(FIXTURE.request))
  assert.deepEqual(shape(req.song), shape(FIXTURE.request.song))
  assert.deepEqual(shape(req.song.sections[0]), shape(FIXTURE.request.song.sections[0]))
  assert.deepEqual(req.song.sections.map((x: { lines: string[] }) => x.lines), [['primer verso', 'segundo'], []])
  assert.deepEqual(req.target, { section: 0, line: 1 })
  assert.deepEqual(req.essence.references, [{ title: 'Elegida', lyrics: 'letra elegida' }])
  const wire = JSON.stringify(req)
  assert.ok(!wire.includes('no elegida') && !wire.includes('nota privada'))
})

await check('lectura propia: espera la pausa, respeta el intervalo y no repite el mismo texto', () => {
  const base = { level: 'one' as const, allowed: true, busy: false, lyrics: 'x'.repeat(30), lastRead: '', editedAt: 10_000, lastReadAt: 0, now: 11_000 }
  assert.equal(nextReadIn(base), 2500)
  assert.equal(nextReadIn({ ...base, lastReadAt: 9000 }), 6000)
  assert.equal(nextReadIn({ ...base, now: 99_000 }), 0)
  for (const patch of [{ level: 'ask' as const }, { allowed: false }, { busy: true }, { lyrics: 'corto' }, { lastRead: base.lyrics }, { editedAt: 0 }]) assert.equal(nextReadIn({ ...base, ...patch }), null)
})

await check('borrador: guarda sin tocar otros campos y solo avisa conflicto cuando otra persona cambio la letra', () => {
  const base = song([sec('a', 'verse', 'uno')], { notes: 'n', intent: 'x' })
  assert.deepEqual(songWith(base, draftOf(base)), base)
  const mine = { ...draftOf(base), sections: [sec('a', 'verse', 'mio')] }
  const theirs = song([sec('a', 'verse', 'suyo')], { notes: 'n', intent: 'x' })
  // La misma cancion con las claves en otro orden, como la devuelve Postgres.
  const reordered = JSON.parse(JSON.stringify({ ...base, sections: base.sections.map((s) => Object.fromEntries(Object.entries(s).reverse())) })) as Song
  const on = (o: Partial<Parameters<typeof onArrival>[0]>) => onArrival({ incoming: theirs, previous: base, draft: mine, dirty: true, lastSaved: '', ...o })
  assert.equal(on({}), 'conflict')
  assert.equal(on({ dirty: false, draft: draftOf(base) }), 'adopt')
  assert.equal(on({ incoming: reordered }), 'keep')
  assert.equal(on({ incoming: { ...base, bpm: 99 } }), 'keep')
  assert.equal(on({ incoming: songWith(base, mine) }), 'saved')
  assert.equal(on({ incoming: reordered, draft: draftOf(base) }), 'saved')
})

await check('cliente: permiso, resultado, errores en espanol y cancelacion', async () => {
  const calls: Array<{ url: string; method: string; body: unknown }> = []
  let reply: () => Response = () => Response.json(FIXTURE.permission)
  const target = {
    baseUrl: 'https://w.test/', band: 'me', getToken: async () => 'tok',
    fetchFn: async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null })
      if (init?.signal?.aborted) throw new DOMException('x', 'AbortError')
      return reply()
    },
  }
  assert.equal((await getPermission(target)).allowed, true)
  await setPermission(target, false)
  assert.deepEqual(calls[1], { url: 'https://w.test/v1/bands/me/writing', method: 'PUT', body: { lyrics_allowed: false } })
  reply = () => Response.json(FIXTURE.response_read)
  const read = await requestWrite(target, FIXTURE.request)
  assert.equal(read.reading, FIXTURE.response_read.reading)
  assert.equal(calls[2].url, 'https://w.test/v1/bands/me/writing/jobs')
  const fails = async (code: string, r: () => Response) => {
    reply = r
    await assert.rejects(requestWrite(target, {}), (e: unknown) => e instanceof WritingError && e.code === code && e.message.length > 10)
  }
  await fails('lyrics_not_allowed', () => Response.json({ error: 'lyrics_not_allowed' }, { status: 403 }))
  await fails('quota_exceeded', () => Response.json({ error: 'quota_exceeded' }, { status: 429 }))
  await fails('failed', () => Response.json({ status: 'FAILED', error: 'Texto para el músico.' }))
  await fails('bad_response', () => new Response('<html>'))
  const abort = new AbortController()
  abort.abort()
  await assert.rejects(requestWrite(target, {}, abort.signal), (e: unknown) => e instanceof WritingError && e.code === 'cancelled')
})

console.log(`verify-writing-logic: ${passed} comprobaciones en verde`)
