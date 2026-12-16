// Utilidades DSP y de inspeccion de audio en R2 para el Worker (MCP Etapa 3):
//   1. `probeAudioInR2`: lee los primeros 64 KB de un objeto de R2 y extrae canales, frecuencia,
//      duracion y tamano real para WAV, FLAC y MP3.
//   2. `sliceWavInR2ToListen16kMono`: lee por `Range` un tramo de hasta 30 s de un WAV en R2,
//      mezcla a mono y remuestrea con filtro anti-aliasing a WAV 16 kHz 16-bit mono (< 1 MiB),
//      apto para la escucha multimodal de `runBrief` (Gemini por URiT IA) sin descargar el WAV entero.
//   3. `measureWavTelemetryInR2` y `detectSpectralMasking`: telemetria acustica real sobre WAV en R2
//      (sonoridad RMS/K-aprox, pico dBFS, centroide espectral Hz y balance en 4 bandas + choques).
//   4. `transcribeWavInR2ToMidi`:
//        - `drums`: detector de ataques en 3 bandas biquad -> notas General MIDI (36 bombo, 38 caja, 42 hat).
//        - `melodic`: detector de pitch YIN en ventanas de 40 ms -> notas MIDI monofonicas con
//          cuantizacion opcional a la tonalidad de la sesion.

import type { AssetExtension, SessionNote } from './studioSession.ts';
import { MAX_NOTES_PER_CLIP, MIDI_MIN_NOTE_BEATS } from './studioSession.ts';
import type { R2Bucket } from './types.ts';

export class AudioDspError extends Error {
  readonly status: number;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}

const PROBE_HEAD_BYTES = 65536;
/** Tope de muestras mono a decodificar en una sola invocacion del Worker (~60 s a 48 kHz) para respetar CPU. */
export const MAX_DSP_WINDOW_SECONDS = 60;
const LISTEN_SAMPLE_RATE = 16000;

export interface AudioProbeInfo {
  size: number;
  ext: AssetExtension;
  channels: 1 | 2;
  sample_rate: number;
  duration_s: number;
  wav?: {
    audioFormat: number;
    bitsPerSample: number;
    dataOffset: number;
    dataSize: number;
    rawChannels: number;
  };
}

function ascii(bytes: Uint8Array, at: number, len: number): string {
  if (at + len > bytes.byteLength) return '';
  let out = '';
  for (let i = 0; i < len; i++) out += String.fromCharCode(bytes[at + i]);
  return out;
}

