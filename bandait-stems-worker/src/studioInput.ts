// URL firmada de un audio del Estudio para un proveedor (STUDIO_V2.md 3.4, Worker 1.8.0).
//
// `separate` con `demucs` no manda el audio en el cuerpo: le da a URiT IA una URL HTTPS que sirve
// el audio de assets/ sin cabeceras de autenticacion y vence a la hora. URiT se la pasa a
// Replicate como entrada hospedada. La firma es HMAC-SHA256 con STUDIO_INPUT_URL_KEY, un secreto
// propio de Bandait (no es una clave de proveedor).
//
//   GET|HEAD /v1/studio-input/{scope}/{uuid}/{session}/{file}?exp=<unix s>&sig=<hex>
//   firma de: "{scope}/{uuid}/{session}/{file}\n{exp}"

import { ApiError } from './index.ts';
import { ASSET_CONTENT_TYPES, parseRange, putAssetObject } from './studio.ts';
import { ID_RE, assetExtension, isAssetFile } from './studioSession.ts';
import type { Env } from './types.ts';

/** Vigencia de una URL firmada al armarla. */
export const INPUT_URL_TTL_S = 3600;
export const UPLOAD_URL_TTL_S = 3600;
/** Una URL que dice vencer mas lejos que esto no se acepta (firma con un reloj adelantado). */
const MAX_TTL_S = 2 * 3600;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROUTE = /^\/v1\/studio-input\/(bands|users)\/([^/]+)\/([^/]+)\/([^/]+)$/;
const UPLOAD_ROUTE = /^\/v1\/studio-upload\/(bands|users)\/([^/]+)\/([^/]+)\/([^/]+)$/;

export function inputUrlKey(env: Env): string {
  return (env.STUDIO_INPUT_URL_KEY || '').trim();
}

export function uploadUrlKey(env: Env): string {
  return (env.STUDIO_INPUT_URL_KEY || env.MCP_SPENDER_TOKENS || env.MCP_WRITE_TOKENS || '').trim();
}

