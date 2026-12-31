// Minimal Workers / R2 types used by this Worker (no @cloudflare/workers-types dependency).

export type R2Body = ReadableStream | ArrayBuffer | Uint8Array | string | null;

export interface R2HTTPMetadata {
  contentType?: string;
}

export interface R2Object {
  key: string;
  size: number;
  etag: string;
  httpEtag: string;
  uploaded: Date;
  httpMetadata?: R2HTTPMetadata;
  customMetadata?: Record<string, string>;
}

export interface R2ObjectBody extends R2Object {
  body: ReadableStream;
  text(): Promise<string>;
}

export interface R2Objects {
  objects: R2Object[];
  truncated: boolean;
  cursor?: string;
  /** With `delimiter`: the "folders" directly under the prefix (each ends with the delimiter). */
  delimitedPrefixes?: string[];
}

/** Conditional write: `put` returns null when the condition fails (nothing is stored). */
export interface R2Conditional {
  /** Store only if the current object has this etag (R2Object.etag, without quotes). */
  etagMatches?: string;
  /** Store only if the current object does not have this etag. */
  etagDoesNotMatch?: string;
}

export interface R2PutOptions {
  httpMetadata?: R2HTTPMetadata;
  customMetadata?: Record<string, string>;
  onlyIf?: R2Conditional | Headers;
}

export interface R2Range {
  offset: number;
  length: number;
}

export interface R2GetOptions {
  range?: R2Range;
}

export interface R2Bucket {
  head(key: string): Promise<R2Object | null>;
  get(key: string, options?: R2GetOptions): Promise<R2ObjectBody | null>;
  put(key: string, value: R2Body, options?: R2PutOptions): Promise<R2Object | null>;
  delete(keys: string | string[]): Promise<void>;
  /**
   * `include: ['customMetadata']` hace que cada objeto listado traiga su customMetadata (lo usa el
   * MCP para filtrar eventos sin leerlos uno por uno). `startAfter`: solo claves posteriores a esa
   * (lo usa el barrido de huerfanos para retomar desde su cursor).
   */
  list(options?: {
    prefix?: string; cursor?: string; limit?: number; delimiter?: string; startAfter?: string;
    include?: ('httpMetadata' | 'customMetadata')[];
  }): Promise<R2Objects>;
  /** Subida por partes (STUDIO_V2.md 3.3). */
  createMultipartUpload(key: string, options?: R2PutOptions): Promise<R2MultipartUpload>;
  /** No consulta a R2: un id desconocido falla recien al usar la subida. */
  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUpload;
}

export interface R2UploadedPart {
  partNumber: number;
  etag: string;
}

export interface R2MultipartUpload {
  readonly key: string;
  readonly uploadId: string;
  uploadPart(partNumber: number, value: ReadableStream | ArrayBuffer | Uint8Array | string): Promise<R2UploadedPart>;
  abort(): Promise<void>;
  complete(parts: R2UploadedPart[]): Promise<R2Object>;
}

/** Lo que el Worker usa del ExecutionContext de Cloudflare. */
export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

/** Lo que el Worker usa del ScheduledController de Cloudflare (cron de wrangler.jsonc). */
export interface ScheduledControllerLike {
  /** Momento programado de la corrida, en ms desde la epoca. */
  scheduledTime: number;
  cron?: string;
}

export interface Env {
  STEMS: R2Bucket;
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  ALLOWED_ORIGINS: string;
  MAX_FILE_MB?: string;
  /** Secret (wrangler secret put): Music AI API key. Without it, analysis answers 503. */
  MUSICAI_API_KEY?: string;
  /**
   * Secreto (wrangler secret put): clave de la YouTube Data API v3 para GET /v1/youtube/search
   * (src/youtube.ts). Sin ella la busqueda responde 503 youtube_not_configured.
   */
  YOUTUBE_API_KEY?: string;
  MUSICAI_WORKFLOW?: string;
  /** Workflow that also separates stems (POST .../analysis?separate=1). */
  MUSICAI_SPLIT_WORKFLOW?: string;
  /** Workflow del trabajo `analyze` del Estudio v2. Vacio: MUSICAI_WORKFLOW (que tambien separa stems). */
  MUSICAI_ANALYZE_WORKFLOW?: string;

