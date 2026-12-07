import assert from 'node:assert/strict'
import {
  diffRelevenImport,
  relevenSongToBandaitSong,
  sectionsToChordPro,
  songToRelevenPayload,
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

console.log('verify-releven-sync: OK')
