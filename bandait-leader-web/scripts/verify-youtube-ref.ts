/**
 * Verificacion de la referencia de YouTube para estudiar covers:
 *   node --experimental-strip-types --no-warnings scripts/verify-youtube-ref.ts
 *
 * Cubre src/services/youtubeRef.ts (enlace -> videoId, normalizacion, clientes del Worker con
 * fetch falso) y src/services/youtubePlayer.ts (bucle A-B, velocidades). Sin red ni navegador.
 */
import assert from 'node:assert/strict'
import fixture from '../../bandait-protocol/fixtures/workspace_v2.json' with { type: 'json' }
import {
  defaultSearchQuery,
  fetchLinkAudio,
  linkFileName,
  normalizeYoutubeRef,
  parseYoutubeInput,
  searchYoutube,
  youtubeErrorMessage,
  youtubeWatchUrl,
} from '../src/services/youtubeRef.ts'
import { availableRates, formatTime, loopSeekTarget, markLoop, playerErrorMessage } from '../src/services/youtubePlayer.ts'
import { StemCloudError, type CloudTarget } from '../src/services/stemCloud.ts'

let passed = 0
const failures: string[] = []
async function check(name: string, fn: () => void | Promise<void>) {
  try {
    await fn()
    passed++
    console.log(`ok   ${name}`)
  } catch (err) {
    failures.push(name)
    console.log(`FAIL ${name}\n     ${err instanceof Error ? err.message : String(err)}`)
  }
}

const ID = 'dQw4w9WgXcQ'

await check('enlaces: watch, youtu.be, shorts, embed, music, m., sin esquema e id solo', () => {
  for (const url of [
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?feature=share&v=${ID}`,
    `https://youtu.be/${ID}?si=abc`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `https://music.youtube.com/watch?v=${ID}&list=x`,
    `https://m.youtube.com/watch?v=${ID}`,
    `youtube.com/watch?v=${ID}`,
    ID,
  ]) {
    assert.equal(parseYoutubeInput(url)?.videoId, ID, url)
  }
})

await check('enlaces: el tiempo t= queda como startS', () => {
  assert.deepEqual(parseYoutubeInput(`https://youtu.be/${ID}?t=90`), { videoId: ID, startS: 90 })
  assert.deepEqual(parseYoutubeInput(`https://www.youtube.com/watch?v=${ID}&t=1m30s`), { videoId: ID, startS: 90 })
  assert.deepEqual(parseYoutubeInput(`https://www.youtube.com/watch?v=${ID}&t=0`), { videoId: ID })
})

await check('enlaces: rechaza otros sitios, Spotify, ids malos y listas sin video', () => {
  for (const bad of [
    '', 'hola', 'https://open.spotify.com/track/abc', `https://evil.com/watch?v=${ID}`,
    'https://www.youtube.com/watch?v=corto', 'https://www.youtube.com/playlist?list=PL123', 'https://youtu.be/',
  ]) {
    assert.equal(parseYoutubeInput(bad), null, bad)
  }
})

await check('normalizeYoutubeRef: fixture del contrato y datos rotos', () => {
  const song = fixture.songsMap.band_01[0] as { youtubeRef?: unknown }
  assert.deepEqual(normalizeYoutubeRef(song.youtubeRef), { videoId: ID, title: 'Intro (version de referencia)', channel: 'Canal de Prueba', startS: 12 })
  assert.equal(normalizeYoutubeRef(null), null)
  assert.equal(normalizeYoutubeRef({ videoId: 'x' }), null)
  assert.deepEqual(normalizeYoutubeRef({ videoId: ID, startS: -3, title: 7 }), { videoId: ID, title: '', channel: '' })
})

await check('consulta inicial y URL para abrir en YouTube', () => {
  assert.equal(defaultSearchQuery({ title: ' Hotel California ', artist: 'Eagles' }), 'Hotel California Eagles')
  assert.equal(defaultSearchQuery({ title: 'Solo', artist: '' }), 'Solo')
  assert.equal(youtubeWatchUrl({ videoId: ID, startS: 12 }), `https://www.youtube.com/watch?v=${ID}&t=12s`)
})

