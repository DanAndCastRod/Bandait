import { test, expect, type Page, type Route } from '@playwright/test';
import { FakeSupabase, USER, signInWithFakeCloud, workspaceWith } from './support/fakeSupabase';

/**
 * E2E de la cancion con cuatro modos (docs/PLAN_CANCION_CUATRO_MODOS.md, fase 1): Escribir, Grabar
 * y el paso entre modos. El Worker (STUDIO_V2.md 8) se simula con page.route: ninguna prueba toca
 * R2, URiT ni Supabase reales. Los versos son de ejemplo.
 */
const STEMS = 'https://stems.e2e.invalid';
const BAND = 'band_daniel_01';

class FakeWriter {
  allowed = false;
  jobs: any[] = [];
  puts: any[] = [];
  /** Respuesta del siguiente trabajo; `hold` lo deja en curso hasta release(). */
  reply: (body: any) => { status?: number; body: unknown } = () => ({ body: result({ reading: 'Sin novedades.' }) });
  hold = false;
  private waiting: Array<() => void> = [];
  release() {
    this.hold = false;
    this.waiting.splice(0).forEach((go) => go());
  }

  async install(page: Page) {
    await page.route(`${STEMS}/**`, (route) => this.handle(route));
  }

  private async handle(route: Route) {
    const req = route.request();
    const cors = {
      'access-control-allow-origin': (await req.headerValue('origin')) ?? 'http://localhost:5173',
      'access-control-allow-methods': 'GET, PUT, POST, DELETE, OPTIONS',
      'access-control-allow-headers': 'Authorization, Content-Type, If-Match, If-None-Match, Range',
      vary: 'Origin',
    };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const json = (status: number, payload: unknown) =>
      route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(payload) }).catch(() => undefined);
    const path = new URL(req.url()).pathname;
    if (/\/writing$/.test(path)) {
      if (req.method() === 'PUT') {
        this.puts.push(req.postDataJSON());
        this.allowed = req.postDataJSON().lyrics_allowed;
      }
      return json(200, { lyrics_allowed: this.allowed, updated_at: null, updated_by: null });
    }
    if (/\/writing\/jobs$/.test(path)) {
      this.jobs.push(req.postDataJSON());
      const { status = 200, body } = this.reply(req.postDataJSON());
      if (this.hold) await new Promise<void>((go) => this.waiting.push(go));
      return json(status, body);
    }
    if (/\/studio$/.test(path)) return json(200, { sessions: [] });
    return json(404, { error: 'no_session' });
  }
}

const result = (extra: Record<string, unknown>) => ({ job_id: 'job_e2e', kind: 'write', status: 'SUCCEEDED', reading: '', ideas: [], options: [], cost_usd: 0.004, ...extra });

async function start(page: Page, sections: unknown[]) {
  const worker = new FakeWriter();
  const fake = new FakeSupabase();
  const workspace = workspaceWith(BAND, 'Banda de Daniel', ['Tema A', 'Tema B']) as any;
  workspace.songsMap[BAND][0].sections = sections;
  fake.workspaces.push({ user_id: USER.id, workspace, updated_at: fake.now() });
  await worker.install(page);
  await signInWithFakeCloud(page, fake);
  await expect(page.getByTestId('band-switcher')).toContainText('Banda de Daniel');
  return { worker, fake };
}

/** Escribir esta a la vista en escritorio y en "Mas" en el telefono. */
async function openWrite(page: Page) {
  const tab = page.getByTestId('tab-write');
  await expect(tab.or(page.getByTestId('tab-more')).first()).toBeVisible();
  if (!(await tab.isVisible())) await page.getByTestId('tab-more').click();
  await page.getByTestId('tab-write').click();
}

const VERSE = { id: 'sec_v1', kind: 'verse', label: 'Estrofa 1', bars: 8, chordpro: '[Am]primer verso de prueba\nsegundo [G]verso de prueba' };
const CHORUS = { id: 'sec_c1', kind: 'chorus', label: 'Coro', bars: 8, chordpro: '' };
const lines = (page: Page) => page.getByTestId('write-sheet').locator('textarea');
const saved = (fake: FakeSupabase) => (fake.workspaces[0].workspace as any).songsMap[BAND][0];

