/**
 * Logica pura del modo Escribir (docs/PLAN_CANCION_CUATRO_MODOS.md). La hoja continua no tiene
 * formato propio: edita linea a linea el `chordpro` de cada seccion, que sigue siendo la unica
 * fuente de la letra. Los acordes en linea [Am] se conservan y se mueven con su silaba.
 *
 * Sin React ni DOM: se prueba con `node scripts/verify-writing-logic.ts`.
 */
import type { BandWriting, Song, SongPurpose, SongSection } from '../../types/hub.ts'

const CHORD_RE = /\[([^\]\n]*)\]/g

export type LineKind = 'lyric' | 'chords' | 'directive'

/** Texto cantado de una linea ChordPro (sin acordes). */
export function lyricOf(raw: string): string {
  return raw.replace(CHORD_RE, '')
}

export function chordsOf(raw: string): Array<{ name: string; pos: number }> {
  const out: Array<{ name: string; pos: number }> = []
  let removed = 0
  for (const m of raw.matchAll(CHORD_RE)) {
    out.push({ name: m[1], pos: m.index - removed })
    removed += m[0].length
  }
  return out
}

export function lineKind(raw: string): LineKind {
  if (/^\s*\{.*\}\s*$/.test(raw)) return 'directive'
  return lyricOf(raw).trim() === '' && /\[[^\]\n]*\]/.test(raw) ? 'chords' : 'lyric'
}

export function sectionLines(section: Pick<SongSection, 'chordpro'>): string[] {
  return section.chordpro.split('\n')
}

/**
 * Cambia el texto cantado de una linea sin perder sus acordes: los de antes del cambio quedan
 * donde estaban, los de despues se corren con su silaba y los del tramo cambiado se ajustan a el.
 */
export function applyLyric(raw: string, next: string): string {
  const chords = chordsOf(raw)
  if (chords.length === 0) return next
  const prev = lyricOf(raw)
  let head = 0
  while (head < prev.length && head < next.length && prev[head] === next[head]) head++
  let tail = 0
  while (tail < prev.length - head && tail < next.length - head && prev[prev.length - 1 - tail] === next[next.length - 1 - tail]) tail++
  const oldEnd = prev.length - tail
  const newEnd = next.length - tail
  const moved = (pos: number) => (pos <= head ? pos : pos >= oldEnd ? pos + newEnd - oldEnd : Math.min(pos, newEnd))
  let out = ''
  let from = 0
  for (const c of chords) {
    const pos = Math.max(from, moved(c.pos))
    out += `${next.slice(from, pos)}[${c.name}]`
    from = pos
  }
  return out + next.slice(from)
}

/** Parte una linea en la posicion `pos` del texto cantado; el acorde de esa posicion baja. */
export function splitLine(raw: string, pos: number): [string, string] {
  const before = chordsOf(raw).filter((c) => c.pos < pos).reduce((n, c) => n + c.name.length + 2, 0)
  return [raw.slice(0, pos + before), raw.slice(pos + before)]
}

// ---------------------------------------------------------------------------
// Silabas cantables
// ---------------------------------------------------------------------------

/**
 * Silabas de un verso en espanol como se cantan: diptongos juntos, hiatos con tilde separados y
 * union entre la vocal final de una palabra y la inicial de la siguiente. Es una guia, no metrica
 * academica: quien canta puede separar o unir donde quiera.
 */
export function countSyllables(text: string): number {
  const words = (text.toLowerCase().match(/[a-záéíóúüñ]+/g) ?? []).map((w) =>
    w === 'y' ? 'i' : w.replace(/qu/g, 'k').replace(/gu(?=[eiéí])/g, 'g').replace(/y$/, 'i').replace(/h/g, ''),
  )
  let total = 0
  let previous = ''
  for (const word of words) {
    for (const group of word.match(/[aeiouáéíóúü]+/g) ?? []) total += Math.max(1, (group.match(/[aeoáéíóú]/g) ?? []).length)
    if (/[aeiouáéíóú]$/.test(previous) && /^[aeiouáéíóú]/.test(word)) total--
    previous = word
  }
  return total
}

/** Versos cantados de una seccion con su indice real dentro del ChordPro. */
export function lyricLines(section: Pick<SongSection, 'chordpro'>): Array<{ index: number; text: string }> {
  if (section.chordpro.trim() === '') return []
  return sectionLines(section).flatMap((raw, index) => (lineKind(raw) === 'lyric' ? [{ index, text: lyricOf(raw).trim() }] : []))
}

