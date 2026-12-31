import { test, expect, Page, WebSocketRoute } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { installFakeYoutube, ytSetTime, ytState } from './support/fakeYoutube';

/**
 * Follower: estudio de la grabacion de referencia (docs/PLAN_REFERENCIA_COVERS_YOUTUBE.md).
 * El lider se simula como en e2e/follower.spec.ts (Engine.IO v4 / Socket.IO v5 por
 * page.routeWebSocket) y sirve GET /songs/song_01.json con la fixture `song_content_youtube_ref`
 * (CONTRACT_V3 9.1). El reproductor de YouTube es falso (support/fakeYoutube.ts): sin red real.
 */

type Json = Record<string, unknown>;

const FIXTURES = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../bandait-protocol/fixtures/v3_messages.json'), 'utf-8'),
) as Record<string, Json>;
const SETLIST = (FIXTURES.state_playing as { setlist: Json[] }).setlist;
const LEADER_INSTANCE_ID = '7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

async function mockLeader(page: Page): Promise<{ joins: () => number }> {
  const t0 = performance.now();
  const leaderNs = () => Math.round((5_000_000 + (performance.now() - t0)) * 1e6);
  let joins = 0;
  await page.route('**/songs/*.json', (route) => {
    const song = FIXTURES.song_content_youtube_ref;
    return route.request().url().endsWith(`/songs/${song.song_id}.json`)
      ? route.fulfill({ json: song, headers: { 'access-control-allow-origin': '*', etag: `"${song.content_etag}"` } })
      : route.fulfill({ status: 404, body: 'No encontrado', headers: { 'access-control-allow-origin': '*' } });
  });
  await page.routeWebSocket(/\/socket\.io\//, (ws: WebSocketRoute) => {
    ws.send('0' + JSON.stringify({ sid: 'e2e-engine', upgrades: [], pingInterval: 60000, pingTimeout: 60000, maxPayload: 1e6 }));
    ws.onMessage((raw) => {
      const m = typeof raw === 'string' ? raw : raw.toString();
      if (m.startsWith('40')) {
        ws.send('40' + JSON.stringify({ sid: 'e2e-socket' }));
        return;
      }
      const packet = /^42(\d*)(\[[\s\S]*\])$/.exec(m);
      if (!packet) return;
      const ackId = packet[1];
      const [event, payload] = JSON.parse(packet[2]) as [string, Json];
      const ack = (data: Json) => {
        if (ackId !== '') ws.send(`43${ackId}${JSON.stringify([data])}`);
      };
      if (event === 'join_session') {
        joins += 1;
        ack({ status: 'joined', session_id: payload.session_id, protocol_version: 3, leader_instance_id: LEADER_INSTANCE_ID, leader_time_ns: leaderNs() });
        ws.send('42' + JSON.stringify(['full_state', {
          protocol_version: 3, leader_instance_id: LEADER_INSTANCE_ID, session_id: payload.session_id, status: 'IDLE', state_version: 1,
          current_song_id: 'song_01', current_order_index: 0, bpm: 120, beats_per_bar: 4, anchor_ns: null, bar_offset: 1,
          paused_bar: null, leader_time_ns: leaderNs(), setlist: SETLIST, last_command: null,
        }]));
      } else if (event === 'sync_request') {
        ack({ client_send_ms: payload.client_send_ms, leader_time_ns: leaderNs() });
      }
    });
  });
  return { joins: () => joins };
}

test.describe('Follower: estudio de la referencia de YouTube', () => {
  test('la tarima no monta el reproductor; ESTUDIAR lo abre con bucle A-B y 0,75x y volver no corta la sesion', async ({ page }) => {
    await installFakeYoutube(page);
    const leader = await mockLeader(page);
    await page.goto('/?session=ensayo&ip=127.0.0.1&port=4599&auto=1');

    await expect(page.locator('.prompter-song-name')).toHaveText('Intro');
    await expect(page.locator('.cp-section-name')).toHaveText('INTRO');
    // Tarima: nada de YouTube.
    await expect(page.getByTestId('yt-player')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __yt: { videoId: string } }).__yt.videoId)).toBe('');

    await page.getByTestId('stage-study').click();
    const view = page.getByTestId('study-view');
    await expect(view).toBeVisible();
    await expect(view.getByTestId('study-song').first()).toHaveAttribute('aria-pressed', 'true');
    const player = view.getByTestId('yt-player');
    await expect(player).toHaveAttribute('data-phase', 'ready');
    await expect(player).toHaveAttribute('data-video-id', 'dQw4w9WgXcQ');
    await expect(view).toContainText('Canal de Prueba');
    expect((await ytState(page)).videoId).toBe('dQw4w9WgXcQ');

    await ytSetTime(page, 20);
    await player.getByTestId('yt-mark-a').click();
    await ytSetTime(page, 25);
    await player.getByTestId('yt-mark-b').click();
    await player.getByTestId('yt-play').click();
    await expect.poll(async () => (await ytState(page)).seeks).toContain(20);
    await player.getByTestId('yt-rate-0.75').click();
    expect((await ytState(page)).rate).toBe(0.75);

    // Una cancion sin referencia (la fixture solo la tiene song_01).
    await view.getByTestId('study-song').nth(1).click();
    await expect(view.getByTestId('yt-player')).toHaveCount(0);
    await expect(view.getByTestId('study-failed').or(view.getByTestId('study-no-ref')).or(view.getByTestId('study-loading'))).toBeVisible();

    await view.getByTestId('study-back').click();
    await expect(page.locator('.prompter-song-name')).toHaveText('Intro');
    await expect(page.getByTestId('yt-player')).toHaveCount(0);
    expect(leader.joins()).toBe(1);
  });

  test('sin internet: avisa "sin conexion" y el escenario sigue', async ({ page, context }) => {
    await installFakeYoutube(page);
    await mockLeader(page);
    await page.goto('/?session=ensayo&ip=127.0.0.1&port=4599&auto=1');
    await expect(page.locator('.prompter-song-name')).toHaveText('Intro');
    await context.setOffline(true);
    await page.getByTestId('stage-study').click();
    const player = page.getByTestId('study-view').getByTestId('yt-player');
    await expect(player).toHaveAttribute('data-phase', 'offline');
    await expect(player.getByTestId('yt-status')).toContainText('Sin conexión');
    await context.setOffline(false);
    await expect(player).toHaveAttribute('data-phase', 'ready');
  });
});
