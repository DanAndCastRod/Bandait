// Coescritora de letras (STUDIO_V2.md 8). Supabase, R2 y URiT IA simulados: nada sale a la red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handle } from '../src/index.ts';
import { finishWrite, validateWrite } from '../src/writing.ts';
import type { WriteRequest } from '../src/writing.ts';
import type { Env, R2Body, R2Bucket, R2Conditional, R2Object, R2ObjectBody, R2PutOptions } from '../src/types.ts';

const FIXTURE = JSON.parse(readFileSync(new URL('../../bandait-protocol/fixtures/studio_write_v1.json', import.meta.url), 'utf8'));
const BAND = '11111111-2222-4333-8444-555555555555';
const b64url = (text: string) => Buffer.from(text).toString('base64url');
const jwt = (role: string) => `${b64url('{"alg":"none"}')}.${b64url(JSON.stringify({ sub: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', role }))}.x-${role}`;
const OWNER = jwt('owner');
const DIRECTOR = jwt('director');
const MUSICIAN = jwt('musician');
const ROLES: Record<string, string> = { [OWNER]: 'Owner', [DIRECTOR]: 'MusicDirector', [MUSICIAN]: 'Musician' };
/** Verso reconocible: si aparece en un objeto guardado, la letra se filtro. */
const SECRET_LINE = 'verso privado de prueba';

class FakeR2 {
  objects = new Map<string, { text: string; version: number; uploaded: Date }>();
  versions = 0;
  describe(key: string): R2Object {
    const o = this.objects.get(key)!;
    return { key, size: o.text.length, etag: `v${o.version}`, httpEtag: `"v${o.version}"`, uploaded: o.uploaded };
  }
  async head(key: string) { return this.objects.has(key) ? this.describe(key) : null; }
  async get(key: string): Promise<R2ObjectBody | null> {
    const o = this.objects.get(key);
    return o ? { ...this.describe(key), body: new Blob([o.text]).stream(), text: async () => o.text } : null;
  }
  async put(key: string, value: R2Body, options?: R2PutOptions) {
    const current = this.objects.get(key);
    const cond = options?.onlyIf;
    if (cond instanceof Headers) {
      if (cond.get('If-None-Match') === '*' && current) return null;
    } else if (cond) {
      const match = (cond as R2Conditional).etagMatches;
      if (match !== undefined && (!current || `v${current.version}` !== match)) return null;
    }
    this.objects.set(key, { text: String(value), version: ++this.versions, uploaded: new Date('2026-12-31T12:00:00.000Z') });
    return this.describe(key);
  }
  async delete(keys: string | string[]) { for (const k of [keys].flat()) this.objects.delete(k); }
  async list(options?: { prefix?: string }) {
    const p = options?.prefix ?? '';
    return { objects: [...this.objects.keys()].filter((k) => k.startsWith(p)).map((k) => this.describe(k)), truncated: false };
  }
}

const READ_REPLY = {
  reading: 'La estrofa mira y el coro se va.',
  ideas: [
    { type: 'continue', section: 0, line: 1, text: 'la puerta queda abierta', why: 'sigue la imagen' },
    { type: 'question', section: 0, line: -1, text: '¿Quién mira?', why: 'falta decidirlo' },
  ],
};

