import { describe, it, expect } from 'vitest'
import fixtures from '../../../../bandait-protocol/fixtures/v3_messages.json'
import { decodeSongContent } from '../../protocol/wire'
import { availableRates, loopSeekTarget, markLoop, playerErrorMessage } from '../youtubePlayer'

describe('wire: youtube_ref en song_content (CONTRACT_V3 9.1)', () => {
  it('decodifica la fixture con referencia', () => {
    const res = decodeSongContent(fixtures.song_content_youtube_ref)
    if (!res.ok) throw new Error(res.error)
    expect(res.value.youtubeRef).toEqual({
      videoId: 'dQw4w9WgXcQ',
      title: 'Intro (version de referencia)',
      channel: 'Canal de Prueba',
      startS: 12,
    })
  })

  it('sin youtube_ref queda null (lideres anteriores)', () => {
    const res = decodeSongContent(fixtures.song_content)
    if (!res.ok) throw new Error(res.error)
    expect(res.value.youtubeRef).toBeNull()
  })

  it('una referencia mal formada se ignora sin perder la letra', () => {
    const bad = JSON.parse(JSON.stringify(fixtures.song_content_youtube_ref))
    bad.youtube_ref.video_id = 'https://youtu.be/x'
    const res = decodeSongContent(bad)
    if (!res.ok) throw new Error(res.error)
    expect(res.value.youtubeRef).toBeNull()
    expect(res.value.sections).toHaveLength(1)
  })
})

describe('reproductor de estudio: bucle A-B y velocidad', () => {
  it('salta de B a A y respeta el interruptor', () => {
    const r = markLoop(markLoop({ a: null, b: null }, 'a', 30), 'b', 45)
    expect(r).toEqual({ a: 30, b: 45 })
    expect(loopSeekTarget(r, 44.9, true)).toBeNull()
    expect(loopSeekTarget(r, 45.1, true)).toBe(30)
    expect(loopSeekTarget(r, 45.1, false)).toBeNull()
  })

  it('ofrece 0,75x cuando el video la admite', () => {
    expect(availableRates({ getAvailablePlaybackRates: () => [0.25, 0.5, 0.75, 1, 2] })).toContain(0.75)
  })

  it('error 150: insercion desactivada', () => {
    expect(playerErrorMessage(150)).toMatch(/fuera de YouTube/)
  })
})