async function hmacHex(key: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, enc.encode(message)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Comparacion en tiempo constante de dos textos hexadecimales del mismo largo. */
function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Arma la URL firmada de `assets/<file>` de una sesion. `studioPrefix` es el prefijo de la banda o
 * del workspace en R2 mas "studio/" (`bands/<uuid>/studio/` o `users/<uuid>/studio/`).
 */
export async function signedInputUrl(
  env: Env, origin: string, studioPrefix: string, session: string, file: string, nowMs: number,
): Promise<string> {
  const key = inputUrlKey(env);
  if (!key) throw new ApiError(503, 'provider_unavailable');
  const m = /^(bands|users)\/([^/]+)\/studio\/$/.exec(studioPrefix);
  if (!m) throw new ApiError(500, 'internal');
  const path = `${m[1]}/${m[2]}/${session}/${file}`;
  const exp = Math.floor(nowMs / 1000) + INPUT_URL_TTL_S;
  const sig = await hmacHex(key, `${path}\n${exp}`);
  return `${origin}/v1/studio-input/${path}?exp=${exp}&sig=${sig}`;
}

/**
 * Arma una URL firmada temporal (`PUT`) para que un agente MCP suba un binario de audio directo a
 * `assets/<file>` en R2 sin pasar base64 por JSON-RPC. Usa separacion de dominio `upload\n...` para
 * que una firma de lectura (`studio-input`) nunca sirva como firma de escritura (`studio-upload`).
 */
export async function signedUploadUrl(
  env: Env, origin: string, studioPrefix: string, session: string, file: string, nowMs: number,
): Promise<{ url: string; expiresAt: string }> {
  const key = uploadUrlKey(env);
  if (!key) throw new ApiError(503, 'provider_unavailable');
  const m = /^(bands|users)\/([^/]+)\/studio\/$/.exec(studioPrefix);
  if (!m) throw new ApiError(500, 'internal');
  const path = `${m[1]}/${m[2]}/${session}/${file}`;
  const exp = Math.floor(nowMs / 1000) + UPLOAD_URL_TTL_S;
  const sig = await hmacHex(key, `upload\n${path}\n${exp}`);
  return {
    url: `${origin}/v1/studio-upload/${path}?exp=${exp}&sig=${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function isInputPath(pathname: string): boolean {
  return pathname.startsWith('/v1/studio-input/');
}

export function isUploadPath(pathname: string): boolean {
  return pathname.startsWith('/v1/studio-upload/');
}

/** Recibe `PUT` de un audio firmado por MCP Etapa 3 y lo escribe de forma inmutable en `assets/`. */
export async function serveUpload(req: Request, env: Env, url: URL, nowMs: number): Promise<Response> {
  if (req.method !== 'PUT') throw new ApiError(405, 'method_not_allowed');
  const m = UPLOAD_ROUTE.exec(url.pathname);
  if (!m) throw new ApiError(404, 'not_found');
  const [, scope, uuid, session, file] = m;
  if (!UUID.test(uuid) || !ID_RE.test(session) || session.startsWith('_') || !isAssetFile(file)) {
    throw new ApiError(404, 'not_found');
  }
  const key = uploadUrlKey(env);
  const expRaw = url.searchParams.get('exp') ?? '';
  const sig = (url.searchParams.get('sig') ?? '').toLowerCase();
  if (!key || !/^\d{1,12}$/.test(expRaw) || !/^[0-9a-f]{64}$/.test(sig)) throw new ApiError(403, 'bad_signature');
  const exp = Number(expRaw);
  const now = Math.floor(nowMs / 1000);
  if (exp < now || exp > now + MAX_TTL_S) throw new ApiError(403, 'bad_signature');
  const expected = await hmacHex(key, `upload\n${scope}/${uuid}/${session}/${file}\n${expRaw}`);
  if (!sameHex(expected, sig)) throw new ApiError(403, 'bad_signature');
  return putAssetObject(req, env, `${scope}/${uuid}/studio/${session}/`, file);
}

/** Sirve el audio de una URL firmada. 403 `bad_signature` ante cualquier duda sobre la firma. */
export async function serveInput(req: Request, env: Env, url: URL, nowMs: number): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new ApiError(405, 'method_not_allowed');
  const m = ROUTE.exec(url.pathname);
  if (!m) throw new ApiError(404, 'not_found');
  const [, scope, uuid, session, file] = m;
  if (!UUID.test(uuid) || !ID_RE.test(session) || session.startsWith('_') || !isAssetFile(file)) throw new ApiError(404, 'not_found');
  const key = inputUrlKey(env);
  const expRaw = url.searchParams.get('exp') ?? '';
  const sig = (url.searchParams.get('sig') ?? '').toLowerCase();
  if (!key || !/^\d{1,12}$/.test(expRaw) || !/^[0-9a-f]{64}$/.test(sig)) throw new ApiError(403, 'bad_signature');
  const exp = Number(expRaw);
  const now = Math.floor(nowMs / 1000);
  if (exp < now || exp > now + MAX_TTL_S) throw new ApiError(403, 'bad_signature');
  const expected = await hmacHex(key, `${scope}/${uuid}/${session}/${file}\n${expRaw}`);
  if (!sameHex(expected, sig)) throw new ApiError(403, 'bad_signature');

  const objectKey = `${scope}/${uuid}/studio/${session}/assets/${file}`;
  const headers: Record<string, string> = {
    'Content-Type': ASSET_CONTENT_TYPES[assetExtension(file)!],
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  const head = await env.STEMS.head(objectKey);
  if (!head) throw new ApiError(404, 'no_asset');
  if (req.method === 'HEAD') return new Response(null, { headers: { ...headers, 'Content-Length': String(head.size) } });
  const rangeHeader = req.headers.get('Range');
  if (rangeHeader === null) {
    const obj = await env.STEMS.get(objectKey);
    if (!obj) throw new ApiError(404, 'no_asset');
    return new Response(obj.body, { headers: { ...headers, 'Content-Length': String(obj.size) } });
  }
  const range = parseRange(rangeHeader, head.size);
  if (!range) {
    return new Response(JSON.stringify({ error: 'bad_range' }), {
      status: 416, headers: { 'Content-Type': 'application/json', 'Content-Range': `bytes */${head.size}` },
    });
  }
  const obj = await env.STEMS.get(objectKey, { range });
  if (!obj) throw new ApiError(404, 'no_asset');
  return new Response(obj.body, {
    status: 206,
    headers: {
      ...headers,
      'Content-Length': String(range.length),
      'Content-Range': `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}`,
    },
  });
}
