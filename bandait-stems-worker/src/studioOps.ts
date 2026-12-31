// Motor puro de operaciones atomicas por lote sobre un SessionDocument para el MCP Etapa 2.
// Aplica hasta MAX_BATCH_OPS operaciones en memoria y valida el resultado final con
// `validateSession`: si falla cualquier operacion o la validacion final, lanza StudioOpError y no
// se persiste ningun cambio parcial.
//
// Nombres y parametros alineados en snake_case con bandait-protocol/fixtures/studio_chat_tools_v2.json
// mas `set_chords` para los acordes de referencia de STUDIO_V2.md 2.9.

import {
  ASSET_KINDS,
  DRUMS_PRESETS,
  FX_PARAM_SPECS,
  FX_TYPES,
  ID_RE,
  INSTRUMENT_PARAM_SPECS,
  MARKER_KINDS,
  MASTER_ID,
  MAX_ASSETS,
  MAX_BEAT,
  MAX_CLIPS_PER_TRACK,
  MAX_MARKERS,
  MAX_MARKER_LABEL,
  MAX_MIDI_CLIPS_PER_TRACK,
  MAX_NOTES_PER_CLIP,
  MAX_PROMPT,
  MAX_SESSION_CHORDS,
  MAX_SESSION_CHORD_NAME,
  MAX_SESSION_SECONDS,
  MAX_TRACKS,
  MAX_TRACK_NAME,
  MIDI_MIN_CLIP_BEATS,
  MIDI_MIN_NOTE_BEATS,
  PROVIDERS,
  ROLES,
  SYNTH_PRESETS,
  SessionError,
  VOLUME_DB_MAX,
  VOLUME_DB_MIN,
  isAssetFile,
  validateSession,
  type FxType,
  type SessionAsset,
  type SessionAssetSource,
  type SessionChord,
  type SessionClip,
  type SessionDocument,
  type SessionFx,
  type SessionInstrument,
  type SessionMarker,
  type SessionMidiClip,
  type SessionNote,
  type SessionTrack,
} from './studioSession.ts';
import type { StudioDeps } from './types.ts';

export const MAX_BATCH_OPS = 32;

const UNSUPPORTED_DSP_OPS = new Set([
  'auto_master_session',
  'unmask_mix_tracks',
  'generate_click_guide',
  'humanize_midi_clip',
]);

export interface StudioOpCall {
  op: string;
  args?: Record<string, unknown>;
}

export interface AppliedStudioOp {
  index: number;
  op: string;
  summary: string;
  created_id?: string;
}

export interface ApplyStudioOpsResult {
  document: SessionDocument;
  applied: AppliedStudioOp[];
}

export class StudioOpError extends Error {
  readonly opIndex: number;
  readonly op: string;
  readonly code: string;
  readonly detail: string;

  constructor(opIndex: number, op: string, code: string, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'StudioOpError';
    this.opIndex = opIndex;
    this.op = op;
    this.code = code;
    this.detail = detail;
  }
}

export const SUPPORTED_STUDIO_OPS = [
  'set_session_meta',
  'set_master',
  'add_asset',
  'add_audio_track',
  'add_audio_clip',
  'set_clip_take',
  'add_instrument_track',
  'remove_track',
  'set_track_mix',
  'set_track_fx',
  'set_instrument',
  'add_midi_clip',
  'replace_midi_notes',
  'transpose_midi_clip',
  'quantize_midi_clip',
  'move_clip',
  'duplicate_clip',
  'split_clip',
  'delete_clip',
  'set_clip_gain',
  'add_marker',
  'remove_marker',
  'set_chords',
] as const;

type Raw = Record<string, unknown>;

function isObj(v: unknown): v is Raw {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function finiteNum(v: unknown, name: string, idx: number, op: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new StudioOpError(idx, op, 'invalid_arguments', `${name} debe ser un numero finito`);
  }
  return v;
}

function optNum(args: Raw, name: string, idx: number, op: string): number | undefined {
  if (args[name] === undefined) return undefined;
  return finiteNum(args[name], name, idx, op);
}

function reqStr(args: Raw, name: string, idx: number, op: string): string {
  const v = args[name];
  if (typeof v !== 'string' || !v.trim()) {
    throw new StudioOpError(idx, op, 'invalid_arguments', `${name} debe ser un texto no vacio`);
  }
  return v.trim();
}

function optStr(args: Raw, name: string, idx: number, op: string): string | undefined {
  const v = args[name];
  if (v === undefined) return undefined;
  if (typeof v !== 'string') {
    throw new StudioOpError(idx, op, 'invalid_arguments', `${name} debe ser texto`);
  }
  return v.trim();
}

function optBool(args: Raw, name: string, idx: number, op: string): boolean | undefined {
  const v = args[name];
  if (v === undefined) return undefined;
  if (typeof v !== 'boolean') {
    throw new StudioOpError(idx, op, 'invalid_arguments', `${name} debe ser booleano`);
  }
  return v;
}

function defaultInstrumentParams(type: 'synth' | 'drums' | 'sampler'): Record<string, number | string> {
  const params: Record<string, number | string> = {};
  for (const spec of INSTRUMENT_PARAM_SPECS[type]) {
    if (spec.kind === 'number' && spec.omitDefault) continue;
    params[spec.key] = spec.def;
  }
  return params;
}

function defaultFxParams(type: FxType): Record<string, number> {
  const params: Record<string, number> = {};
  for (const spec of FX_PARAM_SPECS[type]) params[spec.key] = spec.def;
  return params;
}

function ensureV2(doc: SessionDocument): void {
  if (doc.version === 2) return;
  doc.version = 2;
  for (const track of doc.tracks) {
    if (!track.kind) track.kind = 'audio';
  }
  if (!doc.markers) doc.markers = [];
}

function isInstrumentTrack(t: SessionTrack): boolean {
  return t.kind === 'instrument';
}

function findTrack(doc: SessionDocument, id: string, idx: number, op: string): SessionTrack {
  const track = doc.tracks.find((t) => t.id === id);
  if (!track) throw new StudioOpError(idx, op, 'not_found', `No existe la pista "${id}"`);
  return track;
}

