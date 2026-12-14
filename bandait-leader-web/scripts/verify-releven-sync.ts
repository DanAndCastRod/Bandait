import assert from 'node:assert/strict'
import {
  diffRelevenImport,
  fetchRelevenCatalog,
  findRelevenMatch,
  loginToReleven,
  logoutFromReleven,
  parseRelevenSession,
  pushBandaitCatalogToReleven,
  RELEVEN_SESSION_EXPIRED,
  type RelevenSession,
  relevenSongToBandaitSong,
  relevenTitleKey,
  sectionsToChordPro,
  songToRelevenPayload,
  type RelevenSyncSong,
} from '../src/services/relevenSync.ts'
import type { Song } from '../src/types/hub.ts'

const NOW = '2026-12-06T12:00:00.000Z'

// 1. Export Bandait Song (maqueta sin grabar) -> payload Releven
const maquetaSong: Song = {
  id: 'sic-nueva-maqueta',
  title: 'Nueva Maqueta',
  artist: '[SIC]',
  bpm: 132,
  beatsPerBar: 4,
  beatUnit: 4,
  key: 'Em',
  origin: 'original',
  stage: 'maqueta',
  tuning: 'Drop-D',
  demoAudioUrl: 'https://assets.sic.releven.cc/demos/nueva-maqueta.mp3',
  sections: [
    { id: 's1', kind: 'intro', label: 'Intro', bars: 4, chordpro: '[Em] [C]' },
    { id: 's2', kind: 'verse', label: 'Estrofa', bars: 8, chordpro: '[Em]Pulso sin [G]grabar' },
  ],
  updatedAt: NOW,
}

const out = songToRelevenPayload(maquetaSong, '[SIC]')
assert.equal(out.id, 'sic-nueva-maqueta')
assert.equal(out.origin, 'original')
assert.equal(out.stage, 'maqueta')
assert.equal(out.demoAudioUrl, 'https://assets.sic.releven.cc/demos/nueva-maqueta.mp3')
assert.ok((out.chordpro ?? '').includes('[Em]Pulso sin [G]grabar'))

// 2. Import Releven -> Bandait Song con ChordPro y cover
const imported = relevenSongToBandaitSong(
  {
    id: 'cover-pearl-jam-alive',
    title: 'Alive',
    artist: 'Pearl Jam',
    origin: 'cover',
    stage: 'ensayo',
    bpm: 75,
    key: 'A',
    durationSec: 341,
    spotifyUrl: 'https://open.spotify.com/track/1L94M3KIu7QluZe63g64rv',
    chordpro: '{comment: Intro}\n[A] [G] [D]',
  },
  undefined,
  NOW,
)
assert.equal(imported.origin, 'cover')
assert.equal(imported.stage, 'ensayo')
assert.equal(imported.durationSec, 341)
assert.equal(imported.spotifyUrl, 'https://open.spotify.com/track/1L94M3KIu7QluZe63g64rv')
assert.ok(imported.sections.length >= 1)

// 3. Diff Preview detecta added, updated y unchanged
const diff = diffRelevenImport(
  [maquetaSong],
  [
    {
      id: 'sic-nueva-maqueta',
      title: 'Nueva Maqueta',
      artist: '[SIC]',
      origin: 'original',
      stage: 'ensayo', // cambio de maqueta -> ensayo
      bpm: 132,
      key: 'Em',
      tuning: 'Drop-D',
      demoAudioUrl: 'https://assets.sic.releven.cc/demos/nueva-maqueta.mp3',
      chordpro: sectionsToChordPro(maquetaSong.sections),
    },
    {
      id: 'sic-humo',
      title: 'Humo',
      artist: '[SIC]',
      origin: 'original',
      stage: 'ensayo',
      bpm: 130,
      key: 'F#m',
      durationSec: 210,
    },
  ],
  NOW,
)
assert.equal(diff.added, 1)
assert.equal(diff.updated, 1)
assert.equal(diff.unchanged, 0)
const updatedItem = diff.items.find((i) => i.songId === 'sic-nueva-maqueta')
assert.ok(updatedItem?.changedFields.includes('stage'))

// 4. Clave de titulo igual a la de Releven (tildes, signos, alias)
assert.equal(relevenTitleKey('Sabes Bien!'), 'sabes-bien')
assert.equal(relevenTitleKey('  sabes   bien '), 'sabes-bien')
assert.equal(relevenTitleKey('Corazón'), 'corazon')
assert.equal(relevenTitleKey('Mss White'), 'miss-white')

