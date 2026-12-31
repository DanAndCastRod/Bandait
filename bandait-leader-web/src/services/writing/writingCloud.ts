/**
 * Cliente de la coescritora (bandait-protocol/STUDIO_V2.md 8): permiso de letras de la banda y
 * trabajo `write`. El Worker comprueba el permiso en cada pedido; aqui solo se muestra.
 */
import type { CloudTarget } from '../stemCloud.ts'

const MESSAGES: Record<string, string> = {
  missing_token: 'Tu sesión de nube no está activa. Vuelve a entrar con Google.',
  invalid_token: 'Tu sesión de nube venció. Vuelve a entrar con Google.',
  not_a_member: 'No eres integrante de esta banda en la nube.',
  not_an_editor: 'Solo el Owner o el Director musical pueden pedir ideas a la coescritora.',
  not_the_owner: 'Solo el Owner de la banda puede cambiar el permiso de las letras.',
  not_a_spender: 'Tu cuenta no puede lanzar trabajos de IA en esta banda.',
  lyrics_not_allowed: 'La banda no ha permitido que la coescritora lea sus letras.',
  quota_exceeded: 'La banda llegó al tope mensual de la coescritora. Puedes seguir escribiendo sin ella.',
  provider_unavailable: 'La coescritora no está disponible en este momento.',
  not_found: 'La coescritora todavía no está activa en la nube de Bandait.',
  network: 'No hay conexión con la coescritora. Lo que escribes se guarda igual.',
  bad_response: 'La coescritora respondió algo que no se pudo leer. Intenta de nuevo.',
  cancelled: 'Cancelado.',
}

export class WritingError extends Error {
  readonly code: string
  constructor(code: string, message = MESSAGES[code] ?? 'La coescritora no pudo responder. Intenta de nuevo en un momento.') {
    super(message)
    this.code = code
  }
}

const TIMEOUT_MS = 90_000

async function call(target: CloudTarget, path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const token = await target.getToken()
  if (!token) throw new WritingError('missing_token')
  const abort = new AbortController()
  const cancel = () => abort.abort()
  if (signal?.aborted) cancel()
  signal?.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(cancel, TIMEOUT_MS)
  let res: Response
  let body: Record<string, unknown> | null
  try {
    const url = `${target.baseUrl.replace(/\/+$/, '')}/v1/bands/${encodeURIComponent(target.band)}/writing${path}`
    res = await (target.fetchFn ?? fetch)(url, { ...init, signal: abort.signal, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } })
    body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  } catch {
    throw new WritingError(signal?.aborted ? 'cancelled' : 'network')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
  if (signal?.aborted) throw new WritingError('cancelled')
  if (!res.ok) throw new WritingError(typeof body?.error === 'string' ? body.error : `http_${res.status}`)
  if (!body || typeof body !== 'object') throw new WritingError('bad_response')
  return body
}

export interface WritingPermission { allowed: boolean; updatedBy: string | null }

const permissionOf = (b: Record<string, unknown>): WritingPermission => ({
  allowed: b.lyrics_allowed === true,
  updatedBy: typeof b.updated_by === 'string' ? b.updated_by : null,
})

export async function getPermission(target: CloudTarget, signal?: AbortSignal): Promise<WritingPermission> {
  return permissionOf(await call(target, '', {}, signal))
}

export async function setPermission(target: CloudTarget, allowed: boolean): Promise<WritingPermission> {
  return permissionOf(await call(target, '', { method: 'PUT', body: JSON.stringify({ lyrics_allowed: allowed }) }))
}

/** Resultado crudo: las ideas se ligan a la cancion con placeIdeas(). */
export interface WriteReply { reading: string; ideas: unknown; options: Array<{ text: string; why: string }> }

export async function requestWrite(target: CloudTarget, request: Record<string, unknown>, signal?: AbortSignal): Promise<WriteReply> {
  const b = await call(target, '/jobs', { method: 'POST', body: JSON.stringify(request) }, signal)
  if (b.status === 'FAILED') throw new WritingError('failed', typeof b.error === 'string' ? b.error : undefined)
  if (b.status !== 'SUCCEEDED') throw new WritingError('bad_response')
  const options = (Array.isArray(b.options) ? b.options : []).flatMap((o: { text?: unknown; why?: unknown } | null) =>
    typeof o?.text === 'string' && o.text ? [{ text: o.text, why: typeof o.why === 'string' ? o.why : '' }] : [],
  )
  return { reading: typeof b.reading === 'string' ? b.reading : '', ideas: b.ideas, options }
}
