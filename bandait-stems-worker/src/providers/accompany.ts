// `accompany` condicionado por audio en GPU (Replicate administrado por URiT IA, `/v1/audio/accompany`).
// Patron gemelo de `providers/demucs.ts`: Bandait entrega una URL firmada temporal del audio de
// referencia (`signedInputUrl`, STUDIO_V2.md 3.4) junto con el prompt, BPM, tonalidad y ventana
// `[offset_s, duration_s]` para que modelos condicionados por audio (ej. `musicgen_melody` o
// `stable_audio` en Replicate) generen una pista acompanante bloqueada a la armonia y fase reales.
//
// Contrato con URiT IA:
//   POST {URIT_AI_URL}/v1/audio/accompany      Idempotency-Key: <job_id>.<intento>
//        {task: "studio_accompany", input: {url, content_type, size_bytes, offset_s, duration_s},
//         prompt, bpm, key, model, output_format: "wav"}
//        202 {id: "acc_...", status, model, usage: {estimated_usd}}
//   GET  {URIT_AI_URL}/v1/audio/accompany/{id}
//        {id, status: queued|running|succeeded|failed|canceled, model,
//         outputs?: {accompaniment: {url, content_type, size_bytes}}, error?, detail?,
//         usage: {estimated_usd}}

import { ProviderError, readModel } from './types.ts';
import type { AsyncPoll, ProviderMeta } from './types.ts';
import { readEstimatedUsd, uritAiUrl, uritHeaders, uritMeta } from './urit.ts';
import { inputUrlKey } from '../studioInput.ts';
import type { Env, FetchLike } from '../types.ts';

export const ACCOMPANY_MODELS = ['musicgen_melody', 'stable_audio'] as const;
export type AccompanyModel = (typeof ACCOMPANY_MODELS)[number];

const TASK = 'studio_accompany';
const OUTPUT_FORMAT = 'wav';
const CALL_TIMEOUT_MS = 20000;

export function accompanyModel(env: Env, requested?: string | null): AccompanyModel {
  const pick = (requested || env.STUDIO_ACCOMPANY_MODEL || '').trim();
  return (ACCOMPANY_MODELS as readonly string[]).includes(pick) ? (pick as AccompanyModel) : 'musicgen_melody';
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
  key: string | null;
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

  const base = `${uritAiUrl(env)}/`;
  const result: Record<string, unknown> = {};
  if (job.outputs && typeof job.outputs === 'object' && !Array.isArray(job.outputs)) {
    for (const [name, out] of Object.entries(job.outputs as Record<string, unknown>)) {
      const url = (out as { url?: unknown } | null)?.url;
      if (typeof url === 'string' && url.startsWith(base)) result[name.toLowerCase()] = url;
    }
  }
  return { kind: 'succeeded', result, costUsd: readEstimatedUsd(job) };
}
