/**
 * Pedido de abrir una sesion concreta del Estudio desde otra vista (la ficha de la cancion).
 * Quien navega deja el pedido y cambia a la vista del Estudio; la pantalla de inicio del Estudio
 * lo toma cuando ya tiene su lista de sesiones y abre esa sesion como si se hubiera tocado en la
 * lista. Vive en memoria del modulo: no sobrevive a recargar la pagina, a proposito.
 */
export interface StudioOpenRequest {
  sessionId: string
  /** Banda del Hub en la que se pidio: en otra banda el pedido no aplica. */
  bandId: string | null
  at: number
}

/** Un pedido viejo (la vista del Estudio nunca se abrio) se descarta. */
const MAX_AGE_MS = 60_000

let pending: StudioOpenRequest | null = null

export function requestStudioSession(sessionId: string, bandId: string | null, now: number = Date.now()): void {
  pending = sessionId ? { sessionId, bandId, at: now } : null
}

/** El pedido vigente para esta banda, sin consumirlo. */
export function peekStudioSession(bandId: string | null, now: number = Date.now()): StudioOpenRequest | null {
  if (!pending) return null
  if (now - pending.at > MAX_AGE_MS || pending.bandId !== bandId) {
    pending = null
    return null
  }
  return pending
}

export function clearStudioSession(): void {
  pending = null
}