function findClipLocation(
  doc: SessionDocument,
  clipId: string,
  idx: number,
  op: string,
): { track: SessionTrack; kind: 'audio'; clip: SessionClip; index: number } | { track: SessionTrack; kind: 'midi'; clip: SessionMidiClip; index: number } {
  for (const track of doc.tracks) {
    if (track.clips) {
      const i = track.clips.findIndex((c) => c.id === clipId);
      if (i >= 0) return { track, kind: 'audio', clip: track.clips[i], index: i };
    }
    if (track.midi_clips) {
      const i = track.midi_clips.findIndex((c) => c.id === clipId);
      if (i >= 0) return { track, kind: 'midi', clip: track.midi_clips[i], index: i };
    }
  }
  throw new StudioOpError(idx, op, 'not_found', `No existe el clip "${clipId}"`);
}

function parseNotes(raw: unknown, maxLengthBeats: number, idx: number, op: string): SessionNote[] {
  if (!Array.isArray(raw)) {
    throw new StudioOpError(idx, op, 'invalid_arguments', 'notes debe ser un arreglo');
  }
  if (raw.length > MAX_NOTES_PER_CLIP) {
    throw new StudioOpError(idx, op, 'out_of_range', `notes supera el tope de ${MAX_NOTES_PER_CLIP}`);
  }
  const out: SessionNote[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!isObj(item)) throw new StudioOpError(idx, op, 'invalid_arguments', `notes[${i}] debe ser un objeto`);
    const pitch = Math.round(clamp(finiteNum(item.pitch, `notes[${i}].pitch`, idx, op), 0, 127));
    const start = Math.max(0, finiteNum(item.start, `notes[${i}].start`, idx, op));
    const maxLen = Math.max(MIDI_MIN_NOTE_BEATS, maxLengthBeats - start);
    if (start >= maxLengthBeats) continue;
    const length = clamp(finiteNum(item.length, `notes[${i}].length`, idx, op), MIDI_MIN_NOTE_BEATS, maxLen);
    const velocity = Math.round(clamp(finiteNum(item.velocity, `notes[${i}].velocity`, idx, op), 1, 127));
    out.push({ pitch, start, length, velocity });
  }
  return out;
}

function beatsToSeconds(beats: number, bpm: number): number {
  return (beats * 60) / bpm;
}

function gridStepBeats(grid: string, triplets: boolean): number | null {
  const base: Record<string, number> = { '1/4': 1, '1/8': 0.5, '1/16': 0.25, '1/32': 0.125 };
  const step = base[grid];
  if (!step) return null;
  return triplets ? (step * 2) / 3 : step;
}