/** Silabas esperadas de cada verso: las de la primera seccion anterior del mismo tipo con letra. */
export function sisterMeter(sections: readonly SongSection[], sectionIndex: number): number[] {
  const own = sections[sectionIndex]
  if (!own || own.kind === 'custom') return []
  const sister = sections.slice(0, sectionIndex).find((s) => s.kind === own.kind && lyricLines(s).some((l) => l.text))
  return sister ? lyricLines(sister).map((l) => countSyllables(l.text)) : []
}

export function syllableNote(text: string, expected: number | undefined): { text: string; off: boolean } {
  const n = countSyllables(text)
  if (n === 0) return { text: '', off: false }
  const diff = expected ? n - expected : 0
  if (Math.abs(diff) > 1) return { text: diff > 0 ? `sobran ${diff}` : `faltan ${-diff}`, off: true }
  return { text: String(n), off: false }
}

// ---------------------------------------------------------------------------
// Cambios sobre las secciones (siempre devuelven copias)
// ---------------------------------------------------------------------------

export function withLines(sections: readonly SongSection[], sectionId: string, change: (lines: string[]) => string[]): SongSection[] {
  return sections.map((s) => (s.id === sectionId ? { ...s, chordpro: change(sectionLines(s)).join('\n') } : s))
}

/** Pone un verso despues de `after` (o al final con null); si alli hay un verso vacio, lo llena. */
export function placeVerse(sections: readonly SongSection[], sectionId: string, after: number | null, verse: string): SongSection[] {
  return withLines(sections, sectionId, (lines) => {
    const at = after ?? lines.length - 1
    if (lineKind(lines[at] ?? '') === 'lyric' && lyricOf(lines[at] ?? '').trim() === '') return lines.map((l, i) => (i === at ? verse : l))
    if (lineKind(lines[at + 1] ?? '{}') === 'lyric' && lines[at + 1].trim() === '') return lines.map((l, i) => (i === at + 1 ? verse : l))
    return [...lines.slice(0, at + 1), verse, ...lines.slice(at + 1)]
  })
}

// ---------------------------------------------------------------------------
// Pedido a la coescritora (STUDIO_V2.md 8)
// ---------------------------------------------------------------------------

export type WriteMode = 'read' | 'rewrite' | 'continue' | 'fit' | 'cliches'
export type IdeaType = 'continue' | 'change' | 'structure' | 'question'

export const PURPOSE_LABELS: Record<SongPurpose, string> = {
  tell: 'Contar algo',
  hit_live: 'Golpear en vivo',
  dance: 'Bailar',
  hypnotize: 'Hipnotizar',
  sing_along: 'Cantar en coro',
}

export interface Cursor { sectionId: string; line: number }
/** Idea ya ubicada en la cancion: `anchor` es el verso al que se refiere, tal como estaba al leer. */
export interface PlacedIdea { id: string; type: IdeaType; sectionId: string; line: number | null; anchor: string; text: string; why: string }
export interface WriteOption { text: string; why: string }

export interface WriteInput {
  song: Pick<Song, 'title' | 'key' | 'bpm' | 'sections' | 'intent' | 'purpose' | 'looseLines'>
  mode: WriteMode
  cursor: Cursor | null
  syllables: number | null
  essence: BandWriting | undefined
  /** Libreria de la banda, para buscar las canciones de referencia. */
  library: readonly Song[]
  songId: string
  accepted: readonly string[]
  rejected: readonly string[]
}

export const MAX_REFERENCES = 3

export function songLyrics(song: Pick<Song, 'sections'>): string {
  return song.sections
    .map((s) => lyricLines(s).map((l) => l.text).join('\n').trim())
    .filter(Boolean)
    .join('\n\n')
}

