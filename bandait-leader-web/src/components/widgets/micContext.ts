/** Microfono y AudioContext de las herramientas de bolsillo y del modo Grabar. */
type AudioContextCtor = typeof AudioContext

function audioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null
  return window.AudioContext || (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext || null
}

/** Crea el AudioContext y lo reanuda DENTRO del gesto (iOS solo lo deja sonar o escuchar asi). */
export function contextInGesture(): AudioContext | null {
  const Ctor = audioContextCtor()
  if (!Ctor) return null
  try {
    const ctx = new Ctor()
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
    return ctx
  } catch {
    return null
  }
}

export function closeContext(ctx: AudioContext | null): void {
  if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => undefined)
}

export const MIC_BUSY_TEXT = 'El Estudio está grabando: el micrófono está ocupado hasta que termine la toma.'