test.describe('Web Admin Hub - La canción con cuatro modos', () => {
  test('escribir conserva los acordes, guarda solo y sobrevive a recargar', async ({ page }) => {
    const { worker, fake } = await start(page, [VERSE, CHORUS]);
    await openWrite(page);
    await page.getByTestId('write-pick').getByRole('button', { name: /Tema A/ }).click();
    await expect(lines(page)).toHaveCount(3);
    await expect(lines(page).nth(1)).toHaveValue('segundo verso de prueba');

    await lines(page).nth(1).fill('segundo verso de ejemplo');
    await lines(page).nth(1).press('End');
    await lines(page).nth(1).press('Enter');
    await expect(lines(page)).toHaveCount(4);
    await expect(lines(page).nth(2)).toBeFocused();
    await page.keyboard.type('tercero');
    await expect(page.getByTestId('write-saved')).toHaveText('Guardado');
    await expect.poll(() => saved(fake).sections[0].chordpro, { timeout: 15_000 }).toBe('[Am]primer verso de prueba\nsegundo [G]verso de ejemplo\ntercero');

    // Retroceso al inicio une con el anterior; pegar varias lineas crea varios versos.
    await lines(page).nth(2).press('Home');
    await lines(page).nth(2).press('Backspace');
    await expect(lines(page).nth(1)).toHaveValue('segundo verso de ejemplotercero');
    await lines(page).nth(2).fill('uno\ndos\ntres');
    await expect(lines(page)).toHaveCount(5);

    // Sin permiso de letras no sale ningun pedido.
    await expect(page.getByTestId('write-allow')).toBeVisible();
    expect(worker.jobs).toHaveLength(0);

    await expect(page.getByTestId('write-saved')).toHaveText('Guardado');
    await page.reload();
    await openWrite(page);
    if (await page.getByTestId('write-pick').isVisible()) await page.getByTestId('write-pick').getByRole('button', { name: /Tema A/ }).click();
    await expect(lines(page)).toHaveCount(5);
    await expect(lines(page).nth(4)).toHaveValue('tres');
  });

  test('la coescritora lee sola tras una pausa, avisa mientras trabaja y nada entra sin aceptar', async ({ page }) => {
    const { worker } = await start(page, [VERSE, CHORUS]);
    await openWrite(page);
    await page.getByTestId('write-pick').getByRole('button', { name: /Tema A/ }).click();
    await page.getByTestId('write-allow').click();
    await expect(page.getByTestId('write-read')).toBeVisible();
    expect(worker.puts).toEqual([{ lyrics_allowed: true }]);
    expect(worker.jobs, 'dar permiso no manda la letra por si solo').toHaveLength(0);

    worker.hold = true;
    worker.reply = () => ({ body: result({ reading: 'El coro espera una respuesta.', ideas: [{ type: 'continue', section: 1, line: null, text: 'verso propuesto', why: 'Responde a la estrofa.' }] }) });
    await lines(page).nth(0).fill('primer verso distinto');
    await expect(page.getByTestId('write-working')).toContainText('Leyendo la letra', { timeout: 10_000 });
    expect(worker.jobs).toHaveLength(1);
    expect(worker.jobs[0]).toMatchObject({ kind: 'write', mode: 'read', target: null });
    expect(JSON.stringify(worker.jobs[0])).not.toContain('Tema B');
    worker.release();

    await expect(page.getByTestId('write-reading')).toHaveText('El coro espera una respuesta.');
    await expect(page.getByTestId('write-working')).toHaveCount(0);
    await expect(lines(page).nth(2)).toHaveValue('');
    await page.getByTestId('write-ideas').getByRole('button', { name: 'Usar' }).click();
    await expect(lines(page).nth(2)).toHaveValue('verso propuesto');
    await page.getByTestId('write-undo').click();
    await expect(lines(page).nth(2)).toHaveValue('');
  });

  test('otra forma de un verso: se cancela, se usa sin perder el acorde y el tope se explica', async ({ page }) => {
    const { worker } = await start(page, [VERSE]);
    worker.allowed = true;
    await openWrite(page);
    await page.getByTestId('write-pick').getByRole('button', { name: /Tema A/ }).click();
    await page.getByTestId('write-level').selectOption('ask');
    await lines(page).nth(0).click();

    worker.hold = true;
    worker.reply = () => ({ body: result({ options: [{ text: 'otra entrada', why: 'Más corta.' }, { text: 'tercera entrada', why: '' }] }) });
    await page.getByTestId('write-rewrite').click();
    await page.getByTestId('write-working').getByRole('button', { name: 'Cancelar' }).click();
    await expect(page.getByTestId('write-working')).toHaveCount(0);
    await expect(page.getByTestId('write-options')).toHaveCount(0);
    worker.release();

    await page.getByTestId('write-rewrite').click();
    await page.getByTestId('write-options').getByRole('button', { name: 'Usar' }).first().click();
    await expect(lines(page).nth(0)).toHaveValue('otra entrada');
    await expect(page.locator('.ws-chords').first()).toHaveText('Am');
    expect(worker.jobs.at(-1)).toMatchObject({ mode: 'rewrite', target: { section: 0, line: 0 } });

    worker.reply = () => ({ status: 429, body: { error: 'quota_exceeded' } });
    await page.getByTestId('write-read').click();
    await expect(page.getByTestId('write-panel').getByRole('alert')).toContainText('tope mensual');
  });

  test('sueltos y esencia se guardan con la canción y la banda', async ({ page }) => {
    const { fake } = await start(page, [VERSE]);
    await openWrite(page);
    await page.getByTestId('write-pick').getByRole('button', { name: /Tema A/ }).click();
    await page.getByTestId('write-tab-loose').click();
    await page.getByTestId('write-loose-input').fill('verso guardado');
    await page.getByTestId('write-loose-input').press('Enter');
    await page.getByTestId('write-tab-essence').click();
    await page.getByTestId('write-intent').fill('Abrir el show');
    await page.getByTestId('write-style').fill('Objetos concretos');
    await page.getByTestId('write-style').blur();
    await expect.poll(() => [saved(fake).looseLines, saved(fake).intent, (fake.workspaces[0].workspace as any).bands[0].writing?.style], { timeout: 15_000 })
      .toEqual([['verso guardado'], 'Abrir el show', 'Objetos concretos']);
  });

  test('la canción se mantiene al pasar por los cuatro modos', async ({ page }) => {
    await start(page, [VERSE]);
    await openWrite(page);
    await page.getByTestId('write-pick').getByRole('button', { name: /Tema A/ }).click();
    const bar = page.getByTestId('song-universe-bar');
    for (const [mode, view] of [['record', 'record-view'], ['studio', 'studio-home'], ['write', 'write-view']] as const) {
      await page.getByTestId(`song-mode-${mode}`).click();
      await expect(page.getByTestId(view)).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId(`song-mode-${mode}`)).toHaveAttribute('aria-current', 'page');
      await expect(bar).toContainText('Tema A');
    }
    await page.getByTestId('song-mode-rehearsal').click();
    await expect(page.getByTestId('song-mode-rehearsal')).toHaveAttribute('aria-current', 'page');
    await expect(bar).toContainText('Tema A');
  });

  test('grabar sin canción crea una y lleva a ponerle letra', async ({ page }) => {
    await start(page, []);
    await openWrite(page);
    await page.getByRole('button', { name: 'Grabar una idea' }).click();
    const record = page.getByTestId('record-view');
    await record.getByRole('button', { name: /GRABAR/i }).click();
    await expect(record.getByRole('button', { name: /DETENER Y GUARDAR/ })).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(1500);
    await record.getByRole('button', { name: /DETENER Y GUARDAR/ }).click();
    await expect(page.getByTestId('record-next')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('song-universe-bar')).toContainText('Idea');
    await page.getByRole('button', { name: 'Ponerle letra' }).click();
    await page.getByTestId('write-add-section').selectOption('verse');
    await expect(lines(page)).toHaveCount(1);
    // Componer abre la sesion que acaba de quedar ligada a la cancion.
    await page.getByTestId('song-mode-studio').click();
    await expect(page.getByTestId('studio-workspace')).toBeVisible({ timeout: 20_000 });
  });

  for (const width of [390, 1180, 1440]) {
    test(`sin desborde horizontal a ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 820 });
      const { worker } = await start(page, [VERSE, CHORUS]);
      worker.allowed = true;
      worker.reply = () => ({ body: result({ reading: 'El coro espera una respuesta.', ideas: [{ type: 'change', section: 0, line: 1, text: 'un verso propuesto bastante más largo que el original', why: 'Cambia la imagen.' }] }) });
      await openWrite(page);
      await page.getByTestId('write-pick').getByRole('button', { name: /Tema A/ }).click();
      if (width === 390) await page.getByTestId('write-open-panel').click();
      await page.getByTestId('write-read').click();
      await expect(page.getByTestId('write-reading')).toBeVisible();
      if (process.env.BANDAIT_SHOTS) await page.screenshot({ path: `${process.env.BANDAIT_SHOTS}/escribir-${width}-panel.png` });
      if (width === 390) await page.keyboard.press('Escape');
      await expect(page.getByTestId('write-inline-idea')).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      if (width === 390) {
        const heights = await page.locator('.sub-mode').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
        expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
      }
      if (process.env.BANDAIT_SHOTS) await page.screenshot({ path: `${process.env.BANDAIT_SHOTS}/escribir-${width}.png` });
    });
  }
});
