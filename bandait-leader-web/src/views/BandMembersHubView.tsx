import React, { useState } from 'react'
import { useHub, type HubActionResult } from '../context/hubContextCore'
import type { MemberRole } from '../types/hub'
import { Users, UserPlus, Shield, Mail, Phone, CheckCircle2, Share2, Copy, LogOut, UserMinus, Trash2, Radio, Mic, Clock, CircleDashed } from 'lucide-react'
import { SegmentedControl } from '../components/SegmentedControl'
import { colors, primaryButton } from '../components/hubStyles'
import { EquipmentHubView } from './EquipmentHubView'
import { VoiceHubView } from './VoiceHubView'
import { MEMBER_STEM_ROLES, instrumentForStemRole, memberStemRole, memberStemRoleLabel, type MemberStemRole } from '../services/memberRoles'
import { INVITE_STATE_HINTS, INVITE_STATE_LABELS, memberInviteState, type MemberInviteState } from '../services/bandConnections'

const MONO = 'var(--font-mono)'

export type BandSection = 'members' | 'equipment' | 'voice'

const SECTIONS: ReadonlyArray<{ id: BandSection; label: string; icon: React.ReactNode }> = [
  { id: 'members', label: 'INTEGRANTES', icon: <Users size={14} aria-hidden /> },
  { id: 'equipment', label: 'EQUIPO Y RIDER', icon: <Radio size={14} aria-hidden /> },
  { id: 'voice', label: 'VOZ Y CONTEOS', icon: <Mic size={14} aria-hidden /> },
]

/**
 * BANDA: todo lo que es de la banda (y se comparte con ella): integrantes, equipo y rider, voz y
 * conteos. Lo que es de este equipo o de esta persona (Estudio, Apariencia) vive en AJUSTES.
 */
export const BandMembersHubView: React.FC = () => {
  const [section, setSection] = useState<BandSection>('members')
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <div className="hub-view-head">
        <h1 className="hub-view-title">Banda</h1>
        <SegmentedControl ariaLabel="Secciones de la banda" value={section} options={SECTIONS} onChange={setSection} testIdPrefix="band-section" panelId="band-panel" />
      </div>
      <div id="band-panel" role="tabpanel" aria-label={SECTIONS.find((s) => s.id === section)?.label} style={{ minWidth: 0 }}>
        {section === 'members' ? (
          <MembersPanel />
        ) : section === 'equipment' ? (
          <EquipmentHubView />
        ) : (
          <VoiceHubView onOpenEquipment={() => setSection('equipment')} onOpenMembers={() => setSection('members')} />
        )}
      </div>
    </div>
  )
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Enlace de invitacion con boton de copiar (el Hub no envia correos: se manda por el canal de la banda). */
const InviteLinkBox: React.FC<{ link: string }> = ({ link }) => {
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <div data-testid="invite-link" style={{ display: 'flex', gap: '8px', alignItems: 'stretch', flexWrap: 'wrap' }}>
      <input
        readOnly
        value={link}
        aria-label="Enlace de invitación"
        onFocus={(e) => e.currentTarget.select()}
        style={{
          flex: '1 1 220px',
          minWidth: 0,
          minHeight: '44px',
          background: 'var(--b-input)',
          border: '1px solid var(--b-border)',
          borderRadius: 'var(--b-radius-field)',
          padding: '8px 10px',
          color: 'var(--b-text)',
          fontFamily: MONO,
          fontSize: '11px',
        }}
      />
      <button
        type="button"
        className="stx-btn"
        onClick={() => void copyToClipboard(link).then(setCopied)}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          minHeight: '44px',
          background: 'var(--b-elevated)',
          border: '1px solid transparent',
          borderRadius: 'var(--b-radius-control)',
          padding: '8px 12px',
          color: copied ? 'var(--b-success)' : 'var(--b-text)',
          fontFamily: MONO,
          fontSize: '11px',
          fontWeight: 700,
          cursor: 'pointer',
        }}
      >
        <Copy size={13} />
        {copied === null ? 'COPIAR ENLACE' : copied ? 'COPIADO' : 'COPIA A MANO'}
      </button>
    </div>
  )
}

