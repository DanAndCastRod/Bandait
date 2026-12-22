// Proveedor nativo de ElevenLabs para Bandait Estudio v2 y MCP (Worker 1.10.0):
//   1. `elevenlabsMusic` (GenerateProvider): POST /v1/music (`music_v1`), con `music_length_ms`
//      exacto al tramo musical en compases (3 s a 240 s) y `force_instrumental`.
//   2. `generateElevenLabsSfx`: POST /v1/sound-generation (`eleven_text_to_sound_v2`), para
//      transiciones, risers, impactos y texturas en bucle (0.5 s a 22 s).
//   3. `synthesizeElevenLabsVoiceCue`: POST /v1/text-to-speech/{voice_id} (`eleven_flash_v2_5`),
//      para avisos hablados de monitoreo In-Ear en tarima ("Coro, dos, tres, va").
//   4. `probeElevenLabsSubscription`: GET /v1/user/subscription (gratis, solo metadatos de cuota).

import { detectAudioExt } from './lyria.ts';
import { ProviderError } from './types.ts';
import type { GenerateProvider, GenerateRequest, GenerateResult, ProviderMeta } from './types.ts';
import type { Env, FetchLike } from '../types.ts';

export const DEFAULT_ELEVENLABS_URL = 'https://api.elevenlabs.io';
export const DEFAULT_ELEVENLABS_MUSIC_MODEL = 'music_v1';
export const DEFAULT_ELEVENLABS_SFX_MODEL = 'eleven_text_to_sound_v2';
export const DEFAULT_ELEVENLABS_TTS_MODEL = 'eleven_flash_v2_5';
/** Voz clara y firme de locutor para monitoreo In-Ear ("Daniel - Steady Broadcaster"). */
export const DEFAULT_ELEVENLABS_VOICE_ID = 'onwK4e9ZLuTAKqWW03F9';

const MUSIC_TIMEOUT_MS = 90000;
const SFX_TIMEOUT_MS = 45000;
const TTS_TIMEOUT_MS = 25000;
const PROBE_TIMEOUT_MS = 10000;

export const FAILURE_ELEVENLABS_BLOCKED = 'ElevenLabs rechazó la descripción (política de contenido o derechos de autor). Ajusta el prompt sin nombrar artistas ni letras protegidas.';
export const FAILURE_ELEVENLABS_QUOTA = 'Los créditos de ElevenLabs están agotados por ahora. Revisa el cupo con bandait_prueba_proveedor.';
export const FAILURE_ELEVENLABS_TIMEOUT = 'ElevenLabs tardó demasiado en responder. Intenta con un tramo más corto.';
export const FAILURE_ELEVENLABS_UNREADABLE = 'El audio devuelto por ElevenLabs no se pudo leer. Intenta de nuevo.';

export function elevenlabsUrl(env: Env): string {
  const raw = (env.ELEVENLABS_API_URL || '').trim().replace(/\/+$/, '');
  return /^https:\/\/[A-Za-z0-9.-]+$/.test(raw) ? raw : DEFAULT_ELEVENLABS_URL;
}

export function elevenlabsMusicModel(env: Env): string {
  return (env.ELEVENLABS_MUSIC_MODEL || '').trim() || DEFAULT_ELEVENLABS_MUSIC_MODEL;
}

export function elevenlabsVoiceId(env: Env, requested?: string | null): string {
  const candidate = (requested || env.ELEVENLABS_VOICE_ID || '').trim();
  return /^[A-Za-z0-9]{10,40}$/.test(candidate) ? candidate : DEFAULT_ELEVENLABS_VOICE_ID;
}

function apiKey(env: Env): string {
  return (env.ELEVENLABS_API_KEY || '').trim();
}

export function assertElevenLabsAvailable(env: Env): void {
  if (!apiKey(env)) throw new ProviderError(503, 'provider_unavailable', 'falta ELEVENLABS_API_KEY');
}