export function parseAudioHeader(head: Uint8Array, totalSize: number, ext: AssetExtension): AudioProbeInfo {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);

  if (ext === 'wav' && ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WAVE') {
    let audioFormat = 1;
    let rawChannels = 2;
    let sampleRate = 48000;
    let byteRate = 0;
    let bitsPerSample = 16;
    let dataOffset = 44;
    let dataSize = Math.max(0, totalSize - 44);
    let at = 12;
    while (at + 8 <= head.byteLength) {
      const id = ascii(head, at, 4);
      const chunkLen = view.getUint32(at + 4, true);
      if (id === 'fmt ' && at + 24 <= head.byteLength) {
        audioFormat = view.getUint16(at + 8, true);
        rawChannels = Math.max(1, view.getUint16(at + 10, true));
        sampleRate = Math.max(8000, Math.min(192000, view.getUint32(at + 12, true)));
        byteRate = view.getUint32(at + 16, true);
        bitsPerSample = view.getUint16(at + 22, true);
        if (audioFormat === 0xfffe && chunkLen >= 40 && at + 34 <= head.byteLength) {
          audioFormat = view.getUint16(at + 32, true);
        }
      } else if (id === 'data') {
        dataOffset = at + 8;
        const rest = Math.max(0, totalSize - dataOffset);
        dataSize = chunkLen === 0 || chunkLen === 0xffffffff ? rest : Math.min(chunkLen, rest);
        break;
      }
      at += 8 + chunkLen + (chunkLen % 2);
    }
    const frameBytes = Math.max(1, rawChannels * Math.max(1, bitsPerSample >> 3));
    const effectiveByteRate = byteRate > 0 ? byteRate : sampleRate * frameBytes;
    const durationS = Math.max(0.05, Math.round((dataSize / effectiveByteRate) * 1000) / 1000);
    return {
      size: totalSize,
      ext,
      channels: rawChannels >= 2 ? 2 : 1,
      sample_rate: sampleRate,
      duration_s: Math.min(1200, durationS),
      wav: { audioFormat, bitsPerSample, dataOffset, dataSize, rawChannels },
    };
  }

  if (ext === 'flac' && ascii(head, 0, 4) === 'fLaC' && head.byteLength >= 26 && (head[4] & 0x7f) === 0) {
    const sampleRate = Math.max(8000, Math.min(192000, (head[18] << 12) | (head[19] << 4) | (head[20] >> 4)));
    const rawChannels = ((head[20] >> 1) & 0x07) + 1;
    const totalSamples = (head[21] & 0x0f) * 2 ** 32 + view.getUint32(22, false);
    const durationS = totalSamples > 0 ? totalSamples / sampleRate : Math.max(0.1, totalSize / 96000);
    return {
      size: totalSize,
      ext,
      channels: rawChannels >= 2 ? 2 : 1,
      sample_rate: sampleRate,
      duration_s: Math.min(1200, Math.max(0.05, Math.round(durationS * 1000) / 1000)),
    };
  }

  // MP3: saltar etiqueta ID3v2 si existe y leer la primera cabecera MPEG valida para bitrate y sampleRate.
  let offset = 0;
  if (ext === 'mp3' && ascii(head, 0, 3) === 'ID3' && head.byteLength >= 10) {
    const id3Size = ((head[6] & 0x7f) << 21) | ((head[7] & 0x7f) << 14) | ((head[8] & 0x7f) << 7) | (head[9] & 0x7f);
    offset = 10 + id3Size;
  }
  const MP3_BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
  const MP3_SR_V1 = [44100, 48000, 32000, 44100];
  for (let i = offset; i + 4 <= head.byteLength; i++) {
    if (head[i] === 0xff && (head[i + 1] & 0xe0) === 0xe0) {
      const versionBits = (head[i + 1] >> 3) & 0x03;
      const layerBits = (head[i + 1] >> 1) & 0x03;
      const brIdx = (head[i + 2] >> 4) & 0x0f;
      const srIdx = (head[i + 2] >> 2) & 0x03;
      const chMode = (head[i + 3] >> 6) & 0x03;
      if (versionBits === 3 && layerBits === 1 && MP3_BITRATES_V1_L3[brIdx] > 0 && srIdx < 3) {
        const kbps = MP3_BITRATES_V1_L3[brIdx];
        const sr = MP3_SR_V1[srIdx];
        const audioBytes = Math.max(1, totalSize - i);
        const durationS = (audioBytes * 8) / (kbps * 1000);
        return {
          size: totalSize,
          ext,
          channels: chMode === 3 ? 1 : 2,
          sample_rate: sr,
          duration_s: Math.min(1200, Math.max(0.05, Math.round(durationS * 1000) / 1000)),
        };
      }
    }
  }

  // Respaldo conservador a 192 kbps para MP3 o 48 kHz 16-bit estereo.
  const approxS = totalSize / (ext === 'mp3' ? 24000 : 192000);
  return {
    size: totalSize,
    ext,
    channels: 2,
    sample_rate: 48000,
    duration_s: Math.min(1200, Math.max(0.05, Math.round(approxS * 1000) / 1000)),
  };
}

export async function probeAudioInR2(bucket: R2Bucket, objectKey: string, ext: AssetExtension): Promise<AudioProbeInfo> {
  const headMeta = await bucket.head(objectKey);
  if (!headMeta) throw new AudioDspError(404, 'no_asset');
  const probeLen = Math.min(headMeta.size, PROBE_HEAD_BYTES);
  const slice = await bucket.get(objectKey, { range: { offset: 0, length: probeLen } });
  if (!slice) throw new AudioDspError(404, 'no_asset');
  const bytes = new Uint8Array(await new Response(slice.body).arrayBuffer());
  return parseAudioHeader(bytes, headMeta.size, ext);
}

