// `separate` con `demucs` (STUDIO_V2.md 4.8, Worker 1.8.0): Demucs en GPU por URiT IA (urit-ai).
// Decision de Daniel Castaneda del 2026-12-14: Replicate lo administra URiT y su clave vive solo
// alli; Bandait llama a URiT con su token de consumidor (URIT_AI_TOKEN), como Lyria y el texto.
//
// Contrato (acordado con la sesion de URiT el 2026-12-14; la fuente es la seccion de
// `/v1/audio/separate` de URiT/workers/ai/CONTRACT_V1.md, PR de P0.4):
//   POST {URIT_AI_URL}/v1/audio/separate          Idempotency-Key: <job_id>.<intento> (una por intento)
//        {task, input: {url, content_type, size_bytes, duration_s}, model, output_format}
//        202 {id: "sep_...", status, model, usage: {estimated_usd}}
//   GET  {URIT_AI_URL}/v1/audio/separate/{id}
//        {id, status: queued|running|succeeded|failed|canceled, model,
//         outputs?: {<stem>: {url, content_type, size_bytes}}, outputs_expire_at, error?, detail?,
//         usage: {estimated_usd}}   (en estado terminal, estimated_usd es el costo real)
//   GET  outputs.<stem>.url                         con las mismas cabeceras; Content-Length; 7 dias
//   errores {error, detail}: 400 invalid_request, 401 unauthorized, 403 consumer_disabled,
//        404 not_found, 409 idempotency_conflict, 410 outputs_expired, 413 input_too_large,
//        422 input_unreadable | model_not_allowed, 429 consumer_quota_exceeded |
//        consumer_budget_exceeded | provider_quota, 502 provider_error,
//        503 provider_not_configured | provider_unavailable.
// NO VERIFICADO contra URiT real: el lado de URiT todavia no existe (2026-12-14). Las pruebas usan
// un URiT simulado con esta forma.

import { ProviderError, readModel } from './types.ts';
import type { AsyncPoll, ProviderMeta } from './types.ts';
import { readEstimatedUsd, uritAiUrl, uritHeaders, uritMeta } from './urit.ts';
import { inputUrlKey } from '../studioInput.ts';
import type { Env, FetchLike } from '../types.ts';

export const DEMUCS_MODELS = ['htdemucs_ft', 'htdemucs_6s'] as const;
export type DemucsModel = (typeof DEMUCS_MODELS)[number];
const TASK = 'studio_separate';
/** Sin perdida y mas liviano que WAV; el Estudio lo guarda tal cual. */
const OUTPUT_FORMAT = 'flac';
/** Espera maxima de cada llamada a URiT (lanzar o consultar): nunca la de una separacion entera. */
const CALL_TIMEOUT_MS = 20000;

export function demucsModel(env: Env): DemucsModel {
  const raw = (env.STUDIO_DEMUCS_MODEL || '').trim();
  return (DEMUCS_MODELS as readonly string[]).includes(raw) ? raw as DemucsModel : 'htdemucs_ft';
}

function token(env: Env): string {
  return (env.URIT_AI_TOKEN || '').trim();
}

/** ProviderError 503 si falta el token de URiT o la clave de las URL firmadas. */
export function assertDemucsAvailable(env: Env): void {
  if (!token(env)) throw new ProviderError(503, 'provider_unavailable', 'falta URIT_AI_TOKEN');
  if (!inputUrlKey(env)) throw new ProviderError(503, 'provider_unavailable', 'falta STUDIO_INPUT_URL_KEY');
}

/** Cabeceras para consultar y descargar las salidas de URiT. */
export function demucsOutputHeaders(env: Env): Record<string, string> {
  const headers = uritHeaders(env, token(env));
  delete headers['Content-Type'];
  return headers;
}

export interface DemucsLaunch {
  /**
   * Idempotency-Key de URiT: unica por INTENTO de lanzamiento (job_id mas la hora del intento).
   * URiT responde a una clave repetida con el trabajo viejo, aunque haya fallado; un reintento del
   * Hub con el mismo job_id, despues de un rechazo, debe lanzar de verdad.
   */
  idempotencyKey: string;
  inputUrl: string;
  contentType: string;
  sizeBytes: number;
  durationS: number;
}

/** Codigos de URiT que significan "la opcion no esta disponible" (configuracion, no el audio). */
const UNAVAILABLE = new Set(['unauthorized', 'consumer_disabled', 'model_not_allowed', 'provider_not_configured', 'provider_unavailable']);

