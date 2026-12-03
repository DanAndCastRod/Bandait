/**
 * Relaciones de una cancion con el resto del Hub, para la ficha de la cancion
 * (components/song/SongDetail.tsx) y el panel de stems de todas las canciones
 * (views/StemsHubView.tsx). Funciones puras, sin React ni IndexedDB: se prueban en
 * scripts/verify-song-links.ts.
 */

export interface SetlistLike {
  id: string
  name: string
  songs: ReadonlyArray<{ songId: string; orderIndex: number }>
}

/** Un setlist donde aparece la cancion y en que posiciones (desde 1). */
export interface SetlistAppearance {
  playlistId: string
  name: string
  /** Posiciones de la cancion en el orden del setlist (1 = la primera). Puede repetirse. */
  positions: number[]
  /** Canciones del setlist. */
  total: number
}

/**
 * Setlists donde aparece `songId`, ordenados por nombre. La posicion sale del orden del setlist
 * (`orderIndex`, y a igualdad el orden del arreglo), no del indice crudo: asi coincide con lo que
 * muestra la vista Setlists.
 */
export function setlistAppearances(songId: string, playlists: readonly SetlistLike[]): SetlistAppearance[] {
  const out: SetlistAppearance[] = []
  for (const pl of playlists) {
    const ordered = pl.songs.map((item, index) => ({ item, index })).sort((a, b) => a.item.orderIndex - b.item.orderIndex || a.index - b.index)
    const positions: number[] = []
    ordered.forEach(({ item }, i) => {
      if (item.songId === songId) positions.push(i + 1)
    })
    if (positions.length > 0) out.push({ playlistId: pl.id, name: pl.name, positions, total: pl.songs.length })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'es'))
}

/** Texto de las posiciones: "posición 3 de 12" o "posiciones 2 y 9 de 12". */
export function positionsLabel(appearance: Pick<SetlistAppearance, 'positions' | 'total'>): string {
  const { positions, total } = appearance
  if (positions.length === 1) return `posición ${positions[0]} de ${total}`
  const head = positions.slice(0, -1).join(', ')
  return `posiciones ${head} y ${positions[positions.length - 1]} de ${total}`
}

export interface SessionLike {
  id: string
  songId: string | null
  updatedAt: string
}

/** Sesiones del Estudio de esta cancion, la editada mas recientemente primero. */
export function sessionsForSong<T extends SessionLike>(songId: string, sessions: readonly T[]): T[] {
  return sessions
    .filter((s) => s.songId === songId)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.id.localeCompare(b.id)))
}

/** Un nombre de acorde con raiz A..G (descarta N.C., marcas de compas y texto suelto). */
const CHORD_NAME = /^[A-G](#|b)?[^\s[\]{}]{0,12}$/

/**
 * Acordes distintos que usa la cancion, en el orden en que aparecen por primera vez en el
 * ChordPro de sus secciones. Las directivas ({comment: ...}, {define: ...}) no cuentan.
 */
export function songChordNames(sections: ReadonlyArray<{ chordpro: string }>, limit = 24): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const section of sections) {
    for (const raw of (section.chordpro ?? '').replace(/\r\n?/g, '\n').split('\n')) {
      const line = raw.trim()
      if (line.startsWith('{')) continue
      const re = /\[([^\]]*)\]/g
      for (let m = re.exec(line); m; m = re.exec(line)) {
        const name = m[1].trim()
        if (!CHORD_NAME.test(name) || seen.has(name)) continue
        seen.add(name)
        out.push(name)
        if (out.length >= limit) return out
      }
    }
  }
  return out
}

export interface StemRecordLike {
  songId: string
  updatedAt: string
  tracks: ReadonlyArray<{ size: number }>
}

export interface SongLike {
  id: string
  title: string
  artist: string
}

export interface StemInventoryRow {
  songId: string
  title: string
  artist: string
  /** Stems guardados en este equipo (0 = ninguno). */
  localCount: number
  localBytes: number
  /** Ultimo cambio de los stems locales; null sin stems. */
  updatedAt: string | null
}

export interface StemInventory {
  rows: StemInventoryRow[]
  /** Stems de canciones que no estan en la banda activa (otra banda o cancion borrada). */
  orphans: Array<{ songId: string; count: number; bytes: number }>
  /** Canciones de la banda con stems en este equipo. */
  withStems: number
  /** Bytes de los stems de la banda activa en este equipo. */
  bandBytes: number
}

function bytesOf(record: StemRecordLike): number {
  return record.tracks.reduce((n, t) => n + (Number.isFinite(t.size) && t.size > 0 ? t.size : 0), 0)
}

/**
 * Inventario de stems: una fila por cancion de la banda (las que tienen stems en este equipo
 * primero, luego por titulo) y aparte los huerfanos.
 */
export function stemInventory(songs: readonly SongLike[], records: ReadonlyMap<string, StemRecordLike>): StemInventory {
  const ids = new Set(songs.map((s) => s.id))
  const rows: StemInventoryRow[] = songs.map((song) => {
    const record = records.get(song.id)
    return {
      songId: song.id,
      title: song.title,
      artist: song.artist,
      localCount: record ? record.tracks.length : 0,
      localBytes: record ? bytesOf(record) : 0,
      updatedAt: record ? record.updatedAt : null,
    }
  })
  rows.sort((a, b) => Number(b.localCount > 0) - Number(a.localCount > 0) || a.title.localeCompare(b.title, 'es'))
  const orphans = [...records.values()]
    .filter((r) => !ids.has(r.songId))
    .map((r) => ({ songId: r.songId, count: r.tracks.length, bytes: bytesOf(r) }))
  const withStems = rows.filter((r) => r.localCount > 0).length
  const bandBytes = rows.reduce((n, r) => n + r.localBytes, 0)
  return { rows, orphans, withStems, bandBytes }
}
