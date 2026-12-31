// `accompany` con Lyria 4 + Demucs en Replicate, administrado por URiT IA (`/v1/audio/accompany`,
// contrato URiT 4C, urit-ai 0.7.0). Patron gemelo de `providers/demucs.ts`: Bandait entrega una URL
// firmada temporal del WAV de referencia (`signedInputUrl`, STUDIO_V2.md 3.4) con el prompt, BPM,
// tonalidad/modo y ventana `[offset_s, duration_s]`; URiT devuelve N variantes, cada una con su
// mezcla y, si Demucs salio, su bateria y su bajo (STUDIO_V2.md 4.9).
//
// Contrato con URiT IA:
//   POST {URIT_AI_URL}/v1/audio/accompany      Idempotency-Key: <job_id>.<intento>
//        {task: "studio_accompany", input: {url, content_type, size_bytes, offset_s, duration_s},
//         prompt, bpm, key, model: "lyria_4", output_format: "wav", variants: 1..3}
//        202 {id: "acc_...", status, model, usage: {estimated_usd}}
//   GET  {URIT_AI_URL}/v1/audio/accompany/{id}
//        {id, status: queued|running|succeeded|failed|canceled, model,
//         outputs?: {accompaniment, variants: [{index, seed, mix, drums?, bass?, error?}]},
//         variant_errors?, error?, detail?, usage: {estimated_usd}}

import { ProviderError, readModel } from './types.ts';
import type { AsyncPoll, ProviderMeta } from './types.ts';
import { readEstimatedUsd, uritAiUrl, uritHeaders, uritMeta } from './urit.ts';
import { inputUrlKey } from '../studioInput.ts';
import type { Env, FetchLike } from '../types.ts';

export const ACCOMPANY_MODELS = ['lyria_4'] as const;
export const ACCOMPANY_STEMS = ['mix', 'drums', 'bass'] as const;
export type AccompanyStem = (typeof ACCOMPANY_STEMS)[number];
export const ACCOMPANY_VARIANTS_MAX = 3;
export const ACCOMPANY_VARIANTS_DEFAULT = 2;
export type AccompanyModel = (typeof ACCOMPANY_MODELS)[number];

const TASK = 'studio_accompany';
const OUTPUT_FORMAT = 'wav';
const CALL_TIMEOUT_MS = 20000;

export function accompanyModel(env: Env, requested?: string | null): AccompanyModel {
  const pick = (requested || env.STUDIO_ACCOMPANY_MODEL || '').trim();
  return (ACCOMPANY_MODELS as readonly string[]).includes(pick) ? (pick as AccompanyModel) : 'lyria_4';
}

function token(env: Env): string {
  return (env.URIT_AI_TOKEN || '').trim();
}

export function assertAccompanyAvailable(env: Env): void {
  if (!token(env)) throw new ProviderError(503, 'provider_unavailable', 'falta URIT_AI_TOKEN');
  if (!inputUrlKey(env)) throw new ProviderError(503, 'provider_unavailable', 'falta STUDIO_INPUT_URL_KEY');
}

export function accompanyOutputHeaders(env: Env): Record<string, string> {
  const headers = uritHeaders(env, token(env));
  delete headers['Content-Type'];
  return headers;
}

export interface AccompanyLaunch {
  idempotencyKey: string;
  inputUrl: string;
  contentType: string;
  sizeBytes: number;
  offsetS: number;
  durationS: number;
  prompt: string;
  bpm: number;
  key: string;
  variants: number;
  model?: AccompanyModel;
}

const UNAVAILABLE = new Set([
  'unauthorized',
  'consumer_disabled',
  'model_not_allowed',
  'provider_not_configured',
  'provider_unavailable',
  'not_found',
]);

export async function launchAccompany(
  env: Env,
  fetchFn: FetchLike,
  launch: AccompanyLaunch,
): Promise<{ id: string; meta: ProviderMeta }> {
  const tok = token(env);
  if (!tok) throw new ProviderError(503, 'provider_unavailable', 'falta URIT_AI_TOKEN');
  const model = launch.model ?? accompanyModel(env);
  let res: Response;
  try {
    res = await fetchFn(`${uritAiUrl(env)}/v1/audio/accompany`, {
      method: 'POST',
      headers: { ...uritHeaders(env, tok), 'Idempotency-Key': launch.idempotencyKey },
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      body: JSON.stringify({
        task: TASK,
        input: {
          url: launch.inputUrl,
          content_type: launch.contentType,
          size_bytes: launch.sizeBytes,
          offset_s: launch.offsetS,
          duration_s: launch.durationS,
        },
        prompt: launch.prompt,
        bpm: launch.bpm,
        key: launch.key,
        model,
        output_format: OUTPUT_FORMAT,
        variants: launch.variants,
      }),
    });
  } catch {
    throw new ProviderError(502, 'provider_failed', 'urit-ai accompany: sin respuesta', { http: null, model });
  }
  const body = (await res.json().catch(() => null)) as { id?: unknown; error?: unknown; status?: unknown } | null;
  const meta = { ...uritMeta(res, body), model: readModel(body) ?? model };
  if (!res.ok) {
    const code = typeof body?.error === 'string' ? body.error.slice(0, 60) : '';
    const isUnavail = UNAVAILABLE.has(code) || res.status === 401 || res.status === 403 || res.status === 404 || res.status === 501 || res.status === 503;
    const status = isUnavail ? 503 : 502;
    const err = new ProviderError(
      status,
      status === 503 ? 'provider_unavailable' : 'provider_failed',
      `urit-ai accompany: HTTP ${res.status} ${code}`,
      meta,
    );
    if (res.status === 429) err.publicDetail = 'provider_quota';
    throw err;
  }
  const id = typeof body?.id === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(body.id) ? body.id : null;
  if (!id) throw new ProviderError(502, 'provider_failed', 'urit-ai accompany: respuesta sin id', meta);
  if (body?.status === 'failed' || body?.status === 'canceled') {
    throw new ProviderError(502, 'provider_failed', `urit-ai accompany: 202 con el trabajo ${String(body.status)}`, meta);
  }
  return { id, meta };
}