  // ---- Estudio (bandait-protocol/STUDIO_V1.md, seccion 8) ----
  /** Workflow de mastering de Music AI (trabajo `master`). Sin el, 503 provider_unavailable. */
  MUSICAI_MASTER_WORKFLOW?: string;
  /**
   * Nombre del parametro del workflow de mastering que recibe el volumen objetivo en LUFS. Depende
   * de como se arme el workflow en el panel de Music AI; sin el, `target_lufs` no se envia.
   */
  MUSICAI_MASTER_LUFS_PARAM?: string;
  /**
   * Secreto opcional: clave de la Gemini API directa, solo para el asistente de texto con
   * ASSIST_PROVIDER=gemini. Desde el 2026-11-19 Lyria pasa por URiT IA y no la usa.
   */
  GEMINI_API_KEY?: string;
  /** Modelo de Lyria para pedidos de hasta 30 s. Por defecto `lyria-3-clip-preview`. */
  LYRIA_CLIP_MODEL?: string;
  /** Modelo de Lyria para pedidos de mas de 30 s. Por defecto `lyria-3.5`. */
  LYRIA_SONG_MODEL?: string;
  /** Secreto (futuro): clave de Suno. Hoy `generate` con `suno` responde 501 aunque exista. */
  SUNO_API_KEY?: string;
  /** Secreto opcional: clave del asistente de mezcla. Con gemini, si falta se usa GEMINI_API_KEY. */
  ASSIST_API_KEY?: string;
  /**
   * Proveedor de texto: `urit` (por defecto, URiT IA), `gemini` (directo) o `anthropic`. Lo usan
   * `assist`, `compose` y `chat` (STUDIO_V2.md 4); `compose` y `chat` no admiten `anthropic` (503).
   */
  ASSIST_PROVIDER?: string;
  /** Modelo del asistente con gemini o anthropic. Con urit no se usa: manda la cadena de URiT. */
  ASSIST_MODEL?: string;
  /** Secreto: token del consumidor en URiT IA (texto con ASSIST_PROVIDER `urit`, y Lyria). Sin el, 503. */
  URIT_AI_TOKEN?: string;
  /** Base de URiT IA. Por defecto `https://ai.urit.services`. */
  URIT_AI_URL?: string;
  /** Consumidor en URiT IA. Por defecto `bandait`. */
  URIT_AI_CONSUMER?: string;
  /** Tope mensual de gasto de IA por banda, en USD. Vacio o ausente: sin tope. */
  STUDIO_MONTHLY_BUDGET_USD?: string;
  /**
   * Tope mensual de gasto de IA de TODO el Worker (todas las bandas y workspaces personales), en
   * USD. Vacio o ausente: sin tope global. El contador vive en `studio/_usage/AAAA-MM.json`.
   */
  STUDIO_GLOBAL_MONTHLY_BUDGET_USD?: string;
  /**
   * Lista de uuid de usuario (separados por coma) que pueden lanzar trabajos de IA. Vacia o
   * ausente: cualquier editor. Con valor, el resto recibe 403 `not_a_spender`.
   */
  STUDIO_SPENDER_UIDS?: string;
  /** Tarifas para estimar el costo (USD). Ver DEFAULT_RATES en src/studioJobs.ts. */
  STUDIO_RATE_MASTER_USD_PER_MIN?: string;
  STUDIO_RATE_SEPARATE_USD_PER_MIN?: string;
  /** Lyria por cancion (URiT IA 4A): clip de 30 s y cancion larga. */
  STUDIO_RATE_LYRIA_CLIP_USD?: string;
  STUDIO_RATE_LYRIA_SONG_USD?: string;
  STUDIO_RATE_ASSIST_USD?: string;
  /** Tarifas de los trabajos de STUDIO_V2.md 4.4 (compose y chat por consulta, analyze por minuto). */
  STUDIO_RATE_COMPOSE_USD?: string;
  /** `write`, la coescritora (STUDIO_V2.md 8): por consulta (0.02 por defecto) y tope mensual propio por banda (5). */
  STUDIO_RATE_WRITE_USD?: string;
  STUDIO_WRITE_MONTHLY_BUDGET_USD?: string;
  STUDIO_RATE_ANALYZE_USD_PER_MIN?: string;
  STUDIO_RATE_CHAT_USD?: string;
  /** Recargo del chat por cada 32 KB completos de cuerpo. */
  STUDIO_RATE_CHAT_USD_PER_32KB?: string;
  /**
   * "1": el chat acepta fragmentos de audio para escuchar (STUDIO_V2.md 4.3.5). Cualquier otro
   * valor (wrangler.jsonc trae "0"): un `audio` en el chat es 503 provider_unavailable. Se prende
   * solo cuando URiT IA acepte audio en /v1/text.
   */
  STUDIO_CHAT_LISTEN?: string;
  /** Recargo del chat por vuelta que escucha un fragmento (por defecto 0.04). */
  STUDIO_RATE_CHAT_LISTEN_USD?: string;
  /** `brief` (STUDIO_V2.md 4.7): por tramo escuchado (por defecto 0.01). */
  STUDIO_RATE_BRIEF_LISTEN_USD?: string;
  /** `brief`: por la sintesis del prompt (por defecto 0.03). */
  STUDIO_RATE_BRIEF_USD?: string;
  /** `separate` con `demucs` (STUDIO_V2.md 4.8): por minuto de audio (por defecto 0.04). */
  STUDIO_RATE_DEMUCS_USD_PER_MIN?: string;
  /** Modelo de Demucs en URiT IA: `htdemucs_ft` (por defecto) o `htdemucs_6s`. */
  STUDIO_DEMUCS_MODEL?: string;
  /** `accompany` (Lyria 4 + Demucs en URiT IA): por variante pedida (por defecto 0.13). */
  STUDIO_RATE_ACCOMPANY_USD_PER_VARIANT?: string;
  /** Modelo de acompañamiento en URiT IA: solo `lyria_4` (por defecto). */
  STUDIO_ACCOMPANY_MODEL?: string;
  /** Secreto (wrangler secret put): clave de API de ElevenLabs para Music v1, SFX y Voice Cues In-Ear. */
  ELEVENLABS_API_KEY?: string;
  /** Base opcional de ElevenLabs (por defecto `https://api.elevenlabs.io`). */
  ELEVENLABS_API_URL?: string;
  /** Modelo de ElevenLabs Music (por defecto `music_v1`). */
  ELEVENLABS_MUSIC_MODEL?: string;
  /** Voz por defecto de ElevenLabs para guia hablada In-Ear (por defecto `onwK4e9ZLuTAKqWW03F9`). */
  ELEVENLABS_VOICE_ID?: string;
  /** Tarifa estimada por minuto para `generate` con `elevenlabs` (por defecto 0.08 USD/min, piso 0.02). */
  STUDIO_RATE_ELEVENLABS_MUSIC_USD_PER_MIN?: string;
  /** Tarifa estimada por efecto en `sfx` con `elevenlabs` (por defecto 0.02 USD). */
  STUDIO_RATE_ELEVENLABS_SFX_USD?: string;
  /** Tarifa estimada por aviso hablado en `voice_cue` con `elevenlabs` (por defecto 0.005 USD). */
  STUDIO_RATE_ELEVENLABS_CUE_USD?: string;
  /** Tarifa estimada por minuto en `isolate` (limpieza vocal / de-bleed) con `elevenlabs` (por defecto 0.05 USD/min, piso 0.015). */
  STUDIO_RATE_ELEVENLABS_ISOLATE_USD_PER_MIN?: string;
  /**
   * Secreto (wrangler secret put): firma de las URL de entrada que se dan a URiT IA
   * (STUDIO_V2.md 3.4). No es una clave de proveedor. Sin el, `demucs` responde 503.
   */
  STUDIO_INPUT_URL_KEY?: string;

