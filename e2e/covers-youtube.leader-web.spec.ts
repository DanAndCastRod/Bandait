import { test, expect, type Page, type Route } from '@playwright/test';
import { FakeSupabase, USER, signInWithFakeCloud, workspaceWith } from './support/fakeSupabase';
import { openView } from './support/hubNav';
import { installFakeYoutube, ytSetTime, ytState } from './support/fakeYoutube';

/**
 * Referencia de YouTube para estudiar covers (docs/PLAN_REFERENCIA_COVERS_YOUTUBE.md): buscar
 * desde la ficha (Worker bandait-stems SIMULADO con page.route), elegir, verla guardada en la nube
 * de la banda, estudiar con bucle A-B y 0,75x, pegar un enlace cuando la busqueda no esta
 * configurada, estudiarla en Ensayo e importar audio desde un enlace de Drive para separar.
 * El reproductor de YouTube es falso (support/fakeYoutube.ts): nada sale a la red.
 */

const STEMS = 'https://stems.e2e.invalid';
const BAND = 'band_daniel_01';
const VIDEO = 'dQw4w9WgXcQ';
const OTHER = 'aBcDeFgHiJk';

interface WorkerCalls {
  paths: string[];
}

async function installWorker(page: Page, opts: { search: 'ok' | 'not_configured' }): Promise<WorkerCalls> {
  const calls: WorkerCalls = { paths: [] };
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Expose-Headers': 'X-Bandait-Filename' };
  await page.route(`${STEMS}/**`, async (route: Route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    calls.paths.push(`${url.pathname}${url.search}`);
    if (url.pathname === '/v1/youtube/search') {
      if (opts.search === 'not_configured') {
        return route.fulfill({ status: 503, headers: cors, contentType: 'application/json', body: JSON.stringify({ error: 'youtube_not_configured' }) });
      }
      return route.fulfill({
        status: 200,
        headers: cors,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            { video_id: VIDEO, title: 'Tema A (en vivo)', channel: 'Artista Oficial', thumbnail: null },
            { video_id: OTHER, title: 'Tema A cover', channel: 'Otro canal', thumbnail: null },
          ],
        }),
      });
    }
    if (url.pathname === '/v1/link-audio') {
      return route.fulfill({
        status: 200,
        headers: { ...cors, 'Content-Type': 'audio/mpeg', 'X-Bandait-Filename': 'Tema A ensayo.mp3' },
        body: Buffer.from([0xff, 0xfb, 0x90, 0x00, 1, 2, 3, 4]),
      });
    }
    return route.fulfill({ status: 404, headers: cors, contentType: 'application/json', body: JSON.stringify({ error: 'no_stems' }) });
  });
  return calls;
}

async function signIn(page: Page, search: 'ok' | 'not_configured') {
  const fake = new FakeSupabase();
  fake.workspaces.push({ user_id: USER.id, workspace: workspaceWith(BAND, 'Banda de Daniel', ['Tema A']), updated_at: fake.now() });
  await installFakeYoutube(page);
  const calls = await installWorker(page, { search });
  await signInWithFakeCloud(page, fake);
  await expect(page.getByTestId('band-switcher')).toContainText('Banda de Daniel');
  return { fake, calls };
}

async function openTemaA(page: Page) {
  await openView(page, 'songs');
  await page.getByTestId('song-card').filter({ hasText: 'Tema A' }).getByTestId('song-open-detail').click();
  await expect(page.getByTestId('song-detail-title')).toHaveText('Tema A');
}

function savedRef(fake: FakeSupabase): unknown {
  const ws = fake.workspaces.find((r) => r.user_id === USER.id)?.workspace;
  return ws?.songsMap?.[BAND]?.[0]?.youtubeRef ?? null;
}

