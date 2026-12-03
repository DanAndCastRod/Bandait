import { useCallback, useEffect, useRef, useState } from 'react'
import type React from 'react'
import { dropIndex, type RowBox } from '../services/setlistOrder'

/** Estado visible del arrastre: de donde sale el item y donde caeria si se suelta ahora. */
export interface SetlistDragState {
  from: number
  target: number
}

interface Session {
  from: number
  target: number
  pointerId: number
  handle: HTMLElement
  row: HTMLElement
  /** Puntero al empezar, en coordenadas del contenido (clientY + desplazamiento). */
  startY: number
  boxes: RowBox[]
  scroller: HTMLElement | null
  lastClientY: number
  raf: number
}

const EDGE_PX = 64
const MAX_SCROLL_STEP = 14

function scrollParent(el: HTMLElement): HTMLElement | null {
  let node = el.parentElement
  while (node && node !== document.body) {
    const { overflowY } = getComputedStyle(node)
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node
    node = node.parentElement
  }
  return null
}

const scrollTopOf = (scroller: HTMLElement | null) => (scroller ? scroller.scrollTop : window.scrollY)

/**
 * Arrastre para reordenar el setlist con raton y con dedo: pointer events con setPointerCapture
 * en el asa (el HTML5 drag&drop no funciona en tablets). La fila arrastrada sigue al puntero con
 * transform (sin re-render por movimiento); React solo se entera cuando cambia el destino, para
 * dibujar la linea. Cerca del borde de la zona visible desplaza la lista. Escape o un
 * pointercancel lo anulan sin mover nada. Al soltar llama `onMove(from, to)`: la misma operacion
 * que usan las flechas (reorderSongs del contexto).
 */
export function useSetlistDrag(count: number, enabled: boolean, onMove: (from: number, to: number) => void) {
  const rows = useRef<Array<HTMLElement | null>>([])
  const session = useRef<Session | null>(null)
  const [drag, setDrag] = useState<SetlistDragState | null>(null)
  const onMoveRef = useRef(onMove)
  useEffect(() => {
    onMoveRef.current = onMove
  }, [onMove])

  const registerRow = useCallback((index: number, el: HTMLElement | null) => {
    rows.current[index] = el
  }, [])

  const update = useCallback(() => {
    const s = session.current
    if (!s) return
    const y = s.lastClientY + scrollTopOf(s.scroller)
    s.row.style.transform = `translateY(${y - s.startY}px) scale(1.01)`
    const target = dropIndex(s.boxes, s.from, y)
    if (target !== s.target) {
      s.target = target
      setDrag({ from: s.from, target })
    }
  }, [])

  const finish = useCallback((commit: boolean) => {
    const s = session.current
    if (!s) return
    session.current = null
    cancelAnimationFrame(s.raf)
    s.row.style.transform = ''
    if (s.handle.hasPointerCapture?.(s.pointerId)) s.handle.releasePointerCapture(s.pointerId)
    setDrag(null)
    if (commit && s.target !== s.from) onMoveRef.current(s.from, s.target)
  }, [])

  // Desplazamiento automatico mientras el puntero esta cerca del borde (aunque no se mueva).
  const startAutoScroll = useCallback(() => {
    const loop = () => {
      const s = session.current
      if (!s) return
      const box = s.scroller?.getBoundingClientRect()
      const top = box ? box.top : 0
      const bottom = box ? box.bottom : window.innerHeight
      let step = 0
      if (s.lastClientY < top + EDGE_PX) step = -Math.ceil(((top + EDGE_PX - s.lastClientY) / EDGE_PX) * MAX_SCROLL_STEP)
      else if (s.lastClientY > bottom - EDGE_PX) step = Math.ceil(((s.lastClientY - (bottom - EDGE_PX)) / EDGE_PX) * MAX_SCROLL_STEP)
      if (step !== 0) {
        if (s.scroller) s.scroller.scrollTop += step
        else window.scrollBy(0, step)
        update()
      }
      s.raf = requestAnimationFrame(loop)
    }
    const s = session.current
    if (s) s.raf = requestAnimationFrame(loop)
  }, [update])

  useEffect(() => {
    if (!drag) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        finish(false)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [drag, finish])

  // Si la lista cambia de tamano a mitad de un arrastre (otro dispositivo edito), se anula.
  useEffect(() => {
    finish(false)
  }, [count, finish])

  useEffect(() => () => finish(false), [finish])

  const handleProps = (index: number) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (!enabled || session.current || count < 2) return
      if (e.pointerType === 'mouse' && e.button !== 0) return
      const row = rows.current[index]
      if (!row) return
      e.preventDefault()
      const handle = e.currentTarget
      handle.setPointerCapture(e.pointerId)
      const scroller = scrollParent(row)
      const scrollTop = scrollTopOf(scroller)
      const boxes = rows.current.slice(0, count).map((el) => {
        const r = el?.getBoundingClientRect()
        return { top: (r?.top ?? 0) + scrollTop, height: r?.height ?? 0 }
      })
      session.current = {
        from: index,
        target: index,
        pointerId: e.pointerId,
        handle,
        row,
        startY: e.clientY + scrollTop,
        boxes,
        scroller,
        lastClientY: e.clientY,
        raf: 0,
      }
      setDrag({ from: index, target: index })
      startAutoScroll()
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const s = session.current
      if (!s || s.pointerId !== e.pointerId) return
      s.lastClientY = e.clientY
      update()
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      if (session.current?.pointerId === e.pointerId) finish(true)
    },
    onPointerCancel: () => finish(false),
    onLostPointerCapture: (e: React.PointerEvent<HTMLElement>) => {
      // Llega despues de pointerup (ya cerrado) o si el navegador quita la captura: anular.
      if (session.current?.pointerId === e.pointerId) finish(false)
    },
  })

  return { drag, registerRow, handleProps }
}
