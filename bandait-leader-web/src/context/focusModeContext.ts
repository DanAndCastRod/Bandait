import { createContext, useContext } from 'react'

/**
 * Pantalla completa del Hub (HubShell): esconde el riel, la cabecera y la barra del movil para
 * que la vista activa ocupe todo, y pide al navegador su modo de pantalla completa si lo tiene
 * (en iPhone no existe para paginas; ahi solo se esconde el marco del Hub).
 */
export interface FocusModeApi {
  /** true mientras la vista ocupa toda la pantalla. */
  focus: boolean
  /** Entra o sale. */
  toggle: () => void
  /** Sale (no hace nada si no estaba). */
  exit: () => void
}

const NOOP: FocusModeApi = { focus: false, toggle: () => undefined, exit: () => undefined }

export const FocusModeContext = createContext<FocusModeApi>(NOOP)

export function useFocusMode(): FocusModeApi {
  return useContext(FocusModeContext)
}

type FullscreenDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void }
type FullscreenEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void }

/** Elemento en pantalla completa del navegador (con el prefijo de Safari), o null. */
export function browserFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null
  const doc = document as FullscreenDoc
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null
}

/** Pide la pantalla completa del navegador. Nunca lanza: sin soporte o sin permiso, no pasa nada. */
export async function requestBrowserFullscreen(): Promise<boolean> {
  if (typeof document === 'undefined') return false
  const el = document.documentElement as FullscreenEl
  try {
    if (el.requestFullscreen) {
      await el.requestFullscreen({ navigationUI: 'hide' })
      return true
    }
    if (el.webkitRequestFullscreen) {
      await el.webkitRequestFullscreen()
      return true
    }
  } catch {
    // Sin gesto del usuario, en un iframe sin permiso o en iPhone: queda solo el modo del Hub.
  }
  return false
}

/** Sale de la pantalla completa del navegador si estaba. Nunca lanza. */
export async function exitBrowserFullscreen(): Promise<void> {
  if (!browserFullscreenElement()) return
  const doc = document as FullscreenDoc
  try {
    if (doc.exitFullscreen) await doc.exitFullscreen()
    else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen()
  } catch {
    // Ya habia salido.
  }
}
