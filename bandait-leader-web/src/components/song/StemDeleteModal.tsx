import React, { useState } from 'react'
import { HubModal } from '../HubModal'
import { colors } from '../hubStyles'
import { stemErrorText, type StemDeleteRequest } from '../../hooks/useStemLibrary'

interface Props {
  request: StemDeleteRequest
  onConfirm: (req: StemDeleteRequest, alsoCloud: boolean) => Promise<void>
  onClose: () => void
}

/**
 * Confirmacion para borrar stems de este equipo y/o de la nube de la banda. La comparten la ficha
 * de la cancion y el panel de stems; los test ids son los de la antigua vista de stems.
 */
export const StemDeleteModal: React.FC<Props> = ({ request, onConfirm, onClose }) => {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const confirm = async (alsoCloud: boolean) => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await onConfirm(request, alsoCloud)
      onClose()
    } catch (err) {
      setError(stemErrorText(err, 'No se pudieron borrar los stems.'))
      setBusy(false)
    }
  }

  const close = () => {
    if (!busy) onClose()
  }

  return (
    <HubModal title="BORRAR STEMS" onClose={close} maxWidth="440px" testId="stem-delete-confirm">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '13px', color: colors.muted }}>
        <div>
          {request.local ? (
            <>
              ¿Borrar los stems de <strong style={{ color: colors.text }}>{request.title}</strong>? La canción sigue en la librería; solo se borran los
              archivos de audio.
            </>
          ) : (
            <>
              ¿Borrar de la nube de la banda los stems de <strong style={{ color: colors.text }}>{request.title}</strong>? Nadie de la banda los podrá
              descargar y el líder dejará de tenerlos.
            </>
          )}
        </div>
        {request.local && request.cloud && (
          <div style={{ fontSize: '12px' }}>Puedes borrarlos solo de este equipo (siguen en la nube para la banda) o también de la nube.</div>
        )}
        {error && (
          <div role="alert" data-testid="stem-delete-error" style={{ color: colors.danger }}>
            {error}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
          <button type="button" className="ga-pill" data-tone="ghost" disabled={busy} onClick={close}>
            CANCELAR
          </button>
          {request.local && (
            <button
              type="button"
              className="ga-pill"
              data-testid="stem-delete-local"
              data-tone={request.cloud ? 'danger-ghost' : 'danger'}
              disabled={busy}
              onClick={() => void confirm(false)}
            >
              {request.cloud ? 'SOLO ESTE EQUIPO' : 'BORRAR'}
            </button>
          )}
          {request.cloud && (
            <button type="button" className="ga-pill" data-tone="danger" data-testid="stem-delete-cloud" disabled={busy} onClick={() => void confirm(true)}>
              {busy ? 'BORRANDO...' : request.local ? 'ESTE EQUIPO Y LA NUBE' : 'BORRAR DE LA NUBE'}
            </button>
          )}
        </div>
      </div>
    </HubModal>
  )
}
