import { test, expect, type Page, type Route } from '@playwright/test';
import { openView } from './support/hubNav';

/**
 * SYNC RELEVEN (components/RelevenSyncModal.tsx) contra una API de Releven simulada: nunca toca
 * api.releven.cc. Cubre lo que rompia la migracion del catalogo de [SIC]: una cancion que ya esta
 * en Bandait con otra grafia del titulo no se duplica ni cambia de id, y el envio muestra campo a
 * campo lo que cambiaria en Releven.
 */

const API = 'https://releven.e2e.invalid';
const SYNC = `${API}/api/core/tracks/bandait-sync/`;

async function enterDemo(page: Page) {
  await page.goto('/');
  await page.getByTestId('demo-toggle').click();
  await page.getByTestId('demo-profiles').getByRole('button', { name: /Carlos Mendoza/ }).click();
  await expect(page.getByTestId('hub-logo')).toBeVisible();
}

async function storedSongs(page: Page): Promise<Array<{ id: string; title: string; stage?: string }>> {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('bandait_workspace_'));
    if (!key) return [];
    const ws = JSON.parse(localStorage.getItem(key) as string);
    return Object.values(ws.songsMap ?? {}).flat() as Array<{ id: string; title: string; stage?: string }>;
  });
}

/** Abre SYNC RELEVEN y entra con usuario y contrasena contra el login simulado. */
async function openSync(page: Page) {
  const logins: unknown[] = [];
  await page.route(`${API}/api/auth/login/`, async (route: Route) => {
    logins.push(route.request().postDataJSON());
    return route.fulfill({ json: { access: 'acc-e2e', refresh: 'ref-e2e', user: { username: 'daniel' } } });
  });
  await openView(page, 'songs');
  await page.getByRole('button', { name: 'SYNC RELEVEN' }).click();
  const modal = page.getByTestId('releven-sync-modal');
  await expect(modal.getByTestId('releven-sync-order')).toContainText('ENVIAR A RELEVEN antes de traer');
  await modal.getByPlaceholder('https://api.releven.cc').fill(API);

  await expect(modal.getByRole('button', { name: 'TRAER DE RELEVEN' })).toBeDisabled();
  const login = modal.getByTestId('releven-login');
  await login.getByLabel('USUARIO O CORREO DE RELEVEN').fill('daniel');
  await login.getByLabel('CONTRASEÑA').fill('clave-e2e');
  await login.getByRole('button', { name: 'ENTRAR A RELEVEN' }).click();
  await expect(modal.getByTestId('releven-session')).toContainText('CONECTADO COMO daniel');
  expect(logins).toEqual([{ username: 'daniel', password: 'clave-e2e' }]);
  await expect(modal.getByRole('button', { name: 'TRAER DE RELEVEN' })).toBeEnabled();
  return modal;
}

test.describe('Web Admin Hub - SYNC RELEVEN', () => {
  test('TRAER: la cancion que ya existe con otra grafia conserva su id; la nueva se agrega', async ({ page }) => {
    await enterDemo(page);
    await expect.poll(async () => (await storedSongs(page)).some((s) => s.title === 'Medianoche en Pereira')).toBe(true);
    const before = await storedSongs(page);
    const original = before.filter((s) => s.title === 'Medianoche en Pereira');
    expect(original).toHaveLength(1);

    await page.route(`${SYNC}*`, (route: Route) =>
      route.fulfill({
        json: {
          band_slug: 'sic',
          songs: [
            { id: 'sic-medianoche-en-pereira', title: 'Medianoche en Pereira!', origin: 'original', stage: 'publicada', bpm: 200 },
            { id: 'sic-humo', title: 'Humo', origin: 'original', stage: 'idea', bpm: 130 },
          ],
        },
      }),
    );
    const modal = await openSync(page);
    await modal.getByRole('button', { name: 'TRAER DE RELEVEN' }).click();
    await expect(modal).toContainText('+1 nuevas · ~1 actualizadas');
    await modal.getByRole('button', { name: /APLICAR EN BANDAIT/ }).click();

    await expect.poll(async () => (await storedSongs(page)).length).toBe(before.length + 1);
    const after = await storedSongs(page);
    const kept = after.filter((s) => s.title === 'Medianoche en Pereira');
    expect(kept).toHaveLength(1);
    expect(kept[0].id).toBe(original[0].id);
    expect(kept[0].stage).toBe('publicada');
    expect(after.some((s) => s.id === 'sic-medianoche-en-pereira')).toBe(false);
    expect(after.find((s) => s.id === 'sic-humo')?.title).toBe('Humo');
  });

  test('ENVIAR: lee Releven antes, manda su etapa si Bandait no la tiene y muestra el cambio campo a campo', async ({ page }) => {
    await enterDemo(page);
    const posts: Array<{ url: string; body: { songs: Array<{ title: string; origin?: string; stage?: string }> } }> = [];
    const auths: string[] = [];
    await page.route(`${SYNC}*`, async (route: Route) => {
      const req = route.request();
      auths.push((await req.allHeaders()).authorization ?? '');
      if (req.method() === 'GET') {
        return route.fulfill({
          json: { songs: [{ id: 'cover-x-medianoche', title: 'Medianoche en Pereira', origin: 'cover', originalArtist: 'X', stage: 'publicada' }] },
        });
      }
      posts.push({ url: req.url(), body: req.postDataJSON() });
      return route.fulfill({
        json: {
          dry_run: true,
          summary: { added: 0, updated: 1, unchanged: 0, skipped: 0 },
          items: [
            {
              bandait_song_id: 'b-1',
              title: 'Medianoche en Pereira',
              origin: 'cover',
              stage: 'publicada',
              change_type: 'updated',
              diff_fields: { bandait_song_id: { before: 'cover-x-medianoche', after: 'b-1' }, bpm: { before: null, after: 96 } },
            },
          ],
        },
      });
    });
    const modal = await openSync(page);
    await modal.getByRole('button', { name: /ENVIAR A RELEVEN/ }).click();

    const items = modal.getByTestId('releven-push-items');
    await expect(items).toContainText('[~] Medianoche en Pereira (cover/publicada)');
    await expect(items).toContainText('bandait_song_id: cover-x-medianoche → b-1');
    await expect(items).toContainText('bpm: (vacío) → 96');

    expect(posts).toHaveLength(1);
    expect(posts[0].url).toContain('dry_run=1');
    const sent = posts[0].body.songs.find((s) => s.title === 'Medianoche en Pereira');
    expect(sent?.origin).toBe('cover');
    expect(sent?.stage).toBe('publicada');
    expect(auths).toEqual(['Bearer acc-e2e', 'Bearer acc-e2e']);

    // SALIR revoca en Releven y vuelve a pedir usuario y contrasena
    const logouts: unknown[] = [];
    await page.route(`${API}/api/auth/logout/`, (route: Route) => {
      logouts.push(route.request().postDataJSON());
      return route.fulfill({ json: { detail: 'Sesion cerrada correctamente.' } });
    });
    await modal.getByTestId('releven-session').getByRole('button', { name: 'SALIR' }).click();
    await expect(modal.getByTestId('releven-login')).toBeVisible();
    await expect.poll(() => logouts).toEqual([{ refresh: 'ref-e2e' }]);
    expect(await page.evaluate(() => sessionStorage.getItem('bandait.releven.session'))).toBeNull();
  });
});
