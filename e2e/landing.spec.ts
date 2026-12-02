import { test, expect } from '@playwright/test';

/**
 * E2E de la pagina publica estatica (landing/): tablero de mosaicos con la marca y la paleta del
 * Hub. La baseURL se configura en playwright.config.ts (proyecto `landing`).
 */

test.describe('Landing Page', () => {
  test.beforeEach(async ({ page, baseURL }) => {
    await page.goto(baseURL || 'file:///C:/proyectos_personales/Bandait/landing/index.html');
  });

  test('titulo y h1 dicen que es Bandait', async ({ page }) => {
    await expect(page).toHaveTitle(/Bandait/);
    const h1 = page.locator('h1');
    await expect(h1).toHaveCount(1);
    await expect(h1).toContainText('Bandait');
    await expect(h1).toContainText('sincroniza a tu banda en vivo');
  });

  test('la marca de dos barras esta en la fila superior y el favicon es el del Hub', async ({ page }) => {
    await expect(page.locator('.tile-mark .mark')).toBeVisible();
    await expect(page.locator('.tile-mark')).toContainText('Bandait');
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', 'favicon.svg');
  });

  test('cada seccion tiene su titulo y la navegacion lleva a ellas', async ({ page }) => {
    const sections: Array<[string, string]> = [
      ['#montaje', 'Montarlo toma un minuto'],
      ['#tarima', 'Lo que hace en tarima'],
      ['#prueba', 'Pruébalo aquí'],
      ['#hub', 'El Hub de la banda'],
      ['#acceso', 'Empieza con tu banda'],
    ];
    for (const [id, title] of sections) {
      await expect(page.locator(`${id} h2`).first()).toContainText(title);
      await expect(page.locator(`.tile-nav a[href="${id}"]`)).toHaveCount(1);
    }
    await expect(page.locator('#tarima .cell')).toHaveCount(6);
    await expect(page.locator('#montaje .stage')).toHaveCount(3);
  });

  test('acceso: Hub, app de musicos, lider para Windows y manual', async ({ page }) => {
    const access = page.locator('#download');
    await expect(access.locator('a[href="./hub/"]')).toBeVisible();
    await expect(access.locator('a[href="./app/"]')).toBeVisible();
    await expect(page.locator('#downloadWindows')).toHaveAttribute('href', 'https://github.com/DanAndCastRod/Bandait/releases');
    await expect(access.locator('a[href="./hub/?manual=1"]')).toBeVisible();
    await expect(page.locator('.tile-action')).toHaveAttribute('href', './hub/');
  });

  test('el pie lleva la marca, privacidad, GitHub y los creditos de las fotos', async ({ page }) => {
    const footer = page.locator('.footer');
    await expect(footer.locator('a[href="https://github.com/DanAndCastRod/Bandait"]')).toBeVisible();
    await expect(footer.locator('a[href="privacidad/"]')).toBeVisible();
    await expect(footer.locator('.credits')).toContainText('CC BY‑SA 4.0');
  });

  test('tema Grafito: fondo #111316 y acento del Hub', async ({ page }) => {
    const bg = await page.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).toBe('rgb(17, 19, 22)');
    const accent = await page.locator('.tile-accent').first().evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(accent).toBe('rgb(92, 200, 194)');
  });

  test('pruebalo: el monitor cuenta los tiempos, cambia de compas y sigue sin red', async ({ page }) => {
    const beat = page.locator('#demo-beat');
    const seen = new Set<string>();
    for (let i = 0; i < 12 && seen.size < 3; i++) {
      seen.add((await beat.textContent()) ?? '');
      await page.waitForTimeout(150);
    }
    expect(seen.size).toBeGreaterThanOrEqual(2);

    await page.locator('#ctl-meter').selectOption('3');
    await expect(page.locator('#demo-dots i')).toHaveCount(3);
    await page.locator('#ctl-bpm').fill('180');
    await expect(page.locator('#demo-bpm')).toHaveText('180 BPM');

    await page.locator('#ctl-wifi').check();
    await expect(page.locator('#demo-link')).toHaveText('Sin red · sigue en tiempo');
    await expect(page.locator('#demo-stage')).toHaveClass(/offline/);
    const before = await beat.textContent();
    await expect.poll(async () => beat.textContent(), { timeout: 3000 }).not.toBe(before);
    await page.locator('#ctl-wifi').uncheck();
    await expect(page.locator('#demo-link')).toHaveText('Realineado con el líder');
  });

  test('en el telefono el menu abre y cierra', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const toggle = page.locator('.nav-toggle');
    await expect(toggle).toBeVisible();
    await expect(page.locator('#nav-links')).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page.locator('#nav-links a[href="#hub"]').click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});