/** Lee un rango de segundos de un WAV en R2 y devuelve muestras mono en Float32Array. */
export async function readWavMonoWindowFromR2(
  bucket: R2Bucket,
  objectKey: string,
  startS: number,
  durationS: number,
): Promise<{ samples: Float32Array; sampleRate: number; actualStartS: number; actualDurationS: number; info: AudioProbeInfo }> {
  const info = await probeAudioInR2(bucket, objectKey, 'wav');
  if (!info.wav) {
    throw new AudioDspError(415, 'wav_required');
  }
  const { audioFormat, bitsPerSample, dataOffset, dataSize, rawChannels } = info.wav;
  if (!((audioFormat === 1 && (bitsPerSample === 16 || bitsPerSample === 24 || bitsPerSample === 32)) || (audioFormat === 3 && bitsPerSample === 32))) {
    throw new AudioDspError(415, 'unsupported_wav_encoding');
  }
  const bytesPerSample = bitsPerSample >> 3;
  const frameBytes = bytesPerSample * rawChannels;
  const totalFrames = Math.floor(dataSize / frameBytes);
  const clampedStartS = Math.max(0, Math.min(startS, Math.max(0, totalFrames / info.sample_rate - 0.05)));
  const clampedDurS = Math.max(0.05, Math.min(durationS, MAX_DSP_WINDOW_SECONDS, totalFrames / info.sample_rate - clampedStartS));
  const startFrame = Math.min(totalFrames - 1, Math.max(0, Math.floor(clampedStartS * info.sample_rate)));
  const frameCount = Math.max(1, Math.min(totalFrames - startFrame, Math.floor(clampedDurS * info.sample_rate)));

  const byteOffset = dataOffset + startFrame * frameBytes;
  const byteLength = frameCount * frameBytes;
  const rangeObj = await bucket.get(objectKey, { range: { offset: byteOffset, length: byteLength } });
  if (!rangeObj) throw new AudioDspError(404, 'no_asset');
  const raw = new Uint8Array(await new Response(rangeObj.body).arrayBuffer());
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const framesRead = Math.floor(raw.byteLength / frameBytes);
  const mono = new Float32Array(framesRead);

  for (let i = 0; i < framesRead; i++) {
    let sum = 0;
    const base = i * frameBytes;
    for (let c = 0; c < rawChannels; c++) {
      const off = base + c * bytesPerSample;
      let s = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        s = view.getFloat32(off, true);
      } else if (bitsPerSample === 16) {
        s = view.getInt16(off, true) / 32768;
      } else if (bitsPerSample === 24) {
        let v = raw[off] | (raw[off + 1] << 8) | (raw[off + 2] << 16);
        if (v & 0x800000) v |= 0xff000000;
        s = v / 8388608;
      } else {
        s = view.getInt32(off, true) / 2147483648;
      }
      if (Number.isFinite(s)) sum += s;
    }
    mono[i] = sum / rawChannels;
  }

  return {
    samples: mono,
    sampleRate: info.sample_rate,
    actualStartS: startFrame / info.sample_rate,
    actualDurationS: framesRead / info.sample_rate,
    info,
  };
}

/** Codifica muestras mono en WAV PCM 16-bit. */
export function encodeMonoWav16(samples: Float32Array, sampleRate: number): Uint8Array {
  const dataBytes = samples.length * 2;
  const out = new Uint8Array(44 + dataBytes);
  const view = new DataView(out.buffer);
  const putTag = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i);
  };
  putTag(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  putTag(8, 'WAVE');
  putTag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  putTag(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767), true);
  }
  return out;
}

/** Remuestrea con promedio por ventana (anti-aliasing simple y rapido) a 16 kHz y devuelve WAV 16-bit (< 1 MiB para 30 s). */
export async function sliceWavInR2ToListen16kMono(
  bucket: R2Bucket,
  objectKey: string,
  startS: number,
  durationS: number,
): Promise<{ wavBytes: Uint8Array; durationS: number; startS: number }> {
  const cappedDur = Math.max(0.5, Math.min(30, durationS));
  const win = await readWavMonoWindowFromR2(bucket, objectKey, startS, cappedDur);
  const ratio = win.sampleRate / LISTEN_SAMPLE_RATE;
  const outLen = Math.max(1, Math.floor(win.samples.length / ratio));
  const resampled = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const from = Math.floor(i * ratio);
    const to = Math.min(win.samples.length, Math.max(from + 1, Math.floor((i + 1) * ratio)));
    let acc = 0;
    for (let j = from; j < to; j++) acc += win.samples[j];
    resampled[i] = acc / (to - from);
  }
  return {
    wavBytes: encodeMonoWav16(resampled, LISTEN_SAMPLE_RATE),
    durationS: Math.round((outLen / LISTEN_SAMPLE_RATE) * 1000) / 1000,
    startS: Math.round(win.actualStartS * 1000) / 1000,
  };
}

