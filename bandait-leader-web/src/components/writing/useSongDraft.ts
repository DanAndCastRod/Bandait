import { useCallback, useEffect, useRef, useState } from 'react'
import { useHub } from '../../context/hubContextCore'
import { draftOf, onArrival, print, songWith, type SongDraft } from '../../services/writing/draft'
import type { Song } from '../../types/hub'

const SAVE_DELAY_MS = 700
const AUTO_VERSION = 'Antes de escribir'
const AUTO_VERSION_GAP_MS = 12 * 60 * 60 * 1000

/**
 * Borrador de la letra con guardado automatico. El componente que lo usa debe llevar `key={song.id}`.
 * Si la cancion cambia por fuera (otro integrante) con algo sin guardar, no se pisa nada: queda
 * `conflict` y quien escribe decide. Antes del primer guardado deja una version recuperable.
 */
export function useSongDraft(song: Song) {
  const { saveSong, commitSongVersion, bandVcs } = useHub()
  const [draft, setDraft] = useState(() => draftOf(song))
  const [seen, setSeen] = useState(song)
  const [dirty, setDirty] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [savedText, setSavedText] = useState('')

  // La cancion del Hub cambio: por nuestro propio guardado o por fuera (ajuste durante el render).
  if (song !== seen) {
    setSeen(song)
    const arrival = onArrival({ incoming: song, previous: seen, draft, dirty, lastSaved: savedText })
    if (arrival === 'saved') {
      setDirty(false)
      setConflict(false)
    } else if (arrival === 'adopt') setDraft(draftOf(song))
    else if (arrival === 'conflict') setConflict(true)
  }

  const edit = useCallback((change: (d: SongDraft) => SongDraft) => {
    setDraft(change)
    setDirty(true)
  }, [])

  const save = () => {
    if (!dirty || conflict) return
    const commits = bandVcs.songs[song.id]?.commits ?? []
    const recent = commits.some((c) => c.message === AUTO_VERSION && Date.now() - Date.parse(c.createdAt) < AUTO_VERSION_GAP_MS)
    if (!recent && song.sections.some((s) => s.chordpro.trim())) commitSongVersion(song.id, AUTO_VERSION)
    setSavedText(print(song, draft))
    saveSong(songWith(song, draft))
  }

  const saveRef = useRef(save)
  useEffect(() => {
    saveRef.current = save
  })
  useEffect(() => {
    if (!dirty || conflict) return
    const timer = window.setTimeout(() => saveRef.current(), SAVE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [draft, dirty, conflict])
  // Salir del modo, cambiar de pestana o cerrar: se guarda lo pendiente de una vez.
  useEffect(() => {
    const flush = () => saveRef.current()
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onHide)
      flush()
    }
  }, [])

  const resolve = (keep: 'mine' | 'theirs') => {
    if (keep === 'theirs') {
      setDraft(draftOf(song))
      setDirty(false)
    }
    setConflict(false)
  }

  return { draft, edit, dirty, conflict, resolve, flush: save }
}
