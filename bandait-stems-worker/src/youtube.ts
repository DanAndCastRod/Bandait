/**
 * Referencia de YouTube para estudiar covers (docs/PLAN_REFERENCIA_COVERS_YOUTUBE.md) y audio
 * desde un enlace directo de Drive o Dropbox para separarlo en stems.
 *
 * - GET /v1/youtube/search?q=...: busca videos con la YouTube Data API (`search.list`, type=video,
 *   solo insertables). La clave vive en el secreto YOUTUBE_API_KEY; sin ella responde 503
 *   `youtube_not_configured` y el Hub cae en "pegar enlace". Nunca descarga audio de YouTube.
 * - GET /v1/link-audio?url=...: baja el audio de un enlace compartido de Drive o Dropbox (solo esos
 *   hosts) y lo devuelve al Hub, que lo pasa por el mismo SUBIR Y SEPARAR de un archivo local. El
 *   navegador no puede bajarlo directo porque esos hosts no mandan CORS.
 *
 * Las dos rutas piden una sesion valida de Supabase (cualquier cuenta: authorize con 'me').
 */
import { ApiError, authorize, json } from './index.ts';
import type { Env, FetchLike } from './types.ts';

const SEARCH_URL = 'https://www.googleapis.com/youtube/v3/search';
const MAX_QUERY = 120;
const MAX_RESULTS = 10;
export const LINK_AUDIO_MAX_BYTES = 95 * 1024 * 1024;