export function buildWriteRequest(input: WriteInput): Record<string, unknown> {
  const { song, cursor, essence } = input
  const sections = song.sections.slice(0, 48)
  const lines = sections.map((s) => lyricLines(s).slice(0, 64))
  const section = cursor ? sections.findIndex((s) => s.id === cursor.sectionId) : -1
  const line = section < 0 ? -1 : lines[section].findIndex((l) => l.index === cursor!.line)
  const references = (essence?.references ?? [])
    .map((id) => input.library.find((s) => s.id === id && s.id !== input.songId))
    .filter((s): s is Song => !!s && songLyrics(s) !== '')
    .slice(0, MAX_REFERENCES)
  return {
    kind: 'write',
    mode: input.mode,
    song: {
      title: song.title.slice(0, 160),
      key: song.key ? song.key.slice(0, 32) : null,
      bpm: song.bpm >= 40 && song.bpm <= 260 ? song.bpm : null,
      purpose: song.purpose ?? null,
      intent: (song.intent ?? '').slice(0, 1000),
      sections: sections.map((s, i) => ({
        label: s.label.slice(0, 80),
        kind: s.kind,
        bars: Math.min(999, Math.max(1, Math.round(s.bars) || 1)),
        lines: lines[i].map((l) => l.text.slice(0, 240)),
      })),
      loose: (song.looseLines ?? []).slice(0, 40).map((l) => l.slice(0, 240)),
    },
    target: section < 0 || (line < 0 && lines[section].length > 0) ? null : { section, line: Math.max(0, line) },
    syllables: input.syllables,
    essence: {
      style: (essence?.style ?? '').slice(0, 1000),
      avoid: (essence?.avoid ?? '').slice(0, 1000),
      references: references.map((s) => ({ title: s.title.slice(0, 160), lyrics: songLyrics(s).slice(0, 6000) })),
    },
    accepted: input.accepted.slice(-12).map((t) => t.slice(0, 240)),
    rejected: input.rejected.slice(-24).map((t) => t.slice(0, 240)),
  }
}

/** Liga las ideas del Worker (indices del pedido) a las secciones y lineas reales de ese momento. */
export function placeIdeas(raw: unknown, sections: readonly SongSection[], newId: () => string): PlacedIdea[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((item) => {
    const i = (item ?? {}) as { type?: IdeaType; section?: number; line?: number | null; text?: unknown; why?: unknown }
    const section = sections[i.section ?? -1]
    if (!section || typeof i.text !== 'string' || !['continue', 'change', 'structure', 'question'].includes(i.type ?? '')) return []
    const line = typeof i.line === 'number' ? lyricLines(section)[i.line] : undefined
    return [{ id: newId(), type: i.type!, sectionId: section.id, line: line?.index ?? null, anchor: line?.text ?? '', text: i.text, why: typeof i.why === 'string' ? i.why : '' }]
  })
}

/**
 * Linea actual del verso al que se refiere una idea, o undefined si ese verso ya cambio o se
 * borro: una idea vieja nunca se aplica sobre otro verso. null: la idea va al final de la seccion.
 */
export function anchorLine(sections: readonly SongSection[], idea: Pick<PlacedIdea, 'sectionId' | 'line' | 'anchor'>): number | null | undefined {
  const section = sections.find((s) => s.id === idea.sectionId)
  if (!section) return undefined
  if (idea.line === null) return null
  const matches = lyricLines(section).filter((l) => l.text === idea.anchor)
  matches.sort((a, b) => Math.abs(a.index - idea.line!) - Math.abs(b.index - idea.line!))
  return matches[0]?.index
}

/** Aplica una idea de verso; null si su verso ya no existe o no es una idea de verso. */
export function applyIdea(sections: readonly SongSection[], idea: PlacedIdea): SongSection[] | null {
  if (idea.type !== 'continue' && idea.type !== 'change') return null
  const at = anchorLine(sections, idea)
  if (at === undefined) return null
  if (idea.type === 'continue') return placeVerse(sections, idea.sectionId, at, idea.text)
  if (at === null) return null
  return withLines(sections, idea.sectionId, (lines) => lines.map((l, i) => (i === at ? applyLyric(l, idea.text) : l)))
}

// ---------------------------------------------------------------------------
// Cuando leer sin que nadie lo pida
// ---------------------------------------------------------------------------

export type CoachLevel = 'ask' | 'one' | 'many'
export const READ_IDLE_MS = 3500
export const READ_MIN_GAP_MS = 8000
const READ_MIN_CHARS = 24

/** Milisegundos hasta la proxima lectura propia, o null si no toca leer. */
export function nextReadIn(o: { level: CoachLevel; allowed: boolean; busy: boolean; lyrics: string; lastRead: string; editedAt: number; lastReadAt: number; now: number }): number | null {
  if (o.level === 'ask' || !o.allowed || o.busy || !o.editedAt) return null
  if (o.lyrics.length < READ_MIN_CHARS || o.lyrics === o.lastRead) return null
  return Math.max(0, o.editedAt + READ_IDLE_MS - o.now, o.lastReadAt + READ_MIN_GAP_MS - o.now)
}
