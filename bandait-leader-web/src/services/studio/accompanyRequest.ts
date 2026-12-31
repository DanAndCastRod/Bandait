/**
 * Puente entre el copiloto (herramienta `launch_accompany`, STUDIO_V2.md 4.9) y la seccion
 * ACOMPANAR del panel de IA. El copiloto nunca gasta: deja un borrador y la seccion lo cotiza;
 * el usuario confirma con el costo a la vista (mismo flujo de pago que los demas trabajos).
 *
 * Un borrador pendiente se guarda aqui por si la seccion todavia no esta montada.
 */

export interface AccompanyDraft {
  clipId: string
  prompt: string
  key?: string
  bpm?: number
  variants?: number
}

type Listener = (draft: AccompanyDraft) => void

let pending: AccompanyDraft | null = null
const listeners = new Set<Listener>()

export function requestAccompany(draft: AccompanyDraft): void {
  if (listeners.size === 0) {
    pending = draft
    return
  }
  pending = null
  for (const l of listeners) l(draft)
}

/** Se suscribe y recibe en el acto un borrador que haya quedado pendiente. */
export function onAccompanyRequest(listener: Listener): () => void {
  listeners.add(listener)
  if (pending) {
    const draft = pending
    pending = null
    listener(draft)
  }
  return () => {
    listeners.delete(listener)
  }
}
