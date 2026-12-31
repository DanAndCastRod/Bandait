import { test, expect, type Page, type Route } from '@playwright/test';
import { FakeSupabase, USER, signInWithFakeCloud, workspaceWith } from './support/fakeSupabase';
import { openView } from './support/hubNav';

/**
 * E2E de ACOMPAÑAR (accompany con Lyria 4, bandait-protocol/STUDIO_V2.md 4.9).
 *
 * El Worker bandait-stems (y detras URiT IA) se SIMULA con page.route sobre
 * https://stems.e2e.invalid: el trabajo devuelve dos variantes ya copiadas a assets/ (como hace el
 * Worker real con outputs.variants de URiT). La variante 1 son notas de La mixolidio y la 2 un
 * acorde de Mi bemol mayor: al agregarlas, solo la 2 debe quedar con TONALIDAD DUDOSA. Ninguna
 * prueba toca R2, Supabase, URiT ni Replicate reales.
 */

const STEMS = 'https://stems.e2e.invalid';
const RATE = 16000;

/** WAV PCM mono de 16 bits con notas sostenidas (MIDI) y dos armonicos. */
function chordWav(seconds: number, midis: number[]): Buffer {
  const samples = Math.round(seconds * RATE);
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    let v = 0;
    for (const m of midis) {
      const f = 440 * 2 ** ((m - 69) / 12);
      const t = i / RATE;
      v += Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(4 * Math.PI * f * t) + 0.2 * Math.sin(6 * Math.PI * f * t);
    }
    data.writeInt16LE(Math.round((v / (midis.length * 1.6)) * 12000), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

const A_MIXO = [57, 61, 64, 67, 62, 59, 66];
const E_FLAT = [51, 55, 58, 63, 56, 60];

/** Audios que devuelve el trabajo: id, etiqueta, variante y contenido. */
const OUTPUTS = [
  { id: 'ast_accm0', label: 'Acompanamiento v1', kind: 'generated', role: null, variant: { index: 0, seed: 412345, stem: 'mix' }, wav: chordWav(6, A_MIXO) },
  { id: 'ast_accd0', label: 'Bateria v1', kind: 'stem', role: 'drums', variant: { index: 0, seed: 412345, stem: 'drums' }, wav: chordWav(6, [36]) },
  { id: 'ast_accb0', label: 'Bajo v1', kind: 'stem', role: 'bass', variant: { index: 0, seed: 412345, stem: 'bass' }, wav: chordWav(6, [45]) },
  { id: 'ast_accm1', label: 'Acompanamiento v2', kind: 'generated', role: null, variant: { index: 1, seed: 420264, stem: 'mix' }, wav: chordWav(6, E_FLAT) },
];

class FakeAccompanyWorker {
  posts: { body: any; estimate: boolean }[] = [];
  gets = 0;
  results = new Map<string, unknown>();

  async install(page: Page) {
    await page.route(`${STEMS}/**`, (route) => this.handle(route));
  }

  private async handle(route: Route) {
    const req = route.request();
    const origin = (await req.headerValue('origin')) ?? 'http://localhost:5173';
    const cors = {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, PUT, POST, DELETE, OPTIONS',
      'access-control-allow-headers': 'Authorization, Content-Type, If-Match, If-None-Match, Range',
      'access-control-expose-headers': 'Content-Length, ETag, Content-Range, Accept-Ranges',
      vary: 'Origin',
    };
    const method = req.method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const json = (status: number, payload: unknown) =>
      route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const url = new URL(req.url());
    const asset = /^\/v1\/bands\/[^/]+\/studio\/[^/]+\/assets\/([^/]+)$/.exec(url.pathname);
    if (asset && method === 'PUT') return json(200, { file: decodeURIComponent(asset[1]), size: (req.postDataBuffer() ?? Buffer.alloc(0)).length });
    if (asset && method === 'GET') {
      const out = OUTPUTS.find((o) => `${o.id}.wav` === decodeURIComponent(asset[1]));
      if (!out) return json(404, { error: 'no_asset' });
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'audio/wav', 'content-length': String(out.wav.length) }, body: out.wav });
    }
    const m = /^\/v1\/bands\/[^/]+\/studio(?:\/([^/]+)(?:\/(jobs)(?:\/([^/]+))?|\/session)?)?$/.exec(url.pathname);
    if (!m) return json(404, { error: 'no_stems' });
    if (m[1] === undefined) return json(200, { sessions: [] });
    if (m[2] !== 'jobs') return json(404, { error: 'no_session' });
    if (method === 'POST' && m[3] === undefined) {
      const body = req.postDataJSON();
      const estimate = url.searchParams.get('estimate') === '1';
      this.posts.push({ body, estimate });
      if (body.kind === 'chat') {
        // El copiloto propone launch_accompany sobre el primer clip de audio del resumen.
        if (estimate) return json(200, { kind: 'chat', estimated_cost_usd: 0.03, spent_usd: 0, budget_usd: 20, allowed: true, listen: false });
        const clip = body.session_summary.tracks.flatMap((t: any) => t.clips ?? [])[0];
        const id = url.searchParams.get('job_id') ?? `job_chat${this.posts.length}`;
        this.results.set(id, {
          job_id: id, kind: 'chat', status: 'SUCCEEDED', cost_usd: 0.03, reply: 'Te preparo batería y bajo sobre la guitarra.',
          tool_calls: [{ id: 'call_acc', name: 'launch_accompany', arguments: { clip_id: clip.id, prompt: 'Funk rock', key: 'A mixolydian', variants: 1 }, signature: 'firma-e2e' }],
        });
        this.gets = 1;
        return json(202, { job_id: id, status: 'STARTED', kind: 'chat' });
      }
      if (body.kind !== 'accompany') return json(400, { error: 'bad_job' });
      if (estimate) return json(200, { kind: 'accompany', estimated_cost_usd: 0.13 * body.variants, spent_usd: 0, budget_usd: 20, allowed: true });
      const id = url.searchParams.get('job_id') ?? `job_acc${this.posts.length}`;
      this.results.set(id, {
        job_id: id, kind: 'accompany', status: 'SUCCEEDED', cost_usd: 0.2158,
        assets: OUTPUTS.map((o) => ({
          id: o.id, file: `${o.id}.wav`, kind: o.kind, label: o.label, role: o.role, size: o.wav.length,
          channels: null, sample_rate: null, duration_s: null, source: { provider: 'urit', job_id: id }, variant: o.variant,
        })),
      });
      return json(202, { job_id: id, status: 'STARTED', kind: 'accompany' });
    }
    if (method === 'GET' && m[3] !== undefined) {
      this.gets++;
      // La primera consulta todavia copia (IMPORTING), como el Worker real con varias salidas.
      if (this.gets === 1) return json(200, { job_id: decodeURIComponent(m[3]), kind: 'accompany', status: 'IMPORTING', done: 1, total: 4 });
      const result = this.results.get(decodeURIComponent(m[3]));
      return result ? json(200, result) : json(404, { error: 'no_job' });
    }
    return json(405, { error: 'method_not_allowed' });
  }
}

