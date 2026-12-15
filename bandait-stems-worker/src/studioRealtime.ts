// Emision best-effort de eventos de colaboracion del Estudio DAW hacia Supabase Realtime
// mediante su API HTTP Broadcast (POST {SUPABASE_URL}/realtime/v1/api/broadcast).
// Permite que una escritura hecha desde el Worker (MCP Etapa 2) se refleje en vivo en el Hub Web
// (bandait-leader-web/src/services/studio/studioCollab.ts) sin abrir WebSockets persistentes.

import type { Env, FetchLike } from './types.ts';

const BROADCAST_TIMEOUT_MS = 3000;
const BAND_PREFIX = 'bands/';

export type StudioRealtimeEvent =
  | {
    type: 'session_saved';
    sessionId: string;
    etag: string;
    senderId: string;
    senderName: string;
    updatedAt: string;
  }
  | {
    type: 'vcs_updated';
    sessionId: string;
    branch: string;
    commitId: string;
    senderId: string;
    senderName: string;
  };

export interface BroadcastResult {
  sent: boolean;
  status?: number;
  reason?: string;
}

/** Extrae el uuid de banda si `scope` es una banda compartida (`bands/<uuid>`). */
export function sharedBandUuid(scope: string): string | null {
  return scope.startsWith(BAND_PREFIX) ? scope.slice(BAND_PREFIX.length) : null;
}

/**
 * Publica uno o mas `studio_event` en el canal `bandait-studio:<bandUuid>`.
 * Nunca lanza: un fallo de red o de Realtime no debe revertir un guardado ya persistido en R2.
 */
export async function broadcastStudioEvents(
  env: Env,
  fetchFn: FetchLike,
  scope: string,
  events: readonly StudioRealtimeEvent[],
): Promise<BroadcastResult> {
  const bandUuid = sharedBandUuid(scope);
  if (!bandUuid) return { sent: false, reason: 'personal_workspace' };
  if (!events.length) return { sent: false, reason: 'empty' };
  const baseUrl = (env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const apiKey = (env.SUPABASE_REALTIME_KEY || env.SUPABASE_ANON_KEY || '').trim();
  if (!baseUrl || !apiKey) return { sent: false, reason: 'not_configured' };

  const topic = `bandait-studio:${bandUuid}`;
  const messages = events.map((payload) => ({ topic, event: 'studio_event', payload }));
  const init: RequestInit = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: apiKey,
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ messages }),
  };
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    init.signal = AbortSignal.timeout(BROADCAST_TIMEOUT_MS);
  }
  try {
    const res = await fetchFn(`${baseUrl}/realtime/v1/api/broadcast`, init);
    return { sent: res.ok, status: res.status };
  } catch {
    return { sent: false, reason: 'network_error' };
  }
}
