// MCP de operador (src/mcp.ts) y registro de eventos (src/events.ts), con R2, Supabase y URiT IA
// simulados. La primera parte usa el cliente oficial del SDK de MCP (devDependency) contra handle(),
// sin red: si el protocolo se desvia, el SDK falla. Ninguna prueba sale a la red ni toca datos reales.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { handle, scheduled } from '../src/index.ts';
import { EVENTS_PREFIX, purgeEvents, sanitizeDetail } from '../src/events.ts';
import type { Env, R2Body, R2Bucket, R2Conditional, R2GetOptions, R2Object, R2ObjectBody, R2PutOptions } from '../src/types.ts';

const BAND = '11111111-2222-4333-8444-555555555555';
const OTHER_BAND = '99999999-2222-4333-8444-555555555555';
const USER = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const MCP_TOKEN = 'mcp-token-de-prueba-0123456789abcdef';
const URIT_TOKEN = 'urit-token-NO-DEBE-SALIR-123456';
/** Marcas que nunca deben aparecer en una respuesta del MCP. */
const PROMPT = 'PROMPT-MARCADO-7f3a letra secreta de la cancion';
const AUDIO_TEXT = 'ID3-AUDIO-MARCADO-XYZ';
const AUDIO_B64 = Buffer.from(AUDIO_TEXT).toString('base64');
const MCP_URL = 'https://stems.test/mcp';
const NOW = new Date('2026-11-20T03:10:00.000Z');

const b64url = (text: string) => Buffer.from(text).toString('base64url');
const OWNER = `${b64url('{"alg":"none"}')}.${b64url(JSON.stringify({ sub: USER, role: 'owner' }))}.firma-owner`;

class FakeR2 implements R2Bucket {
  objects = new Map<string, { bytes: Uint8Array; version: number; custom?: Record<string, string>; uploaded: Date }>();
  versions = 0;
  ops = 0;

  write(key: string, value: unknown, custom?: Record<string, string>) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    this.objects.set(key, { bytes: new TextEncoder().encode(text), version: ++this.versions, custom, uploaded: new Date(this.versions * 1000) });
  }

  describe(key: string, withCustom = true): R2Object {
    const o = this.objects.get(key)!;
    return {
      key, size: o.bytes.byteLength, etag: `v${o.version}`, httpEtag: `"v${o.version}"`, uploaded: o.uploaded,
      ...(withCustom && o.custom ? { customMetadata: o.custom } : {}),
    };
  }

  async head(key: string) {
    this.ops++;
    return this.objects.has(key) ? this.describe(key) : null;
  }

  async get(key: string, options?: R2GetOptions): Promise<R2ObjectBody | null> {
    this.ops++;
    if (!this.objects.has(key)) return null;
    let bytes = this.objects.get(key)!.bytes;
    if (options?.range) bytes = bytes.subarray(options.range.offset, options.range.offset + options.range.length);
    return { ...this.describe(key), body: new Blob([bytes]).stream(), text: async () => new TextDecoder().decode(bytes) };
  }

  async put(key: string, value: R2Body, options?: R2PutOptions) {
    this.ops++;
    const current = this.objects.get(key);
    const cond = options?.onlyIf;
    if (cond instanceof Headers) {
      if (cond.get('If-None-Match') === '*' && current) return null;
    } else if (cond) {
      const c = cond as R2Conditional;
      if (c.etagMatches !== undefined && (!current || `v${current.version}` !== c.etagMatches)) return null;
    }
    const bytes = value instanceof ReadableStream
      ? new Uint8Array(await new Response(value).arrayBuffer())
      : typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value as ArrayBuffer);
    this.objects.set(key, { bytes, version: ++this.versions, custom: options?.customMetadata, uploaded: new Date(this.versions * 1000) });
    return this.describe(key);
  }

  async delete(keys: string | string[]) {
    this.ops++;
    for (const k of Array.isArray(keys) ? keys : [keys]) this.objects.delete(k);
  }

  /** Como R2: customMetadata solo con `include`; `limit` corta y deja `truncated`. */
  async list(options?: { prefix?: string; delimiter?: string; limit?: number; cursor?: string; include?: string[] }) {
    this.ops++;
    const prefix = options?.prefix || '';
    const withCustom = options?.include?.includes('customMetadata') ?? false;
    let keys = [...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort();
    if (options?.cursor) keys = keys.filter((k) => k > options.cursor!);
    if (!options?.delimiter) {
      const limit = options?.limit ?? 1000;
      const page = keys.slice(0, limit);
      const truncated = keys.length > limit;
      return { objects: page.map((k) => this.describe(k, withCustom)), truncated, cursor: truncated ? page.at(-1) : undefined };
    }
    const folders = new Set<string>();
    const direct: string[] = [];
    for (const k of keys) {
      const cut = k.indexOf(options.delimiter, prefix.length);
      if (cut < 0) direct.push(k);
      else folders.add(k.slice(0, cut + 1));
    }
    return { objects: direct.map((k) => this.describe(k, withCustom)), truncated: false, delimitedPrefixes: [...folders] };
  }

  json(key: string) {
    return JSON.parse(new TextDecoder().decode(this.objects.get(key)!.bytes));
  }

  eventKeys() {
    return [...this.objects.keys()].filter((k) => k.startsWith(EVENTS_PREFIX)).sort();
  }
}