function setup(vars: Partial<Env> = {}) {
  const bucket = new FakeR2();
  const env = { STEMS: bucket as unknown as R2Bucket, SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon', ALLOWED_ORIGINS: '', URIT_AI_TOKEN: 't', ...vars } as Env;
  let ids = 0;
  const sent: Record<string, unknown>[] = [];
  const world = { reply: READ_REPLY as unknown, usd: null as number | null };
  const deps = { now: () => new Date('2026-12-31T15:00:00.000Z'), newId: (p: string) => `${p}_t${++ids}` };
  const fetchFn = async (url: string, init?: RequestInit): Promise<Response> => {
    if (url.startsWith('https://x.supabase.co/')) {
      const token = (new Headers(init?.headers).get('Authorization') || '').replace('Bearer ', '');
      return token in ROLES ? Response.json(ROLES[token]) : new Response('{}', { status: 401 });
    }
    assert.equal(url, 'https://ai.urit.services/v1/text');
    sent.push(JSON.parse(String(init?.body)));
    return Response.json({ id: 'ai_1', output: { json: world.reply }, finish_reason: 'stop', ...(world.usd === null ? {} : { usage: { estimated_usd: world.usd } }) });
  };
  const call = async (method: string, path: string, body?: unknown, token = OWNER) => {
    const res = await handle(new Request(`https://stems.test/v1/bands/${BAND}/${path}`, {
      method, headers: { Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body),
    }), env, fetchFn, deps);
    return { status: res.status, body: await res.json() as Record<string, any> };
  };
  return { bucket, sent, world, call, allow: () => call('PUT', 'writing', { lyrics_allowed: true }) };
}

const request = (patch: Record<string, unknown> = {}) => {
  const base = structuredClone(FIXTURE.request);
  base.song.sections[0].lines[0] = SECRET_LINE;
  return { ...base, ...patch };
};

test('permiso apagado por defecto: 403 y la letra no llega al proveedor ni queda guardada', async () => {
  const t = setup();
  assert.deepEqual((await t.call('GET', 'writing', undefined, MUSICIAN)).body, { lyrics_allowed: false, updated_at: null, updated_by: null });
  for (const path of ['writing/jobs', 'writing/jobs?estimate=1']) {
    const res = await t.call('POST', path, request());
    assert.equal(res.status, 403);
    assert.equal(res.body.error, 'lyrics_not_allowed');
  }
  assert.equal(t.sent.length, 0);
  assert.equal(t.bucket.objects.size, 0);
});

test('solo Owner cambia el permiso, y apagarlo corta de inmediato', async () => {
  const t = setup();
  for (const token of [DIRECTOR, MUSICIAN]) {
    const res = await t.call('PUT', 'writing', { lyrics_allowed: true }, token);
    assert.equal(res.status, 403);
    assert.equal(res.body.error, 'not_the_owner');
  }
  assert.equal((await t.call('PUT', 'writing', { lyrics_allowed: 'si' })).status, 400);
  assert.equal((await t.allow()).body.lyrics_allowed, true);
  assert.equal((await t.call('POST', 'writing/jobs', request(), DIRECTOR)).status, 200);
  assert.equal((await t.call('POST', 'writing/jobs', request(), MUSICIAN)).body.error, 'not_an_editor');
  await t.call('PUT', 'writing', { lyrics_allowed: false });
  assert.equal((await t.call('POST', 'writing/jobs', request())).body.error, 'lyrics_not_allowed');
  assert.equal(t.sent.length, 1);
});

test('un permiso ilegible cuenta como apagado', async () => {
  const t = setup();
  await t.bucket.put(`bands/${BAND}/studio/_writing/permission.json`, '{roto');
  assert.equal((await t.call('POST', 'writing/jobs', request())).body.error, 'lyrics_not_allowed');
});

test('write no entra por la ruta de una sesion del Estudio, ni otro trabajo por la de escritura', async () => {
  const t = setup();
  await t.allow();
  assert.equal((await t.call('POST', 'studio/ses_1/jobs', request())).body.error, 'bad_job');
  assert.equal((await t.call('POST', 'studio/_writing/jobs', request())).body.error, 'bad_session_id');
  assert.equal((await t.call('POST', 'writing/jobs', { kind: 'analyze', asset_id: 'ast_1', duration_s: 5 })).body.error, 'bad_job');
  assert.equal(t.sent.length, 0);
});

test('read: responde en el mismo POST y la letra no queda en registros, gasto ni eventos', async () => {
  const t = setup();
  t.world.usd = 0.004;
  await t.allow();
  const { status, body } = await t.call('POST', 'writing/jobs', request());
  assert.equal(status, 200);
  assert.equal(body.status, 'SUCCEEDED');
  assert.equal(body.reading, READ_REPLY.reading);
  assert.deepEqual(body.ideas[1], { type: 'question', section: 0, line: null, text: '¿Quién mira?', why: 'falta decidirlo' });
  assert.equal(body.cost_usd, 0.004);
  assert.equal(t.sent[0].task, 'studio_write');
  assert.ok(JSON.stringify(t.sent[0]).includes(SECRET_LINE));
  await new Promise((r) => setTimeout(r, 5));
  const keys = [...t.bucket.objects.keys()];
  assert.ok(keys.some((k) => k.startsWith('studio/_events/')), 'deja evento');
  for (const [key, o] of t.bucket.objects) assert.ok(!o.text.includes(SECRET_LINE), `letra en ${key}`);
});

test('tope propio de write: 429 sin llamar al proveedor aunque la banda tenga presupuesto', async () => {
  const t = setup({ STUDIO_MONTHLY_BUDGET_USD: '20', STUDIO_WRITE_MONTHLY_BUDGET_USD: '0.05' });
  await t.allow();
  assert.equal((await t.call('POST', 'writing/jobs', request())).status, 200);
  assert.equal((await t.call('POST', 'writing/jobs', request())).status, 200);
  assert.equal((await t.call('POST', 'writing/jobs?estimate=1', request())).body.allowed, false);
  const res = await t.call('POST', 'writing/jobs', request());
  assert.equal(res.status, 429);
  assert.equal(res.body.error, 'quota_exceeded');
  assert.equal(t.sent.length, 2);
});

test('los trabajos de escritura se purgan a las 24 horas', async () => {
  const t = setup();
  await t.allow();
  const old = `bands/${BAND}/studio/_writing/jobs/job_viejo.json`;
  await t.bucket.put(old, '{}');
  t.bucket.objects.get(old)!.uploaded = new Date('2026-12-30T10:00:00.000Z');
  await t.call('POST', 'writing/jobs', request());
  assert.ok(!t.bucket.objects.has(old));
  assert.ok(t.bucket.objects.has(`bands/${BAND}/studio/_writing/jobs/job_t1.json`));
});

test('validacion: el fixture pasa y cada mutacion es bad_job', () => {
  assert.deepEqual(validateWrite(FIXTURE.request), FIXTURE.request);
  const broken: Record<string, unknown>[] = [
    request({ mode: 'poema' }), request({ extra: 1 }), request({ mode: 'rewrite', target: null }),
    request({ target: { section: 99, line: 0 } }), request({ syllables: 0 }), request({ rejected: ['x'.repeat(241)] }),
    request({ song: { ...FIXTURE.request.song, sections: [] } }), request({ song: { ...FIXTURE.request.song, purpose: 'vender' } }),
  ];
  for (const b of broken) assert.throws(() => validateWrite(b), /bad_job/);
});

test('resultado: descarta indices inexistentes, repetidos, lo descartado y el mismo verso', () => {
  const req = validateWrite(request({ rejected: ['Ya no, gracias'] })) as WriteRequest;
  const out = finishWrite({ reading: ' x ', ideas: [
    { type: 'change', section: 0, line: 0, text: SECRET_LINE.toUpperCase(), why: '' },
    { type: 'change', section: 0, line: 50, text: 'fuera', why: '' },
    { type: 'continue', section: 40, line: 0, text: 'fuera', why: '' },
    { type: 'continue', section: 0, line: 0, text: '¡Ya no gracias!', why: '' },
    { type: 'continue', section: 0, line: 0, text: 'sirve', why: '' },
    { type: 'question', section: 0, line: -1, text: 'Sirve', why: '' },
  ] }, req)!;
  assert.deepEqual(out.ideas.map((i) => i.text), ['sirve']);
  const options = validateWrite(request({ mode: 'rewrite', target: { section: 0, line: 0 } })) as WriteRequest;
  assert.equal(finishWrite({ options: [{ text: SECRET_LINE, why: '' }] }, options), null);
  assert.equal(finishWrite(null, options), null);
});

test('una respuesta sin nada util queda FAILED con un texto para el musico', async () => {
  const t = setup();
  await t.allow();
  t.world.reply = { reading: '', ideas: [] };
  const { body } = await t.call('POST', 'writing/jobs', request());
  assert.equal(body.status, 'FAILED');
  assert.match(body.error, /no devolvió ideas/);
});