// 5. Traer de Releven sobre una cancion que ya esta en Bandait (otro id, titulo con otra grafia):
//    conserva el id de Bandait y lo musical; toma de Releven etapa, origen y Spotify.
const UUID = '5f0c2a9e-1d2b-4c3d-8e9f-0a1b2c3d4e5f'
const bandaitSabes: Song = {
  id: UUID,
  title: 'Sabes Bien!',
  artist: '[SIC]',
  bpm: 98,
  beatsPerBar: 4,
  beatUnit: 4,
  key: 'Am',
  hasStems: true,
  sections: [{ id: 'sec-a', kind: 'verse', label: 'Estrofa', bars: 8, chordpro: '[Am]Ya lo [F]sabes' }],
  updatedAt: NOW,
}
const relevenSabes: RelevenSyncSong = {
  id: 'sic-sabes-bien',
  title: 'Sabes bien',
  artist: '[SIC]',
  origin: 'original',
  stage: 'publicada',
  bpm: 120,
  key: 'C',
  durationSec: 200,
  spotifyUrl: 'https://open.spotify.com/track/sabes',
  hasStems: false,
  chordpro: '[C]Otra letra',
}
const linkDiff = diffRelevenImport([bandaitSabes], [relevenSabes], NOW)
assert.equal(linkDiff.added, 0, 'una cancion que ya existe no se duplica')
assert.equal(linkDiff.updated, 1)
const linked = linkDiff.items[0]
assert.equal(linked.songId, UUID)
assert.equal(linked.mergedSong.id, UUID, 'conserva el id de Bandait (stems, setlists, Estudio)')
assert.equal(linked.mergedSong.title, 'Sabes Bien!')
assert.equal(linked.mergedSong.bpm, 98)
assert.equal(linked.mergedSong.key, 'Am')
assert.equal(linked.mergedSong.hasStems, true)
assert.deepEqual(linked.mergedSong.sections, bandaitSabes.sections)
assert.equal(linked.mergedSong.durationSec, 200, 'lo vacio en Bandait se llena desde Releven')
assert.equal(linked.mergedSong.stage, 'publicada')
assert.equal(linked.mergedSong.spotifyUrl, 'https://open.spotify.com/track/sabes')
assert.deepEqual([...linked.changedFields].sort(), ['durationSec', 'spotifyUrl', 'stage'])

// Alias: "Mss White" en Bandait es "Miss White" en Releven
const aliasDiff = diffRelevenImport(
  [{ ...bandaitSabes, id: 'b-mss', title: 'Mss White', sections: [] }],
  [{ id: 'sic-miss-white', title: 'Miss White', origin: 'original', stage: 'ensayo' }],
  NOW,
)
assert.equal(aliasDiff.added, 0)
assert.equal(aliasDiff.items[0].mergedSong.id, 'b-mss')

// 6. Enviar: sin origen ni etapa en Bandait se mandan los de Releven, no "original"/"idea"
const sinCatalogo: Song = { ...bandaitSabes, id: 'b-alive', title: 'Alive', artist: '', sections: [] }
const relevenAlive: RelevenSyncSong = {
  id: 'cover-pearl-jam-alive',
  title: 'Alive',
  origin: 'cover',
  originalArtist: 'Pearl Jam',
  stage: 'publicada',
  demoAudioUrl: 'https://demo/alive.mp3',
}
assert.equal(findRelevenMatch(sinCatalogo, [relevenSabes, relevenAlive]), relevenAlive)
const alivePayload = songToRelevenPayload(sinCatalogo, '[SIC]', relevenAlive)
assert.equal(alivePayload.id, 'b-alive', 'el envio lleva el id de Bandait: Releven lo guarda y enlaza')
assert.equal(alivePayload.origin, 'cover')
assert.equal(alivePayload.stage, 'publicada')
assert.equal(alivePayload.originalArtist, 'Pearl Jam')
assert.equal(alivePayload.demoAudioUrl, 'https://demo/alive.mp3')
// Lo que Bandait si tiene manda sobre Releven
assert.equal(songToRelevenPayload({ ...sinCatalogo, stage: 'ensayo' }, '[SIC]', relevenAlive).stage, 'ensayo')