function applyOne(doc: SessionDocument, call: StudioOpCall, idx: number, deps: StudioDeps): AppliedStudioOp {
  const op = call.op;
  const args: Raw = isObj(call.args) ? call.args : {};

  if (op === 'launch_accompany') {
    throw new StudioOpError(idx, op, 'unsupported_server_op',
      'launch_accompany es un trabajo de pago del Hub; por MCP usa bandait_trabajo_lanzar con kind="accompany"');
  }
  if (UNSUPPORTED_DSP_OPS.has(op)) {
    throw new StudioOpError(
      idx,
      op,
      'unsupported_server_op',
      `La operacion "${op}" requiere DSP de audio local en el navegador y no se ejecuta en el Worker`,
    );
  }

  switch (op) {
    case 'set_session_meta': {
      const changes: string[] = [];
      const title = optStr(args, 'title', idx, op);
      if (title !== undefined) {
        if (!title) throw new StudioOpError(idx, op, 'invalid_arguments', 'title no puede quedar vacio');
        doc.title = title.slice(0, 120);
        changes.push(`titulo="${doc.title}"`);
      }
      const bpm = optNum(args, 'bpm', idx, op);
      if (bpm !== undefined) {
        doc.bpm = Math.round(clamp(bpm, 30, 300) * 100) / 100;
        changes.push(`bpm=${doc.bpm}`);
      }
      if (args.key !== undefined) {
        if (args.key === null || args.key === '') {
          doc.key = null;
          changes.push('key=null');
        } else if (typeof args.key === 'string') {
          doc.key = args.key.trim().slice(0, 16) || null;
          changes.push(`key=${doc.key ?? 'null'}`);
        } else {
          throw new StudioOpError(idx, op, 'invalid_arguments', 'key debe ser texto o null');
        }
      }
      const bpb = optNum(args, 'beats_per_bar', idx, op);
      if (bpb !== undefined) {
        doc.beats_per_bar = Math.round(clamp(bpb, 1, 16));
        changes.push(`beats_per_bar=${doc.beats_per_bar}`);
      }
      if (!changes.length) throw new StudioOpError(idx, op, 'invalid_arguments', 'Envia al menos un campo (title, bpm, key, beats_per_bar)');
      return { index: idx, op, summary: `Meta: ${changes.join(', ')}` };
    }

    case 'set_master': {
      const changes: string[] = [];
      const vol = optNum(args, 'volume_db', idx, op);
      if (vol !== undefined) {
        doc.master.volume_db = clamp(vol, VOLUME_DB_MIN, VOLUME_DB_MAX);
        changes.push(`volume_db=${doc.master.volume_db}`);
      }
      const decay = optNum(args, 'reverb_decay_s', idx, op);
      if (decay !== undefined) {
        doc.master.reverb.decay_s = clamp(decay, 0.2, 6);
        changes.push(`reverb_decay_s=${doc.master.reverb.decay_s}`);
      }
      const ret = optNum(args, 'reverb_return_db', idx, op);
      if (ret !== undefined) {
        doc.master.reverb.return_db = clamp(ret, VOLUME_DB_MIN, VOLUME_DB_MAX);
        changes.push(`reverb_return_db=${doc.master.reverb.return_db}`);
      }
      if (!changes.length) throw new StudioOpError(idx, op, 'invalid_arguments', 'Envia al menos un campo del master');
      return { index: idx, op, summary: `Master: ${changes.join(', ')}` };
    }

    case 'add_asset': {
      const assetId = reqStr(args, 'id', idx, op);
      if (!ID_RE.test(assetId)) throw new StudioOpError(idx, op, 'invalid_arguments', `id de asset invalido: ${assetId}`);
      const file = reqStr(args, 'file', idx, op);
      if (!isAssetFile(file) || !file.startsWith(`${assetId}.`)) {
        throw new StudioOpError(idx, op, 'invalid_arguments', `file debe ser "${assetId}.<wav|flac|mp3>"`);
      }
      const existing = doc.assets.find((a) => a.id === assetId);
      if (existing) {
        if (existing.file !== file) {
          throw new StudioOpError(idx, op, 'conflict', `Ya existe otro asset con id "${assetId}"`);
        }
        const updLabel = optStr(args, 'label', idx, op);
        if (updLabel) existing.label = updLabel.slice(0, 120);
        if (isObj(args.source)) {
          const prov = reqStr(args.source, 'provider', idx, op);
          if (!(PROVIDERS as readonly string[]).includes(prov)) {
            throw new StudioOpError(idx, op, 'invalid_arguments', `source.provider invalido: ${prov}`);
          }
          const jobId = reqStr(args.source, 'job_id', idx, op);
          if (!ID_RE.test(jobId)) throw new StudioOpError(idx, op, 'invalid_arguments', 'source.job_id invalido');
          const prompt = optStr(args.source, 'prompt', idx, op);
          existing.source = prompt ? { provider: prov, job_id: jobId, prompt: prompt.slice(0, MAX_PROMPT) } : { provider: prov, job_id: jobId };
        }
        return { index: idx, op, summary: `Asset actualizado ${file}`, created_id: assetId };
      }
      if (doc.assets.length >= MAX_ASSETS) throw new StudioOpError(idx, op, 'limit_reached', `Maximo ${MAX_ASSETS} assets`);
      const kind = optStr(args, 'kind', idx, op) ?? 'import';
      if (!(ASSET_KINDS as readonly string[]).includes(kind)) {
        throw new StudioOpError(idx, op, 'invalid_arguments', `kind invalido: ${kind}`);
      }
      const label = (optStr(args, 'label', idx, op) ?? file).slice(0, 120);
      const channels = Math.round(clamp(optNum(args, 'channels', idx, op) ?? 2, 1, 2));
      const sampleRate = Math.round(clamp(optNum(args, 'sample_rate', idx, op) ?? doc.sample_rate, 8000, 192000));
      const durationS = clamp(finiteNum(args.duration_s, 'duration_s', idx, op), 0.05, MAX_SESSION_SECONDS);
      const size = Math.max(1, Math.round(finiteNum(args.size, 'size', idx, op)));
      let source: SessionAssetSource | null = null;
      if (isObj(args.source)) {
        const prov = reqStr(args.source, 'provider', idx, op);
        if (!(PROVIDERS as readonly string[]).includes(prov)) {
          throw new StudioOpError(idx, op, 'invalid_arguments', `source.provider invalido: ${prov}`);
        }
        const jobId = reqStr(args.source, 'job_id', idx, op);
        if (!ID_RE.test(jobId)) throw new StudioOpError(idx, op, 'invalid_arguments', 'source.job_id invalido');
        const prompt = optStr(args.source, 'prompt', idx, op);
        source = prompt ? { provider: prov, job_id: jobId, prompt: prompt.slice(0, MAX_PROMPT) } : { provider: prov, job_id: jobId };
      } else if (kind === 'generated') {
        throw new StudioOpError(idx, op, 'invalid_arguments', 'Un asset generated requiere source { provider, job_id }');
      }
      const asset: SessionAsset = {
        id: assetId, file, kind, label, channels, sample_rate: sampleRate, duration_s: durationS, size, source,
      };
      doc.assets.push(asset);
      return { index: idx, op, summary: `Registrado audio "${label}" (${durationS}s)`, created_id: assetId };
    }

    case 'add_audio_clip': {
      const trackId = reqStr(args, 'track_id', idx, op);
      const track = findTrack(doc, trackId, idx, op);
      if (isInstrumentTrack(track)) {
        throw new StudioOpError(idx, op, 'wrong_track_kind', `La pista "${trackId}" es de instrumento; usa una pista de audio`);
      }
      const assetId = reqStr(args, 'asset_id', idx, op);
      const asset = doc.assets.find((a) => a.id === assetId);
      if (!asset) throw new StudioOpError(idx, op, 'not_found', `No existe el asset "${assetId}" en la sesion`);
      const clips = (track.clips ??= []);
      if (clips.length >= MAX_CLIPS_PER_TRACK) {
        throw new StudioOpError(idx, op, 'limit_reached', `Maximo ${MAX_CLIPS_PER_TRACK} clips por pista`);
      }
      const startBeat = optNum(args, 'start_beat', idx, op);
      const rawStartS = optNum(args, 'start_s', idx, op) ?? (startBeat !== undefined ? beatsToSeconds(startBeat, doc.bpm) : 0);
      const offsetS = clamp(optNum(args, 'offset_s', idx, op) ?? 0, 0, Math.max(0, asset.duration_s - 0.02));
      const maxLen = Math.max(0.02, Math.min(asset.duration_s - offsetS, MAX_SESSION_SECONDS - Math.max(0, rawStartS)));
      const lengthS = clamp(optNum(args, 'length_s', idx, op) ?? maxLen, 0.02, maxLen);
      const startS = clamp(rawStartS, 0, Math.max(0, MAX_SESSION_SECONDS - lengthS));
      const gainDb = clamp(optNum(args, 'gain_db', idx, op) ?? 0, -60, 24);
      const fadeInS = clamp(optNum(args, 'fade_in_s', idx, op) ?? 0, 0, lengthS);
      const fadeOutS = clamp(optNum(args, 'fade_out_s', idx, op) ?? 0, 0, Math.max(0, lengthS - fadeInS));
      const takeGroupRaw = optStr(args, 'take_group', idx, op);
      const takeGroup = takeGroupRaw ? takeGroupRaw : null;
      if (takeGroup !== null && !ID_RE.test(takeGroup)) {
        throw new StudioOpError(idx, op, 'invalid_arguments', 'take_group invalido');
      }
      const active = optBool(args, 'active', idx, op) ?? true;
      if (takeGroup !== null && active) {
        for (const c of clips) {
          if (c.take_group === takeGroup) c.active = false;
        }
      }
      const id = deps.newId('clp');
      clips.push({
        id,
        asset_id: assetId,
        start_s: startS,
        offset_s: offsetS,
        length_s: lengthS,
        gain_db: gainDb,
        fade_in_s: fadeInS,
        fade_out_s: fadeOutS,
        take_group: takeGroup,
        active,
      });
      return { index: idx, op, summary: `Clip audio "${asset.label}" en "${track.name}" (${startS.toFixed(2)}s)`, created_id: id };
    }

    case 'set_clip_take': {
      const activeClipId = reqStr(args, 'active_clip_id', idx, op);
      const loc = findClipLocation(doc, activeClipId, idx, op);
      if (loc.kind !== 'audio') throw new StudioOpError(idx, op, 'wrong_clip_kind', 'set_clip_take solo aplica a clips de audio');
      const clips = loc.track.clips ?? [];
      const extraIds = Array.isArray(args.clip_ids)
        ? args.clip_ids.filter((x): x is string => typeof x === 'string')
        : [];
      const group = optStr(args, 'take_group', idx, op) ?? loc.clip.take_group ?? deps.newId('tk');
      if (!ID_RE.test(group)) throw new StudioOpError(idx, op, 'invalid_arguments', 'take_group invalido');
      const targetIds = new Set([activeClipId, ...extraIds]);
      for (const c of clips) {
        if (targetIds.has(c.id)) c.take_group = group;
      }
      let count = 0;
      for (const c of clips) {
        if (c.take_group === group) {
          c.active = c.id === activeClipId;
          count++;
        }
      }
      return { index: idx, op, summary: `Toma activa ${activeClipId} en grupo ${group} (${count} tomas)` };
    }

    case 'add_audio_track': {
      if (doc.tracks.length >= MAX_TRACKS) throw new StudioOpError(idx, op, 'limit_reached', `Maximo ${MAX_TRACKS} pistas`);
      const name = reqStr(args, 'name', idx, op).slice(0, MAX_TRACK_NAME);
      const role = optStr(args, 'role', idx, op) ?? 'other';
      if (!ROLES.includes(role)) throw new StudioOpError(idx, op, 'invalid_arguments', `role invalido: ${role}`);
      const customId = optStr(args, 'id', idx, op);
      if (customId !== undefined) {
        if (!ID_RE.test(customId) || customId === MASTER_ID) {
          throw new StudioOpError(idx, op, 'invalid_arguments', `id de pista invalido: ${customId}`);
        }
        if (doc.tracks.some((t) => t.id === customId)) {
          throw new StudioOpError(idx, op, 'conflict', `Ya existe una pista con id "${customId}"`);
        }
      }
      const id = customId ?? deps.newId('trk');
      const track: SessionTrack = doc.version === 2
        ? { id, kind: 'audio', name, role, volume_db: 0, pan: 0, mute: false, solo: false, reverb_send_db: -60, fx: [], clips: [] }
        : { id, name, role, volume_db: 0, pan: 0, mute: false, solo: false, reverb_send_db: -60, fx: [], clips: [] };
      doc.tracks.push(track);
      return { index: idx, op, summary: `Pista audio "${name}" (${role})`, created_id: id };
    }

    case 'add_instrument_track': {
      ensureV2(doc);
      if (doc.tracks.length >= MAX_TRACKS) throw new StudioOpError(idx, op, 'limit_reached', `Maximo ${MAX_TRACKS} pistas`);
      const name = reqStr(args, 'name', idx, op).slice(0, MAX_TRACK_NAME);
      const typeRaw = reqStr(args, 'instrument_type', idx, op);
      if (typeRaw !== 'synth' && typeRaw !== 'drums' && typeRaw !== 'sampler') {
        throw new StudioOpError(idx, op, 'invalid_arguments', 'instrument_type debe ser synth, drums o sampler');
      }
      const role = optStr(args, 'role', idx, op) ?? (typeRaw === 'drums' ? 'drums' : 'keys');
      if (!ROLES.includes(role)) throw new StudioOpError(idx, op, 'invalid_arguments', `role invalido: ${role}`);
      const presetRaw = optStr(args, 'preset', idx, op);
      let instrument: SessionInstrument;
      if (typeRaw === 'synth') {
        const preset = presetRaw ?? SYNTH_PRESETS[0];
        if (!(SYNTH_PRESETS as readonly string[]).includes(preset)) {
          throw new StudioOpError(idx, op, 'invalid_arguments', `preset synth invalido: ${preset}`);
        }
        instrument = { type: 'synth', preset, params: defaultInstrumentParams('synth') };
      } else if (typeRaw === 'drums') {
        const preset = presetRaw ?? DRUMS_PRESETS[0];
        if (!(DRUMS_PRESETS as readonly string[]).includes(preset)) {
          throw new StudioOpError(idx, op, 'invalid_arguments', `preset drums invalido: ${preset}`);
        }
        instrument = { type: 'drums', preset, params: defaultInstrumentParams('drums') };
      } else {
        instrument = { type: 'sampler', params: defaultInstrumentParams('sampler'), zones: [] };
      }
      const customId = optStr(args, 'id', idx, op);
      if (customId !== undefined) {
        if (!ID_RE.test(customId) || customId === MASTER_ID) {
          throw new StudioOpError(idx, op, 'invalid_arguments', `id de pista invalido: ${customId}`);
        }
        if (doc.tracks.some((t) => t.id === customId)) {
          throw new StudioOpError(idx, op, 'conflict', `Ya existe una pista con id "${customId}"`);
        }
      }
      const id = customId ?? deps.newId('trk');
      doc.tracks.push({
        id,
        kind: 'instrument',
        name,
        role,
        volume_db: 0,
        pan: 0,
        mute: false,
        solo: false,
        reverb_send_db: -60,
        fx: [],
        instrument,
        midi_clips: [],
        frozen_asset_id: null,
      });
      return { index: idx, op, summary: `Pista ${typeRaw} "${name}" (${role})`, created_id: id };
    }

    case 'remove_track': {
      const trackId = reqStr(args, 'track_id', idx, op);
      const pos = doc.tracks.findIndex((t) => t.id === trackId);
      if (pos < 0) throw new StudioOpError(idx, op, 'not_found', `No existe la pista "${trackId}"`);
      const [removed] = doc.tracks.splice(pos, 1);
      return { index: idx, op, summary: `Eliminada pista "${removed.name}" (${trackId})` };
    }

    case 'set_track_mix': {
      const trackId = reqStr(args, 'track_id', idx, op);
      const track = findTrack(doc, trackId, idx, op);
      const changes: string[] = [];
      const name = optStr(args, 'name', idx, op);
      if (name !== undefined) {
        if (!name) throw new StudioOpError(idx, op, 'invalid_arguments', 'name no puede quedar vacio');
        track.name = name.slice(0, MAX_TRACK_NAME);
        changes.push(`name="${track.name}"`);
      }
      const role = optStr(args, 'role', idx, op);
      if (role !== undefined) {
        if (!ROLES.includes(role)) throw new StudioOpError(idx, op, 'invalid_arguments', `role invalido: ${role}`);
        track.role = role;
        changes.push(`role=${track.role}`);
      }
      const vol = optNum(args, 'volume_db', idx, op);
      if (vol !== undefined) {
        track.volume_db = clamp(vol, VOLUME_DB_MIN, VOLUME_DB_MAX);
        changes.push(`volume_db=${track.volume_db}`);
      }
      const pan = optNum(args, 'pan', idx, op);
      if (pan !== undefined) {
        track.pan = clamp(pan, -1, 1);
        changes.push(`pan=${track.pan}`);
      }
      const mute = optBool(args, 'mute', idx, op);
      if (mute !== undefined) {
        track.mute = mute;
        changes.push(`mute=${mute}`);
      }
      const solo = optBool(args, 'solo', idx, op);
      if (solo !== undefined) {
        track.solo = solo;
        changes.push(`solo=${solo}`);
      }
      const send = optNum(args, 'reverb_send_db', idx, op);
      if (send !== undefined) {
        track.reverb_send_db = clamp(send, VOLUME_DB_MIN, VOLUME_DB_MAX);
        changes.push(`reverb_send_db=${track.reverb_send_db}`);
      }
      if (!changes.length) throw new StudioOpError(idx, op, 'invalid_arguments', 'Envia al menos un parametro de mezcla');
      return { index: idx, op, summary: `Mezcla "${track.name}": ${changes.join(', ')}` };
    }

    case 'set_track_fx': {
      const trackId = reqStr(args, 'track_id', idx, op);
      const fxTypeRaw = reqStr(args, 'fx_type', idx, op);
      if (!(FX_TYPES as readonly string[]).includes(fxTypeRaw)) {
        throw new StudioOpError(idx, op, 'invalid_arguments', `fx_type invalido: ${fxTypeRaw}`);
      }
      const fxType = fxTypeRaw as FxType;
      const isMaster = trackId === MASTER_ID;
      if (fxType === 'limiter' && !isMaster) {
        throw new StudioOpError(idx, op, 'invalid_arguments', 'limiter solo puede aplicarse en master');
      }
      if (fxType === 'de_esser' || fxType === 'saturator' || fxType === 'stereo_imager') {
        ensureV2(doc);
      }
      const fxList = isMaster ? doc.master.fx : findTrack(doc, trackId, idx, op).fx;
      const bypass = optBool(args, 'bypass', idx, op);
      const rawParams = args.params !== undefined ? args.params : {};
      if (!isObj(rawParams)) throw new StudioOpError(idx, op, 'invalid_arguments', 'params debe ser un objeto');

      let fx: SessionFx | undefined = fxList.find((item) => item.type === fxType);
      if (!fx) {
        fx = { type: fxType, bypass: bypass ?? false, params: defaultFxParams(fxType) };
        fxList.push(fx);
      } else if (bypass !== undefined) {
        fx.bypass = bypass;
      } else {
        fx.bypass = false;
      }
      const specByKey = new Map(FX_PARAM_SPECS[fxType].map((s) => [s.key, s]));
      for (const [k, v] of Object.entries(rawParams)) {
        const spec = specByKey.get(k);
        if (!spec) throw new StudioOpError(idx, op, 'invalid_arguments', `Parametro FX desconocido "${k}" para ${fxType}`);
        fx.params[k] = clamp(finiteNum(v, `params.${k}`, idx, op), spec.min, spec.max);
      }
      return { index: idx, op, summary: `FX ${fxType} en ${trackId}${fx.bypass ? ' (bypass)' : ''}` };
    }

    case 'set_instrument': {
      const trackId = reqStr(args, 'track_id', idx, op);
      const track = findTrack(doc, trackId, idx, op);
      if (!isInstrumentTrack(track) || !track.instrument) {
        throw new StudioOpError(idx, op, 'wrong_track_kind', `La pista "${trackId}" no es de instrumento`);
      }
      const inst = track.instrument;
      if (inst.type !== 'synth' && inst.type !== 'drums') {
        throw new StudioOpError(idx, op, 'wrong_track_kind', `set_instrument solo aplica a synth o drums (actual: ${inst.type})`);
      }
      const preset = optStr(args, 'preset', idx, op);
      if (preset !== undefined) {
        const valid: readonly string[] = inst.type === 'synth' ? SYNTH_PRESETS : DRUMS_PRESETS;
        if (!valid.includes(preset)) throw new StudioOpError(idx, op, 'invalid_arguments', `preset invalido para ${inst.type}: ${preset}`);
        inst.preset = preset;
      }
      if (args.params !== undefined) {
        if (!isObj(args.params)) throw new StudioOpError(idx, op, 'invalid_arguments', 'params debe ser un objeto');
        const specByKey = new Map(INSTRUMENT_PARAM_SPECS[inst.type].map((s) => [s.key, s]));
        for (const [k, v] of Object.entries(args.params)) {
          const spec = specByKey.get(k);
          if (!spec) throw new StudioOpError(idx, op, 'invalid_arguments', `Parametro de instrumento desconocido "${k}"`);
          if (spec.kind === 'enum') {
            if (typeof v !== 'string' || !spec.values.includes(v)) {
              throw new StudioOpError(idx, op, 'invalid_arguments', `${k} debe ser uno de ${spec.values.join(', ')}`);
            }
            inst.params[k] = v;
          } else {
            const n = clamp(finiteNum(v, `params.${k}`, idx, op), spec.min, spec.max);
            inst.params[k] = spec.integer ? Math.round(n) : n;
          }
        }
      }
      return { index: idx, op, summary: `Instrumento ${inst.type} actualizado en "${track.name}"` };
    }

    case 'add_midi_clip': {
      ensureV2(doc);
      const trackId = reqStr(args, 'track_id', idx, op);
      const track = findTrack(doc, trackId, idx, op);
      if (!isInstrumentTrack(track)) {
        throw new StudioOpError(idx, op, 'wrong_track_kind', `La pista "${trackId}" no es de instrumento`);
      }
      const clips = (track.midi_clips ??= []);
      if (clips.length >= MAX_MIDI_CLIPS_PER_TRACK) {
        throw new StudioOpError(idx, op, 'limit_reached', `Maximo ${MAX_MIDI_CLIPS_PER_TRACK} clips MIDI por pista`);
      }
      const startBeat = clamp(finiteNum(args.start_beat, 'start_beat', idx, op), 0, MAX_BEAT - MIDI_MIN_CLIP_BEATS);
      const lengthBeats = clamp(finiteNum(args.length_beats, 'length_beats', idx, op), MIDI_MIN_CLIP_BEATS, MAX_BEAT - startBeat);
      const loop = optBool(args, 'loop', idx, op) ?? false;
      const loopBeats = loop
        ? clamp(optNum(args, 'loop_beats', idx, op) ?? lengthBeats, MIDI_MIN_CLIP_BEATS, lengthBeats)
        : lengthBeats;
      const notes = args.notes !== undefined ? parseNotes(args.notes, loop ? loopBeats : lengthBeats, idx, op) : [];
      const id = deps.newId('mid');
      clips.push({ id, start_beat: startBeat, length_beats: lengthBeats, loop, loop_beats: loopBeats, notes });
      return { index: idx, op, summary: `Clip MIDI (${notes.length} notas) en beat ${startBeat}`, created_id: id };
    }

    case 'replace_midi_notes': {
      const clipId = reqStr(args, 'clip_id', idx, op);
      const loc = findClipLocation(doc, clipId, idx, op);
      if (loc.kind !== 'midi') throw new StudioOpError(idx, op, 'wrong_clip_kind', `El clip "${clipId}" no es MIDI`);
      const span = loc.clip.loop ? loc.clip.loop_beats : loc.clip.length_beats;
      loc.clip.notes = parseNotes(args.notes, span, idx, op);
      return { index: idx, op, summary: `Reemplazadas ${loc.clip.notes.length} notas en ${clipId}` };
    }

    case 'transpose_midi_clip': {
      const clipId = reqStr(args, 'clip_id', idx, op);
      const semitones = Math.round(finiteNum(args.semitones, 'semitones', idx, op));
      const loc = findClipLocation(doc, clipId, idx, op);
      if (loc.kind !== 'midi') throw new StudioOpError(idx, op, 'wrong_clip_kind', `El clip "${clipId}" no es MIDI`);
      for (const note of loc.clip.notes) {
        note.pitch = Math.round(clamp(note.pitch + semitones, 0, 127));
      }
      return { index: idx, op, summary: `Transpuesto ${clipId} (${semitones >= 0 ? '+' : ''}${semitones} st)` };
    }

    case 'quantize_midi_clip': {
      const clipId = reqStr(args, 'clip_id', idx, op);
      const grid = reqStr(args, 'grid', idx, op);
      const triplets = optBool(args, 'triplets', idx, op) ?? false;
      const strength = clamp(optNum(args, 'strength', idx, op) ?? 1, 0, 1);
      const step = gridStepBeats(grid, triplets);
      if (!step) throw new StudioOpError(idx, op, 'invalid_arguments', 'grid debe ser 1/4, 1/8, 1/16 o 1/32');
      const loc = findClipLocation(doc, clipId, idx, op);
      if (loc.kind !== 'midi') throw new StudioOpError(idx, op, 'wrong_clip_kind', `El clip "${clipId}" no es MIDI`);
      const span = loc.clip.loop ? loc.clip.loop_beats : loc.clip.length_beats;
      for (const note of loc.clip.notes) {
        const target = Math.round(note.start / step) * step;
        const moved = clamp(note.start + (target - note.start) * strength, 0, Math.max(0, span - MIDI_MIN_NOTE_BEATS));
        note.start = moved;
        if (note.start + note.length > span) {
          note.length = Math.max(MIDI_MIN_NOTE_BEATS, span - note.start);
        }
      }
      return { index: idx, op, summary: `Cuantizado ${clipId} a ${grid}${triplets ? 'T' : ''}` };
    }

    case 'move_clip': {
      const clipId = reqStr(args, 'clip_id', idx, op);
      const startBeat = clamp(finiteNum(args.start_beat, 'start_beat', idx, op), 0, MAX_BEAT);
      const targetTrackId = optStr(args, 'track_id', idx, op);
      const loc = findClipLocation(doc, clipId, idx, op);
      if (loc.kind === 'midi') {
        loc.clip.start_beat = clamp(startBeat, 0, Math.max(0, MAX_BEAT - loc.clip.length_beats));
        if (targetTrackId && targetTrackId !== loc.track.id) {
          const dest = findTrack(doc, targetTrackId, idx, op);
          if (!isInstrumentTrack(dest)) throw new StudioOpError(idx, op, 'wrong_track_kind', 'Destino debe ser pista de instrumento');
          loc.track.midi_clips!.splice(loc.index, 1);
          (dest.midi_clips ??= []).push(loc.clip);
        }
      } else {
        const startS = clamp(beatsToSeconds(startBeat, doc.bpm), 0, Math.max(0, MAX_SESSION_SECONDS - loc.clip.length_s));
        loc.clip.start_s = startS;
        if (targetTrackId && targetTrackId !== loc.track.id) {
          const dest = findTrack(doc, targetTrackId, idx, op);
          if (isInstrumentTrack(dest)) throw new StudioOpError(idx, op, 'wrong_track_kind', 'Destino debe ser pista de audio');
          loc.track.clips!.splice(loc.index, 1);
          (dest.clips ??= []).push(loc.clip);
        }
      }
      return { index: idx, op, summary: `Movido ${clipId} a beat ${startBeat}` };
    }

    case 'duplicate_clip': {
      const clipId = reqStr(args, 'clip_id', idx, op);
      const startBeatArg = optNum(args, 'start_beat', idx, op);
      const loc = findClipLocation(doc, clipId, idx, op);
      if (loc.kind === 'midi') {
        const clips = loc.track.midi_clips!;
        if (clips.length >= MAX_MIDI_CLIPS_PER_TRACK) throw new StudioOpError(idx, op, 'limit_reached', 'Tope de clips MIDI alcanzado');
        const id = deps.newId('mid');
        const nextStart = clamp(
          startBeatArg ?? loc.clip.start_beat + loc.clip.length_beats,
          0,
          Math.max(0, MAX_BEAT - loc.clip.length_beats),
        );
        const copy: SessionMidiClip = {
          ...loc.clip,
          id,
          start_beat: nextStart,
          notes: loc.clip.notes.map((n) => ({ ...n })),
        };
        clips.push(copy);
        return { index: idx, op, summary: `Duplicado MIDI ${clipId} en beat ${nextStart}`, created_id: id };
      } else {
        const clips = loc.track.clips!;
        if (clips.length >= MAX_CLIPS_PER_TRACK) throw new StudioOpError(idx, op, 'limit_reached', 'Tope de clips de audio alcanzado');
        const id = deps.newId('clp');
        const nextStartS = clamp(
          startBeatArg !== undefined ? beatsToSeconds(startBeatArg, doc.bpm) : loc.clip.start_s + loc.clip.length_s,
          0,
          Math.max(0, MAX_SESSION_SECONDS - loc.clip.length_s),
        );
        const copy: SessionClip = { ...loc.clip, id, start_s: nextStartS };
        clips.push(copy);
        return { index: idx, op, summary: `Duplicado audio ${clipId}`, created_id: id };
      }
    }

    case 'split_clip': {
      const clipId = reqStr(args, 'clip_id', idx, op);
      const atBeat = finiteNum(args.at_beat, 'at_beat', idx, op);
      const loc = findClipLocation(doc, clipId, idx, op);
      if (loc.kind === 'midi') {
        const clips = loc.track.midi_clips!;
        if (clips.length >= MAX_MIDI_CLIPS_PER_TRACK) throw new StudioOpError(idx, op, 'limit_reached', 'Tope de clips MIDI alcanzado');
        const rel = atBeat - loc.clip.start_beat;
        if (rel < MIDI_MIN_CLIP_BEATS || loc.clip.length_beats - rel < MIDI_MIN_CLIP_BEATS) {
          throw new StudioOpError(idx, op, 'out_of_range', 'at_beat debe caer dentro del clip MIDI');
        }
        const leftLen = rel;
        const rightLen = loc.clip.length_beats - rel;
        const leftNotes: SessionNote[] = [];
        const rightNotes: SessionNote[] = [];
        for (const n of loc.clip.notes) {
          if (n.start < leftLen) {
            leftNotes.push({ ...n, length: Math.min(n.length, Math.max(MIDI_MIN_NOTE_BEATS, leftLen - n.start)) });
          } else {
            rightNotes.push({ ...n, start: n.start - leftLen });
          }
        }
        loc.clip.length_beats = leftLen;
        loc.clip.loop = false;
        loc.clip.loop_beats = leftLen;
        loc.clip.notes = leftNotes;
        const rightId = deps.newId('mid');
        clips.push({
          id: rightId,
          start_beat: atBeat,
          length_beats: rightLen,
          loop: false,
          loop_beats: rightLen,
          notes: rightNotes,
          ...(loc.clip.muted ? { muted: true } : {}),
        });
        return { index: idx, op, summary: `Dividido MIDI ${clipId} en beat ${atBeat}`, created_id: rightId };
      } else {
        const clips = loc.track.clips!;
        if (clips.length >= MAX_CLIPS_PER_TRACK) throw new StudioOpError(idx, op, 'limit_reached', 'Tope de clips de audio alcanzado');
        const atS = beatsToSeconds(atBeat, doc.bpm);
        const rel = atS - loc.clip.start_s;
        if (rel <= 0.01 || loc.clip.length_s - rel <= 0.01) {
          throw new StudioOpError(idx, op, 'out_of_range', 'at_beat debe caer dentro del clip de audio');
        }
        const rightLen = loc.clip.length_s - rel;
        const rightId = deps.newId('clp');
        const right: SessionClip = {
          ...loc.clip,
          id: rightId,
          start_s: atS,
          offset_s: loc.clip.offset_s + rel,
          length_s: rightLen,
          fade_in_s: 0,
          fade_out_s: Math.min(loc.clip.fade_out_s, rightLen),
        };
        loc.clip.length_s = rel;
        loc.clip.fade_out_s = 0;
        loc.clip.fade_in_s = Math.min(loc.clip.fade_in_s, rel);
        clips.push(right);
        return { index: idx, op, summary: `Dividido audio ${clipId} en beat ${atBeat}`, created_id: rightId };
      }
    }

    case 'delete_clip': {
      const clipId = reqStr(args, 'clip_id', idx, op);
      const loc = findClipLocation(doc, clipId, idx, op);
      if (loc.kind === 'midi') loc.track.midi_clips!.splice(loc.index, 1);
      else loc.track.clips!.splice(loc.index, 1);
      return { index: idx, op, summary: `Eliminado clip ${clipId}` };
    }

    case 'set_clip_gain': {
      const clipId = reqStr(args, 'clip_id', idx, op);
      const gainDb = clamp(finiteNum(args.gain_db, 'gain_db', idx, op), -24, 24);
      const loc = findClipLocation(doc, clipId, idx, op);
      if (loc.kind !== 'audio') throw new StudioOpError(idx, op, 'wrong_clip_kind', `El clip "${clipId}" no es de audio`);
      loc.clip.gain_db = gainDb;
      return { index: idx, op, summary: `Ganancia ${clipId} = ${gainDb} dB` };
    }

    case 'add_marker': {
      ensureV2(doc);
      const markers = (doc.markers ??= []);
      if (markers.length >= MAX_MARKERS) throw new StudioOpError(idx, op, 'limit_reached', `Maximo ${MAX_MARKERS} marcadores`);
      const beat = clamp(finiteNum(args.beat, 'beat', idx, op), 0, MAX_BEAT);
      const label = reqStr(args, 'label', idx, op).slice(0, MAX_MARKER_LABEL);
      const kind = optStr(args, 'kind', idx, op) ?? 'marker';
      if (!(MARKER_KINDS as readonly string[]).includes(kind)) {
        throw new StudioOpError(idx, op, 'invalid_arguments', `kind invalido: ${kind}`);
      }
      const id = deps.newId('mrk');
      const marker: SessionMarker = { id, beat, label, kind };
      markers.push(marker);
      return { index: idx, op, summary: `Marcador "${label}" (${kind}) en beat ${beat}`, created_id: id };
    }

    case 'remove_marker': {
      const markerId = reqStr(args, 'marker_id', idx, op);
      const markers = doc.markers ?? [];
      const pos = markers.findIndex((m) => m.id === markerId);
      if (pos < 0) throw new StudioOpError(idx, op, 'not_found', `No existe el marcador "${markerId}"`);
      const [removed] = markers.splice(pos, 1);
      return { index: idx, op, summary: `Eliminado marcador "${removed.label}"` };
    }

    case 'set_chords': {
      ensureV2(doc);
      const rawChords = args.chords;
      if (!Array.isArray(rawChords)) throw new StudioOpError(idx, op, 'invalid_arguments', 'chords debe ser un arreglo');
      if (rawChords.length > MAX_SESSION_CHORDS) {
        throw new StudioOpError(idx, op, 'out_of_range', `chords supera el tope de ${MAX_SESSION_CHORDS}`);
      }
      const mode = optStr(args, 'mode', idx, op) ?? 'replace';
      if (mode !== 'replace' && mode !== 'append') {
        throw new StudioOpError(idx, op, 'invalid_arguments', 'mode debe ser replace o append');
      }
      const parsed: SessionChord[] = [];
      for (let i = 0; i < rawChords.length; i++) {
        const item = rawChords[i];
        if (!isObj(item)) throw new StudioOpError(idx, op, 'invalid_arguments', `chords[${i}] debe ser un objeto`);
        const beat = clamp(finiteNum(item.beat, `chords[${i}].beat`, idx, op), 0, MAX_BEAT);
        const lengthBeats = clamp(finiteNum(item.length_beats, `chords[${i}].length_beats`, idx, op), 0.25, MAX_BEAT);
        const name = reqStr(item, 'name', idx, op).slice(0, MAX_SESSION_CHORD_NAME);
        parsed.push({ beat, length_beats: lengthBeats, name });
      }
      const next = mode === 'append' ? [...(doc.chords ?? []), ...parsed] : parsed;
      if (next.length > MAX_SESSION_CHORDS) {
        throw new StudioOpError(idx, op, 'out_of_range', `Total de acordes supera ${MAX_SESSION_CHORDS}`);
      }
      doc.chords = next.length > 0 ? next : undefined;
      return { index: idx, op, summary: `Acordes (${mode}): ${next.length} total` };
    }

    default:
      throw new StudioOpError(
        idx,
        op,
        'unknown_op',
        `Operacion desconocida "${op}". Soportadas: ${SUPPORTED_STUDIO_OPS.join(', ')}`,
      );
  }
}