export function formatKeyDescriptor(rawKey: string): string {
  const trimmed = rawKey.trim();
  const m = /^([A-G](?:#|b)?)(m|min|minor|maj|major)?$/i.exec(trimmed);
  if (!m) return trimmed;
  const root = m[1][0].toUpperCase() + (m[1].slice(1) || '');
  const qual = (m[2] || '').toLowerCase();
  const isMinor = qual === 'm' || qual === 'min' || qual === 'minor';
  return `${root} ${isMinor ? 'minor' : 'major'}`;
}

export function elevenlabsMusicPrompt(request: GenerateRequest): string {
  const lines = [request.prompt.trim(), `Tempo: ${Number(request.bpm.toFixed(2))} BPM.`];
  if (request.key) {
    lines.push(`Key: ${request.key} (${formatKeyDescriptor(request.key)}, concert pitch A4=440Hz).`);
  }
  if (request.instrumental) lines.push('Instrumental only, no vocals.');
  return lines.join('\n');
}

function readElevenLabsRequestId(res: Response): string | null {
  const id = (res.headers.get('request-id') || res.headers.get('x-request-id') || '').trim();
  return id ? id.slice(0, 80) : null;
}

interface ElevenLabsErrorShape {
  detail?: unknown;
}

function parseErrorInfo(res: Response, body: unknown, model: string): { code: string; detail: string; meta: ProviderMeta } {
  const d = (body as ElevenLabsErrorShape | null)?.detail;
  let code = `http_${res.status}`;
  let detail = '';
  if (typeof d === 'string') {
    detail = d.slice(0, 100);
  } else if (d && typeof d === 'object' && !Array.isArray(d)) {
    const obj = d as { status?: unknown; code?: unknown; message?: unknown };
    if (typeof obj.code === 'string') code = obj.code.slice(0, 60);
    else if (typeof obj.status === 'string') code = obj.status.slice(0, 60);
    if (typeof obj.message === 'string') detail = obj.message.slice(0, 100);
  } else if (Array.isArray(d) && d.length > 0) {
    const first = d[0] as { msg?: unknown; type?: unknown } | null;
    if (typeof first?.type === 'string') code = first.type.slice(0, 60);
    if (typeof first?.msg === 'string') detail = first.msg.slice(0, 100);
  }
  const meta: ProviderMeta = {
    http: res.status,
    code,
    detail: detail || null,
    requestId: readElevenLabsRequestId(res),
    model,
  };
  return { code, detail, meta };
}

function audioBytesToAsset(bytes: Uint8Array, contentType: string): { bytes: Uint8Array; ext: 'wav' | 'flac' | 'mp3' } | null {
  if (bytes.byteLength < 4) return null;
  const detected = detectAudioExt(bytes);
  if (detected) return { bytes, ext: detected };
  const mime = contentType.toLowerCase().split(';')[0].trim();
  if (mime === 'audio/mpeg' || mime === 'audio/mp3') return { bytes, ext: 'mp3' };
  if (mime === 'audio/wav' || mime === 'audio/x-wav' || mime === 'audio/wave') return { bytes, ext: 'wav' };
  if (mime === 'audio/flac') return { bytes, ext: 'flac' };
  return null;
}

export interface ElevenLabsSectionSpec {
  name: string;
  duration_ms: number;
  style?: string;
}

export interface ElevenLabsSongSection {
  section_name: string;
  positive_local_styles: string[];
  negative_local_styles: string[];
  duration_ms: number;
  lines: string[];
}

export interface ElevenLabsMusicPlan {
  positive_global_styles: string[];
  negative_global_styles: string[];
  sections: ElevenLabsSongSection[];
}

export type ElevenLabsGenerateRequest = GenerateRequest & {
  sections?: readonly ElevenLabsSectionSpec[];
};

function sanitizeStyleList(raw: unknown, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return fallback;
  const cleaned = raw
    .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    .map((x) => x.trim().slice(0, 120))
    .slice(0, 30);
  return cleaned.length > 0 ? cleaned : fallback;
}

function pinTempoAndKeyStyles(styles: string[], bpm: number, key?: string | null): string[] {
  const bpmTag = `${Math.round(bpm)} BPM`;
  const keyTag = key ? `Key ${formatKeyDescriptor(key)}` : null;
  const filtered = styles.filter((s) => {
    const low = s.toLowerCase().trim();
    if (/^\d+(?:\.\d+)?\s*bpm$/.test(low)) return false;
    if (keyTag && (/^key(?:\s+of)?\s+[a-g]/i.test(low) || /^[a-g](?:#|b)?\s+(?:major|minor|mixolydian|dorian)$/i.test(low))) {
      return false;
    }
    return true;
  });
  const pinned: string[] = [bpmTag];
  if (keyTag) {
    pinned.push(keyTag);
    if (!filtered.some((s) => s.toLowerCase().includes('440'))) pinned.push('concert pitch A4=440Hz');
  }
  for (const item of filtered) {
    if (!pinned.includes(item)) pinned.push(item);
  }
  return pinned;
}

/**
 * Construye un `composition_plan` (`MusicPrompt` para `music_v1`) consultando primero
 * `POST /v1/music/plan` ($0 en ElevenLabs) y bloqueando despues `section_name`, `duration_ms`,
 * `BPM` y `Key` exactos a los compases/marcadores del Estudio DAW (`3000..120000 ms` por seccion).
 */
export async function composeElevenLabsMusicPlan(
  env: Env,
  fetchFn: FetchLike,
  request: ElevenLabsGenerateRequest,
  sections: readonly ElevenLabsSectionSpec[],
): Promise<ElevenLabsMusicPlan> {
  const key = apiKey(env);
  if (!key) throw new ProviderError(503, 'provider_unavailable', 'falta ELEVENLABS_API_KEY');
  const model = elevenlabsMusicModel(env);
  const clampedSections = sections.slice(0, 16).map((s) => ({
    name: s.name.trim().slice(0, 80) || 'Section',
    duration_ms: Math.round(Math.min(120_000, Math.max(3_000, s.duration_ms))),
    style: s.style?.trim().slice(0, 120),
  }));
  const totalMs = Math.min(600_000, Math.max(3_000, clampedSections.reduce((acc, s) => acc + s.duration_ms, 0)));
  const sectionHint = clampedSections
    .map((s) => `${s.name} (${(s.duration_ms / 1000).toFixed(1)}s${s.style ? `: ${s.style}` : ''})`)
    .join(' -> ');

  const defaultPos = [
    `${Math.round(request.bpm)} BPM`,
    ...(request.key ? [`Key ${formatKeyDescriptor(request.key)}`, 'concert pitch A4=440Hz'] : []),
    ...request.prompt.split(/[,.;]+/).map((p) => p.trim()).filter(Boolean).slice(0, 6),
    ...(request.instrumental ? ['instrumental'] : []),
  ];
  const defaultNeg = request.instrumental ? ['vocals', 'singing', 'spoken word'] : ['clipping', 'muddy mix'];

  let remotePlan: Partial<ElevenLabsMusicPlan> | null = null;
  try {
    const planRes = await fetchFn(`${elevenlabsUrl(env)}/v1/music/plan`, {
      method: 'POST',
      headers: {
        'xi-api-key': key,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model_id: model,
        prompt: `${elevenlabsMusicPrompt(request)}\nSections structure: ${sectionHint}`,
        music_length_ms: totalMs,
      }),
      signal: AbortSignal.timeout(25_000),
    });
    if (planRes.ok) {
      const parsed = (await planRes.json().catch(() => null)) as Record<string, unknown> | null;
      if (parsed && Array.isArray(parsed.sections)) {
        remotePlan = parsed as Partial<ElevenLabsMusicPlan>;
      }
    }
  } catch {
    // Si /v1/music/plan tarda o falla, caemos al plan deterministico exacto del DAW sin romper la generacion.
  }

  const posGlobal = pinTempoAndKeyStyles(
    sanitizeStyleList(remotePlan?.positive_global_styles, defaultPos),
    request.bpm,
    request.key,
  );
  const negGlobal = sanitizeStyleList(remotePlan?.negative_global_styles, defaultNeg);
  if (request.instrumental && !negGlobal.some((s) => s.toLowerCase().includes('vocal'))) {
    negGlobal.unshift('vocals');
  }

  const remoteSections = Array.isArray(remotePlan?.sections) ? remotePlan!.sections : [];
  const alignedSections: ElevenLabsSongSection[] = clampedSections.map((target, idx) => {
    const mappedIdx = remoteSections.length > 0
      ? Math.min(remoteSections.length - 1, Math.floor((idx * remoteSections.length) / clampedSections.length))
      : -1;
    const candidate = mappedIdx >= 0 ? (remoteSections[mappedIdx] as Partial<ElevenLabsSongSection> | undefined) : undefined;
    const localFallback = [
      target.style || `${target.name} arrangement`,
      `${Math.round(request.bpm)} BPM`,
      ...(request.key ? [`Key ${formatKeyDescriptor(request.key)}`] : []),
    ];
    const rawLocal = sanitizeStyleList(candidate?.positive_local_styles, localFallback);
    if (target.style && !rawLocal.includes(target.style)) rawLocal.unshift(target.style);
    const posLocal = pinTempoAndKeyStyles(rawLocal, request.bpm, request.key);
    const negLocal = sanitizeStyleList(candidate?.negative_local_styles, defaultNeg);
    const lines = request.instrumental
      ? []
      : Array.isArray(candidate?.lines)
        ? candidate!.lines.filter((l): l is string => typeof l === 'string').map((l) => l.slice(0, 200)).slice(0, 20)
        : [];
    return {
      section_name: target.name,
      positive_local_styles: posLocal.slice(0, 30),
      negative_local_styles: negLocal.slice(0, 30),
      duration_ms: target.duration_ms,
      lines,
    };
  });

  return {
    positive_global_styles: posGlobal.slice(0, 30),
    negative_global_styles: negGlobal.slice(0, 30),
    sections: alignedSections,
  };
}

export const elevenlabsMusic: GenerateProvider = {
  assertAvailable(env: Env): void {
    assertElevenLabsAvailable(env);
  },

  async generate(env: Env, fetchFn: FetchLike, request: ElevenLabsGenerateRequest): Promise<GenerateResult> {
    const key = apiKey(env);
    if (!key) throw new ProviderError(503, 'provider_unavailable', 'falta ELEVENLABS_API_KEY');
    const model = elevenlabsMusicModel(env);
    const hasSections = Array.isArray(request.sections) && request.sections.length > 0;
    let musicPayload: Record<string, unknown>;
    if (hasSections) {
      const compositionPlan = await composeElevenLabsMusicPlan(env, fetchFn, request, request.sections!);
      musicPayload = {
        model_id: model,
        composition_plan: compositionPlan,
        respect_sections_durations: true,
      };
    } else {
      const lengthMs = Math.round(Math.min(240_000, Math.max(3_000, request.duration_s * 1000)));
      musicPayload = {
        model_id: model,
        prompt: elevenlabsMusicPrompt(request),
        music_length_ms: lengthMs,
        force_instrumental: request.instrumental,
      };
    }

    let res: Response;
    try {
      res = await fetchFn(`${elevenlabsUrl(env)}/v1/music?output_format=mp3_48000_192`, {
        method: 'POST',
        headers: {
          'xi-api-key': key,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify(musicPayload),
        signal: AbortSignal.timeout(MUSIC_TIMEOUT_MS),
      });
    } catch (err) {
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        return { audio: null, failure: FAILURE_ELEVENLABS_TIMEOUT, costUsd: null, meta: { http: null, code: 'worker_timeout', model } };
      }
      throw new ProviderError(502, 'provider_failed', 'elevenlabs music: sin respuesta', { http: null, model });
    }

    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      const info = parseErrorInfo(res, errJson, model);
      if (res.status === 401 || res.status === 403) {
        if (info.code.includes('quota') || info.detail.toLowerCase().includes('quota') || info.detail.toLowerCase().includes('credit')) {
          return { audio: null, failure: FAILURE_ELEVENLABS_QUOTA, costUsd: 0, meta: info.meta };
        }
        throw new ProviderError(503, 'provider_unavailable', `elevenlabs music: HTTP ${res.status} ${info.code}`, info.meta);
      }
      if (res.status === 429) {
        return { audio: null, failure: FAILURE_ELEVENLABS_QUOTA, costUsd: 0, meta: info.meta };
      }
      if (res.status === 400 || res.status === 422) {
        return { audio: null, failure: FAILURE_ELEVENLABS_BLOCKED, costUsd: 0, meta: info.meta };
      }
      throw new ProviderError(502, 'provider_failed', `elevenlabs music: HTTP ${res.status} ${info.code}`, info.meta);
    }

    const bytes = new Uint8Array(await res.arrayBuffer());
    const meta: ProviderMeta = {
      http: res.status,
      code: null,
      detail: null,
      requestId: readElevenLabsRequestId(res),
      model,
    };
    const audio = audioBytesToAsset(bytes, res.headers.get('content-type') || '');
    if (!audio) return { audio: null, failure: FAILURE_ELEVENLABS_UNREADABLE, costUsd: null, meta };
    return { audio, failure: null, costUsd: null, meta };
  },
};

export interface SfxGenerateRequest {
  prompt: string;
  duration_s: number;
  loop: boolean;
  prompt_influence?: number;
}

export async function generateElevenLabsSfx(
  env: Env,
  fetchFn: FetchLike,
  req: SfxGenerateRequest,
): Promise<GenerateResult> {
  const key = apiKey(env);
  if (!key) throw new ProviderError(503, 'provider_unavailable', 'falta ELEVENLABS_API_KEY');
  const model = DEFAULT_ELEVENLABS_SFX_MODEL;
  const durationSeconds = Math.round(Math.min(22, Math.max(0.5, req.duration_s)) * 10) / 10;
  const influence = typeof req.prompt_influence === 'number'
    ? Math.min(1, Math.max(0, req.prompt_influence))
    : 0.45;
  let res: Response;
  try {
    res = await fetchFn(`${elevenlabsUrl(env)}/v1/sound-generation?output_format=mp3_44100_192`, {
      method: 'POST',
      headers: {
        'xi-api-key': key,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        model_id: model,
        text: req.prompt.trim(),
        duration_seconds: durationSeconds,
        loop: req.loop,
        prompt_influence: influence,
      }),
      signal: AbortSignal.timeout(SFX_TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      return { audio: null, failure: FAILURE_ELEVENLABS_TIMEOUT, costUsd: null, meta: { http: null, code: 'worker_timeout', model } };
    }
    throw new ProviderError(502, 'provider_failed', 'elevenlabs sfx: sin respuesta', { http: null, model });
  }

  if (!res.ok) {
    const errJson = await res.json().catch(() => null);
    const info = parseErrorInfo(res, errJson, model);
    if (res.status === 401 || res.status === 403) {
      if (info.code.includes('quota') || info.detail.toLowerCase().includes('quota') || info.detail.toLowerCase().includes('credit')) {
        return { audio: null, failure: FAILURE_ELEVENLABS_QUOTA, costUsd: 0, meta: info.meta };
      }
      throw new ProviderError(503, 'provider_unavailable', `elevenlabs sfx: HTTP ${res.status} ${info.code}`, info.meta);
    }
    if (res.status === 429) return { audio: null, failure: FAILURE_ELEVENLABS_QUOTA, costUsd: 0, meta: info.meta };
    if (res.status === 400 || res.status === 422) return { audio: null, failure: FAILURE_ELEVENLABS_BLOCKED, costUsd: 0, meta: info.meta };
    throw new ProviderError(502, 'provider_failed', `elevenlabs sfx: HTTP ${res.status} ${info.code}`, info.meta);
  }

  const bytes = new Uint8Array(await res.arrayBuffer());
  const meta: ProviderMeta = {
    http: res.status,
    code: null,
    detail: null,
    requestId: readElevenLabsRequestId(res),
    model,
  };
  const audio = audioBytesToAsset(bytes, res.headers.get('content-type') || '');
  if (!audio) return { audio: null, failure: FAILURE_ELEVENLABS_UNREADABLE, costUsd: null, meta };
  return { audio, failure: null, costUsd: null, meta };
}

export interface VoiceCueSynthesizeRequest {
  text: string;
  voice_id?: string | null;
  language_code?: string;
}

export interface VoiceCueResult {
  audio: { bytes: Uint8Array; ext: 'wav' | 'flac' | 'mp3' } | null;
  failure: string | null;
  characterCost: number | null;
  meta: ProviderMeta;
}

export async function synthesizeElevenLabsVoiceCue(
  env: Env,
  fetchFn: FetchLike,
  req: VoiceCueSynthesizeRequest,
): Promise<VoiceCueResult> {
  const key = apiKey(env);
  if (!key) throw new ProviderError(503, 'provider_unavailable', 'falta ELEVENLABS_API_KEY');
  const voiceId = elevenlabsVoiceId(env, req.voice_id);
  const model = DEFAULT_ELEVENLABS_TTS_MODEL;
  let res: Response;
  try {
    res = await fetchFn(`${elevenlabsUrl(env)}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_192`, {
      method: 'POST',
      headers: {
        'xi-api-key': key,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text: req.text.trim(),
        model_id: model,
        language_code: req.language_code ?? 'es',
        voice_settings: {
          stability: 0.65,
          similarity_boost: 0.8,
          style: 0.15,
          use_speaker_boost: true,
        },
      }),
      signal: AbortSignal.timeout(TTS_TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      return { audio: null, failure: FAILURE_ELEVENLABS_TIMEOUT, characterCost: null, meta: { http: null, code: 'worker_timeout', model } };
    }
    throw new ProviderError(502, 'provider_failed', 'elevenlabs tts: sin respuesta', { http: null, model });
  }

  if (!res.ok) {
    const errJson = await res.json().catch(() => null);
    const info = parseErrorInfo(res, errJson, model);
    if (res.status === 401 || res.status === 403) {
      if (info.code.includes('quota') || info.detail.toLowerCase().includes('quota') || info.detail.toLowerCase().includes('credit')) {
        return { audio: null, failure: FAILURE_ELEVENLABS_QUOTA, characterCost: 0, meta: info.meta };
      }
      throw new ProviderError(503, 'provider_unavailable', `elevenlabs tts: HTTP ${res.status} ${info.code}`, info.meta);
    }
    if (res.status === 429) return { audio: null, failure: FAILURE_ELEVENLABS_QUOTA, characterCost: 0, meta: info.meta };
    throw new ProviderError(502, 'provider_failed', `elevenlabs tts: HTTP ${res.status} ${info.code}`, info.meta);
  }

  const bytes = new Uint8Array(await res.arrayBuffer());
  const charHeader = Number(res.headers.get('x-character-cost') || '');
  const characterCost = Number.isFinite(charHeader) && charHeader >= 0 ? charHeader : null;
  const meta: ProviderMeta = {
    http: res.status,
    code: null,
    detail: null,
    requestId: readElevenLabsRequestId(res),
    model,
  };
  const audio = audioBytesToAsset(bytes, res.headers.get('content-type') || '');
  if (!audio) return { audio: null, failure: FAILURE_ELEVENLABS_UNREADABLE, characterCost, meta };
  return { audio, failure: null, characterCost, meta };
}

export interface ElevenLabsSubscriptionProbe {
  configured: boolean;
  ok: boolean;
  http: number | null;
  tier: string | null;
  status: string | null;
  character_count: number | null;
  character_limit: number | null;
  remaining_characters: number | null;
  error?: string;
}

export async function probeElevenLabsSubscription(
  env: Env,
  fetchFn: FetchLike,
): Promise<ElevenLabsSubscriptionProbe> {
  const key = apiKey(env);
  if (!key) {
    return {
      configured: false,
      ok: false,
      http: null,
      tier: null,
      status: null,
      character_count: null,
      character_limit: null,
      remaining_characters: null,
      error: 'missing_elevenlabs_api_key',
    };
  }
  let res: Response;
  try {
    res = await fetchFn(`${elevenlabsUrl(env)}/v1/user/subscription`, {
      method: 'GET',
      headers: { 'xi-api-key': key, Accept: 'application/json' },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
  } catch {
    return {
      configured: true,
      ok: false,
      http: null,
      tier: null,
      status: null,
      character_count: null,
      character_limit: null,
      remaining_characters: null,
      error: 'network_error',
    };
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !body) {
    return {
      configured: true,
      ok: false,
      http: res.status,
      tier: null,
      status: null,
      character_count: null,
      character_limit: null,
      remaining_characters: null,
      error: `http_${res.status}`,
    };
  }
  const used = typeof body.character_count === 'number' ? body.character_count : null;
  const limit = typeof body.character_limit === 'number' ? body.character_limit : null;
  return {
    configured: true,
    ok: true,
    http: res.status,
    tier: typeof body.tier === 'string' ? body.tier.slice(0, 40) : null,
    status: typeof body.status === 'string' ? body.status.slice(0, 40) : null,
    character_count: used,
    character_limit: limit,
    remaining_characters: used !== null && limit !== null ? Math.max(0, limit - used) : null,
  };
}

export const DEFAULT_ELEVENLABS_ISOLATE_MODEL = 'audio_isolation_v1';

export interface AudioIsolateRequest {
  bytes: Uint8Array;
  fileName: string;
  contentType: string;
}

/**
 * Limpieza vocal / De-bleed (`POST /v1/audio-isolation`): elimina sangrado de bateria, sala o ruido
 * de fondo de una pista de voz o grabacion de ensayo y devuelve el audio aislado en MP3.
 */
export async function isolateElevenLabsAudio(
  env: Env,
  fetchFn: FetchLike,
  req: AudioIsolateRequest,
): Promise<GenerateResult> {
  const key = apiKey(env);
  if (!key) throw new ProviderError(503, 'provider_unavailable', 'falta ELEVENLABS_API_KEY');
  const model = DEFAULT_ELEVENLABS_ISOLATE_MODEL;
  const form = new FormData();
  const safeCopy = new Uint8Array(req.bytes.byteLength);
  safeCopy.set(req.bytes);
  form.append('audio', new Blob([safeCopy], { type: req.contentType }), req.fileName);
  form.append('file_format', 'other');

  let res: Response;
  try {
    res = await fetchFn(`${elevenlabsUrl(env)}/v1/audio-isolation`, {
      method: 'POST',
      headers: {
        'xi-api-key': key,
        Accept: 'audio/mpeg',
      },
      body: form,
      signal: AbortSignal.timeout(MUSIC_TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      return { audio: null, failure: FAILURE_ELEVENLABS_TIMEOUT, costUsd: null, meta: { http: null, code: 'worker_timeout', model } };
    }
    throw new ProviderError(502, 'provider_failed', 'elevenlabs isolate: sin respuesta', { http: null, model });
  }

  if (!res.ok) {
    const errJson = await res.json().catch(() => null);
    const info = parseErrorInfo(res, errJson, model);
    if (res.status === 401 || res.status === 403) {
      if (info.code.includes('quota') || info.detail.toLowerCase().includes('quota') || info.detail.toLowerCase().includes('credit')) {
        return { audio: null, failure: FAILURE_ELEVENLABS_QUOTA, costUsd: 0, meta: info.meta };
      }
      throw new ProviderError(503, 'provider_unavailable', `elevenlabs isolate: HTTP ${res.status} ${info.code}`, info.meta);
    }
    if (res.status === 429) return { audio: null, failure: FAILURE_ELEVENLABS_QUOTA, costUsd: 0, meta: info.meta };
    if (res.status === 400 || res.status === 422) return { audio: null, failure: FAILURE_ELEVENLABS_BLOCKED, costUsd: 0, meta: info.meta };
    throw new ProviderError(502, 'provider_failed', `elevenlabs isolate: HTTP ${res.status} ${info.code}`, info.meta);
  }

  const bytes = new Uint8Array(await res.arrayBuffer());
  const meta: ProviderMeta = {
    http: res.status,
    code: null,
    detail: null,
    requestId: readElevenLabsRequestId(res),
    model,
  };
  const audio = audioBytesToAsset(bytes, res.headers.get('content-type') || '');
  if (!audio) return { audio: null, failure: FAILURE_ELEVENLABS_UNREADABLE, costUsd: null, meta };
  return { audio, failure: null, costUsd: null, meta };
}

