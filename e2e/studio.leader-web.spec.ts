import { readFileSync } from 'node:fs';
import { test, expect, type Page, type Route } from '@playwright/test';
import { FakeSupabase, USER, signInWithFakeCloud, workspaceWith } from './support/fakeSupabase';
import { openView } from './support/hubNav';

/**
 * E2E del Estudio Bandait (pestana ESTUDIO del hub, detras del interruptor `bandait_studio`).
 *
 * - Los WAV se generan en la prueba: no hay binarios versionados.
 * - La grabacion usa el microfono simulado de Chrome (playwright.config.ts lanza el proyecto
 *   leader-web con --use-fake-device-for-media-stream y --use-fake-ui-for-media-stream).
 * - El Worker bandait-stems se SIMULA con page.route sobre https://stems.e2e.invalid, igual que en
 *   stems-cloud.leader-web.spec.ts. Ninguna prueba toca R2, Supabase ni un proveedor de IA reales.
 * - Sesiones y audios quedan en IndexedDB y OPFS del contexto aislado de Playwright.
 */

const STEMS = 'https://stems.e2e.invalid';
const SAMPLE_RATE = 8000;
/** Pixeles por segundo de la linea de tiempo al abrir (DEFAULT_ZOOM de StudioTimeline). */
const ZOOM = 36;
/** Una altura dentro del carril de la primera pista del canvas (regla de 46 px + carril de 112). */
const ROW_Y = 100;

/** WAV PCM 16-bit mono con un seno de `freq` Hz. */
function wav(seconds: number, freq: number): Buffer {
  const samples = Math.round(seconds * SAMPLE_RATE);
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / SAMPLE_RATE) * 8000), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

interface WavInfo {
  format: number;
  channels: number;
  sampleRate: number;
  bits: number;
  dataBytes: number;
  seconds: number;
  /** Mayor valor absoluto de las muestras, en la escala del formato. */
  peak: number;
}

/** Lee un WAV PCM y falla si la cabecera no es coherente con el tamano del archivo. */
function readWav(file: Buffer): WavInfo {
  expect(file.toString('latin1', 0, 4)).toBe('RIFF');
  expect(file.toString('latin1', 8, 12)).toBe('WAVE');
  expect(file.readUInt32LE(4)).toBe(file.length - 8);
  let at = 12;
  let fmt: { format: number; channels: number; sampleRate: number; byteRate: number; blockAlign: number; bits: number } | null = null;
  while (at + 8 <= file.length) {
    const id = file.toString('latin1', at, at + 4);
    const size = file.readUInt32LE(at + 4);
    if (id === 'fmt ') {
      fmt = {
        format: file.readUInt16LE(at + 8),
        channels: file.readUInt16LE(at + 10),
        sampleRate: file.readUInt32LE(at + 12),
        byteRate: file.readUInt32LE(at + 16),
        blockAlign: file.readUInt16LE(at + 20),
        bits: file.readUInt16LE(at + 22),
      };
    }
    if (id === 'data') {
      if (!fmt) throw new Error('el bloque data llego antes que fmt');
      expect(at + 8 + size).toBe(file.length);
      expect(fmt.blockAlign).toBe((fmt.channels * fmt.bits) / 8);
      expect(fmt.byteRate).toBe(fmt.sampleRate * fmt.blockAlign);
      expect(size % fmt.blockAlign).toBe(0);
      const bytes = fmt.bits / 8;
      let peak = 0;
      for (let i = at + 8; i + bytes <= file.length; i += bytes) {
        const v = bytes === 3 ? file.readIntLE(i, 3) : file.readInt16LE(i);
        if (Math.abs(v) > peak) peak = Math.abs(v);
      }
      return { format: fmt.format, channels: fmt.channels, sampleRate: fmt.sampleRate, bits: fmt.bits, dataBytes: size, seconds: size / fmt.byteRate, peak };
    }
    at += 8 + size + (size % 2);
  }
  throw new Error('el WAV no tiene bloque data');
}

async function enterDemo(page: Page) {
  await page.goto('/');
  await page.getByTestId('demo-toggle').click();
  await page.getByTestId('demo-profiles').getByRole('button', { name: /Carlos Mendoza/ }).click();
  await expect(page.getByTestId('hub-logo')).toBeVisible();
}

/** Enciende el interruptor del Estudio en este navegador, antes de que cargue el hub. */
async function enableStudio(page: Page) {
  await page.addInitScript(() => localStorage.setItem('bandait_studio', '1'));
}

