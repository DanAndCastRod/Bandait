import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  deoverlapMidiNotes,
  detectMaskingAlerts,
  encodeMonoWav16,
  measureMonoSamplesTelemetry,
  parseAudioHeader,
  transcribeMelodicMonoYin,
  triggerDrumsFromMono,
} from '../src/studioAudioDsp.ts';

test('DSP: encodeMonoWav16 y parseAudioHeader extraen frecuencia, canales y duracion reales', () => {
  const sr = 48000;
  const samples = new Float32Array(sr * 2); // 2.0 s
  for (let i = 0; i < samples.length; i++) {
    samples[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr);
  }
  const wavBytes = encodeMonoWav16(samples, sr);
  const info = parseAudioHeader(wavBytes.subarray(0, 1024), wavBytes.byteLength, 'wav');
  assert.equal(info.channels, 1);
  assert.equal(info.sample_rate, 48000);
  assert.equal(info.duration_s, 2);
  assert.equal(info.wav?.bitsPerSample, 16);
  assert.equal(info.wav?.dataOffset, 44);
});

test('DSP: measureMonoSamplesTelemetry y detectMaskingAlerts detectan choque en graves y respetan paneo abierto', () => {
  const sr = 24000;
  const bass = new Float32Array(sr);
  const kick = new Float32Array(sr);
  for (let i = 0; i < sr; i++) {
    bass[i] = 0.45 * Math.sin((2 * Math.PI * 85 * i) / sr);
    kick[i] = 0.5 * Math.sin((2 * Math.PI * 75 * i) / sr);
  }
  const telBass = measureMonoSamplesTelemetry(bass, sr);
  const telKick = measureMonoSamplesTelemetry(kick, sr);
  assert.ok(telBass.bands_rel_db.low_db > telBass.bands_rel_db.high_db + 15);
  assert.ok(telBass.centroid_hz < 500);

  const centerAlerts = detectMaskingAlerts([
    { id: 'trk_bajo', name: 'Bajo', pan: 0, volume_db: 0, telemetry: telBass },
    { id: 'trk_bombo', name: 'Bombo', pan: 0.1, volume_db: 0, telemetry: telKick },
  ]);
  assert.ok(centerAlerts.some((a) => a.band === 'low'));

  const pannedAlerts = detectMaskingAlerts([
    { id: 'trk_bajo', name: 'Bajo', pan: -0.75, volume_db: 0, telemetry: telBass },
    { id: 'trk_bombo', name: 'Bombo', pan: 0.75, volume_db: 0, telemetry: telKick },
  ]);
  assert.equal(pannedAlerts.length, 0);
});

test('DSP: triggerDrumsFromMono detecta bombo (36), caja (38) y hi-hat (42) sin solape', () => {
  const sr = 24000;
  const samples = new Float32Array(sr * 2); // 2 s a 120 BPM = 4 beats
  const addBurst = (atS: number, freqHz: number, durS: number, amp: number) => {
    const start = Math.floor(atS * sr);
    const len = Math.floor(durS * sr);
    for (let i = 0; i < len && start + i < samples.length; i++) {
      const env = Math.exp((-4 * i) / len);
      samples[start + i] += amp * env * Math.sin((2 * Math.PI * freqHz * i) / sr);
    }
  };
  addBurst(0.1, 65, 0.08, 0.9);   // Kick -> 36
  addBurst(0.6, 950, 0.06, 0.85); // Snare -> 38
  addBurst(1.1, 7500, 0.04, 0.7); // Hat -> 42
  addBurst(1.6, 65, 0.08, 0.9);   // Kick -> 36

  const notes = triggerDrumsFromMono(samples, sr, { bpm: 120, sensitivity: 0.65 });
  const pitches = new Set(notes.map((n) => n.pitch));
  assert.ok(pitches.has(36), `esperaba kick 36 en ${JSON.stringify(notes)}`);
  assert.ok(pitches.has(38), `esperaba snare 38 en ${JSON.stringify(notes)}`);
  assert.ok(pitches.has(42), `esperaba hat 42 en ${JSON.stringify(notes)}`);

  const safe = deoverlapMidiNotes([
    { pitch: 36, start: 0, length: 0.5, velocity: 100 },
    { pitch: 36, start: 0.25, length: 0.5, velocity: 110 },
  ], 4);
  assert.equal(safe.length, 2);
  assert.ok(safe[0].start + safe[0].length <= safe[1].start);
});

test('DSP: transcribeMelodicMonoYin extrae notas monofonicas A2 (45) y E3 (52)', () => {
  const sr = 24000;
  const samples = new Float32Array(sr * 1.2);
  const half = Math.floor(sr * 0.55);
  // A2 = 110 Hz (MIDI 45), luego silencio breve, luego E3 = 164.81 Hz (MIDI 52)
  for (let i = 0; i < half; i++) {
    samples[i] = 0.6 * Math.sin((2 * Math.PI * 110 * i) / sr);
  }
  const secondStart = Math.floor(sr * 0.65);
  for (let i = secondStart; i < samples.length; i++) {
    samples[i] = 0.6 * Math.sin((2 * Math.PI * 164.81 * (i - secondStart)) / sr);
  }
  const notes = transcribeMelodicMonoYin(samples, sr, { bpm: 120, key: 'Am' });
  const pitches = notes.map((n) => n.pitch);
  assert.ok(pitches.includes(45), `esperaba A2 (45) en ${JSON.stringify(notes)}`);
  assert.ok(pitches.includes(52), `esperaba E3 (52) en ${JSON.stringify(notes)}`);
});