// 7. pushBandaitCatalogToReleven lee el catalogo antes de enviar (GET y despues POST con dry_run)
const calls: Array<{ method: string; url: string; body?: unknown }> = []
const fakeFetch = (async (url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET'
  calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
  const payload =
    method === 'GET'
      ? { songs: [relevenAlive] }
      : { dry_run: true, summary: { added: 0, updated: 1, unchanged: 0, skipped: 0 }, items: [] }
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } })
}) as typeof fetch
await pushBandaitCatalogToReleven({ apiBaseUrl: 'https://api.test/', bandSlug: 'sic' }, [sinCatalogo], {
  dryRun: true,
  bandName: '[SIC]',
  fetchFn: fakeFetch,
})
assert.deepEqual(
  calls.map((c) => `${c.method} ${c.url}`),
  ['GET https://api.test/api/core/tracks/bandait-sync/', 'POST https://api.test/api/core/tracks/bandait-sync/?dry_run=1'],
)
const sent = (calls[1].body as { songs: RelevenSyncSong[] }).songs[0]
assert.equal(sent.origin, 'cover')
assert.equal(sent.stage, 'publicada')

// 8. Login: usuario o correo, tokens del cuerpo, errores en espanol
type Call = { method: string; url: string; auth: string; body?: Record<string, unknown> }
function recorder(handler: (c: Call) => Response): { calls: Call[]; fetchFn: typeof fetch } {
  const log: Call[] = []
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>
    const c: Call = {
      method: init?.method ?? 'GET',
      url,
      auth: headers.Authorization ?? '',
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    }
    log.push(c)
    return handler(c)
  }) as typeof fetch
  return { calls: log, fetchFn }
}
const jsonRes = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

const loginOk = recorder(() => jsonRes({ access: 'a1', refresh: 'r1', user: { username: 'daniel', email: 'd@x.test' } }))
const opened = await loginToReleven('https://api.test/', ' daniel ', 'clave', loginOk.fetchFn)
assert.deepEqual(opened, { access: 'a1', refresh: 'r1', user: 'daniel' })
assert.equal(loginOk.calls[0].url, 'https://api.test/api/auth/login/')
assert.deepEqual(loginOk.calls[0].body, { username: 'daniel', password: 'clave' }, 'sin use_cookie: el refresh llega en el cuerpo')
await loginToReleven('https://api.test', 'd@x.test', 'clave', loginOk.fetchFn)
assert.deepEqual(loginOk.calls[1].body, { email: 'd@x.test', password: 'clave' })
const loginBad = recorder(() => jsonRes({ non_field_errors: ['Unable to log in with provided credentials.'] }, 400))
await assert.rejects(loginToReleven('https://api.test', 'daniel', 'mala', loginBad.fetchFn), /incorrectos/)
const sinRed = (async () => {
  throw new TypeError('Failed to fetch')
}) as typeof fetch
await assert.rejects(loginToReleven('https://api.test', 'daniel', 'clave', sinRed), /CORS/)
assert.equal(parseRelevenSession(JSON.stringify(opened))?.access, 'a1')
assert.equal(parseRelevenSession('{"access":""}'), null)
assert.equal(parseRelevenSession('no-json'), null)

// 9. Access vencido: un 401 renueva con el refresh, repite, y el POST usa la sesion renovada
const renewedSessions: Array<RelevenSession | null> = []
const expiring = recorder((c) => {
  if (c.url.endsWith('/api/auth/token/refresh/')) return jsonRes({ access: 'a2', refresh: 'r2' })
  if (c.auth === 'Bearer a1') return jsonRes({ detail: 'Given token not valid for any token type', code: 'token_not_valid' }, 401)
  return c.method === 'GET'
    ? jsonRes({ songs: [relevenAlive] })
    : jsonRes({ dry_run: true, summary: { added: 0, updated: 1, unchanged: 0, skipped: 0 }, items: [] })
})
await pushBandaitCatalogToReleven(
  { apiBaseUrl: 'https://api.test', bandSlug: 'sic', session: opened, onSession: (s) => renewedSessions.push(s) },
  [sinCatalogo],
  { dryRun: true, fetchFn: expiring.fetchFn },
)
assert.deepEqual(
  expiring.calls.map((c) => `${c.method} ${c.url.replace('https://api.test', '')} ${c.auth}`),
  [
    'GET /api/core/tracks/bandait-sync/ Bearer a1',
    'POST /api/auth/token/refresh/ ',
    'GET /api/core/tracks/bandait-sync/ Bearer a2',
    'POST /api/core/tracks/bandait-sync/?dry_run=1 Bearer a2',
  ],
)
assert.deepEqual(expiring.calls[1].body, { refresh: 'r1' })
assert.deepEqual(renewedSessions, [{ access: 'a2', refresh: 'r2', user: 'daniel' }], 'el refresh rotado se guarda')

