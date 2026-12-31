import { flushSync } from 'react-dom'

/** Cambia de vista con un fundido corto; sin soporte o con movimiento reducido, cambia directo. */
export function fadeTo(change: () => void): void {
  const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (reduce || typeof document.startViewTransition !== 'function') change()
  else {
    const t = document.startViewTransition(() => flushSync(change))
    // Otra navegacion puede saltarse la animacion en curso: el cambio de vista ya se hizo.
    t.ready.catch(() => undefined)
  }
}
