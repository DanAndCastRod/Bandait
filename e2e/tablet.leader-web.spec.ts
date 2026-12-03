import { test, expect, type Page } from '@playwright/test';
import { openView } from './support/hubNav';

/**
 * Estudio en tablet y pantalla completa (diseno "Estudio DAW en tablet"): modo tactil forzado con
 * la preferencia de AJUSTES (el Chromium de las pruebas no informa puntero grueso), vistas de
 * practica, mantener presionado un clip con toques reales (CDP) y pantalla completa en cualquier
 * vista. Datos del modo demo (seedData): "Medianoche en Pereira" trae secciones, letra y acordes.
 */

function wav(seconds: number, freq: number, rate = 8000): Buffer {
  const samples = Math.round(seconds * rate);
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 8000), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

async function enterDemo(page: Page) {
  await page.goto('/');
  await page.getByTestId('demo-toggle').click();
  await page.getByTestId('demo-profiles').getByRole('button', { name: /Carlos Mendoza/ }).click();
  await expect(page.getByTestId('hub-logo')).toBeVisible();
}

/** Interfaz tactil forzada (AJUSTES > ESTUDIO > Interfaz en tablet: Tactil), antes de cargar el hub. */
async function forceTouchUi(page: Page) {
  await page.addInitScript(() => localStorage.setItem('bandait_studio_prefs', JSON.stringify({ recordingOnLeave: 'continue', touchUi: 'touch' })));
}

async function createSongSession(page: Page, title: string) {
  await openView(page, 'studio');
  await expect(page.getByTestId('studio-home')).toBeVisible();
  await page.getByTestId('studio-new-song').selectOption({ label: 'Medianoche en Pereira' });
  const stems = page.getByTestId('studio-new-stems');
  if (await stems.count()) await stems.uncheck();
  await page.getByTestId('studio-new-title').fill(title);
  await page.getByTestId('studio-create').click();
  await expect(page.getByTestId('studio-workspace')).toBeVisible();
  await expect(page.getByTestId('studio-import')).toBeEnabled();
}

test.describe('Web Admin Hub - pantalla completa', () => {
  test('cualquier vista entra y sale de pantalla completa: el riel se esconde y vuelve', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterDemo(page);
    await openView(page, 'songs');
    const rail = page.locator('#hub-rail');
    await expect(rail).toBeVisible();
    await page.getByTestId('focus-toggle').click();
    await expect(rail).toBeHidden();
    await expect(page.locator('.hub-shell')).toHaveAttribute('data-focus', 'true');
    await page.getByTestId('focus-exit').click();
    await expect(rail).toBeVisible();
    await expect(page.locator('.hub-shell')).not.toHaveAttribute('data-focus', 'true');
  });

  test('en el telefono el boton de la cabecera esconde la barra inferior', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enterDemo(page);
    const nav = page.locator('.hub-mobile-nav');
    await expect(nav).toBeVisible();
    await page.getByTestId('focus-toggle').click();
    await expect(nav).toBeHidden();
    await page.getByTestId('focus-exit').click();
    await expect(nav).toBeVisible();
  });
});

test.describe('Web Admin Hub - Estudio en tablet', () => {
  test('horizontal: controles de 44 px, transporte abajo, panel como cajon, pantalla completa y vistas de practica', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1180, height: 820 });
    await forceTouchUi(page);
    await enterDemo(page);
    await createSongSession(page, 'Tablet e2e');
    const workspace = page.getByTestId('studio-workspace');
    await expect(workspace).toHaveAttribute('data-touch', 'true');

    // Todo lo que se toca mide 44 px o mas; el transporte queda debajo de la linea de tiempo.
    const save = await page.getByTestId('studio-save').boundingBox();
    expect(save!.height).toBeGreaterThanOrEqual(44);
    const transport = await page.getByTestId('studio-transport').boundingBox();
    const timeline = await page.getByTestId('studio-timeline').boundingBox();
    expect(transport!.y).toBeGreaterThan(timeline!.y);

    // El panel se abre como cajon: la linea de tiempo no pierde ancho.
    await page.getByTestId('studio-tab-device').click();
    await expect(page.getByTestId('studio-dock')).toBeVisible();
    const withDock = await page.getByTestId('studio-timeline').boundingBox();
    expect(Math.abs(withDock!.width - timeline!.width)).toBeLessThan(2);
    await page.getByTestId('studio-dock-collapse').click();

    // Pantalla completa desde la cabecera del Estudio.
    await page.getByTestId('studio-focus-toggle').click();
    await expect(page.locator('#hub-rail')).toBeHidden();
    await page.getByTestId('studio-focus-toggle').click();
    await expect(page.locator('#hub-rail')).toBeVisible();

    // COMPASES: acordes de la cancion por beat; tocar un compas lo repite.
    await page.getByTestId('studio-view-bars').click();
    const barsView = page.getByTestId('studio-practice-bars');
    await expect(barsView).toBeVisible();
    await expect(page.getByTestId('studio-timeline')).toBeHidden();
    const bars = barsView.getByTestId('studio-bar');
    expect(await bars.count()).toBeGreaterThanOrEqual(32);
    await expect(bars.nth(0).locator('.stu-beat').first()).toHaveText('Am');
    await expect(bars.nth(4)).toContainText('Medianoche en Pereira');
    await bars.nth(4).locator('.stu-pbar-beats').click();
    await expect(bars.nth(4)).toHaveAttribute('data-loop', 'true');
    await expect(page.getByTestId('studio-practice-loop-clear')).toBeVisible();
    await page.getByTestId('studio-practice-loop-clear').click();
    await expect(bars.nth(4)).not.toHaveAttribute('data-loop', 'true');

    // LETRA: tocar el compas 5 llevo el cabezal al inicio de la Estrofa 1: esa linea es la actual
    // y la de la intro ya paso.
    await page.getByTestId('studio-view-lyrics').click();
    const lyrics = page.getByTestId('studio-practice-lyrics');
    await expect(lyrics).toBeVisible();
    await expect(lyrics.getByTestId('studio-lyric-line').first()).toHaveAttribute('data-state', 'past');
    await expect(lyrics.locator('[data-testid="studio-lyric-line"][data-state="now"]')).toContainText('Medianoche en');
    await expect(lyrics).toContainText('la ciudad no');
    await expect(lyrics).toContainText('Solo de guitarra');

    // Diagramas: el acorde del compas 5 (Am) en guitarra y el siguiente (F, con cejilla); con
    // TECLADO, las notas en el piano; la eleccion se recuerda.
    const now = page.getByTestId('studio-chord-now');
    await expect(now).toContainText('Am');
    await expect(now.getByTestId('chord-guitar')).toBeVisible();
    await expect(page.getByTestId('studio-chord-next')).toContainText('F');
    await page.getByTestId('studio-chord-keys').click();
    await expect(now.getByTestId('chord-keyboard')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('bandait_studio_chord_instrument'))).toBe('keys');
    await page.getByTestId('studio-chord-guitar').click();

    // MEZCLA: la consola a todo el ancho; plegarla vuelve al arreglo.
    await page.getByTestId('studio-view-mix').click();
    await expect(page.getByTestId('studio-timeline')).toBeHidden();
    await expect(workspace).toHaveAttribute('data-console', 'open');
    await page.getByTestId('studio-view-arrange').click();
    await expect(page.getByTestId('studio-timeline')).toBeVisible();
  });

  test('vertical: los paneles suben como hoja inferior', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await forceTouchUi(page);
    await enterDemo(page);
    await createSongSession(page, 'Vertical e2e');
    await page.getByTestId('studio-tab-device').click();
    const dock = page.getByTestId('studio-dock');
    await expect(dock).toBeVisible();
    const box = await dock.boundingBox();
    expect(Math.round(box!.y + box!.height)).toBeGreaterThanOrEqual(1178);
    expect(box!.width).toBeGreaterThan(800);
  });
});