export interface YoutubeHit {
  video_id: string;
  title: string;
  channel: string;
  thumbnail: string | null;
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** La Data API devuelve titulos con entidades HTML (&amp;, &#39;...). */
export function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function parseSearch(body: unknown): YoutubeHit[] {
  const items = body && typeof body === 'object' ? (body as { items?: unknown }).items : null;
  if (!Array.isArray(items)) return [];
  const hits: YoutubeHit[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const id = (item as { id?: { videoId?: unknown } }).id?.videoId;
    const sn = (item as { snippet?: Record<string, unknown> }).snippet;
    if (typeof id !== 'string' || !VIDEO_ID.test(id) || !sn) continue;
    const thumbs = sn.thumbnails as Record<string, { url?: unknown }> | undefined;
    const thumb = thumbs?.medium?.url ?? thumbs?.default?.url;
    hits.push({
      video_id: id,
      title: decodeEntities(typeof sn.title === 'string' ? sn.title : '').slice(0, 200),
      channel: decodeEntities(typeof sn.channelTitle === 'string' ? sn.channelTitle : '').slice(0, 200),
      thumbnail: typeof thumb === 'string' && thumb.startsWith('https://') ? thumb : null,
    });
  }
  return hits;
}

export async function youtubeSearch(req: Request, env: Env, url: URL, fetchFn: FetchLike): Promise<Response> {
  if (req.method !== 'GET') throw new ApiError(405, 'method_not_allowed');
  await authorize(req, env, 'me', false, fetchFn);
  const q = (url.searchParams.get('q') || '').trim();
  if (!q || q.length > MAX_QUERY) throw new ApiError(400, 'bad_query');
  const key = (env.YOUTUBE_API_KEY || '').trim();
  if (!key) throw new ApiError(503, 'youtube_not_configured');
  const params = new URLSearchParams({
    part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: String(MAX_RESULTS), q, key,
  });
  let res: Response;
  try {
    res = await fetchFn(`${SEARCH_URL}?${params.toString()}`, { headers: { Accept: 'application/json' } });
  } catch {
    throw new ApiError(502, 'youtube_unavailable');
  }
  if (res.status === 403 || res.status === 429) {
    const body = await res.json().catch(() => null) as { error?: { errors?: Array<{ reason?: string }> } } | null;
    const reason = body?.error?.errors?.[0]?.reason ?? '';
    if (/quota|rateLimit/i.test(reason) || res.status === 429) throw new ApiError(429, 'youtube_quota_exceeded');
    throw new ApiError(502, 'youtube_auth_failed');
  }
  if (res.status === 400) throw new ApiError(502, 'youtube_auth_failed');
  if (!res.ok) throw new ApiError(502, 'youtube_unavailable');
  const body = await res.json().catch(() => null);
  return json(200, { items: parseSearch(body) });
}

// --------------------------------------------------------------------------- enlace directo

const DRIVE_HOSTS = new Set(['drive.google.com', 'docs.google.com', 'drive.usercontent.google.com']);
const DROPBOX_HOSTS = new Set(['www.dropbox.com', 'dropbox.com', 'dl.dropboxusercontent.com', 'dl.dropbox.com']);

/**
 * Enlace compartido de Drive o Dropbox -> URL de descarga directa. null si no es de esos hosts o
 * no se reconoce el archivo (las carpetas no sirven).
 */
export function directDownloadUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  if (DRIVE_HOSTS.has(host)) {
    const id = /\/file\/d\/([A-Za-z0-9_-]{10,})/.exec(u.pathname)?.[1] ?? u.searchParams.get('id');
    if (!id || !/^[A-Za-z0-9_-]{10,200}$/.test(id)) return null;
    return `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
  }
  if (DROPBOX_HOSTS.has(host)) {
    if (!/^\/(s|scl\/fi|scl\/fo)\//.test(u.pathname) && host !== 'dl.dropboxusercontent.com') return null;
    if (u.pathname.startsWith('/scl/fo/')) return null; // carpeta
    const out = new URL(u.toString());
    out.searchParams.delete('dl');
    out.searchParams.set('dl', '1');
    return out.toString();
  }
  return null;
}

function fileNameOf(disposition: string | null): string {
  if (!disposition) return '';
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  let name = '';
  if (star) {
    try {
      name = decodeURIComponent(star);
    } catch {
      name = '';
    }
  }
  if (!name) name = /filename="?([^";]+)"?/i.exec(disposition)?.[1] ?? '';
  return name.replace(/[^A-Za-z0-9 ._()-]/g, '_').slice(0, 120);
}

export async function linkAudio(req: Request, env: Env, url: URL, fetchFn: FetchLike): Promise<Response> {
  if (req.method !== 'GET') throw new ApiError(405, 'method_not_allowed');
  await authorize(req, env, 'me', false, fetchFn);
  const target = directDownloadUrl(url.searchParams.get('url') || '');
  if (!target) throw new ApiError(400, 'bad_link');
  let res: Response;
  try {
    res = await fetchFn(target, { redirect: 'follow' });
  } catch {
    throw new ApiError(502, 'link_unavailable');
  }
  if (res.status === 401 || res.status === 403 || res.status === 404) throw new ApiError(404, 'link_not_shared');
  if (!res.ok || !res.body) throw new ApiError(502, 'link_unavailable');
  const type = (res.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  // Drive devuelve una pagina HTML cuando el archivo no es publico o pide confirmacion.
  if (type.startsWith('text/') || type.includes('html') || type === 'application/json') {
    throw new ApiError(415, 'link_not_audio');
  }
  const length = Number(res.headers.get('Content-Length') || '0');
  if (length > LINK_AUDIO_MAX_BYTES) throw new ApiError(413, 'file_too_large');
  // Sin Content-Length confiable, se lee con tope para no pasar de 95 MB.
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength === 0) throw new ApiError(502, 'link_unavailable');
  if (bytes.byteLength > LINK_AUDIO_MAX_BYTES) throw new ApiError(413, 'file_too_large');
  const name = fileNameOf(res.headers.get('Content-Disposition'));
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': type.startsWith('audio/') ? type : 'application/octet-stream',
      'Content-Length': String(bytes.byteLength),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(name ? { 'X-Bandait-Filename': name } : {}),
    },
  });
}