function target(fetchFn: (url: string, init?: RequestInit) => Promise<Response>): CloudTarget {
  return { baseUrl: 'https://stems.test/', band: 'me', getToken: async () => 'sesion-de-prueba-xxxxxxxx', fetchFn }
}

await check('searchYoutube: llama al Worker con sesion y traduce los resultados', async () => {
  const calls: string[] = []
  const hits = await searchYoutube(
    target(async (url, init) => {
      calls.push(url)
      assert.match(new Headers(init?.headers).get('Authorization') || '', /^Bearer /)
      return Response.json({ items: [{ video_id: ID, title: 'T', channel: 'C', thumbnail: 'https://i.ytimg.com/x.jpg' }, { video_id: 'malo' }] })
    }),
    'hotel california',
  )
  assert.deepEqual(calls, ['https://stems.test/v1/youtube/search?q=hotel%20california'])
  assert.deepEqual(hits, [{ videoId: ID, title: 'T', channel: 'C', thumbnail: 'https://i.ytimg.com/x.jpg' }])
})

await check('searchYoutube: sin clave en el Worker -> mensaje que invita a pegar el enlace', async () => {
  const err = await searchYoutube(target(async () => Response.json({ error: 'youtube_not_configured' }, { status: 503 })), 'x').catch((e) => e)
  assert.ok(err instanceof StemCloudError)
  assert.equal(err.code, 'youtube_not_configured')
  assert.match(youtubeErrorMessage(err), /Pega el enlace/)
})

await check('fetchLinkAudio: File con el nombre del Worker y extension garantizada', async () => {
  const file = await fetchLinkAudio(
    target(async (url) => {
      assert.equal(url, `https://stems.test/v1/link-audio?url=${encodeURIComponent('https://drive.google.com/file/d/abc/view')}`)
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'audio/mpeg', 'X-Bandait-Filename': 'Tema.mp3' } })
    }),
    ' https://drive.google.com/file/d/abc/view ',
  )
  assert.equal(file.name, 'Tema.mp3')
  assert.equal(file.size, 3)
  assert.equal(linkFileName(null, 'audio/wav'), 'audio-del-enlace.wav')
  assert.equal(linkFileName('sin extension', 'application/octet-stream'), 'sin extension.mp3')
})

await check('bucle A-B: marcar, invertir y saltar', () => {
  let r = markLoop({ a: null, b: null }, 'a', 10.04)
  assert.deepEqual(r, { a: 10, b: null })
  r = markLoop(r, 'b', 20)
  assert.deepEqual(r, { a: 10, b: 20 })
  assert.equal(loopSeekTarget(r, 19.9, true), null)
  assert.equal(loopSeekTarget(r, 20, true), 10)
  assert.equal(loopSeekTarget(r, 25, false), null)
  assert.deepEqual(markLoop(r, 'a', 30), { a: 30, b: null }, 'A despues de B descarta B')
  assert.deepEqual(markLoop(r, 'b', 5), { a: null, b: 5 }, 'B antes de A descarta A')
  assert.equal(loopSeekTarget({ a: null, b: 8 }, 9, true), 0, 'sin A vuelve al inicio')
})

await check('velocidades: las de estudio que el video admite; 0,75x incluida', () => {
  assert.deepEqual(availableRates(null), [0.5, 0.75, 0.9, 1])
  assert.deepEqual(availableRates({ getAvailablePlaybackRates: () => [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2] }), [0.5, 0.75, 1])
  assert.deepEqual(availableRates({ getAvailablePlaybackRates: () => [1] }), [1])
})

await check('errores del reproductor y formato de tiempo', () => {
  assert.match(playerErrorMessage(150), /fuera de YouTube/)
  assert.match(playerErrorMessage(101), /fuera de YouTube/)
  assert.equal(formatTime(75.9), '1:15')
  assert.equal(formatTime(Number.NaN), '0:00')
})

console.log(`\n${passed} ok, ${failures.length} fallas`)
if (failures.length) process.exit(1)