async function openStudioHome(page: Page) {
  await openView(page, 'studio');
  await expect(page.getByTestId('studio-home')).toBeVisible();
}

/** Crea una maqueta libre y espera a que la sesion quede lista para importar o grabar. */
async function createFreeSession(page: Page, title: string) {
  await expect(page.getByTestId('studio-create')).toBeEnabled();
  await page.getByTestId('studio-new-title').fill(title);
  await page.getByTestId('studio-create').click();
  await expect(page.getByTestId('studio-workspace')).toBeVisible();
  await expect(page.getByTestId('studio-title')).toHaveValue(title);
  await expect(page.getByTestId('studio-status')).toHaveText('DETENIDO');
  await expect(page.getByTestId('studio-import')).toBeEnabled();
}

async function importWav(page: Page, name: string, seconds: number, freq: number) {
  await page.getByTestId('studio-import-input').setInputFiles({ name, mimeType: 'audio/wav', buffer: wav(seconds, freq) });
  await expect(page.locator('[data-testid^="studio-track-"]')).toHaveCount(1);
}

interface WorkerCall {
  method: string;
  path: string;
  ifMatch: string | undefined;
  ifNoneMatch: string | undefined;
}

/** Rutas /studio del Worker bandait-stems en memoria (STUDIO_V1.md): lista, audios y documento con ETag. */
class FakeStudioWorker {
  sessions = new Map<string, { doc: any; etag: string }>();
  assets = new Map<string, number>();
  calls: WorkerCall[] = [];
  private versions = 0;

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
    const url = new URL(req.url());
    const headers = await req.allHeaders();
    this.calls.push({ method, path: url.pathname, ifMatch: headers['if-match'], ifNoneMatch: headers['if-none-match'] });
    const json = (status: number, payload: unknown, extra: Record<string, string> = {}) =>
      route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json', ...extra }, body: JSON.stringify(payload) });
    if (!/^Bearer \S{20,}$/.test(headers['authorization'] ?? '')) return json(401, { error: 'missing_token' });
    const m = /^\/v1\/bands\/([^/]+)\/studio(?:\/([^/]+)(?:\/(session|import|assets\/([^/]+)))?)?$/.exec(url.pathname);
    // Lo que no es del Estudio (manifiestos de stems de otras vistas) responde "no hay".
    if (!m) return json(404, { error: 'no_stems' });
    const band = m[1];
    if (m[2] === undefined) {
      if (method !== 'GET') return json(405, { error: 'method_not_allowed' });
      const sessions = [...this.sessions.entries()]
        .filter(([key]) => key.startsWith(`${band}/`))
        .map(([, s]) => ({ id: s.doc.id, title: s.doc.title, song_id: s.doc.song_id, updated_at: s.doc.updated_at }));
      return json(200, { sessions });
    }
    const key = `${band}/${m[2]}`;
    // STUDIO_V2.md 3.2: trae la sesion (y sus audios) del workspace personal a la banda.
    if (m[3] === 'import') {
      if (method !== 'POST') return json(405, { error: 'method_not_allowed' });
      const body = req.postDataJSON();
      if (band === 'me' || body?.from !== 'me') return json(400, { error: 'bad_import' });
      const from = `me/${m[2]}`;
      if (this.sessions.has(key)) return json(409, { error: 'session_exists' });
      const source = this.sessions.get(from);
      if (!source) return json(404, { error: 'no_session' });
      const assets = [...this.assets.entries()].filter(([k]) => k.startsWith(`${from}/`));
      for (const [k, size] of assets) this.assets.set(`${key}/${k.slice(from.length + 1)}`, size);
      this.sessions.set(key, { doc: source.doc, etag: `"v${++this.versions}"` });
      if (body.move === true) {
        this.sessions.delete(from);
        for (const [k] of assets) this.assets.delete(k);
      }
      return json(200, { session: m[2], copied: assets.length + 1, removed: body.move === true ? assets.length + 1 : 0 });
    }
    if (m[3] === 'session') {
      const current = this.sessions.get(key);
      if (method === 'GET') return current ? json(200, current.doc, { etag: current.etag }) : json(404, { error: 'no_session' });
      if (method !== 'PUT') return json(405, { error: 'method_not_allowed' });
      const create = headers['if-none-match'] === '*';
      if (!create && !headers['if-match']) return json(428, { error: 'precondition_required' });
      if (create ? current !== undefined : !current || current.etag !== headers['if-match']) return json(412, { error: 'session_conflict' });
      const doc = req.postDataJSON();
      for (const asset of doc.assets) if (this.assets.get(`${key}/${asset.file}`) !== asset.size) return json(409, { error: 'missing_asset' });
      const saved = { ...doc, updated_at: '2026-11-19T15:00:00.000Z', updated_by: USER.id };
      const etag = `"v${++this.versions}"`;
      this.sessions.set(key, { doc: saved, etag });
      return json(200, saved, { etag });
    }
    if (m[4] !== undefined && method === 'PUT') {
      const body = req.postDataBuffer();
      if (!body || body.length < 1) return json(411, { error: 'length_required' });
      const assetKey = `${key}/${m[4]}`;
      const existing = this.assets.get(assetKey);
      if (existing !== undefined && existing !== body.length) return json(409, { error: 'asset_exists' });
      this.assets.set(assetKey, body.length);
      return json(200, { file: m[4], size: body.length });
    }
    return json(404, { error: 'not_found' });
  }
}

