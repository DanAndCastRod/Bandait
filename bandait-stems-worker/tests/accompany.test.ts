// accompany con Lyria 4 por URiT IA 4C (STUDIO_V2.md 4.9, Worker 1.12.0): validacion del cuerpo,
// tarifa por variante y lectura de outputs.variants.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { estimateCost, validateJobRequest } from '../src/studioJobs.ts';
import { accompanyModel, readAccompanyOutputs } from '../src/providers/accompany.ts';
import type { Env } from '../src/types.ts';

const FIXTURE = JSON.parse(readFileSync(new URL('../../bandait-protocol/fixtures/urit_accompany_v1.json', import.meta.url), 'utf8'));
const BASE = 'https://ai.urit.services/';
const OK = { kind: 'accompany', asset_id: 'ast_gtr', offset_s: 42.5, duration_s: 30, prompt: 'Funk rock', bpm: 96, key: 'A mixolydian' };

test('accompany: variants por omision 2 y key con modo', () => {
  const req = validateJobRequest(OK) as any;
  assert.equal(req.variants, 2);
  assert.equal(req.key, 'A mixolydian');
  assert.equal((validateJobRequest({ ...OK, variants: 3, model: 'lyria_4', key: 'F# mixolydian' }) as any).variants, 3);
});

test('accompany: rechaza key nula, modelos retirados, variants fuera de rango y tramos fuera de 4..30 s', () => {
  const bad = (body: unknown) => assert.throws(() => validateJobRequest(body), /bad_job/);
  bad({ ...OK, key: null });
  bad({ ...OK, key: '' });
  bad({ ...OK, key: '   ' });
  bad({ ...OK, model: 'musicgen_melody' });
  bad({ ...OK, model: 'stable_audio' });
  bad({ ...OK, variants: 0 });
  bad({ ...OK, variants: 4 });
  bad({ ...OK, variants: 1.5 });
  bad({ ...OK, duration_s: 3 });
  bad({ ...OK, duration_s: 31 });
  const { bpm: _bpm, ...noBpm } = OK;
  bad(noBpm);
});

test('accompany: reserva por variante (0.13 por omision, configurable)', () => {
  const env = {} as Env;
  assert.equal(estimateCost(env, validateJobRequest(OK)).cost, 0.26);
  assert.equal(estimateCost(env, validateJobRequest({ ...OK, variants: 1 })).cost, 0.13);
  assert.equal(estimateCost({ STUDIO_RATE_ACCOMPANY_USD_PER_VARIANT: '0.2' } as Env, validateJobRequest({ ...OK, variants: 3 })).cost, 0.6);
});

test('accompany: lyria_4 es el modelo por omision y el unico', () => {
  assert.equal(accompanyModel({} as Env), 'lyria_4');
  assert.equal(accompanyModel({ STUDIO_ACCOMPANY_MODEL: 'musicgen_melody' } as Env), 'lyria_4');
});

test('accompany: lee variantes, stems, semillas y omite variantes sin mezcla', () => {
  const r = readAccompanyOutputs(FIXTURE.succeeded.outputs, BASE);
  assert.deepEqual(Object.keys(r).sort(), ['seeds', 'variant_0_bass', 'variant_0_drums', 'variant_0_mix', 'variant_1_mix']);
  assert.deepEqual(r.seeds, { 0: 412345, 1: 420264 });
});

test('accompany: un URiT anterior con solo accompaniment cuenta como variante 0', () => {
  const r = readAccompanyOutputs({ accompaniment: { url: `${BASE}v1/audio/accompany/acc_1/output.wav` } }, BASE);
  assert.deepEqual(r, { variant_0_mix: `${BASE}v1/audio/accompany/acc_1/output.wav`, seeds: { 0: null } });
});

test('accompany: ignora URLs que no son de URiT', () => {
  const r = readAccompanyOutputs({ variants: [{ index: 0, seed: 1, mix: { url: 'https://evil.example/x.wav' } }] }, BASE);
  assert.deepEqual(r, {});
});
