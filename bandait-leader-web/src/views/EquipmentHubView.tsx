import React, { useState } from 'react'
import { useHub } from '../context/hubContextCore'
import type { EquipmentCategory, EquipmentItem, EquipmentOutput } from '../types/hub'
import { Radio, Plus, Trash2, Cpu, Headphones, Cable, Mic, Pencil } from 'lucide-react'
import { HubModal } from '../components/HubModal'
import { cardStyle, colors, ghostButton, iconButton, inputStyle, labelStyle, mono, primaryButton, viewStyle } from '../components/hubStyles'
import { EQUIPMENT_OUTPUTS, equipmentAssigneeText, equipmentMember, equipmentOutputLabel, isEquipmentOutput } from '../services/bandConnections'
import { memberStemRole, memberStemRoleLabel } from '../services/memberRoles'

type EquipmentForm = Omit<EquipmentItem, 'id' | 'bandId' | 'memberId' | 'output'> & {
  /** '' = sin integrante (se usa el texto libre de `assignedTo`). */
  memberId: string
  /** '' = sin indicar. */
  output: EquipmentOutput | ''
}

const EMPTY_FORM: EquipmentForm = {
  category: 'interface',
  name: '',
  model: '',
  assignedTo: '',
  channelRouting: '',
  rfFrequency: '',
  notes: '',
  memberId: '',
  output: '',
}

const CATEGORY_LABELS: Record<EquipmentCategory, string> = {
  interface: 'Interfaz / Consola ASIO',
  in_ear: 'Transmisor / In-Ear RF',
  cabling: 'Cable Físico Escenario',
  mic: 'Microfonía & DI Box',
  instrument: 'Instrumento / Módulo',
}

const OUTPUT_COLORS: Record<EquipmentOutput, string> = {
  pa: colors.cobalt,
  click: colors.orange,
  aux: colors.success,
  none: colors.muted,
}

