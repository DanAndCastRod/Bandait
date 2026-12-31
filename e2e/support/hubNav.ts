import { expect, type Page } from '@playwright/test';

/**
 * Navegacion del shell Web 3.0 del hub (components/shell/HubShell.tsx). En escritorio las 7 vistas
 * estan en el rail; en movil Ensayo, Canciones y Setlists estan en la barra inferior y el resto en
 * la hoja "Mas". `tracks` es la antigua PISTAS: Canciones y Stems > STEMS Y PISTAS, hoy el panel de
 * gestion de los stems de la banda (sin reproductor: los stems se importan en la ficha de cada
 * cancion y se practican en Ensayo). Pulsar el segmento cierra la ficha que estuviera abierta.
 */
export type HubViewId = 'write' | 'studio' | 'rehearsal' | 'songs' | 'tracks' | 'setlists' | 'band' | 'settings';

export async function openView(page: Page, view: HubViewId): Promise<void> {
  const target = view === 'tracks' ? 'songs' : view;
  const tab = page.getByTestId(`tab-${target}`);
  // Tras entrar (p. ej. mientras baja el workspace de la nube) el shell puede tardar en aparecer:
  // esperar a la pestana o al boton "Mas" antes de decidir.
  await expect(tab.or(page.getByTestId('tab-more')).first()).toBeVisible();
  if (!(await tab.isVisible())) await page.getByTestId('tab-more').click();
  await page.getByTestId(`tab-${target}`).click();
  if (view === 'tracks') await page.getByTestId('songs-segment-stems').click();
  else if (view === 'songs') await page.getByTestId('songs-segment-library').click();
}
