import type { Page } from '@playwright/test';

/**
 * YouTube IFrame Player API SIMULADA para las E2E de la referencia de covers
 * (docs/PLAN_REFERENCIA_COVERS_YOUTUBE.md). Define window.YT antes de cargar la app, asi el
 * reproductor nunca pide https://www.youtube.com/iframe_api; ademas se corta cualquier pedido a
 * YouTube para probar que no hay red real. El tiempo avanza con el reloj del navegador segun la
 * velocidad, y la prueba puede fijarlo con window.__yt.setTime(t).
 *
 * window.__yt registra: videoId, seeks (segundos pedidos con seekTo), rate y playing.
 */
export async function installFakeYoutube(page: Page): Promise<void> {
  await page.route(/^https:\/\/([a-z0-9-]+\.)*(youtube\.com|youtube-nocookie\.com|ytimg\.com)\//, (route) => route.abort());
  await page.addInitScript(() => {
    type Ev = { onReady?: (e: unknown) => void; onStateChange?: (e: unknown) => void; onPlaybackRateChange?: (e: unknown) => void };
    const rec = {
      videoId: '' as string,
      seeks: [] as number[],
      rate: 1,
      playing: false,
      base: 0,
      since: 0,
      setTime(t: number) {
        rec.base = t;
        rec.since = performance.now();
      },
      now(): number {
        return rec.playing ? rec.base + ((performance.now() - rec.since) / 1000) * rec.rate : rec.base;
      },
    };
    (window as unknown as { __yt: typeof rec }).__yt = rec;
    class Player {
      private events: Ev;
      constructor(el: HTMLElement, opts: { videoId: string; playerVars?: { start?: number }; events?: Ev }) {
        this.events = opts.events ?? {};
        rec.videoId = opts.videoId;
        rec.setTime(opts.playerVars?.start ?? 0);
        const frame = document.createElement('div');
        frame.setAttribute('data-testid', 'yt-fake-iframe');
        frame.textContent = `video ${opts.videoId}`;
        el.replaceWith(frame);
        setTimeout(() => this.events.onReady?.({ target: this }), 30);
      }
      playVideo() {
        rec.setTime(rec.now());
        rec.playing = true;
        rec.since = performance.now();
        this.events.onStateChange?.({ data: 1, target: this });
      }
      pauseVideo() {
        rec.setTime(rec.now());
        rec.playing = false;
        this.events.onStateChange?.({ data: 2, target: this });
      }
      seekTo(s: number) {
        rec.seeks.push(s);
        rec.setTime(s);
      }
      getCurrentTime() {
        return rec.now();
      }
      getDuration() {
        return 240;
      }
      getPlayerState() {
        return rec.playing ? 1 : 2;
      }
      setPlaybackRate(r: number) {
        rec.setTime(rec.now());
        rec.rate = r;
        this.events.onPlaybackRateChange?.({ data: r, target: this });
      }
      getPlaybackRate() {
        return rec.rate;
      }
      getAvailablePlaybackRates() {
        return [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
      }
      destroy() {
        rec.playing = false;
      }
    }
    (window as unknown as { YT: unknown }).YT = { Player };
  });
}

export function ytState(page: Page) {
  return page.evaluate(() => {
    const r = (window as unknown as { __yt: { videoId: string; seeks: number[]; rate: number; playing: boolean } }).__yt;
    return { videoId: r.videoId, seeks: [...r.seeks], rate: r.rate, playing: r.playing };
  });
}

export function ytSetTime(page: Page, t: number) {
  return page.evaluate((s) => (window as unknown as { __yt: { setTime(t: number): void } }).__yt.setTime(s), t);
}
