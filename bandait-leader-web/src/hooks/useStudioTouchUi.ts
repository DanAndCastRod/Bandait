import { useSyncExternalStore } from 'react'
import { readStudioPrefs, STUDIO_PREFS_EVENT, touchUiActive } from '../services/studio/studioPrefs'

const COARSE = '(pointer: coarse)'
const ANY_HOVER = '(any-hover: hover)'

function matches(query: string): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches
  } catch {
    return false
  }
}

function snapshot(): boolean {
  if (typeof window === 'undefined') return false
  return touchUiActive(readStudioPrefs().touchUi, { width: window.innerWidth, coarse: matches(COARSE), anyHover: matches(ANY_HOVER) })
}

function subscribe(listener: () => void): () => void {
  const queries = [COARSE, ANY_HOVER].map((q) => {
    try {
      return window.matchMedia(q)
    } catch {
      return null
    }
  })
  queries.forEach((mq) => mq?.addEventListener('change', listener))
  window.addEventListener('resize', listener)
  window.addEventListener(STUDIO_PREFS_EVENT, listener)
  window.addEventListener('storage', listener)
  return () => {
    queries.forEach((mq) => mq?.removeEventListener('change', listener))
    window.removeEventListener('resize', listener)
    window.removeEventListener(STUDIO_PREFS_EVENT, listener)
    window.removeEventListener('storage', listener)
  }
}

/**
 * true mientras el Estudio debe usar la interfaz tactil de tablet (services/studio/studioPrefs.ts,
 * touchUiActive). Cambia en vivo: al girar la tablet, al conectar un trackpad o al cambiar la
 * opcion en AJUSTES > ESTUDIO.
 */
export function useStudioTouchUi(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false)
}
