import { useCallback, useEffect, useRef, useState } from 'react'
import type { BandWriting, Song, SongSection } from '../../types/hub'
import type { CloudTarget } from '../../services/stemCloud'
import {
  buildWriteRequest,
  lyricLines,
  lyricOf,
  nextReadIn,
  placeIdeas,
  sectionLines,
  songLyrics,
  type CoachLevel,
  type Cursor,
  type PlacedIdea,
  type WriteMode,
  type WriteOption,
} from '../../services/writing/lyrics'
import { WritingError, getPermission, requestWrite, setPermission } from '../../services/writing/writingCloud'
import type { SongDraft } from '../../services/writing/draft'

const LEVEL_KEY = 'bandait_writing_level'

function readLevel(): CoachLevel {
  try {
    const v = localStorage.getItem(LEVEL_KEY)
    return v === 'ask' || v === 'many' ? v : 'one'
  } catch {
    return 'one'
  }
}

export interface CoachJob { label: string; startedAt: number }
export interface CoachOptions { cursor: Cursor; anchor: string; mode: WriteMode; list: WriteOption[] }
type JobKey = 'read' | 'lines'

interface Args {
  song: Song
  draft: SongDraft
  library: readonly Song[]
  essence: BandWriting | undefined
  target: CloudTarget | null
  /** El rol puede pedir trabajos de IA (Owner o MusicDirector). */
  canAsk: boolean
}

const JOB_LABEL: Record<WriteMode, string> = {
  read: 'Leyendo la letra',
  cliches: 'Buscando frases hechas',
  rewrite: 'Buscando otras formas de decirlo',
  continue: 'Escribiendo cómo podría seguir',
  fit: 'Ajustando la medida del verso',
}

/**
 * Coescritora del modo Escribir: permiso de la banda, lectura propia cuando hay una pausa y
 * pedidos sobre un verso. Nada de lo que propone entra a la letra sin que alguien lo acepte.
 */
export function useCoach({ song, draft, library, essence, target, canAsk }: Args) {
  const [allowed, setAllowed] = useState<boolean | null>(null)
  const [permissionError, setPermissionError] = useState<string | null>(null)
  const [level, setLevelState] = useState<CoachLevel>(readLevel)
  const [jobs, setJobs] = useState<Partial<Record<JobKey, CoachJob>>>({})
  const [reading, setReading] = useState('')
  const [ideas, setIdeas] = useState<PlacedIdea[]>([])
  const [options, setOptions] = useState<CoachOptions | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** Un tope o un permiso negado apaga la lectura propia hasta que alguien pida algo. */
  const [paused, setPaused] = useState(false)
  const aborts = useRef<Partial<Record<JobKey, AbortController>>>({})
  const memory = useRef({ accepted: [] as string[], rejected: [] as string[], lastRead: '', lastReadAt: 0, editedAt: 0 })

  useEffect(() => {
    if (!target) return
    const abort = new AbortController()
    getPermission(target, abort.signal)
      .then((p) => {
        setAllowed(p.allowed)
        setPermissionError(null)
      })
      .catch((err: unknown) => {
        if (abort.signal.aborted) return
        setAllowed(false)
        setPermissionError(err instanceof WritingError ? err.message : 'No se pudo consultar el permiso.')
      })
    return () => abort.abort()
  }, [target])

  // Al salir del modo se cancela lo que este en curso.
  useEffect(() => {
    const running = aborts.current
    return () => {
      for (const a of Object.values(running)) a?.abort()
    }
  }, [])

  const cancel = useCallback((key: JobKey) => aborts.current[key]?.abort(), [])

  const run = async (mode: WriteMode, cursor: Cursor | null, syllables: number | null = null) => {
    if (!target || !allowed) return
    const key: JobKey = mode === 'read' || mode === 'cliches' ? 'read' : 'lines'
    aborts.current[key]?.abort()
    const abort = new AbortController()
    aborts.current[key] = abort
    const sections: SongSection[] = draft.sections
    const text = songLyrics({ sections })
    if (key === 'read') {
      memory.current.lastRead = text
      memory.current.lastReadAt = Date.now()
    }
    setError(null)
    setPaused(false)
    setJobs((j) => ({ ...j, [key]: { label: JOB_LABEL[mode], startedAt: Date.now() } }))
    try {
      const request = buildWriteRequest({
        song: { ...song, ...draft, purpose: draft.purpose ?? undefined },
        songId: song.id, mode, cursor, syllables, essence, library,
        accepted: memory.current.accepted, rejected: memory.current.rejected,
      })
      const reply = await requestWrite(target, request, abort.signal)
      if (key === 'read') {
        setReading(reply.reading)
        setIdeas(placeIdeas(reply.ideas, sections, () => crypto.randomUUID()))
      } else if (cursor) {
        const line = sections.find((s) => s.id === cursor.sectionId)
        setOptions({ cursor, mode, anchor: line ? lyricOf(sectionLines(line)[cursor.line] ?? '').trim() : '', list: reply.options })
      }
    } catch (err) {
      if (err instanceof WritingError && err.code === 'cancelled') return
      setError(err instanceof WritingError ? err.message : 'La coescritora no pudo responder. Intenta de nuevo.')
      setPaused(true)
      if (err instanceof WritingError && err.code === 'lyrics_not_allowed') setAllowed(false)
    } finally {
      if (aborts.current[key] === abort) {
        delete aborts.current[key]
        setJobs((j) => ({ ...j, [key]: undefined }))
      }
    }
  }

  const lyrics = songLyrics(draft)
  const runRef = useRef(run)
  useEffect(() => {
    runRef.current = run
  })
  const busy = !!jobs.read
  useEffect(() => {
    const m = memory.current
    const wait = nextReadIn({
      level, allowed: allowed === true && canAsk && !paused, busy, lyrics,
      lastRead: m.lastRead, editedAt: m.editedAt, lastReadAt: m.lastReadAt, now: Date.now(),
    })
    if (wait === null) return
    const timer = window.setTimeout(() => void runRef.current('read', null), wait)
    return () => window.clearTimeout(timer)
  }, [level, allowed, canAsk, paused, busy, lyrics])

  const setLevel = (next: CoachLevel) => {
    setLevelState(next)
    try {
      localStorage.setItem(LEVEL_KEY, next)
    } catch {
      // Sin almacenamiento: dura lo que la pestana.
    }
  }

  const changePermission = async (next: boolean) => {
    if (!target) return
    setPermissionError(null)
    try {
      setAllowed((await setPermission(target, next)).allowed)
    } catch (err) {
      setPermissionError(err instanceof WritingError ? err.message : 'No se pudo cambiar el permiso.')
    }
  }

  return {
    allowed, permissionError, changePermission, level, setLevel, jobs, cancel, reading, options, error,
    /** Con "una idea" solo se muestra la primera que siga pendiente. */
    ideas: level === 'one' ? ideas.slice(0, 1) : ideas,
    hasLyrics: draft.sections.some((s) => lyricLines(s).some((l) => l.text)),
    run,
    touched: () => {
      memory.current.editedAt = Date.now()
    },
    closeOptions: () => setOptions(null),
    settle: (idea: PlacedIdea, accepted: boolean) => {
      memory.current[accepted ? 'accepted' : 'rejected'].push(idea.text)
      setIdeas((list) => list.filter((i) => i.id !== idea.id))
    },
    settleOptions: (chosen: string | null) => {
      for (const o of options?.list ?? []) memory.current[o.text === chosen ? 'accepted' : 'rejected'].push(o.text)
      setOptions(null)
    },
  }
}

export type Coach = ReturnType<typeof useCoach>