function setup(vars: Partial<Env> = {}) {
  const bucket = new FakeR2();
  const env: Env = {
    STEMS: bucket, SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon', ALLOWED_ORIGINS: 'https://bandait.releven.cc',
    URIT_AI_TOKEN: URIT_TOKEN, MCP_TOKENS: MCP_TOKEN, STUDIO_MONTHLY_BUDGET_USD: '20', STUDIO_GLOBAL_MONTHLY_BUDGET_USD: '30', ...vars,
  };
  const clock = { now: NOW };
  let ids = 0;
  const waited: Promise<unknown>[] = [];
  const deps = { now: () => clock.now, newId: (prefix: string) => `${prefix}_t${++ids}`, waitUntil: (p: Promise<unknown>) => { waited.push(p); } };
  const broadcasts: Array<{ url: string; body: unknown; auth: string | null }> = [];
  const world = {
    music: (): Response => Response.json({}),
    text: (_body: unknown): Response => Response.json({}),
    separateLaunch: (_body: unknown): Response => Response.json({ id: 'sep_1', status: 'queued' }, { status: 202 }),
    separatePoll: (): Response => Response.json({ id: 'sep_1', status: 'processing' }),
    accompanyLaunch: (_body: unknown): Response => Response.json({ id: 'acc_1', status: 'queued' }, { status: 202 }),
    accompanyPoll: (): Response => Response.json({ id: 'acc_1', status: 'processing' }),
    uritConsumer: (): Response => Response.json({ consumer: 'bandait', enabled: true, token: 'must-be-stripped' }),
    elevenlabsSub: (): Response => Response.json({ tier: 'creator', status: 'active', character_count: 100, character_limit: 131000 }),
    elevenlabsPlan: (_body: unknown): Response => Response.json({
      positive_global_styles: ['alt rock', '120 BPM'],
      negative_global_styles: ['vocals'],
      sections: [
        { section_name: 'Verso', positive_local_styles: ['pocket groove'], negative_local_styles: ['vocals'], duration_ms: 8000, lines: [] },
        { section_name: 'Coro', positive_local_styles: ['wide climax'], negative_local_styles: ['vocals'], duration_ms: 8000, lines: [] },
      ],
    }),
    elevenlabsMusic: (_body: unknown): Response => new Response(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]), { status: 200, headers: { 'Content-Type': 'audio/mpeg', 'request-id': 'el_mus_1' } }),
    elevenlabsSfx: (_body: unknown): Response => new Response(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]), { status: 200, headers: { 'Content-Type': 'audio/mpeg', 'request-id': 'el_sfx_1' } }),
    elevenlabsIsolate: (_init?: RequestInit): Response => new Response(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]), { status: 200, headers: { 'Content-Type': 'audio/mpeg', 'request-id': 'el_iso_1' } }),
    elevenlabsTts: (_body: unknown): Response => new Response(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]), { status: 200, headers: { 'Content-Type': 'audio/mpeg', 'request-id': 'el_tts_1', 'x-character-cost': '18' } }),
    outputs: new Map<string, () => Response>(),
    realtimeStatus: 202,
  };
  const fetchFn = async (url: string, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers);
    if (world.outputs.has(url)) return world.outputs.get(url)!();
    if (url.endsWith('/realtime/v1/api/broadcast')) {
      broadcasts.push({ url, body: JSON.parse(String(init?.body || '{}')), auth: headers.get('Authorization') });
      return new Response('{}', { status: world.realtimeStatus });
    }
    if (url.startsWith('https://x.supabase.co/')) {
      if (headers.get('Authorization') !== `Bearer ${OWNER}`) return new Response('{}', { status: 401 });
      if (url.endsWith('/auth/v1/user')) return Response.json({ id: USER });
      return Response.json('Owner');
    }
    if (url === 'https://ai.urit.services/health') return Response.json({ service: 'urit-ai', version: '0.6.1' });
    if (url === 'https://ai.urit.services/v1/consumer') return world.uritConsumer();
    if (url === 'https://ai.urit.services/v1/music') return world.music();
    if (url === 'https://ai.urit.services/v1/text') return world.text(JSON.parse(String(init?.body || '{}')));
    if (url === 'https://ai.urit.services/v1/audio/separate' && init?.method === 'POST') {
      return world.separateLaunch(JSON.parse(String(init?.body || '{}')));
    }
    if (url.startsWith('https://ai.urit.services/v1/audio/separate/')) return world.separatePoll();
    if (url === 'https://ai.urit.services/v1/audio/accompany' && init?.method === 'POST') {
      return world.accompanyLaunch(JSON.parse(String(init?.body || '{}')));
    }
    if (url.startsWith('https://ai.urit.services/v1/audio/accompany/')) return world.accompanyPoll();
    if (url === 'https://api.elevenlabs.io/v1/user/subscription') return world.elevenlabsSub();
    if (url === 'https://api.elevenlabs.io/v1/music/plan') return world.elevenlabsPlan(JSON.parse(String(init?.body || '{}')));
    if (url.startsWith('https://api.elevenlabs.io/v1/music')) return world.elevenlabsMusic(JSON.parse(String(init?.body || '{}')));
    if (url.startsWith('https://api.elevenlabs.io/v1/sound-generation')) return world.elevenlabsSfx(JSON.parse(String(init?.body || '{}')));
    if (url.startsWith('https://api.elevenlabs.io/v1/audio-isolation')) return world.elevenlabsIsolate(init);
    if (url.startsWith('https://api.elevenlabs.io/v1/text-to-speech/')) return world.elevenlabsTts(JSON.parse(String(init?.body || '{}')));
    throw new Error(`llamada inesperada: ${url}`);
  };
  const studio = (method: string, path: string, body?: unknown) => {
    const headers = new Headers({ Authorization: `Bearer ${OWNER}` });
    let payload: string | undefined;
    if (body !== undefined) {
      payload = JSON.stringify(body);
      headers.set('Content-Type', 'application/json');
      headers.set('Content-Length', String(new TextEncoder().encode(payload).byteLength));
    }
    return handle(new Request(`https://stems.test/v1/bands/${BAND}/studio${path}`, { method, headers, body: payload }), env, fetchFn, deps);
  };
  /** Todo lo que respondio el MCP, para buscar marcas que no deben salir. */
  const seen: string[] = [];
  const mcpFetch = async (url: string | URL | Request, init?: RequestInit) => {
    const res = await handle(new Request(url, init), env, fetchFn, deps);
    seen.push(await res.clone().text());
    return res;
  };
  const connect = async (token = MCP_TOKEN) => {
    const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
      fetch: mcpFetch,
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    const client = new Client({ name: 'prueba-bandait', version: '0.0.0' });
    await client.connect(transport);
    return client;
  };
  /** Mensaje JSON-RPC crudo, para los casos que el SDK no deja provocar. */
  const raw = async (body: unknown, headers: Record<string, string> = {}, method = 'POST') => {
    const init: RequestInit = {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${MCP_TOKEN}`, ...headers },
    };
    if (method === 'POST') init.body = typeof body === 'string' ? body : JSON.stringify(body);
    const res = await mcpFetch(MCP_URL, init);
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  };
  const flush = () => Promise.all(waited);
  return { bucket, env, deps, clock, world, studio, connect, raw, seen, flush, waited, broadcasts };
}

const GENERATE = { kind: 'generate', provider: 'lyria', prompt: PROMPT, duration_s: 30, bpm: 120, key: null, instrumental: true };

function musicOk(): Response {
  return Response.json({
    id: 'ai_ok_001', model: 'lyria-3-clip-preview', output: { audio: { mime_type: 'audio/mpeg', data: AUDIO_B64, bytes: AUDIO_TEXT.length }, text: PROMPT },
    usage: { songs: 1, estimated_usd: '0.040000' }, finish_reason: 'stop',
  }, { headers: { 'X-Request-Id': 'ai_ok_001' } });
}

/** Siembra una banda con una sesion, stems y gasto; y corre tres trabajos reales (exito, FAILED, rechazo). */
async function seeded() {
  const s = setup();
  const { bucket, studio, world, flush } = s;
  const prefix = `bands/${BAND}/`;
  bucket.write(`${prefix}studio/ses_a/session.json`, {
    version: 2, id: 'ses_a', title: 'Maqueta de prueba', song_id: null, bpm: 120, beats_per_bar: 4, key: null, sample_rate: 48000,
    latency_offset_ms: 0, updated_at: '2026-11-19T10:00:00.000Z', updated_by: USER,
    assets: [{ id: 'ast_x', file: 'ast_x.mp3', kind: 'generated', label: PROMPT.slice(0, 60), channels: 2, sample_rate: 48000, duration_s: 30, size: AUDIO_TEXT.length, source: { provider: 'lyria', job_id: 'job_old', prompt: PROMPT } }],
    tracks: [
      { id: 'trk_1', kind: 'audio', name: PROMPT.slice(0, 40), role: 'keys', volume_db: 0, pan: 0, mute: false, solo: false, reverb_send_db: -60, fx: [], clips: [{ id: 'clp_1', asset_id: 'ast_x', start_s: 0, offset_s: 0, length_s: 30, gain_db: 0, fade_in_s: 0, fade_out_s: 0, take_group: null, active: true }] },
      { id: 'trk_2', kind: 'instrument', name: 'Bajo', role: 'bass', volume_db: 0, pan: 0, mute: false, solo: false, reverb_send_db: -60, fx: [], instrument: { type: 'synth', preset: 'bajo_sub', params: {} }, midi_clips: [{ id: 'mid_1', start_beat: 0, length_beats: 4, loop: false, loop_beats: 4, notes: [{ pitch: 40, start: 0, length: 1, velocity: 100 }, { pitch: 43, start: 1, length: 1, velocity: 90 }] }] },
    ],
    markers: [], master: { volume_db: 0, fx: [], reverb: { decay_s: 1.8, return_db: 0 } },
  });
  bucket.write(`${prefix}studio/ses_a/assets/ast_x.mp3`, AUDIO_TEXT);
  bucket.write(`${prefix}studio/ses_a/assets/ast_huerfano.mp3`, AUDIO_TEXT);
  bucket.write(`${prefix}studio/ses_b/session.json`, { version: 1, id: 'ses_b', title: 'Otra', updated_at: '2026-11-18T10:00:00.000Z', assets: [], tracks: [] });
  bucket.write(`${prefix}songs/song_1/manifest.json`, { version: 1, song_id: 'song_1', offset_ms: 0, stems: [] });
  bucket.write(`${prefix}songs/song_1/files/Voz.wav`, AUDIO_TEXT);
  bucket.write(`${prefix}songs/song_1/files/Bajo.wav`, `${AUDIO_TEXT}-bajo`);
  bucket.write(`${prefix}songs/song_2/analysis.json`, { job_id: 'm1', created_at: '2026-11-01T00:00:00Z' });
  // Gasto de otra banda en el contador global (el de esta banda lo escriben los trabajos de abajo).
  bucket.write('studio/_usage/2026-11.json', {
    month: '2026-11', total_usd: 1.5,
    entries: [{ at: '2026-11-02T00:00:00Z', job_id: 'job_z', kind: 'separate', provider: 'musicai', seconds: 180, cost_usd: 1.5, user: USER, scope: `bands/${OTHER_BAND}/studio/` }],
  });

  world.music = musicOk;
  assert.equal((await studio('POST', '/ses_a/jobs?job_id=job_ok', GENERATE)).status, 202);
  world.music = () => Response.json({ error: 'provider_error', detail: 'NO_AUDIO' }, { status: 502, headers: { 'X-Request-Id': 'ai_noaudio_002' } });
  assert.equal((await studio('POST', '/ses_a/jobs?job_id=job_fail', GENERATE)).status, 202);
  // Rechazo con un detalle que trae cosas con forma de clave: el evento debe guardarlo limpio.
  world.music = () => Response.json({ error: 'provider_error', detail: 'Bearer abcDEF1234567890ghijKLMN key=AIzaSyFAKEFAKE1234567890 boom' }, { status: 500 });
  const rejected = await studio('POST', '/ses_a/jobs?job_id=job_rej', GENERATE);
  assert.deepEqual([rejected.status, (await rejected.json()).error], [502, 'provider_failed']);
  await flush();
  return s;
}

function noLeaks(texts: string[]) {
  const all = texts.join('\n');
  for (const mark of [MCP_TOKEN, URIT_TOKEN, 'PROMPT-MARCADO', 'letra secreta', AUDIO_TEXT, AUDIO_B64, 'AIzaSyFAKE', 'abcDEF1234567890']) {
    assert.ok(!all.includes(mark), `una respuesta del MCP contiene "${mark.slice(0, 20)}"`);
  }
}

// --------------------------------------------------------------------------- acceso

test('acceso: sin MCP_TOKENS /mcp es 404; token malo o ausente, 401; sha256: tambien vale', async () => {
  const off = setup({ MCP_TOKENS: '' });
  for (const method of ['POST', 'GET', 'OPTIONS']) {
    const res = await handle(new Request(MCP_URL, { method, headers: { Authorization: `Bearer ${MCP_TOKEN}` } }), off.env);
    assert.equal(res.status, 404, method);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), null, 'sin CORS');
  }
  const { raw, env } = setup();
  const init = { jsonrpc: '2.0', id: 1, method: 'ping' };
  assert.equal((await raw(init, { Authorization: 'Bearer otro-token-que-no-es-0000' })).status, 401);
  assert.equal((await raw(init, { Authorization: '' })).status, 401);
  assert.equal((await raw(init, { Authorization: `Bearer ${MCP_TOKEN}x` })).status, 401);
  const bad = await raw(init, { Authorization: 'Bearer corto' });
  assert.equal(bad.status, 401);
  assert.equal(bad.headers.get('WWW-Authenticate'), 'Bearer');
  assert.deepEqual((await raw(init)).body, { jsonrpc: '2.0', id: 1, result: {} });
  // Varios tokens, uno guardado solo como SHA-256.
  const digest = createHash('sha256').update('segundo-token-solo-hash-9999').digest('hex');
  env.MCP_TOKENS = ` otro-token-cualquiera-1234 , sha256:${digest} `;
  assert.equal((await raw(init, { Authorization: 'Bearer segundo-token-solo-hash-9999' })).status, 200);
  assert.equal((await raw(init)).status, 401, 'el token anterior ya no esta en la lista');
  // CORS: una peticion con Origin del Hub no recibe cabeceras CORS en /mcp.
  env.MCP_TOKENS = MCP_TOKEN;
  const fromHub = await raw(init, { Origin: 'https://bandait.releven.cc' });
  assert.equal(fromHub.status, 403, 'un Origin ajeno se rechaza');
  assert.equal(fromHub.headers.get('Access-Control-Allow-Origin'), null);
});

test('protocolo crudo: metodo, Origin, Content-Type, version, notificaciones y errores', async () => {
  const { raw } = setup();
  assert.equal((await raw(null, {}, 'GET')).status, 405);
  assert.equal((await raw({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Origin: 'https://stems.test' })).status, 200, 'el Origin propio vale');
  assert.equal((await raw({ jsonrpc: '2.0', id: 1, method: 'ping' }, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await raw({ jsonrpc: '2.0', id: 1, method: 'ping' }, { 'MCP-Protocol-Version': '1999-01-01' })).status, 400);
  assert.equal((await raw('{no es json')).status, 400);
  assert.equal((await raw('x'.repeat(70 * 1024))).status, 400, 'cuerpo de mas de 64 KB');
  assert.equal((await raw({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  assert.equal((await raw({ jsonrpc: '2.0', id: 2, method: 'resources/list' })).body.error.code, -32601);
  assert.equal((await raw({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'bandait_borrar_todo' } })).body.error.code, -32602);
  const invalid = await raw({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'bandait_sesiones', arguments: { band: BAND, extra: 1 } } });
  assert.equal(invalid.body.result.isError, true);
  assert.match(invalid.body.result.content[0].text, /argumento desconocido/);
  const badBand = await raw({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'bandait_sesiones', arguments: { band: 'me' } } });
  assert.equal(badBand.body.result.isError, true);
  assert.match(badBand.body.result.content[0].text, /invalid_arguments/);
  const range = await raw({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'bandait_eventos', arguments: { limite: 500 } } });
  assert.equal(range.body.result.isError, true);
});

// --------------------------------------------------------------------------- cliente oficial

test('cliente oficial: initialize, tools/list con anotaciones de solo lectura', async () => {
  const { connect } = setup();
  const client = await connect();
  assert.equal(client.getServerVersion()?.name, 'bandait');
  assert.equal(client.getServerVersion()?.version, '1.12.0');
  assert.match(client.getInstructions() || '', /solo lectura/);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name), [
    'bandait_salud', 'bandait_eventos', 'bandait_trabajo_ver', 'bandait_gasto', 'bandait_sesiones',
    'bandait_sesion_resumen', 'bandait_huerfanos', 'bandait_stems', 'bandait_contrato',
  ]);
  for (const t of tools) {
    assert.equal(t.inputSchema.type, 'object', t.name);
    assert.equal(t.annotations?.readOnlyHint, true, t.name);
    assert.equal(t.annotations?.destructiveHint, false, t.name);
    assert.ok(t.description && t.description.length > 20, t.name);
  }
  await client.close();
});

test('eventos: un exito y un fallo dejan su JSON en studio/_events/AAAA-MM-DD/ sin contenido; el rechazo, limpio', async () => {
  const { bucket } = await seeded();
  const keys = bucket.eventKeys();
  assert.equal(keys.length, 3);
  for (const k of keys) assert.match(k, /^studio\/_events\/2026-11-20\/031000000-[0-9a-f]{8}\.json$/);
  const events = keys.map((k) => bucket.json(k));
  const byJob = Object.fromEntries(events.map((e) => [e.job, e]));
  assert.deepEqual(byJob.job_ok, {
    at: '2026-11-20T03:10:00.000Z', band: `bands/${BAND}`, session: 'ses_a', job: 'job_ok', kind: 'generate', provider: 'lyria',
    status: 'SUCCEEDED', http: 200, provider_code: null, provider_detail: null, urit_request_id: 'ai_ok_001',
    model: 'lyria-3-clip-preview', duration_ms: 0, cost_usd: 0.04,
  });
  assert.deepEqual(
    [byJob.job_fail.status, byJob.job_fail.http, byJob.job_fail.provider_code, byJob.job_fail.provider_detail, byJob.job_fail.urit_request_id, byJob.job_fail.cost_usd],
    ['FAILED', 502, 'provider_error', 'NO_AUDIO', 'ai_noaudio_002', 0],
  );
  const rej = byJob.job_rej;
  assert.deepEqual([rej.status, rej.http, rej.provider_code, rej.cost_usd], ['REJECTED', 500, 'provider_error', null]);
  assert.ok(!/abcDEF|AIza|1234567890/.test(rej.provider_detail), rej.provider_detail);
  assert.match(rej.provider_detail, /Bearer \[oculto\]/);
  assert.ok(rej.provider_detail.length <= 80);
  // customMetadata para filtrar al listar.
  assert.deepEqual(bucket.objects.get(keys[0])!.custom!.band, `bands/${BAND}`);
  // Nada del pedido ni del audio en los eventos.
  const all = keys.map((k) => new TextDecoder().decode(bucket.objects.get(k)!.bytes)).join('\n');
  for (const mark of ['PROMPT-MARCADO', AUDIO_B64, URIT_TOKEN]) assert.ok(!all.includes(mark), mark);
  // El registro del trabajo guarda el id de URiT; la respuesta del GET (contrato) no cambia.
  assert.equal(bucket.json(`bands/${BAND}/studio/ses_a/jobs/job_ok.json`).urit_request_id, 'ai_ok_001');
  assert.equal(bucket.json(`bands/${BAND}/studio/ses_a/jobs/job_fail.json`).urit_request_id, 'ai_noaudio_002');
});

test('un fallo al escribir el evento no rompe ni retrasa el trabajo', async () => {
  const s = setup();
  const put = s.bucket.put.bind(s.bucket);
  s.bucket.put = async (key, value, options) => {
    if (key.startsWith(EVENTS_PREFIX)) throw new Error('R2 caido');
    return put(key, value, options);
  };
  s.world.music = musicOk;
  assert.equal((await s.studio('POST', '/ses_a/jobs?job_id=job_x', GENERATE)).status, 202);
  await s.flush();
  const done = await (await s.studio('GET', '/ses_a/jobs/job_x')).json();
  assert.equal(done.status, 'SUCCEEDED');
  assert.equal(s.bucket.eventKeys().length, 0);
});

test('herramientas con R2 simulado; ninguna respuesta trae tokens, prompts ni audio', async () => {
  const { connect, seen, bucket } = await seeded();
  const client = await connect();
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name, arguments: args });
    assert.ok(!res.isError, `${name}: ${JSON.stringify(res.content)}`);
    return res.structuredContent as Record<string, any>;
  };

  const salud = await call('bandait_salud');
  assert.equal(salud.version, '1.12.0');
  assert.equal(salud.proveedores.urit_ai.configurado, true);
  assert.equal(salud.proveedores.musicai.configurado, false);
  assert.deepEqual(salud.topes_usd, { por_banda_mensual: 20, global_mensual: 30 });
  assert.equal(salud.lyria.modelo_clip, 'lyria-3-clip-preview');

  const eventos = await call('bandait_eventos', {});
  assert.equal(eventos.cantidad, 3);
  assert.deepEqual(new Set(eventos.events.map((e: any) => e.status)), new Set(['SUCCEEDED', 'FAILED', 'REJECTED']));
  const fallos = await call('bandait_eventos', { band: BAND, status: 'FAILED', provider: 'lyria', kind: 'generate', desde: '2026-11-20', hasta: '2026-11-20' });
  assert.deepEqual(fallos.events.map((e: any) => [e.job, e.provider_detail, e.urit_request_id]), [['job_fail', 'NO_AUDIO', 'ai_noaudio_002']]);
  assert.equal((await call('bandait_eventos', { band: OTHER_BAND })).cantidad, 0);
  assert.equal((await call('bandait_eventos', { hasta: '2026-11-19' })).cantidad, 0);
  assert.equal((await call('bandait_eventos', { limite: 1 })).cantidad, 1);

  const job = await call('bandait_trabajo_ver', { band: BAND, session: 'ses_a', job: 'job_ok' });
  assert.deepEqual([job.kind, job.provider, job.status, job.cost_usd, job.urit_request_id], ['generate', 'lyria', 'SUCCEEDED', 0.04, 'ai_ok_001']);
  assert.deepEqual(job.resultado.audios, [{ id: 'ast_t1', file: 'ast_t1.mp3', kind: 'generated', role: null, size: AUDIO_TEXT.length }]);
  assert.deepEqual(job.eventos.map((e: any) => e.status), ['SUCCEEDED']);
  const failedJob = await call('bandait_trabajo_ver', { band: `bands/${BAND}`, session: 'ses_a', job: 'job_fail' });
  assert.match(failedJob.error, /no devolvió audio/);
  const missing = await client.callTool({ name: 'bandait_trabajo_ver', arguments: { band: BAND, session: 'ses_a', job: 'job_rej' } });
  assert.equal(missing.isError, true, 'el rechazado no deja registro');

  const gasto = await call('bandait_gasto', { mes: '2026-11', band: BAND });
  assert.equal(gasto.global.total_usd, 1.54);
  assert.equal(gasto.global.tope_usd, 30);
  assert.deepEqual(gasto.bandas.map((b: any) => [b.band, b.total_usd]), [[`bands/${OTHER_BAND}`, 1.5], [`bands/${BAND}`, 0.04]]);
  assert.equal(gasto.contador_de_la_banda.total_usd, 0.04);
  assert.deepEqual(gasto.por_proveedor_usd, { musicai: 1.5, lyria: 0.04 });
  assert.equal((await call('bandait_gasto', { mes: '2026-10' })).global.existe, false);

  const sesiones = await call('bandait_sesiones', { band: BAND });
  assert.deepEqual(sesiones.sessions.map((x: any) => [x.id, x.version, x.title]), [['ses_a', 2, 'Maqueta de prueba'], ['ses_b', 1, 'Otra']]);

  const resumen = await call('bandait_sesion_resumen', { band: BAND, session: 'ses_a' });
  assert.equal(resumen.documento.version, 2);
  assert.deepEqual(resumen.pistas.map((p: any) => [p.id, p.kind, p.clips, p.clips_midi, p.notas]), [['trk_1', 'audio', 1, 0, 0], ['trk_2', 'instrument', 0, 1, 2]]);
  assert.deepEqual(resumen.audios_del_documento, [{ id: 'ast_x', kind: 'generated', size: AUDIO_TEXT.length, duration_s: 30, en_r2: true, origen: { provider: 'lyria', job_id: 'job_old' } }]);
  // ast_t1 lo dejo el generate de seeded(): esta en R2 y no en el documento.
  assert.deepEqual([resumen.audios_en_r2.cantidad, resumen.audios_en_r2.huerfanos, resumen.audios_en_r2.faltantes], [3, 2, 0]);
  assert.equal(resumen.trabajos.cantidad, 2);

  // Huerfanos: ast_huerfano y ast_t1 (los trabajos de ses_a terminaron). Solo lectura: no borra.
  const keysBefore = bucket.objects.size;
  const huerfanos = await call('bandait_huerfanos', { band: BAND });
  assert.deepEqual(
    [huerfanos.huerfanos, huerfanos.bytes, huerfanos.sesiones, huerfanos.sesiones_protegidas, huerfanos.bloqueado, huerfanos.truncated],
    [2, AUDIO_TEXT.length * 2, 2, 0, null, undefined],
  );
  assert.equal(bucket.objects.size, keysBefore, 'bandait_huerfanos no borra nada');
  assert.ok(bucket.objects.has(`bands/${BAND}/studio/ses_a/assets/ast_huerfano.mp3`));
  assert.equal((await call('bandait_huerfanos', { band: `users/${USER}` })).huerfanos, 0);
  // El registro de cada trabajo lleva su estado en customMetadata: la limpieza no tiene que leerlo.
  assert.equal(bucket.objects.get(`bands/${BAND}/studio/ses_a/jobs/job_ok.json`)?.custom?.status, 'SUCCEEDED');
  assert.equal(bucket.objects.get(`bands/${BAND}/studio/ses_a/jobs/job_fail.json`)?.custom?.status, 'FAILED');

  const stems = await call('bandait_stems', { band: BAND });
  assert.deepEqual(stems.songs, [
    { song: 'song_1', archivos: 2, bytes: AUDIO_TEXT.length * 2 + 5, manifiesto: true, analisis: false },
    { song: 'song_2', archivos: 0, bytes: 0, manifiesto: false, analisis: true },
  ]);

  const contrato = await call('bandait_contrato', { codigo: 'provider_failed' });
  assert.equal(contrato.http, 502);
  assert.ok(contrato.secciones.includes('STUDIO_V2.md 4.6'));
  assert.equal((await call('bandait_contrato', { codigo: 'vcs_conflict' })).http, 409);
  assert.equal((await call('bandait_contrato', { codigo: 'no_audio' })).codigo, 'no_audio');
  assert.ok((await call('bandait_contrato')).codigos.length > 40);
  const unknown = await client.callTool({ name: 'bandait_contrato', arguments: { codigo: 'quota' } });
  assert.equal(unknown.isError, true);
  assert.match(JSON.stringify(unknown.content), /quota_exceeded/);

  await client.close();
  noLeaks(seen);
});

test('tope de subpeticiones: bandait_eventos corta y avisa con truncated', async () => {
  const { bucket, connect, seen } = setup();
  // 60 eventos sin customMetadata (hay que leerlos para filtrar) y un filtro que no coincide con ninguno.
  for (let i = 0; i < 60; i++) {
    bucket.write(`${EVENTS_PREFIX}2026-11-20/0300${String(i).padStart(5, '0')}-0000000${i % 10}.json`, {
      at: '2026-11-20T03:00:00.000Z', band: `bands/${OTHER_BAND}`, session: 'ses_a', job: `job_${i}`, kind: 'chat', provider: 'urit',
      status: 'FAILED', http: 502, provider_code: 'provider_error', provider_detail: null, urit_request_id: null, model: null, duration_ms: 1, cost_usd: 0,
    });
  }
  const client = await connect();
  const before = bucket.ops;
  const res = await client.callTool({ name: 'bandait_eventos', arguments: { band: BAND } });
  const data = res.structuredContent as Record<string, any>;
  assert.equal(data.truncated, true);
  assert.match(data.aviso, /tope de operaciones/);
  assert.ok(bucket.ops - before <= 45, `operaciones de R2: ${bucket.ops - before}`);
  await client.close();
  noLeaks(seen);
});

test('provider_detail: se limpia de claves y tokens y se recorta a 80 caracteres', () => {
  assert.equal(sanitizeDetail('NO_AUDIO'), 'NO_AUDIO');
  assert.equal(sanitizeDetail(null), null);
  assert.equal(sanitizeDetail('   '), null);
  assert.equal(sanitizeDetail('urit-ai: HTTP 502 provider_error NO_AUDIO'), 'urit-ai: HTTP 502 provider_error NO_AUDIO');
  assert.equal(sanitizeDetail('falta URIT_AI_TOKEN'), 'falta URIT_AI_TOKEN', 'el nombre de una variable no es un secreto');
  for (const leak of [
    'Authorization: Bearer abc.def.ghi', 'api_key=sk-proj-1234567890abcdef', 'token: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.firma',
    'clave AIzaSyD1234567890abcdefghij rechazada', 'x-goog-api-key=ABCDEF', 'firma 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
    'password=hunter2', 'ghp_1234567890abcdefABCDEF',
  ]) {
    const clean = sanitizeDetail(leak)!;
    assert.ok(!/abc\.def|sk-proj|eyJ|AIza|ABCDEF$|9f86d0818|hunter2|ghp_/.test(clean), `${leak} -> ${clean}`);
  }
  const long = sanitizeDetail('a '.repeat(100))!;
  assert.equal(long.length, 80);
  assert.equal(sanitizeDetail('linea1\nlinea2\u0000'), 'linea1 linea2');
});

test('scheduled: borra los eventos de mas de 30 dias y respeta el tope de operaciones', async () => {
  const { bucket, env } = setup();
  const old = ['2026-09-30', '2026-10-01', '2026-10-20'];
  const recent = ['2026-10-21', '2026-11-19', '2026-11-20'];
  for (const day of [...old, ...recent]) {
    for (let i = 0; i < 3; i++) bucket.write(`${EVENTS_PREFIX}${day}/03000000${i}-aaaaaaaa.json`, { at: `${day}T03:00:00Z` });
  }
  bucket.write('studio/_usage/2026-09.json', { month: '2026-09', total_usd: 0, entries: [] });
  await scheduled({ scheduledTime: NOW.getTime(), cron: '17 4 * * *' }, env, { waitUntil: () => {} });
  const days = new Set(bucket.eventKeys().map((k) => k.slice(EVENTS_PREFIX.length, EVENTS_PREFIX.length + 10)));
  assert.deepEqual([...days].sort(), recent, 'el corte es hoy menos 30 dias (2026-10-21 se queda)');
  assert.ok(bucket.objects.has('studio/_usage/2026-09.json'), 'no toca nada fuera de studio/_events/');

  // Con poco cupo borra lo que alcanza y deja el resto para la proxima corrida.
  for (const day of old) for (let i = 0; i < 3; i++) bucket.write(`${EVENTS_PREFIX}${day}/03000000${i}-bbbbbbbb.json`, { at: day });
  const partial = await purgeEvents(env, NOW, 4);
  assert.equal(partial.truncated, true);
  assert.deepEqual(partial.deleted_days, ['2026-09-30']);
  const rest = await purgeEvents(env, NOW);
  assert.deepEqual([rest.truncated, rest.deleted_days], [false, ['2026-10-01', '2026-10-20']]);
});

const MCP_WRITE_TOKEN = 'bandait-mcp-write-token-0123456789abcdef';

function sampleSessionDoc(id = 'ses_live') {
  return {
    version: 2,
    id,
    title: 'Tema En Vivo',
    song_id: null,
    bpm: 120,
    beats_per_bar: 4,
    key: 'Am',
    sample_rate: 48000,
    latency_offset_ms: 0,
    updated_at: '2026-11-20T03:00:00Z',
    updated_by: USER,
    assets: [],
    tracks: [
      {
        id: 'trk_gtr',
        kind: 'audio',
        name: 'Guitarra',
        role: 'guitar',
        volume_db: 0,
        pan: 0,
        mute: false,
        solo: false,
        reverb_send_db: -60,
        fx: [],
        clips: [],
      },
    ],
    markers: [],
    master: { volume_db: 0, fx: [], reverb: { decay_s: 1.8, return_db: -12 } },
  };
}

test('MCP Etapa 2: aislamiento de permisos entre MCP_TOKENS (read) y MCP_WRITE_TOKENS (write + scope)', async () => {
  const writeDigest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(MCP_WRITE_TOKEN))))
    .map((b) => b.toString(16).padStart(2, '0')).join('');
  const { bucket, connect } = setup({
    MCP_WRITE_TOKENS: `band:${BAND}:sha256:${writeDigest}`,
  });
  bucket.write(`bands/${BAND}/studio/ses_live/session.json`, sampleSessionDoc('ses_live'));
  bucket.write(`bands/${OTHER_BAND}/studio/ses_other/session.json`, sampleSessionDoc('ses_other'));

  // Token solo lectura (MCP_TOKENS) NO ve herramientas de escritura y recibe error si intenta llamarlas.
  const readClient = await connect(MCP_TOKEN);
  const readTools = (await readClient.listTools()).tools.map((t) => t.name);
  assert.ok(!readTools.includes('bandait_sesion_leer'));
  assert.ok(!readTools.includes('bandait_sesion_aplicar'));
  await assert.rejects(() => readClient.callTool({ name: 'bandait_sesion_leer', arguments: { band: BAND, session: 'ses_live' } }));
  await readClient.close();

  // Token de escritura acotado a BAND si ve las 3 herramientas DAW, lee BAND y rechaza OTHER_BAND.
  const writeClient = await connect(MCP_WRITE_TOKEN);
  const writeTools = (await writeClient.listTools()).tools.map((t) => t.name);
  assert.ok(writeTools.includes('bandait_sesion_leer'));
  assert.ok(writeTools.includes('bandait_sesion_vcs'));
  assert.ok(writeTools.includes('bandait_sesion_aplicar'));

  const okRead = await writeClient.callTool({ name: 'bandait_sesion_leer', arguments: { band: BAND, session: 'ses_live' } });
  const okData = okRead.structuredContent as Record<string, any>;
  assert.equal(okData.document.title, 'Tema En Vivo');
  assert.ok(typeof okData.etag === 'string' && okData.etag.length > 0);

  const denied = await writeClient.callTool({ name: 'bandait_sesion_leer', arguments: { band: OTHER_BAND, session: 'ses_other' } });
  assert.equal(denied.isError, true);
  assert.match(String((denied.content as any)[0].text), /forbidden_scope/);
  await writeClient.close();
});

test('MCP Etapa 2: bandait_sesion_aplicar en live (If-Match, VCS auto-commit, Realtime broadcast) y branch', async () => {
  const { bucket, connect, flush, broadcasts, world } = setup({ MCP_WRITE_TOKENS: MCP_WRITE_TOKEN });
  bucket.write(`bands/${BAND}/studio/ses_live/session.json`, sampleSessionDoc('ses_live'));

  const client = await connect(MCP_WRITE_TOKEN);
  const initial = (await client.callTool({ name: 'bandait_sesion_leer', arguments: { band: BAND, session: 'ses_live' } })).structuredContent as Record<string, any>;

  // ETag equivocado -> session_conflict sin modificar nada.
  const conflict = await client.callTool({
    name: 'bandait_sesion_aplicar',
    arguments: {
      band: BAND,
      session: 'ses_live',
      etag: 'etag-vencido',
      ops: [{ op: 'set_session_meta', args: { bpm: 132 } }],
    },
  });
  assert.equal(conflict.isError, true);
  assert.match(String((conflict.content as any)[0].text), /session_conflict/);

  // Aplicacion valida en live: actualiza session.json, crea commit en VCS y emite Broadcast.
  const applied = await client.callTool({
    name: 'bandait_sesion_aplicar',
    arguments: {
      band: BAND,
      session: 'ses_live',
      etag: initial.etag,
      actor: 'claude-cli',
      message: 'Ajusta tempo y agrega pad',
      ops: [
        { op: 'set_session_meta', args: { bpm: 130 } },
        { op: 'add_instrument_track', args: { name: 'Pad', instrument_type: 'synth', role: 'keys', preset: 'pad_calido' } },
      ],
    },
  });
  assert.ok(!applied.isError);
  const appliedData = applied.structuredContent as Record<string, any>;
  assert.equal(appliedData.ok, true);
  assert.equal(appliedData.target, 'live');
  assert.ok(appliedData.commit_id);
  assert.notEqual(appliedData.etag, initial.etag);

  await flush();
  assert.equal(broadcasts.length, 1);
  const bcBody = broadcasts[0].body as { messages: Array<{ topic: string; event: string; payload: Record<string, unknown> }> };
  assert.equal(bcBody.messages[0].topic, `bandait-studio:${BAND}`);
  assert.equal(bcBody.messages[0].event, 'studio_event');
  assert.equal(bcBody.messages[0].payload.type, 'session_saved');
  assert.equal(bcBody.messages[0].payload.senderName, 'Agente (claude-cli)');
  assert.equal(bcBody.messages[1].payload.type, 'vcs_updated');

  const storedDoc = bucket.json(`bands/${BAND}/studio/ses_live/session.json`) as Record<string, any>;
  assert.equal(storedDoc.bpm, 130);
  assert.equal(storedDoc.updated_by, 'mcp:claude-cli');
  assert.equal(storedDoc.tracks.length, 2);

  // Modo branch: crea rama en VCS sin tocar session.json, incluso si Realtime falla (500).
  world.realtimeStatus = 500;
  const branchRes = await client.callTool({
    name: 'bandait_sesion_aplicar',
    arguments: {
      band: BAND,
      session: 'ses_live',
      target: 'branch',
      branch: 'agent-arreglos',
      actor: 'antigravity',
      ops: [{ op: 'set_session_meta', args: { bpm: 145 } }],
    },
  });
  assert.ok(!branchRes.isError);
  const branchData = branchRes.structuredContent as Record<string, any>;
  assert.equal(branchData.target, 'branch');
  assert.equal(branchData.branch, 'agent-arreglos');
  await flush();

  // session.json sigue en 130 BPM; la rama agent-arreglos tiene 145 BPM.
  assert.equal((bucket.json(`bands/${BAND}/studio/ses_live/session.json`) as any).bpm, 130);
  const branchRead = (await client.callTool({
    name: 'bandait_sesion_leer',
    arguments: { band: BAND, session: 'ses_live', branch: 'agent-arreglos' },
  })).structuredContent as Record<string, any>;
  assert.equal(branchRead.document.bpm, 145);

  const vcsList = (await client.callTool({
    name: 'bandait_sesion_vcs',
    arguments: { band: BAND, session: 'ses_live' },
  })).structuredContent as Record<string, any>;
  assert.ok(vcsList.branches.main);
  assert.ok(vcsList.branches['agent-arreglos']);
  assert.equal(vcsList.total_commits, 2);

  await client.close();
});

// --------------------------------------------------------------------------- MCP Etapa 3

function makeSynthWavBytes(durationS = 4, freqHz = 110, sr = 24000): Uint8Array {
  const samples = new Float32Array(Math.floor(sr * durationS));
  for (let i = 0; i < samples.length; i++) {
    // Mezcla nota grave (freqHz) + golpe de bombo cada 0.5 s (120 BPM)
    const beatPhase = (i / sr) % 0.5;
    const kick = beatPhase < 0.06 ? 0.65 * Math.exp(-beatPhase * 45) * Math.sin(2 * Math.PI * 65 * beatPhase) : 0;
    samples[i] = 0.35 * Math.sin((2 * Math.PI * freqHz * i) / sr) + kick;
  }
  const dataBytes = samples.length * 2;
  const out = new Uint8Array(44 + dataBytes);
  const view = new DataView(out.buffer);
  const putTag = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i);
  };
  putTag(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  putTag(8, 'WAVE');
  putTag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  putTag(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    const c = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, c < 0 ? Math.round(c * 32768) : Math.round(c * 32767), true);
  }
  return out;
}

test('MCP Etapa 3: bandait_asset_importar con PUT firmado (/v1/studio-upload), telemetria DSP y Audio->MIDI', async () => {
  const { bucket, env, deps, connect, flush } = setup({
    MCP_WRITE_TOKENS: MCP_WRITE_TOKEN,
    STUDIO_INPUT_URL_KEY: 'clave-firma-estudio-etapa-3-secreta',
  });
  bucket.write(`bands/${BAND}/studio/ses_live/session.json`, sampleSessionDoc('ses_live'));

  const client = await connect(MCP_WRITE_TOKEN);

  // 1. Pedir URL firmada de subida
  const step1 = (await client.callTool({
    name: 'bandait_asset_importar',
    arguments: { band: BAND, session: 'ses_live', ext: 'wav', asset_id: 'ast_maqueta' },
  })).structuredContent as Record<string, any>;
  assert.equal(step1.mode, 'signed_put');
  assert.equal(step1.asset_id, 'ast_maqueta');
  assert.match(step1.upload_url, /\/v1\/studio-upload\/bands\//);

  const wavBytes = makeSynthWavBytes(4, 110, 24000);

  // Firma alterada -> 403 bad_signature
  const badUrl = step1.upload_url.replace(/sig=[0-9a-f]{4}/, 'sig=0000');
  const badPut = await handle(
    new Request(badUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'audio/wav', 'Content-Length': String(wavBytes.byteLength) },
      body: wavBytes,
    }),
    env,
    fetch,
    deps,
  );
  assert.equal(badPut.status, 403);

  // PUT valido -> 200 en R2
  const okPut = await handle(
    new Request(step1.upload_url, {
      method: 'PUT',
      headers: { 'Content-Type': 'audio/wav', 'Content-Length': String(wavBytes.byteLength) },
      body: wavBytes,
    }),
    env,
    fetch,
    deps,
  );
  assert.equal(okPut.status, 200);

  // 2. Finalizar e inyectar en Pista Guitarra existente
  const step2 = (await client.callTool({
    name: 'bandait_asset_importar',
    arguments: {
      band: BAND,
      session: 'ses_live',
      ext: 'wav',
      asset_id: 'ast_maqueta',
      label: 'Maqueta Base',
      finalize: true,
      auto_mount: true,
      track_id: 'trk_gtr',
    },
  })).structuredContent as Record<string, any>;
  assert.equal(step2.mode, 'ready');
  assert.equal(step2.asset.duration_s, 4);
  assert.equal(step2.asset.sample_rate, 24000);
  assert.equal(step2.mounted.ok, true);
  await flush();

  // 3. Medir telemetria acustica real sobre la sesion
  const metrics = (await client.callTool({
    name: 'bandait_sesion_metricas',
    arguments: { band: BAND, session: 'ses_live', start_s: 0, window_s: 4 },
  })).structuredContent as Record<string, any>;
  assert.equal(metrics.tracks.length, 1);
  assert.ok(metrics.tracks[0].telemetry_pre_fader.lufs_approx > -30);

  // 4. Transcribir bateria (Drum Trigger) y linea melodica (YIN) a MIDI con auto_mount
  const drumMidi = (await client.callTool({
    name: 'bandait_audio_a_midi',
    arguments: {
      band: BAND,
      session: 'ses_live',
      asset_id: 'ast_maqueta',
      mode: 'drums',
      start_bar: 1,
      bars: 2,
      sensitivity: 0.7,
      auto_mount: true,
      track_name: 'Trigger Bombo',
    },
  })).structuredContent as Record<string, any>;
  assert.ok(drumMidi.note_count > 0);
  assert.equal(drumMidi.mounted.ok, true);

  const bassMidi = (await client.callTool({
    name: 'bandait_audio_a_midi',
    arguments: {
      band: BAND,
      session: 'ses_live',
      asset_id: 'ast_maqueta',
      mode: 'melodic',
      start_bar: 1,
      bars: 2,
      auto_mount: true,
      track_name: 'Bajo YIN',
    },
  })).structuredContent as Record<string, any>;
  assert.ok(bassMidi.note_count > 0);
  assert.equal(bassMidi.mounted.ok, true);

  const finalDoc = bucket.json(`bands/${BAND}/studio/ses_live/session.json`) as Record<string, any>;
  assert.equal(finalDoc.tracks.length, 3);
  await client.close();
});

test('MCP Etapa 3: control de gasto (spender), Demucs/Accompany con auto_mount y bandait_inspirar_pista (brief_lyria)', async () => {
  const SCOPED_NO_SPEND = 'mcp-scoped-nospend-token-0123456789';
  const { bucket, world, connect, flush } = setup({
    MCP_WRITE_TOKENS: `band:${BAND}:${SCOPED_NO_SPEND}`,
    MCP_SPENDER_TOKENS: MCP_WRITE_TOKEN,
    STUDIO_INPUT_URL_KEY: 'clave-firma-estudio-etapa-3-secreta',
    STUDIO_CHAT_LISTEN: '1',
  });
  const wavBytes = makeSynthWavBytes(6, 110, 24000);
  await bucket.put(`bands/${BAND}/studio/ses_live/assets/ast_ref.wav`, wavBytes);
  const doc = sampleSessionDoc('ses_live');
  (doc.assets as any[]).push({
    id: 'ast_ref',
    file: 'ast_ref.wav',
    kind: 'import',
    label: 'Referencia',
    channels: 1,
    sample_rate: 24000,
    duration_s: 6,
    size: wavBytes.byteLength,
    source: null,
  });
  bucket.write(`bands/${BAND}/studio/ses_live/session.json`, doc);

  // 1. Token acotado sin spender: puede cotizar (confirm=false, $0), pero falla con forbidden_spender en confirm=true
  const scopedClient = await connect(SCOPED_NO_SPEND);
  const quote = (await scopedClient.callTool({
    name: 'bandait_trabajo_lanzar',
    arguments: { band: BAND, session: 'ses_live', kind: 'separate', asset_id: 'ast_ref', provider: 'demucs' },
  })).structuredContent as Record<string, any>;
  assert.equal(quote.quote_only, true);
  assert.ok(quote.estimated_cost_usd > 0);

  const forbidden = await scopedClient.callTool({
    name: 'bandait_trabajo_lanzar',
    arguments: { band: BAND, session: 'ses_live', kind: 'separate', asset_id: 'ast_ref', provider: 'demucs', confirm: true },
  });
  assert.equal(forbidden.isError, true);
  assert.match(String((forbidden.content as any)[0].text), /forbidden_spender/);
  await scopedClient.close();

  // 2. Token operador spender: lanza Accompany (Replicate via URiT) y monta salida con bandait_trabajo_estado
  const outWav = makeSynthWavBytes(4, 220, 24000);
  const outResp = () =>
    new Response(outWav, {
      status: 200,
      headers: { 'Content-Type': 'audio/wav', 'Content-Length': String(outWav.byteLength) },
    });
  // Respuesta canonica de URiT 4C (bandait-protocol/fixtures/urit_accompany_v1.json): variante 0
  // completa, variante 1 solo mezcla (Demucs fallo), variante 2 bloqueada.
  const uritFixture = JSON.parse(readFileSync(new URL('../../bandait-protocol/fixtures/urit_accompany_v1.json', import.meta.url), 'utf8'));
  for (const v of uritFixture.succeeded.outputs.variants) {
    for (const stem of ['mix', 'drums', 'bass']) if (v[stem]) world.outputs.set(v[stem].url, outResp);
  }
  let launchedBody: any = null;
  world.accompanyLaunch = (b: unknown) => {
    launchedBody = b;
    return Response.json({ id: 'acc_fixture', status: 'queued' }, { status: 202 });
  };
  world.accompanyPoll = () => Response.json(uritFixture.succeeded);

  const opClient = await connect(MCP_WRITE_TOKEN);
  const accQuote = (await opClient.callTool({
    name: 'bandait_inspirar_pista',
    arguments: {
      band: BAND, session: 'ses_live', source_asset_id: 'ast_ref', prompt: 'Funk rock', mode: 'accompany_replicate',
      key: 'A mixolydian', variants: 3, start_bar: 1, bars: 2,
    },
  })).structuredContent as Record<string, any>;
  assert.equal(accQuote.quote_only, true);
  assert.equal(accQuote.estimated_cost_usd, 0.39, 'reserva de 3 variantes a USD 0,13');

  const accLaunch = (await opClient.callTool({
    name: 'bandait_inspirar_pista',
    arguments: {
      band: BAND,
      session: 'ses_live',
      source_asset_id: 'ast_ref',
      prompt: 'Arpegio synth rock ochentero',
      mode: 'accompany_replicate',
      accompany_model: 'lyria_4',
      key: 'A mixolydian',
      start_bar: 1,
      bars: 2,
      confirm: true,
    },
  })).structuredContent as Record<string, any>;
  assert.equal(accLaunch.quote_only, false);
  assert.ok(accLaunch.job_id);
  assert.equal(launchedBody.model, 'lyria_4');
  assert.equal(launchedBody.key, 'A mixolydian');
  assert.equal(launchedBody.variants, 2, 'por omision 2 variantes');

  const accPolled = (await opClient.callTool({
    name: 'bandait_trabajo_estado',
    arguments: {
      band: BAND,
      session: 'ses_live',
      job: accLaunch.job_id,
      auto_mount: true,
      take_group: 'tk_variaciones',
    },
  })).structuredContent as Record<string, any>;
  assert.equal(accPolled.status, 'SUCCEEDED');
  assert.equal(accPolled.mounted.ok, true);
  assert.deepEqual(
    accPolled.assets.map((a: any) => [a.label, a.kind, a.role, a.variant.index, a.variant.seed, a.variant.stem, a.source.provider]),
    [
      ['Acompanamiento v1', 'generated', null, 0, 412345, 'mix', 'urit'],
      ['Bateria v1', 'stem', 'drums', 0, 412345, 'drums', 'urit'],
      ['Bajo v1', 'stem', 'bass', 0, 412345, 'bass', 'urit'],
      ['Acompanamiento v2', 'generated', null, 1, 420264, 'mix', 'urit'],
    ],
  );
  assert.equal(accPolled.cost_usd, 0.2158, 'ajustado al costo real de URiT');
  const mountedDoc = bucket.json(`bands/${BAND}/studio/ses_live/session.json`) as any;
  const accTrack = mountedDoc.tracks.find((t: any) => t.name === 'Acompanamiento');
  assert.ok(accTrack, 'pista Acompanamiento');
  assert.deepEqual(accTrack.clips.map((c: any) => [c.take_group, c.active]), [['tk_variaciones', true], ['tk_variaciones', false]]);
  const drums = mountedDoc.tracks.find((t: any) => t.name === 'Bateria v1');
  const bass = mountedDoc.tracks.find((t: any) => t.name === 'Bajo v1');
  assert.equal(drums.role, 'drums');
  assert.equal(drums.mute, true);
  assert.equal(bass.role, 'bass');

  // 3. bandait_inspirar_pista en modo brief_lyria: escucha WAV 16k en memoria -> sintetiza prompt -> genera en Lyria -> monta en el mismo take_group
  world.text = (body: any) => {
    const isListen = JSON.stringify(body).includes('audio/wav');
    const jsonPayload = isListen
      ? {
          key: 'Am',
          tempo_feel: 'pulso firme a 120 BPM',
          intensity: 6,
          energy_curve: 'estable',
          style: 'indie synth rock',
          instruments: ['bajo', 'bombo'],
          register_space: 'registro agudo libre arriba de 1.5 kHz',
          harmony: 'pedal en La menor',
        }
      : {
          lyria_prompt: 'shimmering high-register analog synth pad in A minor at 120 BPM leaving low end clean',
          summary_es: 'Se detecto bajo y bombo; se genera pad agudo complementario.',
          key: 'Am',
          bpm: 120,
          intensity: 6,
          style: 'indie synth rock',
          instruments_present: ['bajo', 'bombo'],
          instruments_to_add: ['pad analogico agudo'],
          instruments_to_avoid: ['sub-bajo'],
        };
    return Response.json({ id: 'ai_brief_1', output: { json: jsonPayload }, usage: { estimated_usd: '0.008000' }, finish_reason: 'stop' });
  };
  const lyriaB64 = Buffer.from(outWav).toString('base64');
  world.music = () =>
    Response.json({
      id: 'ai_lyria_1',
      model: 'lyria-3-clip-preview',
      output: { audio: { mime_type: 'audio/wav', data: lyriaB64, bytes: outWav.byteLength }, text: 'pad' },
      usage: { songs: 1, estimated_usd: '0.040000' },
      finish_reason: 'stop',
    });

  const inspired = (await opClient.callTool({
    name: 'bandait_inspirar_pista',
    arguments: {
      band: BAND,
      session: 'ses_live',
      source_asset_id: 'ast_ref',
      prompt: 'Pad atmosferico complementario',
      mode: 'brief_lyria',
      start_bar: 1,
      bars: 2,
      confirm: true,
      auto_mount: true,
      track_id: accPolled.mounted.applied.find((a: any) => a.op === 'add_audio_track').created_id,
      take_group: 'tk_variaciones',
    },
  })).structuredContent as Record<string, any>;
  assert.equal(inspired.quote_only, false);
  assert.equal(inspired.generate_job.status, 'SUCCEEDED');
  assert.equal(inspired.mounted.ok, true);
  await flush();

  const updatedDoc = bucket.json(`bands/${BAND}/studio/ses_live/session.json`) as Record<string, any>;
  const compTrack = updatedDoc.tracks.find((t: any) => t.name === 'Acompanamiento');
  assert.equal(compTrack.clips.length, 3);
  // Al montar la segunda toma activa en tk_variaciones, la primera pasa a active=false (comping limpio)
  assert.equal(compTrack.clips.filter((c: any) => c.active).length, 1);
  assert.equal(compTrack.clips.filter((c: any) => c.take_group === 'tk_variaciones').length, 3);

  await opClient.close();
});

test('Worker 1.11.0 ElevenLabs: prueba_proveedor, brief_elevenlabs, composition_plan multi-seccion, sfx, isolate y guia_voz', async () => {
  const { bucket, world, connect, flush } = setup({
    MCP_WRITE_TOKENS: MCP_WRITE_TOKEN,
    ELEVENLABS_API_KEY: 'xi-test-key-elevenlabs-secret-001',
    STUDIO_CHAT_LISTEN: '1',
  });
  const wavBytes = makeSynthWavBytes(10, 220, 24000);
  await bucket.put(`bands/${BAND}/studio/ses_el/assets/ast_ref.wav`, wavBytes);
  const doc = sampleSessionDoc('ses_el');
  (doc.assets as any[]).push({
    id: 'ast_ref',
    file: 'ast_ref.wav',
    kind: 'import',
    label: 'Referencia',
    channels: 1,
    sample_rate: 24000,
    duration_s: 10,
    size: wavBytes.byteLength,
    source: null,
  });
  doc.markers = [
    { id: 'mrk_1', beat: 0, label: 'Intro', kind: 'intro' },
    { id: 'mrk_2', beat: 16, label: 'Verso 1', kind: 'verse' },
    { id: 'mrk_3', beat: 32, label: 'Coro 1', kind: 'chorus' },
    { id: 'mrk_4', beat: 48, label: 'Verso 2', kind: 'verse' },
    { id: 'mrk_5', beat: 64, label: 'Outro', kind: 'outro' },
  ];
  bucket.write(`bands/${BAND}/studio/ses_el/session.json`, doc);

  const client = await connect(MCP_WRITE_TOKEN);

  // 1. bandait_prueba_proveedor verifica URiT 0.6.1 y ElevenLabs Creator sin exponer tokens
  const probe = (await client.callTool({
    name: 'bandait_prueba_proveedor',
    arguments: { provider: 'all' },
  })).structuredContent as Record<string, any>;
  assert.equal(probe.urit_ai.service_version, '0.6.1');
  assert.equal(probe.urit_ai.consumer_ok, true);
  assert.equal('token' in probe.urit_ai.consumer_info, false);
  assert.equal(probe.elevenlabs.ok, true);
  assert.equal(probe.elevenlabs.tier, 'creator');
  assert.equal(probe.elevenlabs.remaining_characters, 130900);

  // 2. bandait_inspirar_pista con mode="brief_elevenlabs": envia music_length_ms exacto (2 compases @ 120 BPM = 4000 ms)
  let capturedMusicBody: any = null;
  const fakeMp3 = makeSynthWavBytes(4, 330, 24000);
  world.elevenlabsMusic = (body: any) => {
    capturedMusicBody = body;
    return new Response(fakeMp3, {
      status: 200,
      headers: { 'Content-Type': 'audio/wav', 'request-id': 'el_req_music_99' },
    });
  };
  world.text = (body: any) => {
    const isListen = JSON.stringify(body).includes('audio/wav');
    const jsonPayload = isListen
      ? {
          key: 'Am',
          tempo_feel: 'firme 120 BPM',
          intensity: 7,
          energy_curve: 'estable',
          style: 'alt rock',
          instruments: ['guitarra'],
          register_space: 'medios-agudos libres',
          harmony: 'Am - F',
        }
      : {
          lyria_prompt: 'airy analog poly synth layer in A minor at 120 BPM, wide stereo, no drums, no bass',
          summary_es: 'Sintetizador abierto en estereo.',
          key: 'Am',
          bpm: 120,
          intensity: 7,
          style: 'alt rock',
          instruments_present: ['guitarra'],
          instruments_to_add: ['poly synth'],
          instruments_to_avoid: ['bateria', 'bajo'],
        };
    return Response.json({ id: 'ai_brief_el', output: { json: jsonPayload }, usage: { estimated_usd: '0.005000' }, finish_reason: 'stop' });
  };

  const elInspired = (await client.callTool({
    name: 'bandait_inspirar_pista',
    arguments: {
      band: BAND,
      session: 'ses_el',
      source_asset_id: 'ast_ref',
      prompt: 'Textura analogica abierta',
      mode: 'brief_elevenlabs',
      start_bar: 1,
      bars: 2,
      confirm: true,
      auto_mount: true,
      track_name: 'Synth ElevenLabs',
      role: 'keys',
    },
  })).structuredContent as Record<string, any>;
  assert.equal(elInspired.mode, 'brief_elevenlabs');
  assert.equal(elInspired.generate_job.status, 'SUCCEEDED');
  assert.equal(capturedMusicBody.model_id, 'music_v1');
  assert.equal(capturedMusicBody.music_length_ms, 4000);
  assert.equal(capturedMusicBody.force_instrumental, true);
  assert.equal(elInspired.mounted.ok, true);

  // 3. bandait_trabajo_lanzar con kind="sfx"
  let capturedSfxBody: any = null;
  world.elevenlabsSfx = (body: any) => {
    capturedSfxBody = body;
    return new Response(makeSynthWavBytes(2, 440, 24000), {
      status: 200,
      headers: { 'Content-Type': 'audio/wav', 'request-id': 'el_sfx_99' },
    });
  };
  const sfxRes = (await client.callTool({
    name: 'bandait_trabajo_lanzar',
    arguments: {
      band: BAND,
      session: 'ses_el',
      kind: 'sfx',
      prompt: 'Reverse cymbal swell into chorus impact',
      duration_s: 3.5,
      loop: false,
      confirm: true,
    },
  })).structuredContent as Record<string, any>;
  assert.equal(sfxRes.status, 'SUCCEEDED');
  assert.equal(capturedSfxBody.duration_seconds, 3.5);

  // 4. bandait_guia_voz: 5 marcadores ("Intro", "Verso 1", "Coro 1", "Verso 2", "Outro") -> solo 4 frases unicas sintetizadas!
  const ttsCalls: string[] = [];
  world.elevenlabsTts = (body: any) => {
    ttsCalls.push(body.text);
    return new Response(makeSynthWavBytes(1.2, 520, 24000), {
      status: 200,
      headers: { 'Content-Type': 'audio/wav', 'request-id': `el_tts_${ttsCalls.length}`, 'x-character-cost': String(body.text.length) },
    });
  };
  const cueQuote = (await client.callTool({
    name: 'bandait_guia_voz',
    arguments: { band: BAND, session: 'ses_el', confirm: false },
  })).structuredContent as Record<string, any>;
  assert.equal(cueQuote.total_cues, 5);
  assert.equal(cueQuote.unique_phrases, 4);

  const cueExec = (await client.callTool({
    name: 'bandait_guia_voz',
    arguments: { band: BAND, session: 'ses_el', confirm: true, auto_mount: true },
  })).structuredContent as Record<string, any>;
  assert.equal(cueExec.quote_only, false);
  assert.equal(ttsCalls.length, 4);
  assert.deepEqual(ttsCalls, [
    'Intro',
    'Verso, dos, tres, va',
    'Coro, dos, tres, va',
    'Final, dos, tres, va',
  ]);
  assert.equal(cueExec.mounted.ok, true);
  await flush();

  const savedDoc = bucket.json(`bands/${BAND}/studio/ses_el/session.json`) as Record<string, any>;
  const guideTrack = savedDoc.tracks.find((t: any) => t.role === 'guide');
  assert.ok(guideTrack);
  assert.equal(guideTrack.name, 'Guia Voz In-Ear');
  assert.equal(guideTrack.clips.length, 5);

  // 5. Composition Plan multi-seccion alineado a marcadores (start_bar=5 => beat 16 "Verso 1", bars=8 => hasta beat 48 pasando por beat 32 "Coro 1")
  let capturedPlanBody: any = null;
  world.elevenlabsPlan = (body: any) => {
    capturedPlanBody = body;
    return Response.json({
      positive_global_styles: ['alt rock', '95 BPM', 'Key Ab major'],
      negative_global_styles: ['vocals'],
      sections: [
        { section_name: 'Draft A', positive_local_styles: ['tight groove', 'Key Bb minor'], negative_local_styles: ['vocals'], duration_ms: 9999, lines: [] },
        { section_name: 'Draft B', positive_local_styles: ['huge chorus'], negative_local_styles: ['vocals'], duration_ms: 9999, lines: [] },
      ],
    });
  };
  const planGen = (await client.callTool({
    name: 'bandait_trabajo_lanzar',
    arguments: {
      band: BAND,
      session: 'ses_el',
      kind: 'generate',
      provider: 'elevenlabs',
      prompt: 'Arreglo dinamico que crece hacia el coro',
      key: 'D',
      use_section_markers: true,
      start_bar: 5,
      bars: 8,
      confirm: true,
    },
  })).structuredContent as Record<string, any>;
  assert.equal(planGen.status, 'SUCCEEDED');
  assert.ok(capturedPlanBody);
  assert.equal(capturedPlanBody.music_length_ms, 16000);
  assert.equal(capturedMusicBody.respect_sections_durations, true);
  assert.equal('force_instrumental' in capturedMusicBody, false);
  assert.ok(capturedMusicBody.composition_plan.positive_global_styles.includes('120 BPM'));
  assert.ok(capturedMusicBody.composition_plan.positive_global_styles.includes('Key D major'));
  assert.equal(capturedMusicBody.composition_plan.positive_global_styles.includes('Key Ab major'), false);
  assert.ok(capturedMusicBody.composition_plan.sections[0].positive_local_styles.includes('Key D major'));
  assert.equal(capturedMusicBody.composition_plan.sections[0].positive_local_styles.includes('Key Bb minor'), false);
  assert.deepEqual(
    capturedMusicBody.composition_plan.sections.map((s: any) => ({ name: s.section_name, ms: s.duration_ms })),
    [
      { name: 'Verso 1', ms: 8000 },
      { name: 'Coro 1', ms: 8000 },
    ],
  );

  // 6. Limpieza vocal / De-bleed (kind="isolate" -> POST /v1/audio-isolation con FormData)
  let isolateCalled = false;
  world.elevenlabsIsolate = (init?: RequestInit) => {
    isolateCalled = init?.body instanceof FormData;
    return new Response(makeSynthWavBytes(3, 440, 24000), {
      status: 200,
      headers: { 'Content-Type': 'audio/wav', 'request-id': 'el_iso_99' },
    });
  };
  const isoRes = (await client.callTool({
    name: 'bandait_trabajo_lanzar',
    arguments: {
      band: BAND,
      session: 'ses_el',
      kind: 'isolate',
      asset_id: 'ast_ref',
      offset_s: 1,
      duration_s: 4,
      label: 'Voz Limpia Test',
      confirm: true,
    },
  })).structuredContent as Record<string, any>;
  assert.equal(isoRes.status, 'SUCCEEDED');
  assert.equal(isolateCalled, true);
  assert.equal(isoRes.assets[0].role, 'vocals');
  assert.equal(isoRes.assets[0].label, 'Voz Limpia Test');

  // 7. Auto-Pocket EQ al montar pistas generadas + Stage Flight Check con auto_fix=true
  const mountGen = (await client.callTool({
    name: 'bandait_trabajo_estado',
    arguments: {
      band: BAND,
      session: 'ses_el',
      job: planGen.job_id,
      auto_mount: true,
      track_name: 'Capas Pad Coro',
    },
  })).structuredContent as Record<string, any>;
  assert.equal(mountGen.mounted.ok, true);
  await flush();

  // Simular una pista de conteo/guia mal etiquetada en "other" (riesgo de fuga a Salidas 1-2 PA)
  const preFlightRead = (await client.callTool({
    name: 'bandait_sesion_leer',
    arguments: { band: BAND, session: 'ses_el' },
  })).structuredContent as Record<string, any>;
  const padTrack = preFlightRead.document.tracks.find((t: any) => t.name === 'Capas Pad Coro');
  assert.ok(padTrack);
  const padEq = padTrack.fx.find((f: any) => f.type === 'eq');
  assert.ok(padEq, 'auto_pocket_eq inserta EQ de bolsillo al montar pista IA');
  assert.equal(padEq.params.hpf_hz, 130);

  await client.callTool({
    name: 'bandait_sesion_aplicar',
    arguments: {
      band: BAND,
      session: 'ses_el',
      etag: preFlightRead.etag,
      ops: [
        { op: 'set_chords', args: { chords: [{ beat: 0, length_beats: 4, name: 'Am' }] } },
        { op: 'add_audio_track', args: { id: 'trk_bleed_cue', name: 'Conteo Clic Baterista', role: 'other' } },
        { op: 'add_audio_clip', args: { track_id: 'trk_bleed_cue', asset_id: 'ast_ref', start_beat: 0 } },
      ],
    },
  });
  await flush();

  const flightAudit = (await client.callTool({
    name: 'bandait_flight_check',
    arguments: { band: BAND, session: 'ses_el', auto_fix: false },
  })).structuredContent as Record<string, any>;
  assert.equal(flightAudit.overall, 'blocker');
  assert.equal(flightAudit.bleed_findings.length, 1);
  assert.equal(flightAudit.bleed_findings[0].track_id, 'trk_bleed_cue');
  assert.equal(flightAudit.bleed_findings[0].suggested_role, 'click');

  const flightFixed = (await client.callTool({
    name: 'bandait_flight_check',
    arguments: { band: BAND, session: 'ses_el', auto_fix: true },
  })).structuredContent as Record<string, any>;
  assert.equal(flightFixed.overall, 'ok');
  assert.equal(flightFixed.bleed_findings.length, 0);
  assert.ok(flightFixed.fixed?.ok);
  assert.ok(flightFixed.stage_buses.some((b: any) => b.role === 'click' && b.routing === 'inear_out3'));

  await client.close();
});