/** Lanza la separacion. Devuelve el id de URiT (`sep_...`) y los metadatos para el registro. */
export async function launchDemucs(env: Env, fetchFn: FetchLike, launch: DemucsLaunch): Promise<{ id: string; meta: ProviderMeta }> {
  const tok = token(env);
  if (!tok) throw new ProviderError(503, 'provider_unavailable', 'falta URIT_AI_TOKEN');
  const model = demucsModel(env);
  let res: Response;
  try {
    res = await fetchFn(`${uritAiUrl(env)}/v1/audio/separate`, {
      method: 'POST',
      headers: { ...uritHeaders(env, tok), 'Idempotency-Key': launch.idempotencyKey },
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      body: JSON.stringify({
        task: TASK,
        input: { url: launch.inputUrl, content_type: launch.contentType, size_bytes: launch.sizeBytes, duration_s: launch.durationS },
        model,
        output_format: OUTPUT_FORMAT,
      }),
    });
  } catch {
    throw new ProviderError(502, 'provider_failed', 'urit-ai separate: sin respuesta', { http: null, model });
  }
  const body = await res.json().catch(() => null) as { id?: unknown; error?: unknown; status?: unknown } | null;
  const meta = { ...uritMeta(res, body), model: readModel(body) ?? model };
  if (!res.ok) {
    const code = typeof body?.error === 'string' ? body.error.slice(0, 60) : '';
    const status = UNAVAILABLE.has(code) || res.status === 401 || res.status === 403 || res.status === 503 ? 503 : 502;
    const err = new ProviderError(status, status === 503 ? 'provider_unavailable' : 'provider_failed', `urit-ai separate: HTTP ${res.status} ${code}`, meta);
    // Cuota o tope de URiT: el Hub lo dice con su propio texto, no como un fallo cualquiera.
    if (res.status === 429) err.publicDetail = 'provider_quota';
    throw err;
  }
  const id = typeof body?.id === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(body.id) ? body.id : null;
  if (!id) throw new ProviderError(502, 'provider_failed', 'urit-ai separate: respuesta sin id', meta);
  // Un 202 que ya trae un trabajo fallido (clave repetida de un intento rechazado): no se lanzo nada
  // nuevo y URiT no cobro. Es un rechazo: la reserva se revierte.
  if (body?.status === 'failed' || body?.status === 'canceled') {
    throw new ProviderError(502, 'provider_failed', `urit-ai separate: 202 con el trabajo ${String(body.status)}`, meta);
  }
  return { id, meta };
}

const FAILED_TEXT = 'Demucs no pudo separar el audio.';
const CANCELED_TEXT = 'La separación se canceló en URiT. Lánzala de nuevo.';

/** Estado de una separacion en URiT. */
export async function pollDemucs(env: Env, fetchFn: FetchLike, externalId: string): Promise<AsyncPoll> {
  if (!token(env)) return { kind: 'transient' };
  let res: Response;
  try {
    res = await fetchFn(`${uritAiUrl(env)}/v1/audio/separate/${encodeURIComponent(externalId)}`, {
      method: 'GET', headers: demucsOutputHeaders(env), signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
  } catch {
    return { kind: 'transient', http: null, code: 'poll_network' };
  }
  if (res.status === 404) return { kind: 'gone' };
  if (!res.ok) return { kind: 'transient', http: res.status, code: 'poll_http' };
  const job = await res.json().catch(() => null) as {
    status?: unknown; outputs?: unknown; error?: unknown; detail?: unknown;
  } | null;
  if (!job || typeof job !== 'object') return { kind: 'transient', http: res.status, code: 'poll_unreadable' };
  const detail = typeof job.detail === 'string' ? job.detail.slice(0, 120) : typeof job.error === 'string' ? job.error.slice(0, 60) : null;
  if (job.status === 'failed') return { kind: 'failed', message: detail ? `${FAILED_TEXT} (${detail})` : FAILED_TEXT, detail };
  if (job.status === 'canceled') return { kind: 'failed', message: CANCELED_TEXT, detail };
  if (job.status !== 'succeeded') return { kind: 'running' };
  // Salidas: {stem: {url}} -> {stem: url}. Solo URL de URiT: la copia les manda el token de
  // consumidor, que nunca debe salir hacia otro dominio. El resto se ignora.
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