/** BANDA > Equipo y rider: equipos de la banda, a quien estan asignados y por que salida del lider reciben. */
export const EquipmentHubView: React.FC = () => {
  const { activeBand, equipment, members, addEquipment, updateEquipment, removeEquipment, sharing } = useHub()
  const readOnly = !sharing.activeCanEdit
  const readOnlyHint = 'Tu rol es de solo lectura en esta banda: solo el Owner y el MusicDirector editan el equipo.'
  /** null = cerrado; 'new' = agregar; un id = editar ese equipo. */
  const [editing, setEditing] = useState<string | null>(null)
  const [form, setForm] = useState<EquipmentForm>(EMPTY_FORM)

  const openNew = () => {
    setForm(EMPTY_FORM)
    setEditing('new')
  }

  const openEdit = (item: EquipmentItem) => {
    const member = equipmentMember(item, members)
    setForm({
      category: item.category,
      name: item.name,
      model: item.model,
      assignedTo: item.assignedTo,
      channelRouting: item.channelRouting,
      rfFrequency: item.rfFrequency ?? '',
      notes: item.notes ?? '',
      // Un memberId que ya no existe (integrante quitado) se ofrece como "sin integrante".
      memberId: member ? member.id : '',
      output: isEquipmentOutput(item.output) ? item.output : '',
    })
    setEditing(item.id)
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.name.trim() || !editing || readOnly) return
    const member = form.memberId ? members.find((m) => m.id === form.memberId) ?? null : null
    // memberId y output van siempre (undefined los borra al editar: updateEquipment mezcla).
    const data: Omit<EquipmentItem, 'id' | 'bandId'> = {
      category: form.category,
      name: form.name.trim(),
      model: form.model.trim(),
      // Con integrante, el texto libre lleva su nombre: lo leen versiones viejas del Hub.
      assignedTo: member ? member.name : form.assignedTo.trim() || 'Escenario General',
      channelRouting: form.channelRouting.trim() || 'No especificado',
      rfFrequency: form.rfFrequency?.trim() || undefined,
      notes: form.notes?.trim() || undefined,
      memberId: member ? member.id : undefined,
      output: form.output || undefined,
    }
    if (editing === 'new') addEquipment(data)
    else updateEquipment(editing, data)
    setEditing(null)
  }

  const set = (patch: Partial<EquipmentForm>) => setForm((prev) => ({ ...prev, ...patch }))

  const categoryIcons: Record<EquipmentCategory, React.ReactNode> = {
    interface: <Cpu size={16} style={{ color: colors.cobalt }} />,
    in_ear: <Headphones size={16} style={{ color: colors.orange }} />,
    cabling: <Cable size={16} style={{ color: colors.success }} />,
    mic: <Mic size={16} style={{ color: colors.warning }} />,
    instrument: <Radio size={16} style={{ color: colors.violet }} />,
  }

  return (
    <div style={viewStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
        <p style={{ margin: 0, fontSize: '13px', color: colors.muted, maxWidth: '70ch' }}>
          Equipos de {activeBand?.name}: quién usa cada uno y por qué salida del líder recibe la señal (1-2 PA, 3 clic del baterista,
          auxiliares).
        </p>
        <button
          type="button"
          className="stx-btn"
          onClick={openNew}
          disabled={readOnly}
          title={readOnly ? readOnlyHint : 'Agregar un equipo'}
          style={{ ...primaryButton(colors.orange), minHeight: '44px', padding: '10px 18px' }}
        >
          <Plus size={16} aria-hidden />
          <span>AGREGAR EQUIPO</span>
        </button>
      </div>

      {readOnly && (
        <p data-testid="equipment-readonly" style={{ margin: 0, fontSize: '12px', color: colors.warning, fontFamily: mono }}>
          {readOnlyHint}
        </p>
      )}

      {equipment.length === 0 && (
        <div style={{ ...cardStyle, padding: '18px', fontSize: '13px', color: colors.muted }}>Todavía no hay equipos. Agrega la interfaz, los in-ear y el cable de clic del baterista.</div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: '16px' }}>
        {equipment.map((item) => {
          const member = equipmentMember(item, members)
          const part = member ? memberStemRole(member) : null
          const output = isEquipmentOutput(item.output) ? item.output : null
          return (
            <div
              key={item.id}
              data-testid="equipment-card"
              style={{ ...cardStyle, padding: '18px', display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                  <div style={{ background: colors.elevated, padding: '6px', borderRadius: 'var(--b-radius-field)', display: 'flex' }}>{categoryIcons[item.category]}</div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 800, fontSize: '15px', color: colors.text, overflowWrap: 'anywhere' }}>{item.name}</div>
                    <div style={{ fontSize: '11px', color: colors.muted, fontFamily: mono, overflowWrap: 'anywhere' }}>{item.model}</div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                  <button
                    type="button"
                    className="stx-btn"
                    onClick={() => openEdit(item)}
                    disabled={readOnly}
                    aria-label={`Editar ${item.name}`}
                    title={readOnly ? readOnlyHint : 'Editar equipo'}
                    style={{ ...iconButton(colors.text, readOnly), minWidth: '44px', minHeight: '44px' }}
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    className="stx-btn"
                    onClick={() => removeEquipment(item.id)}
                    disabled={readOnly}
                    aria-label={`Eliminar ${item.name}`}
                    title={readOnly ? readOnlyHint : 'Eliminar equipo'}
                    style={{ ...iconButton(colors.danger, readOnly), minWidth: '44px', minHeight: '44px' }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              <div
                style={{
                  background: colors.input,
                  border: '1px solid transparent',
                  borderRadius: 'var(--b-radius-field)',
                  padding: '10px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                  fontFamily: mono,
                  fontSize: '11px',
                }}
              >
                <div>
                  <span style={{ color: colors.muted }}>ASIGNADO A:</span>{' '}
                  <strong style={{ color: colors.text }} data-testid="equipment-assignee">
                    {equipmentAssigneeText(item, members)}
                  </strong>
                  {part && <span style={{ color: colors.muted }}> · {memberStemRoleLabel(part)}</span>}
                </div>
                <div>
                  <span style={{ color: colors.muted }}>SALIDA DEL LÍDER:</span>{' '}
                  <strong style={{ color: output ? OUTPUT_COLORS[output] : colors.muted }} data-testid="equipment-output">
                    {output ? equipmentOutputLabel(output) : 'Sin indicar'}
                  </strong>
                </div>
                <div>
                  <span style={{ color: colors.muted }}>CONECTORES:</span> <strong style={{ color: colors.text }}>{item.channelRouting}</strong>
                </div>
                {item.rfFrequency && (
                  <div>
                    <span style={{ color: colors.muted }}>FRECUENCIA RF:</span> <strong style={{ color: colors.warning }}>{item.rfFrequency}</strong>
                  </div>
                )}
              </div>

              {item.notes && <div style={{ fontSize: '11px', color: colors.muted, lineHeight: 1.4 }}>{item.notes}</div>}
            </div>
          )
        })}
      </div>

      {editing && (
        <HubModal title={editing === 'new' ? 'AGREGAR EQUIPO' : 'EDITAR EQUIPO'} onClose={() => setEditing(null)} maxWidth="480px" testId="equipment-editor">
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div>
              <label htmlFor="eq-name" style={labelStyle}>
                NOMBRE DEL EQUIPO
              </label>
              <input id="eq-name" type="text" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Ej: Interfaz Principal FOH" required style={inputStyle} />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px' }}>
              <div>
                <label htmlFor="eq-category" style={labelStyle}>
                  CATEGORÍA
                </label>
                <select id="eq-category" className="stx-field" value={form.category} onChange={(e) => set({ category: e.target.value as EquipmentCategory })} style={inputStyle}>
                  {(Object.keys(CATEGORY_LABELS) as EquipmentCategory[]).map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="eq-model" style={labelStyle}>
                  MARCA / MODELO
                </label>
                <input id="eq-model" type="text" value={form.model} onChange={(e) => set({ model: e.target.value })} placeholder="Ej: Soundcraft Ui24R" required style={inputStyle} />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px' }}>
              <div>
                <label htmlFor="eq-member" style={labelStyle}>
                  INTEGRANTE
                </label>
                <select id="eq-member" className="stx-field" value={form.memberId} onChange={(e) => set({ memberId: e.target.value })} style={inputStyle}>
                  <option value="">Ninguno (escribir el puesto)</option>
                  {members.map((m) => {
                    const role = memberStemRole(m)
                    return (
                      <option key={m.id} value={m.id}>
                        {role ? `${m.name} · ${memberStemRoleLabel(role)}` : m.name}
                      </option>
                    )
                  })}
                </select>
              </div>
              <div>
                <label htmlFor="eq-output" style={labelStyle}>
                  SALIDA DEL LÍDER
                </label>
                <select id="eq-output" className="stx-field" value={form.output} onChange={(e) => set({ output: e.target.value as EquipmentOutput | '' })} style={inputStyle}>
                  <option value="">Sin indicar</option>
                  {EQUIPMENT_OUTPUTS.map((o) => (
                    <option key={o} value={o}>
                      {equipmentOutputLabel(o)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {!form.memberId && (
              <div>
                <label htmlFor="eq-assigned" style={labelStyle}>
                  PUESTO (SI NO ES DE UN INTEGRANTE)
                </label>
                <input
                  id="eq-assigned"
                  type="text"
                  value={form.assignedTo}
                  onChange={(e) => set({ assignedTo: e.target.value })}
                  placeholder="Ej: FOH / Escenario General"
                  style={inputStyle}
                />
              </div>
            )}

            <div>
              <label htmlFor="eq-routing" style={labelStyle}>
                CONECTORES Y CANALES
              </label>
              <input
                id="eq-routing"
                type="text"
                value={form.channelRouting}
                onChange={(e) => set({ channelRouting: e.target.value })}
                placeholder="Ej: Jack TRS a XLR desde la salida 3 de la interfaz"
                style={inputStyle}
              />
            </div>

            <div>
              <label htmlFor="eq-rf" style={labelStyle}>
                FRECUENCIA RF (SI APLICA)
              </label>
              <input id="eq-rf" type="text" value={form.rfFrequency ?? ''} onChange={(e) => set({ rfFrequency: e.target.value })} placeholder="Ej: 518.200 MHz (Grupo 1 Canal 4)" style={inputStyle} />
            </div>

            <div>
              <label htmlFor="eq-notes" style={labelStyle}>
                NOTAS
              </label>
              <input id="eq-notes" type="text" value={form.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} placeholder="Ej: Limiter interno activado" style={inputStyle} />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px', flexWrap: 'wrap' }}>
              <button type="button" className="stx-btn" onClick={() => setEditing(null)} style={{ ...ghostButton, minHeight: '44px', background: 'transparent', color: colors.muted }}>
                CANCELAR
              </button>
              <button type="submit" className="stx-btn" data-testid="equipment-save" style={{ ...primaryButton(colors.orange), minHeight: '44px' }}>
                {editing === 'new' ? 'AGREGAR EQUIPO' : 'GUARDAR CAMBIOS'}
              </button>
            </div>
          </form>
        </HubModal>
      )}
    </div>
  )
}