test.describe('Referencia de YouTube para covers', () => {
  test('ficha: busca, elige, queda en la nube y se estudia con bucle A-B y 0,75x', async ({ page }) => {
    const { fake, calls } = await signIn(page, 'ok');
    await openTemaA(page);

    const card = page.getByTestId('song-detail-reference');
    await expect(card.getByTestId('yt-search-input')).toHaveValue('Tema A Artista');
    await card.getByTestId('yt-search').click();
    await expect(card.getByTestId('yt-search-hit')).toHaveCount(2);
    expect(calls.paths).toContain('/v1/youtube/search?q=Tema%20A%20Artista');
    await card.getByTestId('yt-search-hit').first().click();

    const player = card.getByTestId('yt-player');
    await expect(player).toHaveAttribute('data-phase', 'ready');
    await expect(player).toHaveAttribute('data-video-id', VIDEO);
    await expect(card).toContainText('Artista Oficial');

    // Guardada en el workspace de la nube: otro equipo de la banda la recibe al sincronizar.
    await expect.poll(() => savedRef(fake), { timeout: 15000 }).toEqual({ videoId: VIDEO, title: 'Tema A (en vivo)', channel: 'Artista Oficial' });

    // Bucle A-B: A en 10 s, B en 14 s; al pasar B vuelve a A.
    await ytSetTime(page, 10);
    await player.getByTestId('yt-mark-a').click();
    await ytSetTime(page, 14);
    await player.getByTestId('yt-mark-b').click();
    await expect(player.getByTestId('yt-loop')).toHaveAttribute('aria-pressed', 'true');
    await expect(player.getByTestId('yt-mark-a')).toContainText('0:10');
    await expect(player.getByTestId('yt-mark-b')).toContainText('0:14');
    await player.getByTestId('yt-play').click();
    await expect.poll(async () => (await ytState(page)).seeks).toContain(10);
    expect((await ytState(page)).playing).toBe(true);

    await player.getByTestId('yt-rate-0.75').click();
    await expect(player.getByTestId('yt-rate-0.75')).toHaveAttribute('aria-pressed', 'true');
    expect((await ytState(page)).rate).toBe(0.75);

    // El bucle queda en este equipo al volver a la ficha.
    await player.getByTestId('yt-play').click();
    await openTemaA(page);
    await expect(page.getByTestId('song-detail-reference').getByTestId('yt-mark-b')).toContainText('0:14');

    // Ensayo: un cover sin stems tambien se estudia (ENSAYAR desde la ficha).
    await page.getByTestId('song-detail-rehearse').click();
    const reh = page.getByTestId('rehearsal-reference');
    await expect(reh).toBeVisible();
    await expect(reh.getByTestId('yt-player')).toHaveCount(0); // cerrada: sin iframe hasta abrirla
    await reh.getByTestId('rehearsal-reference-toggle').click();
    await expect(reh.getByTestId('yt-player')).toHaveAttribute('data-phase', 'ready');
    await reh.getByTestId('yt-rate-0.75').click();
    expect((await ytState(page)).rate).toBe(0.75);
  });

  test('sin clave de YouTube en el Worker: aviso claro y pegar enlace (youtu.be con t=)', async ({ page }) => {
    const { fake } = await signIn(page, 'not_configured');
    await openTemaA(page);
    const card = page.getByTestId('song-detail-reference');
    await card.getByTestId('yt-search').click();
    await expect(card.getByTestId('yt-search-error')).toContainText('Pega el enlace');

    await card.getByTestId('yt-link-input').fill('https://open.spotify.com/track/abc');
    await card.getByTestId('yt-link-save').click();
    await expect(card.getByTestId('yt-link-error')).toBeVisible();

    await card.getByTestId('yt-link-input').fill(`https://youtu.be/${OTHER}?t=42`);
    await card.getByTestId('yt-link-save').click();
    await expect(card.getByTestId('yt-player')).toHaveAttribute('data-video-id', OTHER);
    expect((await ytState(page)).videoId).toBe(OTHER);
    await expect.poll(() => savedRef(fake), { timeout: 15000 }).toEqual({ videoId: OTHER, title: '', channel: '', startS: 42 });

    await card.getByTestId('yt-ref-remove').click();
    await expect(card.getByTestId('yt-player')).toHaveCount(0);
    await expect.poll(() => savedRef(fake), { timeout: 15000 }).toBeNull();
  });

  test('stems: importa el audio desde un enlace de Drive y lo pasa a SUBIR Y SEPARAR', async ({ page }) => {
    const { calls } = await signIn(page, 'ok');
    await openTemaA(page);
    const split = page.getByTestId('split-upload');
    await expect(split).toBeVisible();
    // Sin pedir la separacion de verdad: la cola falla en la subida simulada (404), pero el audio
    // del enlace ya entro al mismo flujo que un archivo local.
    await split.getByTestId('split-link-input').fill('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing');
    await split.getByTestId('split-link-import').click();
    await expect.poll(() => calls.paths.find((p) => p.startsWith('/v1/link-audio'))).toBe(
      `/v1/link-audio?url=${encodeURIComponent('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing')}`,
    );
    await expect(split).not.toHaveAttribute('data-phase', 'idle');
    await expect(split.getByTestId('split-link-input')).toHaveValue('');
  });
});
