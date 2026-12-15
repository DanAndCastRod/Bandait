import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStudioOps, StudioOpError } from '../src/studioOps.ts';
import type { SessionDocument } from '../src/studioSession.ts';
import type { StudioDeps } from '../src/types.ts';

function makeDeps(): StudioDeps {
  let seq = 0;
  return {
    now: () => new Date('2026-12-15T12:00:00Z'),
    newId: (prefix) => `${prefix}_${String(++seq).padStart(12, '0')}`,
  };
}

function baseSession(): SessionDocument {
  return {
    version: 2,
    id: 'ses_demo',
    title: 'Maqueta inicial',
    song_id: null,
    bpm: 120,
    beats_per_bar: 4,
    key: 'Am',
    sample_rate: 48000,
    latency_offset_ms: 0,
    updated_at: '2026-12-15T10:00:00Z',
    updated_by: null,
    assets: [],
    tracks: [
      {
        id: 'trk_audio1',
        kind: 'audio',
        name: 'Guitarra',
        role: 'guitar',
        volume_db: 0,
        pan: 0,
        mute: false,
        solo: false,
        reverb_send_db: -60,
        fx: [],
        clips: [],
      },
    ],
    markers: [],
    master: { volume_db: 0, fx: [], reverb: { decay_s: 1.8, return_db: -12 } },
  };
}

test('studioOps: aplica lote completo (meta, pistas, MIDI, FX, marcadores, acordes) y valida', () => {
  const deps = makeDeps();
  const doc = baseSession();
  const res = applyStudioOps(
    doc,
    [
      { op: 'set_session_meta', args: { title: 'Coro Vivo', bpm: 128, key: 'Cm', beats_per_bar: 4 } },
      { op: 'add_instrument_track', args: { name: 'Pad', instrument_type: 'synth', role: 'keys', preset: 'pad_calido' } },
      { op: 'set_track_mix', args: { track_id: 'trk_audio1', volume_db: -3.5, pan: -0.25, reverb_send_db: -18 } },
      { op: 'set_track_fx', args: { track_id: 'trk_audio1', fx_type: 'eq', params: { hpf_hz: 110, high_db: 2 } } },
      { op: 'set_track_fx', args: { track_id: 'master', fx_type: 'limiter', params: { ceiling_db: -0.5 } } },
      { op: 'add_marker', args: { beat: 0, label: 'Intro', kind: 'intro' } },
      { op: 'set_chords', args: { chords: [{ beat: 0, length_beats: 4, name: 'Cm' }, { beat: 4, length_beats: 4, name: 'Ab' }] } },
    ],
    deps,
  );

  assert.equal(res.applied.length, 7);
  assert.equal(res.document.title, 'Coro Vivo');
  assert.equal(res.document.bpm, 128);
  assert.equal(res.document.key, 'Cm');
  assert.equal(res.document.tracks.length, 2);
  const synthId = res.applied[1].created_id!;
  assert.ok(synthId.startsWith('trk_'));
  assert.equal(res.document.tracks[0].volume_db, -3.5);
  assert.equal(res.document.tracks[0].fx[0].type, 'eq');
  assert.equal(res.document.master.fx[0].type, 'limiter');
  assert.equal(res.document.markers?.length, 1);
  assert.equal(res.document.chords?.length, 2);

  // Operaciones MIDI sobre la pista creada (agregar clip, transponer, cuantizar, dividir, duplicar)
  const midiRes = applyStudioOps(
    res.document,
    [
      {
        op: 'add_midi_clip',
        args: {
          track_id: synthId,
          start_beat: 0,
          length_beats: 8,
          notes: [
            { pitch: 60, start: 0.08, length: 2, velocity: 100 },
            { pitch: 63, start: 4.02, length: 2, velocity: 95 },
          ],
        },
      },
    ],
    deps,
  );
  const clipId = midiRes.applied[0].created_id!;
  const midiRes2 = applyStudioOps(
    midiRes.document,
    [
      { op: 'transpose_midi_clip', args: { clip_id: clipId, semitones: 2 } },
      { op: 'quantize_midi_clip', args: { clip_id: clipId, grid: '1/4', strength: 1 } },
      { op: 'split_clip', args: { clip_id: clipId, at_beat: 4 } },
    ],
    deps,
  );
  const synthTrack = midiRes2.document.tracks.find((t) => t.id === synthId)!;
  assert.equal(synthTrack.midi_clips?.length, 2);
  assert.equal(synthTrack.midi_clips![0].notes[0].pitch, 62);
  assert.equal(synthTrack.midi_clips![0].notes[0].start, 0);
  assert.equal(synthTrack.midi_clips![1].start_beat, 4);
  assert.equal(synthTrack.midi_clips![1].notes[0].start, 0);
});

test('studioOps: atomicidad (error en op[1] no muta el documento fuente) y rechazo DSP', () => {
  const deps = makeDeps();
  const doc = baseSession();
  assert.throws(
    () =>
      applyStudioOps(
        doc,
        [
          { op: 'set_session_meta', args: { title: 'Cambiado' } },
          { op: 'set_track_mix', args: { track_id: 'trk_inexistente', volume_db: -2 } },
        ],
        deps,
      ),
    (err: unknown) => err instanceof StudioOpError && err.opIndex === 1 && err.code === 'not_found',
  );
  assert.equal(doc.title, 'Maqueta inicial');

  assert.throws(
    () => applyStudioOps(doc, [{ op: 'auto_master_session', args: {} }], deps),
    (err: unknown) => err instanceof StudioOpError && err.code === 'unsupported_server_op',
  );
});
