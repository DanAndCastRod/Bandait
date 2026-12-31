import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/index.ts';
import { decodeEntities, directDownloadUrl, LINK_AUDIO_MAX_BYTES } from '../src/youtube.ts';
import type { Env, R2Bucket } from '../src/types.ts';

const USER = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const SESSION = 'ses-valida-xxxxxxxxxxxxxxxx';
const ORIGIN = 'https://bandait.releven.cc';

type Upstream = (url: string) => Response | Promise<Response>;

function setup(upstream: Upstream, envExtra: Partial<Env> = {}) {
  const env: Env = {
    STEMS: {} as R2Bucket, SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon', ALLOWED_ORIGINS: ORIGIN,
    ...envExtra,
  };
  const calls: string[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    calls.push(url);
    if (url.endsWith('/auth/v1/user')) {
      const auth = new Headers(init?.headers).get('Authorization') || '';
      return auth === `Bearer ${SESSION}` ? Response.json({ id: USER }) : new Response('{}', { status: 401 });
    }
    return upstream(url);
  };
  const call = (path: string, withSession = true) => {
    const headers = new Headers({ Origin: ORIGIN });
    if (withSession) headers.set('Authorization', `Bearer ${SESSION}`);
    return handle(new Request(`https://stems.test${path}`, { headers }), env, fetchFn);
  };
  return { call, calls };
}

const SEARCH_BODY = {
  items: [
    { id: { videoId: 'dQw4w9WgXcQ' }, snippet: { title: 'Rock &amp; Roll &#39;live&#39;', channelTitle: 'Canal', thumbnails: { medium: { url: 'https://i.ytimg.com/a.jpg' } } } },
    { id: { videoId: 'malo' }, snippet: { title: 'descartado' } },
  ],
};

test('youtube search: sin clave responde 503 youtube_not_configured y no llama a Google', async () => {
  const { call, calls } = setup(() => Response.json(SEARCH_BODY));
  const res = await call('/v1/youtube/search?q=hotel%20california');
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, 'youtube_not_configured');
  assert.ok(!calls.some((u) => u.includes('googleapis')));
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
});

test('youtube search: exige sesion', async () => {
  const { call } = setup(() => Response.json(SEARCH_BODY), { YOUTUBE_API_KEY: 'k' });
  assert.equal((await call('/v1/youtube/search?q=x', false)).status, 401);
});

test('youtube search: devuelve videos insertables con titulos decodificados', async () => {
  const { call, calls } = setup(() => Response.json(SEARCH_BODY), { YOUTUBE_API_KEY: 'k' });
  const res = await call('/v1/youtube/search?q=hotel%20california');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.items, [{ video_id: 'dQw4w9WgXcQ', title: "Rock & Roll 'live'", channel: 'Canal', thumbnail: 'https://i.ytimg.com/a.jpg' }]);
  const google = new URL(calls.find((u) => u.includes('googleapis'))!);
  assert.equal(google.searchParams.get('type'), 'video');
  assert.equal(google.searchParams.get('videoEmbeddable'), 'true');
  assert.equal(google.searchParams.get('q'), 'hotel california');
});

test('youtube search: cupo agotado -> 429, consulta vacia o larga -> 400', async () => {
  const quota = () => Response.json({ error: { errors: [{ reason: 'quotaExceeded' }] } }, { status: 403 });
  const { call } = setup(quota, { YOUTUBE_API_KEY: 'k' });
  const res = await call('/v1/youtube/search?q=x');
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error, 'youtube_quota_exceeded');
  assert.equal((await call('/v1/youtube/search?q=%20')).status, 400);
  assert.equal((await call(`/v1/youtube/search?q=${'a'.repeat(121)}`)).status, 400);
});

test('directDownloadUrl: Drive y Dropbox a descarga directa; otros hosts no', () => {
  assert.equal(
    directDownloadUrl('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing'),
    'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOp&export=download&confirm=t',
  );
  assert.equal(
    directDownloadUrl('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp'),
    'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOp&export=download&confirm=t',
  );
  assert.equal(directDownloadUrl('https://www.dropbox.com/scl/fi/abc/tema.mp3?rlkey=z&dl=0'), 'https://www.dropbox.com/scl/fi/abc/tema.mp3?rlkey=z&dl=1');
  assert.equal(directDownloadUrl('https://www.dropbox.com/scl/fo/abc/carpeta?rlkey=z'), null);
  assert.equal(directDownloadUrl('http://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view'), null);
  assert.equal(directDownloadUrl('https://evil.example/file/d/1AbCdEfGhIjKlMnOp'), null);
  assert.equal(directDownloadUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(directDownloadUrl('no es url'), null);
});

test('link-audio: baja el audio y expone el nombre del archivo', async () => {
  const audio = new Uint8Array([1, 2, 3, 4]);
  const { call, calls } = setup(() => new Response(audio, {
    headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': '4', 'Content-Disposition': 'attachment; filename="Tema cover.mp3"' },
  }));
  const res = await call(`/v1/link-audio?url=${encodeURIComponent('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view')}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Content-Type'), 'audio/mpeg');
  assert.equal(res.headers.get('X-Bandait-Filename'), 'Tema cover.mp3');
  assert.match(res.headers.get('Access-Control-Expose-Headers') || '', /X-Bandait-Filename/);
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), audio);
  assert.ok(calls.includes('https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOp&export=download&confirm=t'));
});

test('link-audio: pagina HTML (no publico) -> 415, host ajeno -> 400, grande -> 413, sin sesion -> 401', async () => {
  const html = setup(() => new Response('<html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
  const link = encodeURIComponent('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view');
  const r1 = await html.call(`/v1/link-audio?url=${link}`);
  assert.equal(r1.status, 415);
  assert.equal((await r1.json()).error, 'link_not_audio');
  assert.equal((await html.call(`/v1/link-audio?url=${encodeURIComponent('https://evil.example/a.mp3')}`)).status, 400);
  assert.equal((await html.call(`/v1/link-audio?url=${link}`, false)).status, 401);
  const big = setup(() => new Response(new Uint8Array(1), { headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': String(LINK_AUDIO_MAX_BYTES + 1) } }));
  assert.equal((await big.call(`/v1/link-audio?url=${link}`)).status, 413);
});

test('decodeEntities', () => {
  assert.equal(decodeEntities('A &amp; B &quot;c&quot; &#x41;'), 'A & B "c" A');
});
