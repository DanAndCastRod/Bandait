import React, { useEffect, useRef } from 'react'
import { colors, ghostButton, mono } from './hubStyles'

interface Props {
  /** Pregunta, p. ej. "¿Descartar los cambios?". */
  title: string
  message: string
  confirmLabel: string
  cancelLabel: string
  onConfirm: () => void
  onCancel: () => void
  testId?: string
}

/**
 * Confirmacion accesible propia (no window.confirm) que se abre encima de un HubModal: rol
 * alertdialog, foco inicial en la opcion segura (seguir editando), Tab atrapado entre sus dos
 * botones y Escape = cancelar. Corta la propagacion de Tab y Escape para que el HubModal de
 * debajo no los reciba (su trampa de foco y su cierre con Escape escuchan en document/window).
 */
export const DiscardChangesDialog: React.FC<Props> = ({ title, message, confirmLabel, cancelLabel, onConfirm, onCancel, testId }) => {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    cancelRef.current?.focus()
  }, [])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onCancel()
      return
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      e.stopPropagation()
      const next = document.activeElement === cancelRef.current ? confirmRef.current : cancelRef.current
      next?.focus()
    }
  }

  return (
    <div className="hub-confirm-layer" onKeyDown={onKeyDown}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="hub-confirm-title"
        aria-describedby="hub-confirm-message"
        data-testid={testId}
        className="hub-confirm"
      >
        <h4 id="hub-confirm-title" style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: colors.text }}>
          {title}
        </h4>
        <p id="hub-confirm-message" style={{ margin: '6px 0 0', fontSize: '13px', lineHeight: 1.45, color: colors.muted }}>
          {message}
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap', marginTop: '16px' }}>
          <button ref={cancelRef} type="button" onClick={onCancel} className="hub-press sl-touch" style={ghostButton}>
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={onConfirm}
            className="hub-press sl-touch"
            data-testid={testId ? `${testId}-confirm` : undefined}
            style={{
              ...ghostButton,
              background: 'color-mix(in srgb, var(--b-danger) 16%, transparent)',
              color: 'var(--b-danger-text)',
              fontFamily: mono,
              fontWeight: 700,
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
