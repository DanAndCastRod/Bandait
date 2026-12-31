import React, { useCallback, useState, useSyncExternalStore } from 'react'
import { Pencil, SlidersVertical } from 'lucide-react'
import { useGlobalAudioEngine } from '../context/globalAudioContextCore'
import { useHub } from '../context/hubContextCore'
import { cloudBandKey } from '../services/stemCloud'
import { requestStudioSession } from '../services/studio/openRequest'
import { QuickIdeaRecorderWidget, useStudioRecording, type SavedIdea } from '../components/widgets/QuickIdeaRecorder'
import '../styles/writing.css'

interface Props {
  onWrite: () => void
  onStudio: () => void
  onBusyChange: (busy: boolean) => void
}

/**
 * Modo GRABAR: un boton. La toma queda en una sesion del Estudio ligada a la cancion activa; sin
 * cancion, se crea una en etapa "idea". Al terminar ofrece el siguiente paso.
 */
export const RecordHubView: React.FC<Props> = ({ onWrite, onStudio, onBusyChange }) => {
  const { activeBand, activeSong, sharing } = useHub()
  const audio = useGlobalAudioEngine()
  const [saved, setSaved] = useState<SavedIdea | null>(null)
  const tag = `${activeBand?.id ?? 'none'}:${cloudBandKey(activeBand?.id, sharing.activeShared)}`
  const subscribe = useCallback((cb: () => void) => audio.subscribeNowPlaying(cb), [audio])
  const controller = useSyncExternalStore(subscribe, useCallback(() => audio.adoptStudio(tag), [audio, tag]), () => null)
  const studioRecording = useStudioRecording(controller)

  const openTake = () => {
    if (saved) requestStudioSession(saved.sessionId, activeBand?.id ?? null)
    onStudio()
  }

  return (
    <div className="ws-record" data-testid="record-view">
      <h2>{activeSong ? `Grabar en ${activeSong.title}` : 'Grabar una idea'}</h2>
      {!activeSong && <p className="ws-note">Al terminar se crea una canción con esta toma.</p>}
      <QuickIdeaRecorderWidget
        controller={controller}
        studioRecording={studioRecording}
        onOpenStudio={onStudio}
        onBusyChange={onBusyChange}
        onSaved={setSaved}
      />
      {saved && (
        <div className="ws-stack ws-fade" data-testid="record-next">
          <h3>¿Qué sigue?</h3>
          <div className="ws-row">
            <button type="button" className="ws-btn ws-main" onClick={onWrite}><Pencil size={14} /> Ponerle letra</button>
            <button type="button" className="ws-btn" onClick={openTake}><SlidersVertical size={14} /> Oírla en Componer</button>
          </div>
        </div>
      )}
    </div>
  )
}