const FAILED_TEXT = 'No se pudo generar la pista condicionada por audio.';
const CANCELED_TEXT = 'La generación condicionada se canceló en URiT. Lánzala de nuevo.';

export async function pollAccompany(env: Env, fetchFn: FetchLike, externalId: string): Promise<AsyncPoll> {
  if (!token(env)) return { kind: 'transient' };
  let res: Response;
  try {
    res = await fetchFn(`${uritAiUrl(env)}/v1/audio/accompany/${encodeURIComponent(externalId)}`, {
      method: 'GET',
      headers: accompanyOutputHeaders(env),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
  } catch {
    return { kind: 'transient', http: null, code: 'poll_network' };
  }
  if (res.status === 404) return { kind: 'gone' };
  if (!res.ok) return { kind: 'transient', http: res.status, code: 'poll_http' };
  const job = (await res.json().catch(() => null)) as {
    status?: unknown; outputs?: unknown; error?: unknown; detail?: unknown;
  } | null;
  if (!job || typeof job !== 'object') return { kind: 'transient', http: res.status, code: 'poll_unreadable' };
  const detail = typeof job.detail === 'string' ? job.detail.slice(0, 120) : typeof job.error === 'string' ? job.error.slice(0, 60) : null;
  if (job.status === 'failed') return { kind: 'failed', message: detail ? `${FAILED_TEXT} (${detail})` : FAILED_TEXT, detail };
  if (job.status === 'canceled') return { kind: 'failed', message: CANCELED_TEXT, detail };
  if (job.status !== 'succeeded') return { kind: 'running' };

  const result = readAccompanyOutputs(job.outputs, `${uritAiUrl(env)}/`);
  return { kind: 'succeeded', result, costUsd: readEstimatedUsd(job) };
}

/** Nombre de la salida de una variante en el resultado del sondeo: `variant_<index>_<stem>`. */
export function accompanyOutputName(index: number, stem: AccompanyStem): string {
  return `variant_${index}_${stem}`;
}

/** Lee `variant_<index>_<stem>`, o null. */
export function parseAccompanyOutputName(name: string): { index: number; stem: AccompanyStem } | null {
  const m = /^variant_([0-2])_(mix|drums|bass)$/.exec(name);
  return m ? { index: Number(m[1]), stem: m[2] as AccompanyStem } : null;
}

/**
 * Salidas de URiT a `{ variant_<i>_<stem>: url, seeds: { "<i>": seed | null } }`. Solo URLs de
 * URiT (las baja el Worker con su token). Un URiT anterior que solo da `accompaniment` cuenta
 * como la variante 0 sin semilla. Una variante sin mezcla se ignora (va en `variant_errors`).
 */
export function readAccompanyOutputs(outputs: unknown, base: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const seeds: Record<string, number | null> = {};
  if (!outputs || typeof outputs !== 'object' || Array.isArray(outputs)) return result;
  const out = outputs as { variants?: unknown; accompaniment?: unknown };
  const urlOf = (v: unknown): string | null => {
    const url = (v as { url?: unknown } | null)?.url;
    return typeof url === 'string' && url.startsWith(base) ? url : null;
  };
  if (Array.isArray(out.variants)) {
    for (const raw of out.variants) {
      if (!raw || typeof raw !== 'object') continue;
      const v = raw as Record<string, unknown>;
      const index = v.index;
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= ACCOMPANY_VARIANTS_MAX) continue;
      const mix = urlOf(v.mix);
      if (!mix) continue;
      for (const stem of ACCOMPANY_STEMS) {
        const url = stem === 'mix' ? mix : urlOf(v[stem]);
        if (url) result[accompanyOutputName(index, stem)] = url;
      }
      seeds[String(index)] = typeof v.seed === 'number' && Number.isSafeInteger(v.seed) ? v.seed : null;
    }
  }
  if (Object.keys(seeds).length === 0) {
    const legacy = urlOf(out.accompaniment);
    if (legacy) {
      result[accompanyOutputName(0, 'mix')] = legacy;
      seeds['0'] = null;
    }
  }
  if (Object.keys(seeds).length) result.seeds = seeds;
  return result;
}
