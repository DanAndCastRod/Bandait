import React from 'react'
import { AlertTriangle, ArrowRight, Info } from 'lucide-react'
import { useHub } from '../context/hubContextCore'
import type { VoiceOutput } from '../types/hub'
import { VOICE_OPTIONS } from '../services/workspaceSchema'
import { cardStyle, colors, ghostButton, inputStyle, labelStyle, mono, viewStyle } from '../components/hubStyles'
import { equipmentOutputLabel, routingSummary, voiceRoutingWarnings } from '../services/bandConnections'

/** Hasta que BPM cabe cada palabra del conteo (medido con Azure F0 el 2026-10-01, WORKSPACE_V2 5.1). */
const FIT_TABLE: Record<string, { base: number; fast: number }> = {
  'es-CO-SalomeNeural': { base: 139, fast: 191 },
  'es-CO-GonzaloNeural': { base: 163, fast: 226 },
}

const RATE_STEPS = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50]

function rateToNumber(rate: string): number {
  const m = rate.match(/^\+(\d{1,2})%$/)
  return m ? Math.min(50, Number(m[1])) : 0
}

const OUTPUT_TEXT: Record<VoiceOutput, string> = {
  drummer: 'Solo baterista (salida de clic)',
  all_in_ear: 'Todos los in-ear',
}

const Toggle: React.FC<{ id: string; label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }> = ({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}) => (
  <label htmlFor={id} style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', cursor: disabled ? 'not-allowed' : 'pointer', minWidth: 0, minHeight: '44px' }}>
    <input
      id={id}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
      style={{ marginTop: '3px', width: '18px', height: '18px', accentColor: colors.orange }}
    />
    <span style={{ minWidth: 0 }}>
      <span style={{ display: 'block', fontSize: '13px', fontWeight: 700, color: colors.text }}>{label}</span>
      {hint && <span style={{ display: 'block', fontSize: '11px', color: colors.muted }}>{hint}</span>}
    </span>
  </label>
)

interface Props {
  /** Abre la pestana Equipo y rider de BANDA (avisos de coherencia). */
  onOpenEquipment?: () => void
  /** Abre la pestana Integrantes de BANDA. */
  onOpenMembers?: () => void
}

