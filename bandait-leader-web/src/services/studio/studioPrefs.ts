/**
 * Preferencias del Estudio que dependen del equipo (no viajan con el workspace ni con la sesion).
 *
 * `recordingOnLeave`: que hace una toma en curso cuando el musico sale de la vista del Estudio.
 *  - 'continue' (por defecto, decision de Daniel Castaneda del 2026-11-26): la toma sigue
 *    grabando en segundo plano; el audio global es dueno del motor y no se corta.
 *  - 'stop': la toma se detiene al salir y lo grabado queda como clip, igual que al pulsar REC.
 *
 * Se guarda en localStorage (con try/catch: navegacion privada o almacenamiento bloqueado dejan
 * el valor por defecto) y avisa con un evento para que las pantallas abiertas se enteren.
 */

export type RecordingOnLeave = 'continue' | 'stop'

/**
 * Interfaz del Estudio en tablet:
 *  - 'auto' (por defecto): tactil en pantallas de 768 a 1366 px que se usan con el dedo o el
 *    lapiz (puntero grueso y sin cursor que flote); un iPad con trackpad sigue en escritorio.
 *  - 'touch': siempre tactil (de 768 px para arriba).
 *  - 'desktop': nunca tactil.
 * Debajo de 768 px manda la interfaz del telefono (5 superficies), sea cual sea esta opcion.
 */
export type TouchUiPref = 'auto' | 'touch' | 'desktop'

export interface StudioPrefs {
  recordingOnLeave: RecordingOnLeave
  touchUi: TouchUiPref
}

export const STUDIO_PREFS_STORAGE_KEY = 'bandait_studio_prefs'
export const STUDIO_PREFS_EVENT = 'bandait:studio-prefs'

export function defaultStudioPrefs(): StudioPrefs {
  return { recordingOnLeave: 'continue', touchUi: 'auto' }
}

/** Lo que el equipo informa para decidir la interfaz tactil. */
export interface TouchEnvironment {
  /** Ancho de la ventana en px CSS. */
  width: number
  /** (pointer: coarse): el puntero principal es un dedo o un lapiz. */
  coarse: boolean
  /** (any-hover: hover): hay algun puntero que flota (raton, trackpad). */
  anyHover: boolean
}

/** Ancho desde el que manda la tablet (por debajo, el telefono) y hasta el que se decide sola. */
export const TOUCH_MIN_WIDTH = 768
export const TOUCH_AUTO_MAX_WIDTH = 1366

/** true si el Estudio debe usar la interfaz tactil de tablet. */
export function touchUiActive(pref: TouchUiPref, env: TouchEnvironment): boolean {
  if (env.width < TOUCH_MIN_WIDTH) return false
  if (pref === 'touch') return true
  if (pref === 'desktop') return false
  return env.coarse && !env.anyHover && env.width <= TOUCH_AUTO_MAX_WIDTH
}

/** Lectura tolerante: cualquier valor desconocido o dañado toma el valor por defecto. */
export function parseStudioPrefs(raw: unknown): StudioPrefs {
  const prefs = defaultStudioPrefs()
  let value: unknown = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      return prefs
    }
  }
  if (!value || typeof value !== 'object') return prefs
  const onLeave = (value as Record<string, unknown>).recordingOnLeave
  if (onLeave === 'continue' || onLeave === 'stop') prefs.recordingOnLeave = onLeave
  const touch = (value as Record<string, unknown>).touchUi
  if (touch === 'auto' || touch === 'touch' || touch === 'desktop') prefs.touchUi = touch
  return prefs
}

export function readStudioPrefs(): StudioPrefs {
  try {
    if (typeof localStorage === 'undefined') return defaultStudioPrefs()
    return parseStudioPrefs(localStorage.getItem(STUDIO_PREFS_STORAGE_KEY))
  } catch {
    return defaultStudioPrefs()
  }
}

export function writeStudioPrefs(patch: Partial<StudioPrefs>): StudioPrefs {
  const next = parseStudioPrefs({ ...readStudioPrefs(), ...patch })
  try {
    localStorage.setItem(STUDIO_PREFS_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Sin almacenamiento: dura lo que la pestana.
  }
  try {
    window.dispatchEvent(new CustomEvent(STUDIO_PREFS_EVENT, { detail: next }))
  } catch {
    // Fuera del navegador (pruebas de node): no hay a quien avisar.
  }
  return next
}

/** Decide si hay que detener la toma al salir de la vista del Estudio. */
export function shouldStopRecordingOnLeave(prefs: StudioPrefs, recording: boolean): boolean {
  return recording && prefs.recordingOnLeave === 'stop'
}