/** "Invitado": copiar el enlace de la banda para reenviarlo por el chat. */
const ResendLinkButton: React.FC<{ link: string; name: string }> = ({ link, name }) => {
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <button
      type="button"
      className="stx-btn"
      onClick={() => void copyToClipboard(link).then(setCopied)}
      title={copied === false ? link : `Copia el enlace de la banda y mándaselo a ${name}`}
      aria-label={`Copiar el enlace de invitación para ${name}`}
      data-testid="member-resend-link"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        minHeight: '44px',
        background: 'var(--b-elevated)',
        border: '1px solid transparent',
        borderRadius: 'var(--b-radius-control)',
        padding: '4px 10px',
        color: copied ? 'var(--b-success)' : 'var(--b-text)',
        fontFamily: MONO,
        fontSize: '10px',
        fontWeight: 700,
        cursor: 'pointer',
      }}
    >
      <Copy size={11} />
      {copied === null ? 'COPIAR ENLACE' : copied ? 'COPIADO' : 'COPIA A MANO'}
    </button>
  )
}

const STATE_TONE: Record<MemberInviteState, { color: string; icon: React.ReactNode }> = {
  active: { color: 'var(--b-success)', icon: <CheckCircle2 size={11} aria-hidden /> },
  invited: { color: 'var(--b-cobalt)', icon: <Clock size={11} aria-hidden /> },
  not_invited: { color: 'var(--b-muted)', icon: <CircleDashed size={11} aria-hidden /> },
}

const resultBox = (result: HubActionResult): React.CSSProperties => ({
  background: result.ok ? 'color-mix(in srgb, var(--b-success) 10%, transparent)' : 'color-mix(in srgb, var(--b-danger) 12%, transparent)',
  border: `1px solid ${result.ok ? 'color-mix(in srgb, var(--b-success) 40%, transparent)' : 'var(--b-danger)'}`,
  borderRadius: 'var(--b-radius-field)',
  padding: '10px 14px',
  color: result.ok ? 'var(--b-success-text)' : 'var(--b-danger-text)',
  fontSize: '12px',
  fontFamily: MONO,
  lineHeight: 1.5,
})

const noteBox: React.CSSProperties = {
  background: 'color-mix(in srgb, var(--b-warning) 10%, transparent)',
  border: '1px solid color-mix(in srgb, var(--b-warning) 40%, transparent)',
  borderRadius: 'var(--b-radius-field)',
  padding: '10px 14px',
  color: 'var(--b-warning-text)',
  fontSize: '12px',
  fontFamily: MONO,
  lineHeight: 1.5,
}

const tableSelect = (blocked: boolean, color: string): React.CSSProperties => ({
  opacity: blocked ? 0.55 : 1,
  minHeight: '44px',
  background: 'var(--b-elevated)',
  border: `1px solid ${color}`,
  borderRadius: 'var(--b-radius-field)',
  padding: '6px 10px',
  color,
  fontFamily: 'var(--font-mono)',
  fontSize: '11px',
  fontWeight: 700,
  outlineOffset: '1px',
  cursor: blocked ? 'not-allowed' : 'pointer',
})