/** BANDA > Voz y conteos: conteo hablado y avisos de seccion, con quien los recibe. */
export const VoiceHubView: React.FC<Props> = ({ onOpenEquipment, onOpenMembers }) => {
  const { activeBand, voiceConfig, updateVoiceConfig, members, equipment, sharing } = useHub()
  const readOnly = !sharing.activeCanEdit
  const rateNumber = rateToNumber(voiceConfig.rate)
  const knownVoice = VOICE_OPTIONS.some((v) => v.id === voiceConfig.voice)
  const fit = FIT_TABLE[voiceConfig.voice]
  const warnings = voiceRoutingWarnings(voiceConfig, members, equipment)
  const routing = routingSummary(members, equipment)
  const fieldStyle: React.CSSProperties = { ...inputStyle, minHeight: '44px' }

  return (
    <div style={viewStyle}>
      <p style={{ margin: 0, fontSize: '13px', color: colors.muted, maxWidth: '70ch' }}>
        Conteo hablado y avisos de sección para {activeBand?.name}. Lo ejecuta el líder durante el show.
      </p>

      <div
        data-testid="voice-note"
        style={{
          ...cardStyle,
          background: colors.oled,
          borderColor: colors.cobalt,
          padding: '12px 14px',
          display: 'flex',
          gap: '10px',
          fontSize: '12px',
          color: colors.muted,
          lineHeight: 1.5,
        }}
      >
        <Info size={16} style={{ color: colors.cobalt, flexShrink: 0, marginTop: '2px' }} />
        <div>
          El audio de la voz se genera <strong style={{ color: colors.text }}>antes del show</strong>, una palabra por beat, y el líder lo
          reproduce sin red en el escenario. La vista previa de la voz llega en una versión posterior: por ahora aquí solo se guarda la
          configuración de la banda.
        </div>
      </div>

      {readOnly && (
        <p data-testid="voice-readonly" style={{ margin: 0, fontSize: '12px', color: colors.warning, fontFamily: mono }}>
          Tu rol es de solo lectura en esta banda: solo el Owner y el MusicDirector cambian la voz.
        </p>
      )}

      {warnings.length > 0 && (
        <div role="status" data-testid="voice-warnings" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {warnings.map((w) => (
            <div
              key={w.id}
              data-testid={`voice-warning-${w.id}`}
              style={{
                ...cardStyle,
                borderColor: 'color-mix(in srgb, var(--b-warning) 45%, transparent)',
                background: 'color-mix(in srgb, var(--b-warning) 8%, var(--b-card))',
                padding: '10px 12px',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                flexWrap: 'wrap',
              }}
            >
              <AlertTriangle size={16} style={{ color: colors.warning, flexShrink: 0 }} aria-hidden />
              <span style={{ flex: '1 1 260px', fontSize: '12px', color: colors.text, lineHeight: 1.5 }}>{w.text}</span>
              {w.id === 'no_drummer' && onOpenMembers ? (
                <button type="button" className="stx-btn" onClick={onOpenMembers} style={{ ...ghostButton, minHeight: '44px' }}>
                  IR A INTEGRANTES <ArrowRight size={13} aria-hidden />
                </button>
              ) : (
                onOpenEquipment && (
                  <button type="button" className="stx-btn" onClick={onOpenEquipment} style={{ ...ghostButton, minHeight: '44px' }} data-testid="voice-open-equipment">
                    IR A EQUIPO Y RIDER <ArrowRight size={13} aria-hidden />
                  </button>
                )
              )}
            </div>
          ))}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 380px), 1fr))', gap: '16px', alignItems: 'start' }}>
        <div style={{ ...cardStyle, padding: '14px', display: 'flex', flexDirection: 'column', gap: '14px', minWidth: 0 }}>
          <Toggle
            id="voice-enabled"
            label="Activar voz en el show"
            hint="Si está apagada, el líder solo usa el clic."
            checked={voiceConfig.enabled}
            disabled={readOnly}
            onChange={(v) => updateVoiceConfig({ enabled: v })}
          />

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px', opacity: voiceConfig.enabled ? 1 : 0.55 }}>
            <div>
              <label htmlFor="voice-voice" style={labelStyle}>
                VOZ (AZURE, ES-CO)
              </label>
              <select id="voice-voice" className="stx-field" disabled={readOnly} value={voiceConfig.voice} onChange={(e) => updateVoiceConfig({ voice: e.target.value })} style={fieldStyle}>
                {VOICE_OPTIONS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
                {!knownVoice && <option value={voiceConfig.voice}>{voiceConfig.voice}</option>}
              </select>
            </div>
            <div>
              <label htmlFor="voice-rate" style={labelStyle}>
                VELOCIDAD: <span style={{ color: colors.text }}>+{rateNumber}%</span>
              </label>
              <select id="voice-rate" className="stx-field" disabled={readOnly} value={rateNumber} onChange={(e) => updateVoiceConfig({ rate: `+${e.target.value}%` })} style={fieldStyle}>
                {RATE_STEPS.map((n) => (
                  <option key={n} value={n}>
                    +{n}%
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="voice-lead" style={labelStyle}>
                AVISO ANTES DE CADA SECCIÓN
              </label>
              <select
                id="voice-lead"
                className="stx-field"
                disabled={readOnly}
                value={voiceConfig.cueLeadBars}
                onChange={(e) => updateVoiceConfig({ cueLeadBars: e.target.value === '2' ? 2 : 1 })}
                style={fieldStyle}
              >
                <option value={1}>1 compás antes</option>
                <option value={2}>2 compases antes</option>
              </select>
            </div>
            <div>
              <label htmlFor="voice-output" style={labelStyle}>
                SALIDA DEL LÍDER
              </label>
              <select
                id="voice-output"
                className="stx-field"
                disabled={readOnly}
                value={voiceConfig.output}
                onChange={(e) => updateVoiceConfig({ output: e.target.value as VoiceOutput })}
                style={fieldStyle}
              >
                <option value="drummer">{OUTPUT_TEXT.drummer}</option>
                <option value="all_in_ear">{OUTPUT_TEXT.all_in_ear}</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
            <Toggle
              id="voice-countin"
              label="Decir los números del conteo"
              hint='"Uno, dos, tres, cuatro" en los compases de conteo de cada tema.'
              checked={voiceConfig.countIn}
              disabled={readOnly}
              onChange={(v) => updateVoiceConfig({ countIn: v })}
            />
            <Toggle
              id="voice-cues"
              label="Avisar cada sección"
              hint='"Coro", "Puente"... según el tipo o el aviso de cada sección.'
              checked={voiceConfig.sectionCues}
              disabled={readOnly}
              onChange={(v) => updateVoiceConfig({ sectionCues: v })}
            />
          </div>

          {fit && (
            <div data-testid="voice-fit" style={{ fontFamily: mono, fontSize: '11px', color: colors.muted, lineHeight: 1.6 }}>
              A +0% cada número cabe hasta ~{fit.base} BPM; a +35% hasta ~{fit.fast} BPM. Si no cabe, el líder usa la variante rápida
              y, si tampoco, cuenta solo los beats impares y deja el clic en los pares.
            </div>
          )}
        </div>

        <aside data-testid="voice-routing" aria-labelledby="voice-routing-title" style={{ ...cardStyle, padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px', minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <h2 id="voice-routing-title" style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: colors.text }}>
              Quién recibe qué
            </h2>
            <span style={{ fontSize: '11px', color: colors.muted }}>
              La voz va a: <strong style={{ color: colors.text }}>{OUTPUT_TEXT[voiceConfig.output]}</strong>
            </span>
          </div>
          {routing.length === 0 ? (
            <p style={{ margin: 0, fontSize: '12px', color: colors.muted }}>Sin integrantes ni equipos todavía.</p>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '2px' }}>
              {routing.map((row) => {
                const getsVoice =
                  voiceConfig.enabled && row.items.some(({ output }) => output === 'click' || (voiceConfig.output === 'all_in_ear' && output === 'aux'))
                return (
                  <li
                    key={row.member?.id ?? 'loose'}
                    data-testid="voice-routing-row"
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.4fr)',
                      gap: '10px',
                      padding: '8px 0',
                      borderTop: `1px solid ${colors.borderSoft}`,
                      alignItems: 'start',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '13px', fontWeight: 600, color: row.member ? colors.text : colors.muted, overflowWrap: 'anywhere' }}>{row.label}</div>
                      <div style={{ fontSize: '11px', color: colors.muted }}>
                        {row.part ?? (row.member ? 'Sin parte' : 'Equipos sin integrante')}
                        {getsVoice && <span style={{ color: colors.orange, fontWeight: 700 }}> · oye la voz</span>}
                      </div>
                    </div>
                    <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      {row.items.length === 0 ? (
                        <span style={{ fontSize: '11px', color: colors.muted }}>Sin equipo asignado</span>
                      ) : (
                        row.items.map(({ item, output }) => (
                          <span key={item.id} style={{ fontSize: '11px', color: colors.text, overflowWrap: 'anywhere' }}>
                            {item.name}
                            <span style={{ color: colors.muted, fontFamily: mono }}> → {output ? equipmentOutputLabel(output) : 'salida sin indicar'}</span>
                          </span>
                        ))
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          {onOpenEquipment && (
            <button type="button" className="stx-btn" onClick={onOpenEquipment} style={{ ...ghostButton, alignSelf: 'flex-start', minHeight: '44px' }}>
              EDITAR EQUIPO Y SALIDAS <ArrowRight size={13} aria-hidden />
            </button>
          )}
        </aside>
      </div>
    </div>
  )
}