/**
 * Aplica un lote de operaciones sobre una copia profunda de `source` y valida el documento final.
 * Lanza `StudioOpError` si alguna operacion o la validacion del esquema falla.
 */
export function applyStudioOps(
  source: SessionDocument,
  ops: readonly StudioOpCall[],
  deps: StudioDeps,
): ApplyStudioOpsResult {
  if (!Array.isArray(ops) || ops.length === 0) {
    throw new StudioOpError(0, 'batch', 'invalid_arguments', 'ops debe ser un arreglo con al menos 1 operacion');
  }
  if (ops.length > MAX_BATCH_OPS) {
    throw new StudioOpError(0, 'batch', 'invalid_arguments', `ops admite como maximo ${MAX_BATCH_OPS} operaciones por llamada`);
  }
  const working: SessionDocument = structuredClone(source);
  const applied: AppliedStudioOp[] = [];
  for (let i = 0; i < ops.length; i++) {
    const call = ops[i];
    if (!isObj(call) || typeof call.op !== 'string' || !call.op.trim()) {
      throw new StudioOpError(i, 'unknown', 'invalid_arguments', `ops[${i}] debe tener un campo "op" (string)`);
    }
    applied.push(applyOne(working, { op: call.op.trim(), args: isObj(call.args) ? call.args : undefined }, i, deps));
  }
  try {
    const validated = validateSession(working);
    return { document: validated, applied };
  } catch (err) {
    if (err instanceof SessionError) {
      throw new StudioOpError(ops.length - 1, ops[ops.length - 1].op, 'invalid_result', `${err.code} en ${err.path}`);
    }
    throw err;
  }
}
