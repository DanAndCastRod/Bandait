// Music AI para los trabajos asincronos del Estudio (master, separate, analyze): lanzar un workflow
// sobre un audio de assets/ y consultar su estado. Sale de studioJobs.ts (Worker 1.8.0) para que
// el flujo de los trabajos no hable con Music AI directamente: cuando URiT IA ofrezca
// `audio.process`/`audio.separate` (plan de URiT v3.1, P2/P3), se cambia este modulo y no el flujo.
//
// La clave MUSICAI_API_KEY sigue en el Worker de Bandait (decision de Daniel Castaneda del
// 2026-12-14: Music AI sigue directo por ahora).

import { ApiError, musicAi } from '../index.ts';
import { ASSET_CONTENT_TYPES } from '../studio.ts';
import type { StudioContext } from '../studio.ts';
import { ProviderError } from './types.ts';
import type { AsyncPoll } from './types.ts';
import type { Env } from '../types.ts';

const MUSICAI_BASE = 'https://api.music.ai/v1';
/** Workflow de analisis por defecto: el mismo de `POST .../songs/{song}/analysis` (index.ts). */
const DEFAULT_ANALYSIS_WORKFLOW = 'stems-workflow-releven-bandait';

export type MusicAiKind = 'master' | 'separate' | 'analyze';

/** Workflow de Music AI de un tipo de trabajo. ProviderError 503 si falta la clave o el workflow. */
export function musicAiWorkflow(env: Env, kind: MusicAiKind): string {
  if (!(env.MUSICAI_API_KEY || '').trim()) throw new ProviderError(503, 'provider_unavailable', 'falta MUSICAI_API_KEY');
  // separate usa el mismo workflow y el mismo valor por defecto que `POST .../analysis?separate=1`;
  // analyze, el del analisis de canciones (`POST .../analysis`).
  if (kind === 'analyze') return (env.MUSICAI_ANALYZE_WORKFLOW || '').trim() || (env.MUSICAI_WORKFLOW || '').trim() || DEFAULT_ANALYSIS_WORKFLOW;
  const workflow = kind === 'master' ? (env.MUSICAI_MASTER_WORKFLOW || '').trim() : (env.MUSICAI_SPLIT_WORKFLOW || '').trim() || 'splited_stems_bandait';
  if (!workflow) throw new ProviderError(503, 'provider_unavailable', 'falta MUSICAI_MASTER_WORKFLOW');
  return workflow;
}

type FixedLength = new (n: number) => TransformStream;

/** Las URL firmadas piden un largo conocido: FixedLengthStream en Workers, el cuerpo tal cual en las pruebas. */
export function fixedLength(body: ReadableStream, length: number): ReadableStream {
  const FLS = (globalThis as unknown as { FixedLengthStream?: FixedLength }).FixedLengthStream;
  if (!FLS) return body;
  const fixed = new FLS(length);
  body.pipeTo(fixed.writable).catch(() => {});
  return fixed.readable;
}

/** Sube un audio de assets/ a Music AI y lanza el workflow. Devuelve el id del trabajo en Music AI. */
export async function launchMusicAi(
  ctx: StudioContext, kind: MusicAiKind, file: string, workflow: string, params: Record<string, unknown>,
): Promise<string> {
  const { env, fetchFn } = ctx;
  const upload = await musicAi(env, fetchFn, '/upload', { method: 'GET' }) as { uploadUrl?: string; downloadUrl?: string };
  if (!upload.uploadUrl || !upload.downloadUrl) throw new ProviderError(502, 'provider_failed', 'musicai: /upload sin URL');
  const source = await env.STEMS.get(`${ctx.sessionPrefix}assets/${file}`);
  if (!source) throw new ApiError(404, 'no_asset');
  const type = ASSET_CONTENT_TYPES[file.slice(file.lastIndexOf('.') + 1)];
  let put: Response;
  try {
    put = await fetchFn(upload.uploadUrl, { method: 'PUT', body: fixedLength(source.body, source.size), headers: { 'Content-Type': type } });
  } catch {
    throw new ProviderError(502, 'provider_failed', 'musicai: fallo la subida');
  }
  if (!put.ok) throw new ProviderError(502, 'provider_failed', `musicai: subida HTTP ${put.status}`);
  const job = await musicAi(env, fetchFn, '/job', {
    method: 'POST',
    body: JSON.stringify({ name: `bandait-studio-${ctx.session}-${kind}`, workflow, params: { inputUrl: upload.downloadUrl, ...params } }),
  }) as { id?: string };
  if (!job.id || typeof job.id !== 'string') throw new ProviderError(502, 'provider_failed', 'musicai: /job sin id');
  return job.id;
}

/** Estado de un trabajo en Music AI. */
export async function pollMusicAi(ctx: StudioContext, externalId: string): Promise<AsyncPoll> {
  const key = (ctx.env.MUSICAI_API_KEY || '').trim();
  if (!key) return { kind: 'transient' };
  let res: Response;
  try {
    res = await ctx.fetchFn(`${MUSICAI_BASE}/job/${encodeURIComponent(externalId)}`, {
      method: 'GET', headers: { Authorization: key, 'Content-Type': 'application/json' },
    });
  } catch {
    return { kind: 'transient', http: null, code: 'poll_network' };
  }
  if (res.status === 404) return { kind: 'gone' };
  if (!res.ok) {
    console.warn(`studio: sondeo de Music AI HTTP ${res.status}`);
    return { kind: 'transient', http: res.status, code: 'poll_http' };
  }
  const job = await res.json().catch(() => null) as { status?: string; result?: Record<string, unknown>; error?: { message?: string } } | null;
  if (!job || typeof job !== 'object') return { kind: 'transient', http: res.status, code: 'poll_unreadable' };
  if (job.status === 'FAILED') {
    const message = typeof job.error?.message === 'string' && job.error.message ? job.error.message : 'Music AI no pudo procesar el audio.';
    return { kind: 'failed', message, detail: typeof job.error?.message === 'string' ? job.error.message : null };
  }
  // Cualquier estado intermedio del proveedor (en cola, procesando) sigue en curso.
  if (job.status !== 'SUCCEEDED' || !job.result || typeof job.result !== 'object') return { kind: 'running' };
  return { kind: 'succeeded', result: job.result };
}