  // ---- MCP de operador (docs/PLAN_MCP_BANDAIT_URIT.md, seccion 2; src/mcp.ts) ----
  /**
   * Secreto (wrangler secret put): tokens de acceso a `POST /mcp`, separados por coma. Cada uno es
   * el token tal cual o, mejor, `sha256:<64 hex>` (solo su SHA-256). Vacio o ausente: `/mcp`
   * responde 404. Acceso de operador (Daniel Castaneda y sus agentes): ve todas las bandas.
   * ClipVault: bandait-mcp-token.
   */
  MCP_TOKENS?: string;
  /**
   * Secreto (wrangler secret put): tokens de escritura/colaboracion DAW para `POST /mcp`,
   * separados por coma. Formatos: `<token>`, `sha256:<64 hex>`, `band:<uuid>:sha256:<64 hex>`,
   * `user:<uuid>:sha256:<64 hex>`, o con prefijo `spender:` / `readonly:`.
   * Los tokens globales sin alcance son del operador y pueden lanzar trabajos con `confirm: true`
   * salvo que lleven `nospend:`; los acotados a banda solo gastan si llevan `spender:`.
   */
  MCP_WRITE_TOKENS?: string;
  /**
   * Secreto opcional dedicado para tokens de operador con permiso explicito de gasto en IA via MCP.
   */
  MCP_SPENDER_TOKENS?: string;
  /**
   * Secreto opcional para emitir Broadcast HTTP a Supabase Realtime si los canales pasan a ser
   * privados; si falta, se usa SUPABASE_ANON_KEY.
   */
  SUPABASE_REALTIME_KEY?: string;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Dependencias inyectables para las pruebas del Estudio: reloj e ids. */
export interface StudioDeps {
  now: () => Date;
  /** Id nuevo con prefijo ("job", "ast"): `${prefix}_<12 hexadecimales>`. */
  newId: (prefix: string) => string;
  /**
   * `ctx.waitUntil` del Worker: mantiene viva una promesa aunque el cliente corte la conexion.
   * Ausente en las pruebas que no lo necesitan.
   */
  waitUntil?: (promise: Promise<unknown>) => void;
}