test.describe('Web Admin Hub - Estudio Bandait', () => {
  test('el Estudio aparece por defecto, sin tocar el interruptor', async ({ page }) => {
    await enterDemo(page);
    await expect(page.getByTestId('tab-songs')).toBeVisible();
    await expect(page.getByTestId('tab-studio')).toBeVisible();
  });

  test('con el apagado local (bandait_studio = 0) el Estudio no aparece en el hub', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('bandait_studio', '0'));
    await enterDemo(page);
    await expect(page.getByTestId('tab-songs')).toBeVisible();
    await expect(page.getByTestId('tab-studio')).toHaveCount(0);
    await expect(page.getByTestId('studio-home')).toHaveCount(0);
  });

  test('con el interruptor: sesión libre, importar un WAV, dividir, mover, deshacer y exportar una mezcla válida', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    const worker = new FakeStudioWorker();
    await worker.install(page);

    await enableStudio(page);
    await enterDemo(page);
    await openStudioHome(page);
    await createFreeSession(page, 'Maqueta e2e');
    await expect(page.getByText('MAQUETA LIBRE', { exact: true })).toBeVisible();

    await importWav(page, 'Riff.wav', 3, 440);
    const canvas = page.getByTestId('studio-canvas');
    const selection = page.getByTestId('studio-selection');
    const undo = page.getByTestId('studio-undo');
    await expect(undo).toHaveAttribute('title', /Importar audio/);

    // El audio entra como un clip de 3 s en el segundo 0.
    await canvas.click({ position: { x: 20, y: ROW_Y } });
    await expect(selection).toContainText('0:00.000');
    await expect(selection).toContainText('3.00 s');

    // Sin clip elegido, la flecha mueve el cabezal un compas (2 s a 120 BPM) y S divide ahi.
    await canvas.press('Escape');
    await expect(selection).toHaveText('Sin clip elegido');
    await canvas.press('ArrowRight');
    await expect(page.getByTestId('studio-position-time')).toHaveText('0:02.000');
    await page.getByTestId('studio-split').click();
    await expect(undo).toHaveAttribute('title', /Dividir clip/);

    // La segunda mitad: empieza en 2 s y dura 1 s.
    await canvas.click({ position: { x: 2.5 * ZOOM, y: ROW_Y } });
    await expect(selection).toContainText('0:02.000');
    await expect(selection).toContainText('1.00 s');
    await canvas.click({ position: { x: 20, y: ROW_Y } });
    await expect(selection).toContainText('2.00 s');

    // Mover la segunda mitad un tiempo a la derecha, y deshacerlo.
    await canvas.click({ position: { x: 2.5 * ZOOM, y: ROW_Y } });
    await page.getByTestId('studio-snap-beat').click();
    await canvas.press('ArrowRight');
    await expect(selection).toContainText('0:02.500');
    await expect(undo).toHaveAttribute('title', /Mover clip/);
    await undo.click();
    await expect(selection).toContainText('0:02.000');
    await expect(page.getByTestId('studio-redo')).toBeEnabled();
    await expect(undo).toHaveAttribute('title', /Dividir clip/);

    // Exportar la mezcla: la descarga es un WAV PCM de 24 bits coherente y con audio.
    await page.getByTestId('studio-export-open').click();
    await expect(page.getByTestId('studio-export-missing')).toHaveCount(0);
    await page.getByTestId('studio-export-run').click();
    const downloadButton = page.getByTestId('studio-export-download');
    await expect(downloadButton).toBeVisible({ timeout: 30_000 });
    const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()]);
    expect(download.suggestedFilename()).toMatch(/_mezcla_24bit\.wav$/);
    const info = readWav(readFileSync(await download.path()));
    expect(info.format).toBe(1);
    expect(info.bits).toBe(24);
    expect([1, 2]).toContain(info.channels);
    expect([44100, 48000, 88200, 96000]).toContain(info.sampleRate);
    // Dos mitades contiguas de un clip de 3 s: la mezcla dura 3 s, no mas ni menos.
    expect(info.seconds).toBeGreaterThan(2.95);
    expect(info.seconds).toBeLessThan(3.6);
    // El seno entra a -12 dB aprox.: la mezcla no puede salir en silencio ni saturada.
    expect(info.peak).toBeGreaterThan(0.05 * 0x7fffff);
    expect(info.peak).toBeLessThan(0x7fffff);

    // En modo demo no hay sesion de nube: el Estudio no le pide nada al Worker.
    expect(worker.calls.filter((c) => c.path.includes('/studio'))).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('graba una toma con el micrófono simulado de Chrome y queda como clip de la pista armada', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await enableStudio(page);
    await enterDemo(page);
    await openStudioHome(page);
    await createFreeSession(page, 'Toma e2e');

    // Abrir la entrada: Chrome entrega su dispositivo simulado sin pedir permiso.
    await page.getByTestId('studio-tab-device').click();
    await expect(page.getByTestId('studio-playback-only')).toHaveCount(0);
    await page.getByTestId('studio-device-list').click();
    await expect(page.getByTestId('studio-device-select')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('studio-device-open').click();
    await expect(page.getByTestId('studio-device-status')).toHaveText('ABIERTA', { timeout: 15_000 });
    await expect(page.getByTestId('studio-device-max-take')).toContainText('min mono');

    // Una pista armada con la entrada 1.
    await page.getByTestId('studio-add-track').click();
    const arm = page.locator('[data-testid^="studio-arm-"]');
    await expect(arm).toHaveCount(1);
    await arm.click();
    await expect(arm).toHaveAttribute('aria-pressed', 'true');

    // Grabar: un compas de conteo y luego la toma. Se detiene con mas de 1 s grabado.
    const record = page.getByTestId('studio-record');
    await expect(record).toBeEnabled();
    await record.click();
    await expect(record).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('studio-status')).toHaveText('GRABANDO', { timeout: 20_000 });
    await expect(page.getByTestId('studio-position-time')).toHaveText(/^0:0[1-9]\./, { timeout: 20_000 });
    await record.click();
    await expect(record).toHaveAttribute('aria-pressed', 'false', { timeout: 20_000 });

    // La toma entro a la sesion como un paso que se puede deshacer, y es un clip de la pista.
    await expect(page.getByTestId('studio-undo')).toHaveAttribute('title', /Grabar toma/);
    await page.getByTestId('studio-canvas').click({ position: { x: 12, y: ROW_Y } });
    const selection = page.getByTestId('studio-selection');
    await expect(selection).toContainText('CLIP');
    const seconds = Number(/· (\d+\.\d\d) s$/.exec((await selection.textContent()) ?? '')?.[1] ?? '0');
    expect(seconds).toBeGreaterThan(0.5);
    expect(seconds).toBeLessThan(15);
    // Sin bloques perdidos ni toma cortada: el unico aviso admitido es el de "sin calibrar".
    const notice = page.getByTestId('studio-notice');
    if (await notice.count()) await expect(notice).not.toContainText(/perdió|se cortó|incompleta|vacía/);
    expect(pageErrors).toEqual([]);
  });

  test('AJUSTES > ESTUDIO: por defecto la toma sigue al salir del Estudio; con "Detener la toma" se cierra como clip', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await enableStudio(page);
    await enterDemo(page);

    // La opcion vive en AJUSTES > ESTUDIO y por defecto la toma sigue.
    await openView(page, 'settings');
    await page.getByTestId('settings-section-studio').click();
    await expect(page.getByTestId('studio-settings-on-leave-continue')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('studio-settings-on-leave-stop')).toHaveAttribute('aria-checked', 'false');

    await openStudioHome(page);
    await createFreeSession(page, 'Toma al salir');
    await page.getByTestId('studio-tab-device').click();
    await page.getByTestId('studio-device-list').click();
    await expect(page.getByTestId('studio-device-select')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('studio-device-open').click();
    await expect(page.getByTestId('studio-device-status')).toHaveText('ABIERTA', { timeout: 15_000 });
    await page.getByTestId('studio-add-track').click();
    await page.locator('[data-testid^="studio-arm-"]').click();

    const record = page.getByTestId('studio-record');
    const startTake = async () => {
      await expect(record).toBeEnabled();
      await record.click();
      await expect(page.getByTestId('studio-status')).toHaveText('GRABANDO', { timeout: 20_000 });
      await expect(page.getByTestId('studio-position-time')).toHaveText(/^0:0[1-9]\./, { timeout: 20_000 });
    };

    // Por defecto: salir y volver no corta la toma.
    await startTake();
    await openView(page, 'setlists');
    await page.waitForTimeout(500);
    await openView(page, 'studio');
    await expect(page.getByTestId('studio-status')).toHaveText('GRABANDO');
    await expect(record).toHaveAttribute('aria-pressed', 'true');
    await record.click();
    await expect(record).toHaveAttribute('aria-pressed', 'false', { timeout: 20_000 });
    await expect(page.getByTestId('studio-undo')).toHaveAttribute('title', /Grabar toma/);

    // Con "Detener la toma": salir cierra la toma y queda como paso que se puede deshacer.
    await openView(page, 'settings');
    await page.getByTestId('settings-section-studio').click();
    await page.getByTestId('studio-settings-on-leave-stop').click();
    await expect(page.getByTestId('studio-settings-on-leave-stop')).toHaveAttribute('aria-checked', 'true');
    await openView(page, 'studio');
    await expect(page.getByTestId('studio-workspace')).toBeVisible();
    await page.getByTestId('studio-undo').click();
    await expect(page.getByTestId('studio-undo')).not.toHaveAttribute('title', /Grabar toma/);
    await startTake();
    await openView(page, 'setlists');
    await openView(page, 'studio');
    await expect(record).toHaveAttribute('aria-pressed', 'false', { timeout: 20_000 });
    await expect(page.getByTestId('studio-status')).not.toHaveText('GRABANDO');
    await expect(page.getByTestId('studio-undo')).toHaveAttribute('title', /Grabar toma/);

    // La eleccion se recuerda en este navegador.
    await page.reload();
    await openView(page, 'settings');
    await page.getByTestId('settings-section-studio').click();
    await expect(page.getByTestId('studio-settings-on-leave-stop')).toHaveAttribute('aria-checked', 'true');
    expect(pageErrors).toEqual([]);
  });

  test('banda compartida: una sesión que quedó en el espacio personal se pasa a la banda y la ve el resto', async ({ page }) => {
    const SHARED = '7c1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f';
    const worker = new FakeStudioWorker();
    const fake = new FakeSupabase();
    fake.workspaces.push({ user_id: USER.id, workspace: workspaceWith('band_daniel_01', 'Espacio personal', []), updated_at: fake.now() });
    const shared = workspaceWith(SHARED, 'Banda compartida', ['Tema A']);
    const songId = shared.songsMap[SHARED][0].id as string;
    fake.bands.push({ id: SHARED, owner_id: USER.id, updated_at: fake.now(), content: shared });
    fake.members.push({ band_id: SHARED, email: USER.email, role: 'Owner', name: 'Daniel Castaneda', instrument: 'Guitarra', created_at: fake.now() });
    // Guardada cuando la banda todavia era personal: vive en 'me', con la cancion de la banda.
    worker.sessions.set('me/ses_vieja', {
      etag: '"v0"',
      doc: {
        version: 1, id: 'ses_vieja', title: 'Maqueta de antes', song_id: songId, bpm: 100, beats_per_bar: 4, key: null, sample_rate: 48000,
        latency_offset_ms: 0, updated_at: '2026-11-01T10:00:00.000Z', updated_by: USER.id, assets: [], tracks: [],
        master: { volume_db: 0, fx: [], reverb: { decay_s: 1.8, return_db: 0 } },
      },
    });
    await worker.install(page);
    await enableStudio(page);
    await signInWithFakeCloud(page, fake);
    await page.getByTestId('band-switcher').click();
    await page.getByRole('button', { name: /Banda compartida/ }).click();
    await expect(page.getByTestId('band-switcher')).toContainText('Banda compartida');

    await openStudioHome(page);
    await expect(page.getByTestId('studio-list-empty')).toBeVisible();
    const personal = page.getByTestId('studio-personal-ses_vieja');
    await expect(personal).toContainText('Maqueta de antes');
    await expect(personal).toContainText('DE ESTA BANDA');
    await personal.getByTestId('studio-personal-move').click();

    await expect(page.getByTestId('studio-personal-notice')).toContainText('ya la ven los demás integrantes');
    await expect(page.getByTestId('studio-session-ses_vieja')).toContainText('Maqueta de antes');
    await expect(page.getByTestId('studio-personal-ses_vieja')).toHaveCount(0);
    const post = worker.calls.find((c) => c.method === 'POST');
    expect(post?.path).toBe(`/v1/bands/${SHARED}/studio/ses_vieja/import`);
    expect(worker.sessions.has(`${SHARED}/ses_vieja`)).toBe(true);
    expect(worker.sessions.has('me/ses_vieja')).toBe(false);
  });

  test('banda compartida: una sesión que solo está en este equipo sale como SOLO TÚ LA VES y COMPARTIR CON LA BANDA la sube', async ({ page }) => {
    const SHARED = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    const worker = new FakeStudioWorker();
    const fake = new FakeSupabase();
    const personal = workspaceWith('band_daniel_01', 'Banda de Daniel', ['Tema A']);
    fake.workspaces.push({ user_id: USER.id, workspace: personal, updated_at: fake.now() });
    // La banda compartida conserva los ids de canción de la personal (remapBandId).
    const shared = workspaceWith(SHARED, 'Banda compartida', ['Tema A']);
    shared.songsMap[SHARED] = personal.songsMap.band_daniel_01;
    fake.bands.push({ id: SHARED, owner_id: USER.id, updated_at: fake.now(), content: shared });
    fake.members.push({ band_id: SHARED, email: USER.email, role: 'Owner', name: 'Daniel Castaneda', instrument: 'Guitarra', created_at: fake.now() });
    await worker.install(page);
    await enableStudio(page);
    await signInWithFakeCloud(page, fake);
    await page.getByTestId('band-switcher').click();
    await page.locator('.hub-popover-item').filter({ hasText: 'Banda de Daniel' }).click();
    await expect(page.getByTestId('band-switcher')).toContainText('Banda de Daniel');

    // En la banda personal: sesión de "Tema A" con un audio; queda en este equipo.
    await openStudioHome(page);
    // Queda claro que es personal y a qué banda compartida cambiarse.
    await expect(page.getByTestId('studio-space')).toHaveAttribute('data-space', 'personal');
    await expect(page.getByTestId('studio-personal-hint')).toContainText('Banda compartida');
    await page.getByTestId('studio-new-song').selectOption({ label: 'Tema A' });
    const stems = page.getByTestId('studio-new-stems');
    if (await stems.count()) await stems.uncheck();
    await page.getByTestId('studio-new-title').fill('Maqueta personal');
    await page.getByTestId('studio-create').click();
    await expect(page.getByTestId('studio-workspace')).toBeVisible();
    await expect(page.getByTestId('studio-import')).toBeEnabled();
    await importWav(page, 'Riff.wav', 1, 330);
    await page.getByTestId('studio-back').click();
    await expect(page.getByTestId('studio-home')).toBeVisible();
    expect(worker.sessions.size).toBe(0);

    await page.getByTestId('band-switcher').click();
    await page.locator('.hub-popover-item').filter({ hasText: 'Banda compartida' }).click();
    await expect(page.getByTestId('band-switcher')).toContainText('Banda compartida');
    await openStudioHome(page);
    await expect(page.getByTestId('studio-space')).toHaveAttribute('data-space', 'shared');
    await expect(page.getByTestId('studio-personal-hint')).toHaveCount(0);
    const row = page.locator('[data-testid^="studio-session-ses_"]').filter({ hasText: 'Maqueta personal' });
    await expect(row.getByTestId('studio-session-private')).toHaveText('SOLO TÚ LA VES');
    await row.getByTestId('studio-session-share').click();

    await expect(row.getByTestId('studio-session-private')).toHaveCount(0, { timeout: 20_000 });
    await expect(row).toContainText('NUBE');
    const [key] = [...worker.sessions.keys()];
    expect(key.startsWith(`${SHARED}/`)).toBe(true);
    expect(worker.sessions.get(key)!.doc.assets).toHaveLength(1);
    const puts = worker.calls.filter((c) => c.method === 'PUT');
    // Primero el audio y después el documento, creando sin pisar nada.
    expect(puts).toHaveLength(2);
    expect(puts[0].path).toMatch(new RegExp(`^/v1/bands/${SHARED}/studio/ses_[^/]+/assets/ast_[^/]+\\.wav$`));
    expect(puts[1].path).toMatch(new RegExp(`^/v1/bands/${SHARED}/studio/ses_[^/]+/session$`));
    expect(puts[1].ifNoneMatch).toBe('*');
  });

  test('con sesión de nube: GUARDAR sube el audio y después el documento al Worker simulado', async ({ page }) => {
    const worker = new FakeStudioWorker();
    const fake = new FakeSupabase();
    fake.workspaces.push({ user_id: USER.id, workspace: workspaceWith('band_daniel_01', 'Banda de Daniel', ['Tema A']), updated_at: fake.now() });
    await worker.install(page);
    await enableStudio(page);
    await signInWithFakeCloud(page, fake);
    await expect(page.getByTestId('band-switcher')).toContainText('Banda de Daniel');

    await openStudioHome(page);
    await expect.poll(() => worker.calls.some((c) => c.method === 'GET' && /\/studio$/.test(c.path))).toBe(true);
    await createFreeSession(page, 'Maqueta en la nube');
    await importWav(page, 'Riff.wav', 2, 330);

    const save = page.getByTestId('studio-save');
    await expect(save).toBeEnabled();
    await save.click();
    await expect.poll(() => worker.sessions.size, { timeout: 20_000 }).toBe(1);
    await expect(page.getByTestId('studio-save-status')).toHaveText('GUARDADO EN LA NUBE');
    await expect(page.getByTestId('studio-conflict')).toHaveCount(0);
    await expect(page.getByTestId('studio-cloud-error')).toHaveCount(0);

    const puts = worker.calls.filter((c) => c.method === 'PUT');
    expect(puts.length).toBe(2);
    expect(puts[0].path).toMatch(/\/assets\/ast_[A-Za-z0-9_-]+\.wav$/);
    expect(puts[1].path).toMatch(/\/session$/);
    // Crear es condicional: nunca se pisa una sesion que ya exista en la nube.
    expect(puts[1].ifNoneMatch).toBe('*');
    const [stored] = [...worker.sessions.values()];
    expect(stored.doc.title).toBe('Maqueta en la nube');
    expect(stored.doc.assets).toHaveLength(1);
    expect(stored.doc.tracks).toHaveLength(1);
    expect([...worker.assets.values()]).toEqual([stored.doc.assets[0].size]);
    // Ningun trabajo de IA se lanza por guardar.
    expect(worker.calls.some((c) => c.method === 'POST')).toBe(false);
  });

  test('con conexión IndexedDB v2 retenida por otra pestaña congelada: lista sesiones previas, las abre y crea nuevas sin colgarse', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await enableStudio(page);
    await enterDemo(page);

    // Simula otra pestaña congelada que mantiene abierta `bandait_studio` en v2 (sin almacen `vcs`)
    // y no responde a `onversionchange`, provocando `onblocked` al pedir `indexedDB.open(..., 3)`.
    await page.evaluate(async () => {
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('bandait_studio', 2);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('peaks')) {
            const peaks = db.createObjectStore('peaks', { keyPath: 'key' });
            peaks.createIndex('sessionId', 'sessionId', { unique: false });
          }
          if (!db.objectStoreNames.contains('files')) {
            const files = db.createObjectStore('files', { keyPath: 'key' });
            files.createIndex('sessionId', 'sessionId', { unique: false });
          }
          if (!db.objectStoreNames.contains('chats')) db.createObjectStore('chats', { keyPath: 'sessionId' });
        };
        req.onsuccess = () => {
          const db = req.result;
          // Intencionalmente SIN db.onversionchange: retiene el candado v2 igual que una pestaña congelada.
          (window as unknown as { __frozenV2Db?: IDBDatabase }).__frozenV2Db = db;
          const tx = db.transaction('sessions', 'readwrite');
          tx.objectStore('sessions').put({
            id: 'ses_v2_previa',
            band: 'me',
            title: 'Sesión previa en v2',
            songId: null,
            updatedAt: '2026-11-26T10:00:00.000Z',
            savedAt: '2026-11-26T10:00:00.000Z',
            etag: null,
            dirty: true,
            cloudUpdatedAt: null,
            doc: {
              version: 2,
              id: 'ses_v2_previa',
              title: 'Sesión previa en v2',
              song_id: null,
              bpm: 120,
              beats_per_bar: 4,
              key: null,
              sample_rate: 48000,
              latency_offset_ms: 0,
              updated_at: '2026-11-26T10:00:00.000Z',
              updated_by: null,
              assets: [],
              tracks: [],
              markers: [],
              master: {
                volume_db: 0,
                fx: [{ type: 'limiter', bypass: false, params: { ceiling_db: -1, release_ms: 100 } }],
                reverb: { decay_s: 1.8, return_db: -12 },
              },
            },
          });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      });
    });

    await openStudioHome(page);
    await expect(page.getByTestId('studio-session-ses_v2_previa')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('studio-list-loading')).toHaveCount(0);

    // Abrir la sesion existente en la base v2 compartida.
    await page.getByTestId('studio-session-ses_v2_previa').getByTestId('studio-open').click();
    await expect(page.getByTestId('studio-workspace')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('studio-title')).toHaveValue('Sesión previa en v2');
    await expect(page.getByTestId('studio-status')).toHaveText('DETENIDO');

    // Volver al catalogo y crear una sesion nueva sin quedar atrapado en "CREANDO...".
    await page.getByTestId('studio-back').click();
    await expect(page.getByTestId('studio-home')).toBeVisible({ timeout: 10_000 });
    await createFreeSession(page, 'Sesión nueva sobre v2');
    await page.getByTestId('studio-back').click();
    await expect(page.getByTestId('studio-list')).toContainText('Sesión nueva sobre v2', { timeout: 10_000 });

    await page.evaluate(() => {
      (window as unknown as { __frozenV2Db?: IDBDatabase }).__frozenV2Db?.close();
    });
    expect(pageErrors).toEqual([]);
  });

  test('con nube colgada tras compartir banda: conserva sesiones previas al compartir, las muestra de inmediato y CREAR SESIÓN no se queda en CREANDO...', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const fake = new FakeSupabase();
    fake.workspaces.push({
      user_id: USER.id,
      workspace: workspaceWith('band_personal_01', 'Banda Compartida Estudio', ['Tema Compartido']),
      updated_at: fake.now(),
    });

    let hangWorker = false;
    const pendingTimers = new Set<ReturnType<typeof setTimeout>>();
    await page.route(`${STEMS}/v1/**`, async (route: Route) => {
      if (!hangWorker) {
        if (route.request().method() === 'GET' && /\/studio$/.test(new URL(route.request().url()).pathname)) {
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sessions: [] }) });
          return;
        }
        await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'not_found' }) });
        return;
      }
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          pendingTimers.delete(t);
          resolve();
        }, 25_000);
        pendingTimers.add(t);
      });
      await route.abort('timedout').catch(() => undefined);
    });

    await enableStudio(page);
    await signInWithFakeCloud(page, fake);
    await expect(page.getByTestId('band-switcher')).toContainText('Banda Compartida Estudio');

    // 1. Crear una sesion ligada a "Tema Compartido" mientras la banda aun es personal (band = 'me').
    await openStudioHome(page);
    await page.getByTestId('studio-new-song').selectOption({ label: 'Tema Compartido' });
    await page.getByTestId('studio-new-title').fill('Maqueta antes de compartir');
    await page.getByTestId('studio-create').click();
    await expect(page.getByTestId('studio-workspace')).toBeVisible();
    await page.getByTestId('studio-back').click();
    await expect(page.getByTestId('studio-list')).toContainText('Maqueta antes de compartir');

    // 2. Compartir la banda (su clave pasa de 'me' al nuevo UUID compartido).
    await openView(page, 'band');
    await page.getByTestId('share-band').click();
    await expect(page.getByTestId('sharing-panel')).toContainText('BANDA COMPARTIDA');
    await expect.poll(() => fake.bands.length).toBe(1);

    // 3. Ahora el Worker /v1/** se cuelga: Studio debe seguir mostrando la sesion previa de inmediato (< 3 s)
    //    y permitir crear una sesion nueva sin quedarse atrapado en "CREANDO...".
    hangWorker = true;
    await openStudioHome(page);
    await expect(page.getByTestId('studio-list')).toContainText('Maqueta antes de compartir', { timeout: 3_000 });
    await expect(page.getByTestId('studio-list-loading')).toHaveCount(0);

    await page.getByTestId('studio-new-title').fill('Sesión sin bloqueo de nube');
    await page.getByTestId('studio-create').click();
    await expect(page.getByTestId('studio-workspace')).toBeVisible({ timeout: 8_000 });
    await expect(page.getByTestId('studio-title')).toHaveValue('Sesión sin bloqueo de nube');
    await expect(page.getByTestId('studio-status')).toHaveText('DETENIDO');

    for (const t of pendingTimers) clearTimeout(t);
    expect(pageErrors).toEqual([]);
  });
});