// 10. Refresh rechazado: la sesion se olvida y el error pide volver a entrar
const dead = recorder((c) =>
  c.url.endsWith('/api/auth/token/refresh/') ? jsonRes({ code: 'token_not_valid' }, 401) : jsonRes({ code: 'token_not_valid' }, 401),
)
const lost: Array<RelevenSession | null> = []
await assert.rejects(
  fetchRelevenCatalog({ apiBaseUrl: 'https://api.test', bandSlug: 'sic', session: opened, onSession: (s) => lost.push(s) }, dead.fetchFn),
  (err: Error) => err.message === RELEVEN_SESSION_EXPIRED,
)
assert.deepEqual(lost, [null])
assert.equal(dead.calls.length, 2, 'no reintenta en bucle')

// 11. Salir revoca access y refresh; sin red no falla
const bye = recorder(() => jsonRes({ detail: 'Sesion cerrada correctamente.' }))
await logoutFromReleven('https://api.test', opened, bye.fetchFn)
assert.equal(bye.calls[0].url, 'https://api.test/api/auth/logout/')
assert.equal(bye.calls[0].auth, 'Bearer a1')
assert.deepEqual(bye.calls[0].body, { refresh: 'r1' })
await logoutFromReleven('https://api.test', opened, sinRed)

// 12. La letra llena una cancion existente que no tiene ninguna, sin cambiarle id ni estructura
const LYRICS = '{start_of_verse: Estrofa 1}\nLinea uno\n{end_of_verse}\n{start_of_chorus: Coro}\nLinea coro\n{end_of_chorus}\n{start_of_verse: Estrofa 2}\nLinea dos\n{end_of_verse}'
const bare: Song = { ...maquetaSong, id: 'b-humo', title: 'Humo', sections: [] }
const filledBare = relevenSongToBandaitSong({ id: 'sic-humo', title: 'Humo', chordpro: LYRICS }, bare, NOW)
assert.equal(filledBare.id, 'b-humo')
assert.deepEqual(filledBare.sections.map((s) => `${s.kind}:${s.chordpro}`), ['verse:Linea uno', 'chorus:Linea coro', 'verse:Linea dos'])
assert.ok(filledBare.sections.every((s) => s.id.startsWith('b-humo-sec-')))

// Estructura sin letra (p. ej. del analisis): conserva ids, nombres, compases y orden; lo que sobra va al final
const structured: Song = {
  ...bare,
  sections: [
    { id: 'a1', kind: 'intro', label: 'Intro', bars: 4, chordpro: '' },
    { id: 'a2', kind: 'verse', label: 'Verso A', bars: 16, chordpro: '' },
    { id: 'a3', kind: 'chorus', label: 'Coro A', bars: 8, chordpro: '' },
  ],
}
const filledStructured = relevenSongToBandaitSong({ id: 'sic-humo', title: 'Humo', chordpro: LYRICS }, structured, NOW)
assert.deepEqual(
  filledStructured.sections.map((s) => `${s.id}:${s.label}:${s.bars}:${s.chordpro}`),
  ['a1:Intro:4:', 'a2:Verso A:16:Linea uno', 'a3:Coro A:8:Linea coro', 'b-humo-sec-4:Estrofa 2:8:Linea dos'],
)
// Con letra propia, la de Releven no entra
const withLyrics = relevenSongToBandaitSong({ id: 'sic-humo', title: 'Humo', chordpro: LYRICS }, maquetaSong, NOW)
assert.deepEqual(withLyrics.sections, maquetaSong.sections)
// El diff lo marca como actualizada por chordpro
const lyricDiff = diffRelevenImport([bare], [{ id: 'sic-humo', title: 'Humo', chordpro: LYRICS }], NOW)
assert.equal(lyricDiff.updated, 1)
assert.ok(lyricDiff.items[0].changedFields.includes('chordpro'))

// 13. Las notas que llegan cuentan como cambio si la cancion no tenia; si ya tenia, se conservan
const notesDiff = diffRelevenImport([bare], [{ id: 'sic-humo', title: 'Humo', notes: 'Ensayos desde 2018' }], NOW)
assert.equal(notesDiff.updated, 1)
assert.deepEqual(notesDiff.items[0].changedFields, ['notes'])
assert.equal(notesDiff.items[0].mergedSong.notes, 'Ensayos desde 2018')
const keepNotes = diffRelevenImport([{ ...bare, notes: 'Propias' }], [{ id: 'sic-humo', title: 'Humo', notes: 'Otras' }], NOW)
assert.equal(keepNotes.updated, 0)

console.log('verify-releven-sync: OK')
