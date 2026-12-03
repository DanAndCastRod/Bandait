import React, { useState } from 'react'
import { Palette, SlidersHorizontal } from 'lucide-react'
import { AppearanceSettings } from '../components/AppearanceSettings'
import { StudioSettings } from '../components/StudioSettings'
import { SegmentedControl } from '../components/SegmentedControl'
import { studioEnabled } from '../services/studio/flag'

export type SettingsSection = 'studio' | 'appearance'

const ALL_SECTIONS: ReadonlyArray<{ id: SettingsSection; label: string; icon: React.ReactNode }> = [
  { id: 'studio', label: 'ESTUDIO', icon: <SlidersHorizontal size={14} aria-hidden /> },
  { id: 'appearance', label: 'APARIENCIA', icon: <Palette size={14} aria-hidden /> },
]

/**
 * AJUSTES: solo lo que es de este equipo o de esta persona: ESTUDIO (con el interruptor del
 * Estudio) y APARIENCIA. Lo que es de la banda (equipo y rider, voz y conteos) vive en BANDA.
 */
export const SettingsHubView: React.FC = () => {
  const sections = studioEnabled() ? ALL_SECTIONS : ALL_SECTIONS.filter((s) => s.id !== 'studio')
  const [section, setSection] = useState<SettingsSection>(sections[0].id)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <div className="hub-view-head">
        <h1 className="hub-view-title">Ajustes</h1>
        <SegmentedControl
          ariaLabel="Secciones de ajustes"
          value={section}
          options={sections}
          onChange={setSection}
          testIdPrefix="settings-section"
          panelId="settings-panel"
        />
      </div>
      <div id="settings-panel" role="tabpanel" aria-label={sections.find((s) => s.id === section)?.label} style={{ minWidth: 0 }}>
        {section === 'studio' ? <StudioSettings /> : <AppearanceSettings />}
      </div>
    </div>
  )
}