test.describe('Web Admin Hub - gestos en tablet', () => {
  test.use({ hasTouch: true });

  test('mantener presionado un clip abre sus acciones; Duplicar deja dos clips', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1180, height: 820 });
    await forceTouchUi(page);
    await enterDemo(page);
    await createSongSession(page, 'Gestos e2e');
    await page.getByTestId('studio-import-input').setInputFiles({ name: 'Riff.wav', mimeType: 'audio/wav', buffer: wav(4, 330) });
    const track = page.locator('[data-testid^="studio-track-"]').first();
    await expect(track).toHaveAttribute('data-clips', '1');

    const canvas = page.getByTestId('studio-canvas');
    const box = (await canvas.boundingBox())!;
    const x = Math.round(box.x + 40);
    const y = Math.round(box.y + 46 + 40); // regla de 46 px y la mitad de la primera pista
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await page.waitForTimeout(800);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    const menu = page.getByTestId('studio-clip-menu');
    await expect(menu).toBeVisible();
    await menu.getByTestId('studio-clip-menu-duplicate').click();
    await expect(menu).toHaveCount(0);
    await expect(track).toHaveAttribute('data-clips', '2');
  });
});

test.describe('Web Admin Hub - sesion del Estudio desde la ficha de la cancion', () => {
  test('tocar una sesion en la ficha la abre en el Estudio, aunque haya otra abierta', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterDemo(page);
    // Dos sesiones de la misma cancion: la primera se deja en la lista y la segunda queda abierta.
    await createSongSession(page, 'Ficha A e2e');
    await page.getByTestId('studio-back').click();
    await expect(page.getByTestId('studio-home')).toBeVisible();
    await createSongSession(page, 'Ficha B e2e');
    await expect(page.getByTestId('studio-title')).toHaveValue('Ficha B e2e');

    await openView(page, 'songs');
    await page.getByTestId('song-card').filter({ hasText: 'Medianoche en Pereira' }).getByTestId('song-open-detail').click();
    const sessions = page.getByTestId('song-detail-session');
    await expect(sessions).toHaveCount(2);
    await sessions.filter({ hasText: 'Ficha A e2e' }).click();

    await expect(page.getByTestId('studio-workspace')).toBeVisible();
    await expect(page.getByTestId('studio-title')).toHaveValue('Ficha A e2e');
  });
});

test.describe('Web Admin Hub - selector de bandas y ajustes de tablet', () => {
  test('el selector dice que la banda es personal; AJUSTES > ESTUDIO guarda la interfaz en tablet', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterDemo(page);
    await expect(page.getByTestId('band-switcher')).toHaveAttribute('data-shared', 'false');
    await page.getByTestId('band-switcher').click();
    await expect(page.getByTestId('band-kind').first()).toContainText('Personal · solo tú la ves');
    await page.keyboard.press('Escape');

    await openView(page, 'settings');
    await page.getByTestId('settings-section-studio').click();
    await expect(page.getByTestId('studio-settings-touch-auto')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('studio-settings-touch-touch').click();
    await expect(page.getByTestId('studio-settings-touch-touch')).toHaveAttribute('aria-checked', 'true');
    const stored = await page.evaluate(() => localStorage.getItem('bandait_studio_prefs'));
    expect(JSON.parse(stored ?? '{}').touchUi).toBe('touch');
  });
});
