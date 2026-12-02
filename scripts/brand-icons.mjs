// Genera los iconos de todas las superficies de Bandait desde design-system/brand/*.svg
// (la marca de dos barras del Hub). Uso, desde la raiz: node scripts/brand-icons.mjs
// Rasteriza con el Chromium de Playwright (ya instalado para los e2e) y arma el .ico del lider
// a mano (contenedor ICO con entradas PNG, valido desde Windows Vista).
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const brand = join(root, 'design-system', 'brand');
const svg = (name) => readFileSync(join(brand, name), 'utf8');

async function render(page, markup, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<!doctype html><html><body style="margin:0;background:transparent">` +
      markup.replace('<svg ', `<svg width="${size}" height="${size}" `) +
      `</body></html>`
  );
  return page.locator('svg').screenshot({ omitBackground: true, type: 'png' });
}

function ico(pngs) {
  // ICONDIR (6 bytes) + ICONDIRENTRY (16 bytes cada una) + datos PNG.
  const header = Buffer.alloc(6 + 16 * pngs.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  let offset = header.length;
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt8(0, e + 2);
    header.writeUInt8(0, e + 3);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(data.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...pngs.map((p) => p.data)]);
}

function write(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
  console.log(`[brand-icons] ${path.slice(root.length + 1)}`);
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const mark = svg('bandait-mark.svg');
  const maskable = svg('bandait-mark-maskable.svg');
  const favicon = svg('bandait-favicon.svg');

  const png = {};
  for (const size of [16, 24, 32, 48, 64, 128, 180, 192, 256, 512]) png[size] = await render(page, size <= 48 ? favicon : mark, size);
  const mask192 = await render(page, maskable, 192);
  const mask512 = await render(page, maskable, 512);

  // Hub (bandait-leader-web/public -> landing/hub con npm run build:landing)
  const hub = join(root, 'bandait-leader-web', 'public');
  copyFileSync(join(brand, 'bandait-favicon.svg'), join(hub, 'favicon.svg'));
  write(join(hub, 'icon-192.png'), png[192]);
  write(join(hub, 'icon-512.png'), png[512]);
  write(join(hub, 'icon-maskable-192.png'), mask192);
  write(join(hub, 'icon-maskable-512.png'), mask512);
  write(join(hub, 'apple-touch-icon.png'), png[180]);

  // App de musicos (follower PWA: la que Android instala como app)
  const follower = join(root, 'bandait-follower', 'public');
  copyFileSync(join(brand, 'bandait-favicon.svg'), join(follower, 'favicon.svg'));
  write(join(follower, 'icon-192x192.png'), png[192]);
  write(join(follower, 'icon-512x512.png'), png[512]);
  write(join(follower, 'icon-maskable-192.png'), mask192);
  write(join(follower, 'icon-maskable-512.png'), mask512);
  write(join(follower, 'apple-touch-icon.png'), png[180]);

  // Lider de escritorio (ventana, barra de tareas y el .exe de PyInstaller)
  write(join(root, 'bandait-leader', 'resources', 'icon.ico'), ico([16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, data: png[size] }))));
  write(join(root, 'bandait-leader', 'resources', 'icon.png'), png[256]);

  // Pagina web
  copyFileSync(join(brand, 'bandait-favicon.svg'), join(root, 'landing', 'favicon.svg'));
  write(join(root, 'landing', 'apple-touch-icon.png'), png[180]);
  write(join(root, 'landing', 'og-mark.png'), png[512]);
} finally {
  await browser.close();
}