// --------------------------------------------------------------------------- Telemetria acustica (4 bandas + enmascaramiento)

export interface BiquadCoeffs {
  b0: number; b1: number; b2: number; a1: number; a2: number;
}

function makeLowpass(fc: number, sr: number, q = 0.7071): BiquadCoeffs {
  const w0 = (2 * Math.PI * Math.min(fc, sr * 0.45)) / sr;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return { b0: ((1 - cos) / 2) / a0, b1: (1 - cos) / a0, b2: ((1 - cos) / 2) / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
}

function makeHighpass(fc: number, sr: number, q = 0.7071): BiquadCoeffs {
  const w0 = (2 * Math.PI * Math.min(fc, sr * 0.45)) / sr;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return { b0: ((1 + cos) / 2) / a0, b1: (-(1 + cos)) / a0, b2: ((1 + cos) / 2) / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
}

function makeBandpass(fc: number, sr: number, q = 1.0): BiquadCoeffs {
  const w0 = (2 * Math.PI * Math.min(fc, sr * 0.45)) / sr;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return { b0: alpha / a0, b1: 0, b2: -alpha / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
}

function applyBiquad(input: Float32Array, c: BiquadCoeffs): Float32Array {
  const out = new Float32Array(input.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = c.b0 * x + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    out[i] = y;
  }
  return out;
}

function meanSquare(x: Float32Array): number {
  if (!x.length) return 0;
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += x[i] * x[i];
  return sum / x.length;
}

function toDb(power: number, floor = -120): number {
  return power > 1e-12 ? Math.max(floor, Math.round(10 * Math.log10(power) * 100) / 100) : floor;
}

export interface AcousticAssetTelemetry {
  rms_db: number;
  lufs_approx: number;
  peak_db: number;
  crest_db: number;
  centroid_hz: number;
  bands_rel_db: {
    low_db: number;
    low_mid_db: number;
    high_mid_db: number;
    high_db: number;
  };
}

export function measureMonoSamplesTelemetry(samples: Float32Array, sampleRate: number): AcousticAssetTelemetry {
  let peak = 0;
  let sq = 0;
  let zc = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
    sq += samples[i] * samples[i];
    if (i > 0 && (samples[i] >= 0) !== (samples[i - 1] >= 0)) zc++;
  }
  const totalPower = samples.length ? sq / samples.length : 0;
  const rmsDb = toDb(totalPower);
  const peakDb = peak > 1e-6 ? Math.round(20 * Math.log10(peak) * 100) / 100 : -120;

  // 4 bandas canonicas de BriefBands / TrackMetrics: low (<160 Hz), low_mid (160..800), high_mid (800..4000), high (>4000)
  const lowP = meanSquare(applyBiquad(samples, makeLowpass(160, sampleRate)));
  const lowMidP = meanSquare(applyBiquad(samples, makeBandpass(400, sampleRate, 0.7)));
  const highMidP = meanSquare(applyBiquad(samples, makeBandpass(1800, sampleRate, 0.7)));
  const highP = meanSquare(applyBiquad(samples, makeHighpass(4000, sampleRate)));
  const sumBands = Math.max(1e-12, lowP + lowMidP + highMidP + highP);
  // Aproximacion de sonoridad K-weighted (mas peso en high_mid/high, atenuacion en subgraves)
  const kWeightedPower = 0.55 * lowP + 0.95 * lowMidP + 1.35 * highMidP + 1.2 * highP;
  const lufsApprox = Math.round((-0.691 + 10 * Math.log10(Math.max(1e-12, kWeightedPower))) * 100) / 100;

  const centroidWeighted = (90 * lowP + 420 * lowMidP + 2000 * highMidP + 6500 * highP) / sumBands;
  const zcHz = samples.length > 1 ? (zc * sampleRate) / (2 * samples.length) : 0;
  const centroidHz = Math.round(centroidWeighted * 0.75 + zcHz * 0.25);

  const rel = (p: number) => Math.min(0, toDb(p / sumBands, -120));
  return {
    rms_db: rmsDb,
    lufs_approx: Math.max(-120, lufsApprox),
    peak_db: peakDb,
    crest_db: Math.max(0, Math.round((peakDb - rmsDb) * 100) / 100),
    centroid_hz: centroidHz,
    bands_rel_db: {
      low_db: rel(lowP),
      low_mid_db: rel(lowMidP),
      high_mid_db: rel(highMidP),
      high_db: rel(highP),
    },
  };
}

export interface MaskingAlert {
  track_a_id: string;
  track_a_name: string;
  track_b_id: string;
  track_b_name: string;
  band: 'low' | 'low_mid' | 'high_mid' | 'high';
  severity_db: number;
  suggestion: string;
}

export function detectMaskingAlerts(
  tracks: ReadonlyArray<{ id: string; name: string; pan: number; volume_db: number; telemetry: AcousticAssetTelemetry }>,
): MaskingAlert[] {
  const alerts: MaskingAlert[] = [];
  const bandKeys: Array<['low' | 'low_mid' | 'high_mid' | 'high', keyof AcousticAssetTelemetry['bands_rel_db'], string]> = [
    ['low', 'low_db', '60-160 Hz (graves/bombo-bajo)'],
    ['low_mid', 'low_mid_db', '200-700 Hz (cuerpo/barro)'],
    ['high_mid', 'high_mid_db', '1.2-3.5 kHz (presencia/inteligibilidad)'],
  ];
  for (let i = 0; i < tracks.length; i++) {
    for (let j = i + 1; j < tracks.length; j++) {
      const a = tracks[i];
      const b = tracks[j];
      if (Math.abs(a.pan - b.pan) > 0.55) continue; // ya separadas en el panorama
      for (const [band, key, label] of bandKeys) {
        const ea = a.telemetry.lufs_approx + a.volume_db + a.telemetry.bands_rel_db[key];
        const eb = b.telemetry.lufs_approx + b.volume_db + b.telemetry.bands_rel_db[key];
        if (ea > -32 && eb > -32 && Math.abs(ea - eb) <= 5) {
          alerts.push({
            track_a_id: a.id,
            track_a_name: a.name,
            track_b_id: b.id,
            track_b_name: b.name,
            band,
            severity_db: Math.round((5 - Math.abs(ea - eb)) * 100) / 100,
            suggestion: `Conflicto en ${label} con paneo cercano: aplica corte EQ complementario (-2.5 dB) o abre el paneo.`,
          });
        }
      }
    }
  }
  return alerts;
}

// --------------------------------------------------------------------------- Drum Triggering & Melodic Audio -> MIDI

export interface DrumTriggerOptions {
  bpm: number;
  sensitivity?: number; // 0..1, por defecto 0.55
}

export function triggerDrumsFromMono(samples: Float32Array, sampleRate: number, options: DrumTriggerOptions): SessionNote[] {
  if (!(sampleRate > 0) || !(options.bpm > 0) || samples.length < 512) return [];
  const sens = Math.max(0, Math.min(1, options.sensitivity ?? 0.55));
  const kickSig = applyBiquad(samples, makeLowpass(125, sampleRate, 0.8));
  const snareSig = applyBiquad(samples, makeBandpass(950, sampleRate, 0.75));
  const hatSig = applyBiquad(samples, makeHighpass(5500, sampleRate, 0.75));

  const hop = Math.max(64, Math.round(sampleRate * 0.008)); // 8 ms
  const frames = Math.floor(samples.length / hop);
  if (frames < 4) return [];

  const envOf = (sig: Float32Array) => {
    const env = new Float32Array(frames);
    for (let f = 0; f < frames; f++) {
      let sq = 0;
      const base = f * hop;
      for (let i = 0; i < hop; i++) sq += sig[base + i] * sig[base + i];
      env[f] = Math.sqrt(sq / hop);
    }
    return env;
  };

  const kickEnv = envOf(kickSig);
  const snareEnv = envOf(snareSig);
  const hatEnv = envOf(hatSig);

  const pickPeaks = (env: Float32Array, pitch: number, minGapMs: number, floorScale: number, noteBeats: number): SessionNote[] => {
    let maxE = 0;
    for (let i = 0; i < env.length; i++) if (env[i] > maxE) maxE = env[i];
    if (maxE < 1e-4) return [];
    const minGapFrames = Math.max(1, Math.round((minGapMs / 1000) * (sampleRate / hop)));
    const mult = 2.05 - sens * 1.1;
    const floor = maxE * Math.max(0.04, floorScale - sens * 0.08);
    const out: SessionNote[] = [];
    let lastF = -9999;

    for (let f = 1; f < env.length - 1; f++) {
      const diff = env[f] - env[f - 1];
      if (!(diff > 0 && env[f] >= env[f + 1])) continue;
      if (f - lastF < minGapFrames) continue;
      const lo = Math.max(0, f - 10);
      const hi = Math.min(env.length - 1, f + 10);
      let mean = 0;
      for (let k = lo; k <= hi; k++) mean += env[k];
      mean /= hi - lo + 1;
      if (env[f] > Math.max(floor, mean * mult)) {
        const timeS = (f * hop) / sampleRate;
        const beat = Math.round(((timeS * options.bpm) / 60) * 1000) / 1000;
        const vel = Math.max(25, Math.min(127, Math.round(32 + Math.pow(env[f] / maxE, 0.65) * 95)));
        out.push({ pitch, start: Math.max(0, beat), length: noteBeats, velocity: vel });
        lastF = f;
      }
    }
    return out;
  };

  const kicks = pickPeaks(kickEnv, 36, 95, 0.18, 0.25);
  const snaresRaw = pickPeaks(snareEnv, 38, 95, 0.20, 0.25);
  // Evitar falso disparo de caja cuando el bombo domina claramente ese instante
  const snares = snaresRaw.filter((sn) => {
    const f = Math.min(frames - 1, Math.max(0, Math.round(((sn.start * 60) / options.bpm) * (sampleRate / hop))));
    return snareEnv[f] >= kickEnv[f] * 0.55;
  });
  const hats = pickPeaks(hatEnv, 42, 65, 0.15, 0.18);

  const combined = [...kicks, ...snares, ...hats].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  return deoverlapMidiNotes(combined);
}

/** Garantiza el invariante de STUDIO_V2.md 2.4: sin solape de notas del mismo pitch ni desborde del clip. */
export function deoverlapMidiNotes(notes: ReadonlyArray<SessionNote>, maxClipBeats?: number): SessionNote[] {
  const sorted = [...notes]
    .filter((n) => n.start >= 0 && (maxClipBeats === undefined || n.start <= maxClipBeats - MIDI_MIN_NOTE_BEATS))
    .map((n) => ({
      pitch: Math.max(0, Math.min(127, Math.round(n.pitch))),
      start: Math.round(n.start * 1000) / 1000,
      length: Math.max(
        MIDI_MIN_NOTE_BEATS,
        Math.round((maxClipBeats !== undefined ? Math.min(n.length, maxClipBeats - n.start) : n.length) * 1000) / 1000,
      ),
      velocity: Math.max(1, Math.min(127, Math.round(n.velocity))),
    }))
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch);

  const out: SessionNote[] = [];
  const lastByPitch = new Map<number, SessionNote>();
  for (const note of sorted) {
    const prev = lastByPitch.get(note.pitch);
    if (prev && prev.start + prev.length > note.start - 0.001) {
      const trimmed = Math.round((note.start - prev.start - 0.001) * 1000) / 1000;
      if (trimmed < MIDI_MIN_NOTE_BEATS) {
        continue;
      }
      prev.length = trimmed;
    }
    out.push(note);
    lastByPitch.set(note.pitch, note);
    if (out.length >= MAX_NOTES_PER_CLIP) break;
  }
  return out;
}

const KEY_SCALE_OFFSETS: Record<string, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
};
const NOTE_PC: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