const tracks = (page: Page) => page.locator('[data-testid^="studio-track-"]:not([data-testid^="studio-track-instrument-"])');

test.describe('Web Admin Hub - Estudio: ACOMPAÑAR con Lyria 4', () => {
  test('lanza desde un clip con tonalidad y BPM editables, confirma el costo y monta tomas, stems en silencio y la marca de tonalidad dudosa', async ({ page }) => {
    const worker = new FakeAccompanyWorker();
    const fake = new FakeSupabase();
    fake.workspaces.push({ user_id: USER.id, workspace: workspaceWith('band_daniel_01', 'Banda de Daniel', ['Tema A']), updated_at: fake.now() });
    await worker.install(page);
    await signInWithFakeCloud(page, fake);
    await expect(page.getByTestId('band-switcher')).toContainText('Banda de Daniel');
    await openView(page, 'studio');
    await expect(page.getByTestId('studio-home')).toBeVisible();
    await expect(page.getByTestId('studio-create')).toBeEnabled();
    await page.getByTestId('studio-new-title').fill('Acompanar e2e');
    await page.getByTestId('studio-create').click();
    await expect(page.getByTestId('studio-import')).toBeEnabled();

    await page.getByTestId('studio-import-input').setInputFiles([{ name: 'Guitarra.wav', mimeType: 'audio/wav', buffer: chordWav(8, A_MIXO) }]);
    await expect(page.locator('[data-testid^="studio-led-"]')).toHaveCount(1, { timeout: 15000 });
    await page.getByTestId('studio-tab-jobs').click();
    const job = page.getByTestId('studio-job-accompany');
    await job.locator('summary').click();

    // BPM prellenado desde la sesion (120 por defecto) y editable; la tonalidad se escribe con modo.
    await expect(page.getByTestId('studio-accompany-bpm')).toHaveValue('120');
    await page.getByTestId('studio-accompany-bpm').fill('96');
    await page.getByTestId('studio-accompany-key').fill('A mixolydian');
    await page.getByTestId('studio-accompany-prompt').fill('Funk rock, bateria ajustada');
    await expect(page.getByTestId('studio-accompany-estimate')).toContainText('USD 0.26');
    await page.getByTestId('studio-accompany-start').click();
    await expect(page.getByTestId('studio-accompany-confirm')).toContainText('Lyria 4');
    await page.getByTestId('studio-accompany-launch').click();
    await expect(page.getByTestId('studio-accompany-result')).toContainText('2 VARIANTES', { timeout: 20_000 });

    const launched = worker.posts.filter((p) => !p.estimate).map((p) => p.body);
    expect(launched).toHaveLength(1);
    expect(launched[0]).toMatchObject({ kind: 'accompany', key: 'A mixolydian', bpm: 96, variants: 2, prompt: 'Funk rock, bateria ajustada', offset_s: 0, duration_s: 8 });
    expect(worker.posts.filter((p) => p.estimate)).toHaveLength(1);

    await page.getByTestId('studio-accompany-accept').click();
    await expect(tracks(page)).toHaveCount(4, { timeout: 15_000 });
    await expect(page.getByLabel('Pista 2: Acompanamiento')).toBeVisible();
    await expect(page.getByLabel('Pista 3: Bateria v1')).toBeVisible();
    await expect(page.getByLabel('Pista 4: Bajo v1')).toBeVisible();
    // Solo la variante en Mi bemol queda marcada; La mixolidio no.
    await expect(page.getByTestId('studio-notice')).toContainText('1 variante quedó marcada con TONALIDAD DUDOSA');
  });

  test('copiloto: launch_accompany no gasta solo; al aplicarlo ACOMPAÑAR cotiza y espera la confirmación del costo', async ({ page }) => {
    const worker = new FakeAccompanyWorker();
    const fake = new FakeSupabase();
    fake.workspaces.push({ user_id: USER.id, workspace: workspaceWith('band_daniel_01', 'Banda de Daniel', ['Tema A']), updated_at: fake.now() });
    await worker.install(page);
    await signInWithFakeCloud(page, fake);
    await openView(page, 'studio');
    await expect(page.getByTestId('studio-create')).toBeEnabled();
    await page.getByTestId('studio-new-title').fill('Copiloto e2e');
    await page.getByTestId('studio-create').click();
    await expect(page.getByTestId('studio-import')).toBeEnabled();
    await page.getByTestId('studio-import-input').setInputFiles([{ name: 'Guitarra.wav', mimeType: 'audio/wav', buffer: chordWav(8, A_MIXO) }]);
    await expect(page.locator('[data-testid^="studio-led-"]')).toHaveCount(1, { timeout: 15000 });

    await expect(page.getByTestId('studio-assistant-pill')).toBeVisible();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Alt+a');
    await page.getByTestId('studio-chat-input').fill('Ponle batería y bajo a la guitarra');
    await page.getByTestId('studio-chat-input').press('Enter');
    await page.getByTestId('studio-chat-launch').click();
    const call = page.getByTestId('studio-chat-call');
    await expect(call).toHaveAttribute('data-state', 'pending', { timeout: 15_000 });
    await expect(call).toContainText('pide confirmar el costo');
    expect(worker.posts.filter((p) => p.body.kind === 'accompany')).toHaveLength(0);

    await page.getByTestId('studio-chat-apply').click();
    await expect(call).toHaveAttribute('data-state', 'applied');
    // Solo se cotizo: el lanzamiento espera al boton de confirmar con el costo a la vista.
    await expect(page.getByTestId('studio-accompany-confirm')).toBeVisible({ timeout: 15_000 });
    const acc = worker.posts.filter((p) => p.body.kind === 'accompany');
    expect(acc.map((p) => p.estimate)).toEqual([true]);
    expect(acc[0].body).toMatchObject({ key: 'A mixolydian', variants: 1, prompt: 'Funk rock', bpm: 120 });
  });
});