/** BANDA > Integrantes: lista, parte de cada uno, roles, compartir e invitar. */
const MembersPanel: React.FC = () => {
  const {
    activeBand,
    activeBandRole,
    members,
    updateMemberRole,
    memberEditBlockReason,
    updateMemberInstrument,
    inviteMember,
    removeMember,
    leaveActiveBand,
    shareActiveBand,
    deleteBand,
    roleEditBlockReason,
    sharing,
    user,
  } = useHub()
  const [showInviteModal, setShowInviteModal] = useState(false)
  const [roleError, setRoleError] = useState<string | null>(null)
  const [inviteName, setInviteName] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<MemberRole>('Musician')
  const [inviteInstrument, setInviteInstrument] = useState('')
  const [inviteBusy, setInviteBusy] = useState(false)
  const [inviteResult, setInviteResult] = useState<HubActionResult | null>(null)
  const [shareBusy, setShareBusy] = useState(false)
  const [panelResult, setPanelResult] = useState<HubActionResult | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteResult, setDeleteResult] = useState<HubActionResult | null>(null)

  const isShared = sharing.activeShared
  // Un resultado (y su enlace) es de una banda: al cambiar de banda no debe quedar a la vista.
  const visiblePanelResult = panelResult && (!panelResult.bandId || panelResult.bandId === activeBand?.id) ? panelResult : null
  const isCreator = !!activeBand && !!user && activeBand.ownerId === user.id
  const canInvite = !isShared || sharing.activeCanInvite

  const openInvite = () => {
    setInviteResult(null)
    setShowInviteModal(true)
  }

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!inviteName.trim() || !inviteEmail.trim() || inviteBusy) return
    setInviteBusy(true)
    const result = await inviteMember(inviteName.trim(), inviteEmail.trim(), inviteRole, inviteInstrument.trim() || 'Instrumentista')
    setInviteBusy(false)
    setInviteResult(result)
    if (result.ok) {
      setInviteName('')
      setInviteEmail('')
      setInviteInstrument('')
    }
  }

  const handleShare = async () => {
    if (shareBusy) return
    setShareBusy(true)
    const result = await shareActiveBand()
    setPanelResult({ bandId: activeBand?.id, ...result })
    setShareBusy(false)
  }

  const handleLeave = async () => {
    if (!activeBand || !window.confirm(`¿Salir de ${activeBand.name}? Dejarás de verla hasta que te vuelvan a invitar.`)) return
    setPanelResult(await leaveActiveBand())
  }

  const handleDeleteBand = async () => {
    if (!activeBand || deleteBusy) return
    const scope = isShared
      ? `Se borrará para TODOS los integrantes, con sus canciones y setlists. Nadie podrá recuperarla.`
      : `Se borrará de tu cuenta con sus canciones y setlists.`
    if (!window.confirm(`¿Borrar la banda ${activeBand.name}? ${scope}`)) return
    setDeleteBusy(true)
    setDeleteResult(await deleteBand(activeBand.id))
    setDeleteBusy(false)
  }

  const handleRemove = async (memberId: string, name: string) => {
    if (!window.confirm(`¿Quitar a ${name} de la banda? Perderá el acceso.`)) return
    const result = await removeMember(memberId)
    setPanelResult({ bandId: activeBand?.id, ...result })
  }

  const handleRoleChange = (memberId: string, newRole: MemberRole) => {
    const result = updateMemberRole(memberId, newRole)
    setRoleError(result.ok ? null : result.reason || 'Cambio de rol no permitido.')
  }

  const handlePartChange = (memberId: string, current: string, part: MemberStemRole) => {
    const result = updateMemberInstrument(memberId, instrumentForStemRole(current, part))
    setRoleError(result.ok ? null : result.message)
  }

  const roleColors: Record<MemberRole, string> = {
    Owner: 'var(--b-danger)',
    MusicDirector: 'var(--b-accent)',
    SoundEngineer: 'var(--b-cobalt)',
    Musician: 'var(--b-success)',
    Substitute: 'var(--b-warning)',
  }

  return (
    <div style={{ padding: 'clamp(12px, 3vw, 24px) clamp(12px, 3vw, 32px)', display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
        <p style={{ margin: 0, fontSize: '13px', color: 'var(--b-muted)', maxWidth: '70ch' }}>
          Quién toca qué en {activeBand?.name}, su parte en las canciones, su rol y si ya tiene acceso al Hub.
        </p>
        <button
          type="button"
          className="stx-btn"
          onClick={openInvite}
          disabled={!canInvite}
          title={canInvite ? 'Invitar integrante' : 'Solo el Owner y el MusicDirector invitan'}
          style={{ ...primaryButton(colors.orange), minHeight: '44px', padding: '10px 18px' }}
        >
          <UserPlus size={16} aria-hidden />
          <span>INVITAR INTEGRANTE</span>
        </button>
      </div>

      {/* ROLE GUARD NOTICE */}
      <div
        data-testid="role-guard-note"
        style={{
          background: 'var(--b-input)',
          border: '1px solid transparent',
          borderRadius: 'var(--b-radius-field)',
          padding: '10px 14px',
          fontSize: '11px',
          color: 'var(--b-muted)',
          fontFamily: 'var(--font-mono)',
          lineHeight: 1.5,
        }}
      >
        {isShared
          ? 'REGLAS DE ROLES: Owner y MusicDirector editan canciones y setlists e invitan; solo un Owner cambia roles, la parte de cada integrante o quita integrantes. Lo hace cumplir el servidor (permisos por banda).'
          : 'REGLAS DE ROLES: solo un Owner cambia roles, nadie cambia su propio rol y siempre queda al menos un Owner. En una banda sin compartir es una validación de este navegador: compártela para que valga en el servidor.'}
      </div>

      {/* SHARING PANEL */}
      <div
        data-testid="sharing-panel"
        style={{
          background: 'var(--b-card)',
          border: `1px solid ${isShared ? 'color-mix(in srgb, var(--b-success) 40%, transparent)' : 'var(--b-border)'}`,
          borderRadius: 'var(--b-radius-card)',
          padding: '14px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <Share2 size={16} style={{ color: isShared ? 'var(--b-success)' : 'var(--b-muted)' }} />
          <strong style={{ fontFamily: MONO, fontSize: '12px', letterSpacing: '1px' }}>
            {isShared ? `BANDA COMPARTIDA · TU ROL: ${activeBandRole ?? '-'}` : 'BANDA SOLO EN TU CUENTA'}
          </strong>
        </div>
        {isShared ? (
          <>
            <p style={{ margin: 0, fontSize: '12px', color: 'var(--b-muted)', lineHeight: 1.5 }}>
              Cada integrante entra al Hub con "Continuar con Google" usando el correo invitado y ve las mismas canciones y
              setlists. Bandait no envía correos: manda este enlace por el chat de la banda.
            </p>
            {sharing.activeLink && <InviteLinkBox key={sharing.activeLink} link={sharing.activeLink} />}
            {!sharing.activeCanEdit && (
              <p style={{ margin: 0, fontSize: '12px', color: 'var(--b-warning)', fontFamily: MONO }}>
                Tu rol es de solo lectura: puedes estudiar el repertorio pero no editarlo.
              </p>
            )}
            {!isCreator && (
              <button
                type="button"
                className="stx-btn"
                onClick={() => void handleLeave()}
                style={{
                  alignSelf: 'flex-start',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  minHeight: '44px',
                  background: 'var(--b-elevated)',
                  border: '1px solid transparent',
                  borderRadius: 'var(--b-radius-control)',
                  padding: '6px 12px',
                  color: 'var(--b-muted)',
                  fontFamily: MONO,
                  fontSize: '11px',
                  cursor: 'pointer',
                }}
              >
                <LogOut size={13} /> SALIR DE LA BANDA
              </button>
            )}
          </>
        ) : sharing.cloudSignedIn ? (
          <>
            <p style={{ margin: 0, fontSize: '12px', color: 'var(--b-muted)', lineHeight: 1.5 }}>
              Al compartirla, {activeBand?.name} pasa a la nube como banda propia: los integrantes de esta lista que tengan correo
              quedan invitados y podrás invitar a más. En el líder, vuelve a elegirla en Cuenta &gt; Elegir banda.
            </p>
            <button
              type="button"
              className="stx-btn"
              data-testid="share-band"
              onClick={() => void handleShare()}
              disabled={shareBusy || sharing.available === false}
              title={sharing.available === false ? sharing.error ?? '' : 'Compartir banda'}
              style={{
                alignSelf: 'flex-start',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                minHeight: '44px',
                background: 'var(--b-cobalt)',
                border: 'none',
                borderRadius: 'var(--b-radius-control)',
                padding: '8px 14px',
                color: 'var(--b-on-strong)',
                fontFamily: MONO,
                fontSize: '12px',
                fontWeight: 700,
                cursor: shareBusy || sharing.available === false ? 'not-allowed' : 'pointer',
              }}
            >
              <Share2 size={14} /> {shareBusy ? 'COMPARTIENDO...' : 'COMPARTIR BANDA'}
            </button>
            {sharing.available === false && sharing.error && (
              <p style={{ margin: 0, fontSize: '11px', color: 'var(--b-danger-text)', fontFamily: MONO }}>{sharing.error}</p>
            )}
          </>
        ) : (
          <p style={{ margin: 0, fontSize: '12px', color: 'var(--b-muted)', lineHeight: 1.5 }}>
            Para compartir esta banda con otros integrantes entra con "Continuar con Google (nube)". Con un perfil local los
            datos viven solo en este navegador.
          </p>
        )}
        {visiblePanelResult && (
          <div role="status" data-testid="sharing-result" style={resultBox(visiblePanelResult)}>
            {visiblePanelResult.message}
            {visiblePanelResult.ok && visiblePanelResult.link && !isShared && (
              <div style={{ marginTop: '8px' }}>
                <InviteLinkBox key={visiblePanelResult.link} link={visiblePanelResult.link} />
              </div>
            )}
          </div>
        )}
      </div>

      {roleError && (
        <div
          role="alert"
          data-testid="role-error"
          style={{
            background: 'color-mix(in srgb, var(--b-danger) 12%, transparent)',
            border: '1px solid var(--b-danger)',
            borderRadius: 'var(--b-radius-field)',
            padding: '10px 14px',
            color: 'var(--b-danger-text)',
            fontSize: '12px',
            fontFamily: 'var(--font-mono)',
          }}
        >
          [ROLES]: {roleError}
        </div>
      )}

      {/* MEMBERS TABLE */}
      <div
        className="touch-scroll-x"
        style={{
          background: 'var(--b-card)',
          border: '1px solid transparent',
          borderRadius: 'var(--b-radius-card)',
          overflowX: 'auto',
          WebkitOverflowScrolling: 'touch',
        }}
      >
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
          <thead>
            <tr
              style={{
                borderBottom: '1px solid var(--b-border)',
                background: 'var(--b-elevated)',
                fontFamily: 'var(--font-mono)',
                fontSize: '10px',
                color: 'var(--b-muted)',
                letterSpacing: '1px',
              }}
            >
              <th style={{ padding: '12px 16px' }}>INTEGRANTE</th>
              <th style={{ padding: '12px 16px' }}>INSTRUMENTO Y PARTE</th>
              <th style={{ padding: '12px 16px' }}>CONTACTO</th>
              <th style={{ padding: '12px 16px' }}>ROL EN LA BANDA</th>
              <th style={{ padding: '12px 16px' }}>ESTADO</th>
            </tr>
          </thead>
          <tbody>
            {members.map((member, idx) => {
              const blockReason = roleEditBlockReason(member.id)
              const part = memberStemRole(member)
              const state = memberInviteState(member, { shared: isShared, currentUserId: user?.id })
              const tone = STATE_TONE[state]
              const partColor = part ? 'var(--b-text)' : 'var(--b-muted)'
              return (
                <tr
                  key={member.id}
                  data-testid={`member-row-${member.id}`}
                  style={{
                    borderBottom: '1px solid var(--b-hover)',
                    background: idx % 2 === 0 ? 'var(--b-card)' : 'var(--b-surface)',
                  }}
                >
                  {/* NAME */}
                  <td style={{ padding: '14px 16px' }}>
                    <div style={{ fontWeight: 700, fontSize: '14px', color: 'var(--b-text)' }}>
                      {member.name}
                      {user && member.userId === user.id && <span style={{ marginLeft: '6px', fontSize: '11px', fontWeight: 500, color: 'var(--b-muted)' }}>(tú)</span>}
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--b-muted)', fontFamily: 'var(--font-mono)' }}>{member.email}</div>
                  </td>

                  {/* INSTRUMENT + PART */}
                  <td style={{ padding: '14px 16px', minWidth: '200px' }}>
                    <div style={{ fontSize: '13px', color: 'var(--b-text)', fontWeight: 600, marginBottom: '6px' }}>{member.instrument}</div>
                    <select
                      className="stx-field"
                      value={part ?? ''}
                      onChange={(e) => {
                        if (e.target.value) handlePartChange(member.id, member.instrument, e.target.value as MemberStemRole)
                      }}
                      disabled={memberEditBlockReason !== null}
                      title={
                        memberEditBlockReason ??
                        (part ? 'Parte en las canciones (se reconoce por el instrumento)' : 'No se reconoce una parte en el instrumento: elige una para el Estudio y la voz')
                      }
                      aria-label={`Parte de ${member.name}`}
                      data-testid={`member-part-${member.id}`}
                      style={tableSelect(memberEditBlockReason !== null, partColor)}
                    >
                      {part === null && <option value="">Sin parte</option>}
                      {MEMBER_STEM_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {memberStemRoleLabel(r)}
                        </option>
                      ))}
                    </select>
                  </td>

                  {/* CONTACT */}
                  <td style={{ padding: '14px 16px', fontFamily: 'var(--font-mono)', fontSize: '11px', color: 'var(--b-muted)' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      {member.email && (
                        <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <Mail size={11} /> {member.email}
                        </span>
                      )}
                      {member.phone && (
                        <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <Phone size={11} /> {member.phone}
                        </span>
                      )}
                    </div>
                  </td>

                  {/* ROLE SELECTOR */}
                  <td style={{ padding: '14px 16px' }}>
                    <select
                      className="stx-field"
                      value={member.role}
                      onChange={(e) => handleRoleChange(member.id, e.target.value as MemberRole)}
                      disabled={blockReason !== null}
                      title={blockReason ?? 'Cambiar rol'}
                      aria-label={`Rol de ${member.name}`}
                      style={tableSelect(blockReason !== null, roleColors[member.role] || 'var(--b-text)')}
                    >
                      <option value="Owner">Dueño (Owner)</option>
                      <option value="MusicDirector">Director Musical</option>
                      <option value="SoundEngineer">Ingeniero FOH</option>
                      <option value="Musician">Músico</option>
                      <option value="Substitute">Músico Suplente</option>
                    </select>
                  </td>

                  {/* STATUS */}
                  <td style={{ padding: '14px 16px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span
                        data-testid={`member-state-${member.id}`}
                        data-state={state}
                        title={INVITE_STATE_HINTS[state]}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontFamily: 'var(--font-mono)',
                          fontSize: '10px',
                          fontWeight: 700,
                          whiteSpace: 'nowrap',
                          color: tone.color,
                          background: state === 'not_invited' ? 'transparent' : `color-mix(in srgb, ${tone.color} 10%, transparent)`,
                          border: `1px solid ${state === 'not_invited' ? 'var(--b-border)' : `color-mix(in srgb, ${tone.color} 30%, transparent)`}`,
                          padding: '2px 8px',
                          borderRadius: 'var(--b-radius-field)',
                        }}
                      >
                        {tone.icon}
                        <span>{INVITE_STATE_LABELS[state].toUpperCase()}</span>
                      </span>
                      {state === 'invited' && sharing.activeLink && <ResendLinkButton link={sharing.activeLink} name={member.name} />}
                      {isShared && activeBandRole === 'Owner' && member.userId !== activeBand?.ownerId && (
                        <button
                          type="button"
                          className="stx-btn"
                          onClick={() => void handleRemove(member.id, member.name)}
                          title={`Quitar a ${member.name}`}
                          aria-label={`Quitar a ${member.name}`}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            minHeight: '44px',
                            background: 'var(--b-elevated)',
                            border: '1px solid transparent',
                            borderRadius: 'var(--b-radius-control)',
                            padding: '2px 10px',
                            color: 'var(--b-danger-text)',
                            fontFamily: MONO,
                            fontSize: '10px',
                            cursor: 'pointer',
                          }}
                        >
                          <UserMinus size={11} /> QUITAR
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* PERMISSIONS MATRIX */}
      <div
        style={{
          background: 'var(--b-card)',
          border: '1px solid transparent',
          borderRadius: 'var(--b-radius-card)',
          padding: '18px 20px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
          <Shield size={16} style={{ color: 'var(--b-cobalt)' }} />
          <h2 style={{ margin: 0, fontSize: '13px', fontFamily: 'var(--font-mono)', letterSpacing: '1px' }}>QUÉ PUEDE HACER CADA ROL</h2>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px', fontSize: '11px', color: 'var(--b-muted)' }}>
          <div>
            <strong>Owner / Director:</strong> control total, edición de setlist, ruteo multicanal y borrado.
          </div>
          <div>
            <strong>SoundEngineer:</strong> ajuste de salidas ASIO, vúmetros y mezcla PA.
          </div>
          <div>
            <strong>Musician:</strong> control de mezcla personal in-ear y lectura de acordes.
          </div>
          <div>
            <strong>Substitute:</strong> acceso seguro a notas de canciones sin permisos de edición.
          </div>
        </div>
      </div>

      {/* DANGER ZONE */}
      {(!isShared || isCreator) && (
        <div
          data-testid="danger-zone"
          style={{
            background: 'var(--b-card)',
            border: '1px solid color-mix(in srgb, var(--b-danger) 40%, transparent)',
            borderRadius: 'var(--b-radius-card)',
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <strong style={{ fontFamily: MONO, fontSize: '12px', letterSpacing: '1px', color: 'var(--b-danger-text)' }}>ZONA DE PELIGRO</strong>
          <p style={{ margin: 0, fontSize: '12px', color: 'var(--b-muted)', lineHeight: 1.5 }}>
            {isShared
              ? `Borrar ${activeBand?.name ?? 'la banda'} la elimina para todos los integrantes. Si solo quieres dejar de verla, pásale el rol de Owner a otro integrante y sal de la banda.`
              : `Borrar ${activeBand?.name ?? 'la banda'} elimina sus canciones, setlists y equipos de tu cuenta. Exporta un JSON antes si quieres conservar una copia.`}
          </p>
          <button
            type="button"
            className="stx-btn"
            data-testid="delete-band"
            onClick={() => void handleDeleteBand()}
            disabled={deleteBusy}
            style={{
              alignSelf: 'flex-start',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              minHeight: '44px',
              background: 'transparent',
              border: '1px solid var(--b-danger)',
              borderRadius: 'var(--b-radius-control)',
              padding: '8px 14px',
              color: 'var(--b-danger-text)',
              fontFamily: MONO,
              fontSize: '12px',
              fontWeight: 700,
              cursor: deleteBusy ? 'wait' : 'pointer',
            }}
          >
            <Trash2 size={14} /> {deleteBusy ? 'BORRANDO...' : 'BORRAR BANDA'}
          </button>
        </div>
      )}
      {deleteResult && (
        <div role="status" data-testid="delete-band-result" style={resultBox(deleteResult)}>
          {deleteResult.message}
        </div>
      )}

      {/* INVITE MODAL */}
      {showInviteModal && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: '100vw',
            height: '100vh',
            background: 'var(--b-overlay)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '16px',
            boxSizing: 'border-box',
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Invitar integrante"
            style={{
              background: 'var(--b-modal)',
              border: '1px solid transparent',
              borderRadius: 'var(--b-radius-card)',
              padding: 'clamp(16px, 4vw, 24px)',
              width: '100%',
              maxWidth: '440px',
              maxHeight: '90dvh',
              overflowY: 'auto',
            }}
          >
            <h3 style={{ margin: '0 0 16px 0', fontFamily: 'var(--font-mono)', fontSize: '16px' }}>INVITAR INTEGRANTE A {activeBand?.name.toUpperCase()}</h3>

            <form onSubmit={(e) => void handleInviteSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {!isShared && (
                <div style={noteBox}>
                  {sharing.cloudSignedIn
                    ? 'Esta banda aún no está compartida: la persona quedará "Sin invitar", solo en la lista. Usa COMPARTIR BANDA para que pueda entrar.'
                    : 'Perfil local: la persona quedará solo en la lista de este navegador.'}
                </div>
              )}
              <div>
                <label style={{ fontSize: '11px', color: 'var(--b-muted)', fontFamily: 'var(--font-mono)' }}>NOMBRE COMPLETO</label>
                <input
                  type="text"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  placeholder="Ej: Daniel Restrepo"
                  required
                  style={{
                    width: '100%',
                    background: 'var(--b-input)',
                    border: '1px solid var(--b-border)',
                    borderRadius: 'var(--b-radius-field)',
                    padding: '8px 10px',
                    color: 'var(--b-text)',
                    marginTop: '4px',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div>
                <label style={{ fontSize: '11px', color: 'var(--b-muted)', fontFamily: 'var(--font-mono)' }}>CORREO ELECTRÓNICO (GOOGLE ACCOUNT)</label>
                <input
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="ejemplo@gmail.com"
                  required
                  style={{
                    width: '100%',
                    background: 'var(--b-input)',
                    border: '1px solid var(--b-border)',
                    borderRadius: 'var(--b-radius-field)',
                    padding: '8px 10px',
                    color: 'var(--b-text)',
                    marginTop: '4px',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div>
                <label style={{ fontSize: '11px', color: 'var(--b-muted)', fontFamily: 'var(--font-mono)' }}>INSTRUMENTO O FUNCIÓN</label>
                <input
                  type="text"
                  value={inviteInstrument}
                  onChange={(e) => setInviteInstrument(e.target.value)}
                  placeholder="Ej: Batería / Guitarra / Coros"
                  required
                  style={{
                    width: '100%',
                    background: 'var(--b-input)',
                    border: '1px solid var(--b-border)',
                    borderRadius: 'var(--b-radius-field)',
                    padding: '8px 10px',
                    color: 'var(--b-text)',
                    marginTop: '4px',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div>
                <label style={{ fontSize: '11px', color: 'var(--b-muted)', fontFamily: 'var(--font-mono)' }}>ROL ASIGNADO</label>
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as MemberRole)}
                  style={{
                    width: '100%',
                    background: 'var(--b-input)',
                    border: '1px solid var(--b-border)',
                    borderRadius: 'var(--b-radius-field)',
                    padding: '8px 10px',
                    color: 'var(--b-text)',
                    marginTop: '4px',
                    boxSizing: 'border-box',
                  }}
                >
                  <option value="Musician">Músico (lectura; colabora en el Estudio)</option>
                  <option value="MusicDirector">Director Musical (edita)</option>
                  <option value="SoundEngineer">Ingeniero FOH (lectura; colabora en el Estudio)</option>
                  <option value="Substitute">Músico Suplente (solo lectura)</option>
                  {isShared && activeBandRole === 'Owner' && <option value="Owner">Dueño (Owner)</option>}
                </select>
              </div>

              {inviteResult && (
                <div role="status" data-testid="invite-result" style={resultBox(inviteResult)}>
                  {inviteResult.message}
                  {inviteResult.link && (
                    <div style={{ marginTop: '8px' }}>
                      <InviteLinkBox key={inviteResult.link} link={inviteResult.link} />
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="stx-btn"
                  onClick={() => setShowInviteModal(false)}
                  style={{
                    minHeight: '44px',
                    background: 'var(--b-elevated)',
                    border: '1px solid transparent',
                    color: 'var(--b-muted)',
                    padding: '8px 16px',
                    borderRadius: 'var(--b-radius-control)',
                    cursor: 'pointer',
                  }}
                >
                  {inviteResult?.ok ? 'CERRAR' : 'CANCELAR'}
                </button>
                <button type="submit" className="stx-btn" disabled={inviteBusy} style={{ ...primaryButton(colors.orange), minHeight: '44px', padding: '8px 20px', cursor: inviteBusy ? 'wait' : 'pointer' }}>
                  {inviteBusy ? 'INVITANDO...' : isShared ? 'DAR ACCESO' : 'AGREGAR A LA LISTA'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
