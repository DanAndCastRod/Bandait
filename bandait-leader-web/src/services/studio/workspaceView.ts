/**
 * Vista del espacio de trabajo del Estudio (diseno "Estudio DAW en tablet"): las mismas pistas y
 * el mismo transporte, leidos de cuatro maneras. Se recuerda por navegador.
 */
export type StudioWorkspaceView = 'arrange' | 'mix' | 'lyrics' | 'bars'

export const STUDIO_WORKSPACE_VIEWS: ReadonlyArray<{ id: StudioWorkspaceView; label: string; hint: string }> = [
  { id: 'arrange', label: 'ARREGLO', hint: 'Línea de tiempo: pistas, clips y edición' },
  { id: 'mix', label: 'MEZCLA', hint: 'La consola a todo el ancho' },
  { id: 'lyrics', label: 'LETRA', hint: 'La letra y los acordes de la canción al compás' },
  { id: 'bars', label: 'COMPASES', hint: 'Cada compás con sus pulsos y su acorde; tocar uno lo repite' },
]

export const STUDIO_VIEW_STORAGE_KEY = 'bandait_studio_view'

export function parseStudioView(raw: unknown): StudioWorkspaceView {
  return raw === 'mix' || raw === 'lyrics' || raw === 'bars' ? raw : 'arrange'
}

export function readStudioView(): StudioWorkspaceView {
  try {
    return typeof localStorage === 'undefined' ? 'arrange' : parseStudioView(localStorage.getItem(STUDIO_VIEW_STORAGE_KEY))
  } catch {
    return 'arrange'
  }
}

export function writeStudioView(view: StudioWorkspaceView): void {
  try {
    localStorage.setItem(STUDIO_VIEW_STORAGE_KEY, view)
  } catch {
    // Sin almacenamiento: dura lo que la pestana.
  }
}