function snapPitchToKey(pitch: number, key: string | null): number {
  if (!key) return pitch;
  const m = /^([A-G][#b]?)(m?)$/.exec(key.trim());
  if (!m) return pitch;
  const root = NOTE_PC[m[1]];
  if (root === undefined) return pitch;
  const scale = m[2] === 'm' ? KEY_SCALE_OFFSETS.minor : KEY_SCALE_OFFSETS.major;
  const allowed = new Set(scale.map((o) => (root + o) % 12));
  const pc = ((pitch % 12) + 12) % 12;
  if (allowed.has(pc)) return pitch;
  if (allowed.has((pc + 11) % 12)) return Math.max(0, pitch - 1);
  if (allowed.has((pc + 1) % 12)) return Math.min(127, pitch + 1);
  return pitch;
}

export function transcribeMelodicMonoYin(
  samples: Float32Array,
  sampleRate: number,
  options: { bpm: number; key?: string | null; minHz?: number; maxHz?: number },
): SessionNote[] {
  if (!(sampleRate > 0) || !(options.bpm > 0) || samples.length < 2048) return [];
  const minHz = options.minHz ?? 55;
  const maxHz = options.maxHz ?? 1000;
  const winSize = Math.min(2048, Math.max(512, Math.round(sampleRate * 0.04))); // ~40 ms
  const hop = winSize >> 1;
  const tauMin = Math.max(2, Math.floor(sampleRate / maxHz));
  const tauMax = Math.min(winSize >> 1, Math.ceil(sampleRate / minHz));
  if (tauMin >= tauMax) return [];

  let globalMaxRms = 0;
  const numFrames = Math.floor((samples.length - winSize) / hop) + 1;
  const framePitch = new Int16Array(numFrames).fill(-1);
  const frameRms = new Float32Array(numFrames);
  const cmndf = new Float32Array(tauMax + 1);

  for (let f = 0; f < numFrames; f++) {
    const base = f * hop;
    let sq = 0;
    for (let i = 0; i < winSize; i++) sq += samples[base + i] * samples[base + i];
    const rms = Math.sqrt(sq / winSize);
    frameRms[f] = rms;
    if (rms > globalMaxRms) globalMaxRms = rms;
  }
  if (globalMaxRms < 1e-4) return [];
  const gate = globalMaxRms * 0.1;

  for (let f = 0; f < numFrames; f++) {
    if (frameRms[f] < gate) continue;
    const base = f * hop;
    cmndf[0] = 1;
    let runningSum = 0;
    const half = winSize >> 1;
    for (let tau = 1; tau <= tauMax; tau++) {
      let sum = 0;
      for (let i = 0; i < half; i += 2) {
        const d = samples[base + i] - samples[base + i + tau];
        sum += d * d;
      }
      runningSum += sum;
      cmndf[tau] = runningSum > 1e-12 ? (sum * tau) / runningSum : 1;
    }
    let bestTau = -1;
    for (let tau = tauMin; tau < tauMax; tau++) {
      if (cmndf[tau] < 0.2) {
        while (tau + 1 < tauMax && cmndf[tau + 1] < cmndf[tau]) tau++;
        bestTau = tau;
        break;
      }
    }
    if (bestTau > 0) {
      const hz = sampleRate / bestTau;
      const midi = Math.round(69 + 12 * Math.log2(hz / 440));
      if (midi >= 24 && midi <= 108) {
        framePitch[f] = snapPitchToKey(midi, options.key ?? null);
      }
    }
  }

  // Segmentar cuadros consecutivos con el mismo pitch (>= 3 cuadros ~ 60 ms)
  const notes: SessionNote[] = [];
  let i = 0;
  while (i < numFrames) {
    const p = framePitch[i];
    if (p < 0) {
      i++;
      continue;
    }
    let j = i + 1;
    let peakRms = frameRms[i];
    while (j < numFrames && framePitch[j] === p) {
      if (frameRms[j] > peakRms) peakRms = frameRms[j];
      j++;
    }
    if (j - i >= 3) {
      const startS = (i * hop) / sampleRate;
      const durS = ((j - i) * hop) / sampleRate;
      const startBeat = Math.round(((startS * options.bpm) / 60) * 1000) / 1000;
      const lenBeat = Math.max(MIDI_MIN_NOTE_BEATS, Math.round(((durS * options.bpm) / 60) * 1000) / 1000);
      const vel = Math.max(30, Math.min(127, Math.round(35 + Math.pow(peakRms / globalMaxRms, 0.65) * 92)));
      notes.push({ pitch: p, start: startBeat, length: lenBeat, velocity: vel });
      if (notes.length >= MAX_NOTES_PER_CLIP) break;
    }
    i = j;
  }
  return deoverlapMidiNotes(notes);
}
