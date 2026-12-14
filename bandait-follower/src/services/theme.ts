/**
 * Tema de la PWA. Grafito (2026-10-30) es el predeterminado: la paleta del lider y del hub,
 * sin blanco puro ni acentos saturados sobre negro, que cansaban la vista en escenario.
 * OLED Tarima (#000000 puro + cian #00FFFF) queda disponible como conmutador directo en tarima.
 */
export type ThemeStyle = 'theme-grafito' | 'theme-oled' | 'theme-swiss' | 'theme-milspec' | 'theme-tokyo' | 'theme-concert'

export const DEFAULT_THEME: ThemeStyle = 'theme-grafito'
export const OLED_THEME: ThemeStyle = 'theme-oled'
export const THEME_KEY = 'bandait_theme'
/** Marca de que la preferencia ya paso por la migracion a Grafito. */
export const THEME_MIGRATED_KEY = 'bandait_theme_grafito'

const KNOWN: readonly ThemeStyle[] = ['theme-grafito', 'theme-oled', 'theme-swiss', 'theme-milspec', 'theme-tokyo', 'theme-concert']

export const THEME_META_COLORS: Record<ThemeStyle, string> = {
  'theme-grafito': '#15181C',
  'theme-oled': '#000000',
  'theme-swiss': '#0A0C10',
  'theme-milspec': '#05070A',
  'theme-tokyo': '#02060A',
  'theme-concert': '#0A0708',
}

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/**
 * Tema guardado. Hasta 2026-10-30 la app guardaba 'theme-swiss' apenas abria (era el
 * predeterminado), asi que un 'theme-swiss' sin la marca de migracion no es una eleccion:
 * pasa a Grafito una sola vez. Un tema elegido a proposito (oled, milspec, tokyo, concert) se respeta.
 */
export function resolveTheme(storage: StorageLike | null): ThemeStyle {
  try {
    if (!storage) return DEFAULT_THEME
    const saved = storage.getItem(THEME_KEY) as ThemeStyle | null
    const migrated = storage.getItem(THEME_MIGRATED_KEY) === '1'
    if (!migrated) {
      storage.setItem(THEME_MIGRATED_KEY, '1')
      if (!saved || saved === 'theme-swiss') {
        storage.setItem(THEME_KEY, DEFAULT_THEME)
        return DEFAULT_THEME
      }
    }
    return saved && KNOWN.includes(saved) ? saved : DEFAULT_THEME
  } catch {
    return DEFAULT_THEME
  }
}

export function saveTheme(theme: ThemeStyle, storage: StorageLike | null = browserStorage()): void {
  try {
    if (!storage) return
    storage.setItem(THEME_MIGRATED_KEY, '1')
    storage.setItem(THEME_KEY, theme)
  } catch {
    // Storage blocked: the theme still applies for this session.
  }
}

export function applyTheme(theme: ThemeStyle): void {
  if (typeof document === 'undefined') return
  document.body.className = theme
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) {
    meta.setAttribute('content', THEME_META_COLORS[theme] ?? THEME_META_COLORS[DEFAULT_THEME])
  }
}

export function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}
