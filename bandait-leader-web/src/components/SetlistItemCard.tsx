import React from 'react'
import { AlertTriangle, ArrowDown, ArrowUp, ChevronDown, GripVertical, Info, PencilLine, Trash2 } from 'lucide-react'
import type { PlaylistSong, Song, TransitionMode } from '../types/hub'
import {
  BPM_MAX,
  BPM_MIN,
  COUNT_IN_BARS_MAX,
  GAP_SEC_MAX,
  TRANSITION_EXPLANATIONS,
  TRANSITION_LABELS,
  TRANSITION_MODES,
  formatDuration,
  totalBars,
  transitionEntryNotice,
} from '../services/workspaceSchema'
import { entrySummary, itemDuration } from '../services/setlistOrder'
import { CommitInput } from './CommitInput'
import { colors, mono } from './hubStyles'

const MODE_COLOR: Record<TransitionMode, string> = {
  manual_cue: colors.warning,
  auto_count_in: colors.success,
  gapless: colors.cobalt,
}

export interface SetlistItemCardProps {
  item: PlaylistSong
  index: number
  count: number
  song: Song | undefined
  prevSong: Song | null | undefined
  canEdit: boolean
  expanded: boolean
  onToggle: () => void
  dragging: boolean
  dropEdge: 'before' | 'after' | null
  rowRef: (el: HTMLLIElement | null) => void
  handleProps: React.HTMLAttributes<HTMLButtonElement>
  /** Mueve el item (flechas, teclado del asa); `focus` dice que control enfocar despues. */
  onMove: (from: number, to: number, focus: 'handle' | 'up' | 'down') => void
  onHandleKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => void
  registerControl: (name: 'handle' | 'up' | 'down', el: HTMLButtonElement | null) => void
  onUpdate: (updates: Partial<PlaylistSong>) => void
  onRemove: () => void
  onPickSong: (song: Song) => void
  onCompleteSections: (song: Song) => void
}

/**
 * Una cancion del setlist. Fila compacta en escritorio (#, titulo, BPM, tono, entrada, duracion,
 * acciones) y tarjeta en pantallas angostas (styles/setlists.css, .is-cards). El detalle de la
 * transicion (explicacion, conteo, voz, pausa, notas) va en un panel desplegable.
 */
export const SetlistItemCard: React.FC<SetlistItemCardProps> = ({
  item,
  index,
  count,
  song,
  prevSong,
  canEdit,
  expanded,
  onToggle,
  dragging,
  dropEdge,
  rowRef,
  handleProps,
  onMove,
  onHandleKeyDown,
  registerControl,
  onUpdate,
  onRemove,
  onPickSong,
  onCompleteSections,
}) => {
  const isFirst = index === 0
  const isLast = index === count - 1
  const notice = transitionEntryNotice(index, item.transitionMode, prevSong)
  const dur = itemDuration(item, song)
  const usesCountIn = item.transitionMode !== 'gapless'
  const title = song?.title ?? item.title
  const detailId = `setlist-detail-${item.id}`
  const originalKey = song?.key ?? item.key

  return (
    <li
      ref={rowRef}
      data-testid="setlist-row"
      data-song-title={item.title}
      className={`sl-row${dragging ? ' is-dragging' : ''}${dropEdge === 'before' ? ' drop-before' : dropEdge === 'after' ? ' drop-after' : ''}`}
    >
      <div className="sl-main">
        <button
          type="button"
          ref={(el) => registerControl('handle', el)}
          className="sl-icon sl-handle"
          data-testid="item-drag-handle"
          aria-label={`Reordenar ${title}: posición ${index + 1} de ${count}. Arrastra, o usa flecha arriba, flecha abajo, Inicio y Fin`}
          title={canEdit ? 'Arrastra para reordenar (o flechas del teclado)' : 'Tu rol es de solo lectura'}
          disabled={!canEdit || count < 2}
          onKeyDown={onHandleKeyDown}
          {...handleProps}
        >
          <GripVertical size={16} />
        </button>

        <span className="sl-num">#{String(index + 1).padStart(2, '0')}</span>

        <div className="sl-title">
          {song ? (
            <button type="button" className="sl-title-btn" onClick={() => onPickSong(song)} title="Fijar como canción activa">
              <span className="sl-title-text">{song.title}</span>
              <div className="sl-artist">{song.artist}</div>
            </button>
          ) : (
            <>
              <div className="sl-title-text">{item.title}</div>
              <div className="sl-artist">{item.artist}</div>
            </>
          )}
          <div className="sl-status">
            {!song ? (
              <span style={{ color: colors.danger }}>NO ESTÁ EN LA LIBRERÍA</span>
            ) : song.sections.length > 0 ? (
              <span style={{ color: colors.muted }}>
                {song.sections.length} secc. · {totalBars(song.sections)} compases
              </span>
            ) : (
              <>
                <span style={{ color: colors.warning }}>SIN SECCIONES</span>
                {canEdit && (
                  <button type="button" className="sl-link hub-press" data-testid="item-complete-sections" onClick={() => onCompleteSections(song)}>
                    <PencilLine size={12} /> Completar secciones
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        <div className="sl-stats">
          <div className="sl-bpm" style={{ fontFamily: mono, fontSize: '13px' }}>
            <span className="sl-mlabel">BPM</span>
            <CommitInput
              ariaLabel={`BPM del show de ${item.title}`}
              testId="item-bpm"
              inputMode="decimal"
              width="60px"
              value={String(item.bpm)}
              onCommit={(text) => {
                const n = Number(text)
                if (!/^\d+(\.\d+)?$/.test(text.trim()) || n < BPM_MIN || n > BPM_MAX) return false
                onUpdate({ bpm: n })
                return true
              }}
              title={`${BPM_MIN} a ${BPM_MAX}`}
            />
            {song && song.bpm !== item.bpm && <div className="sl-sub">orig. {song.bpm}</div>}
          </div>

          <div className="sl-key" style={{ fontFamily: mono }}>
            <span className="sl-mlabel">TONO</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <CommitInput
                ariaLabel={`Tono del show de ${item.title}`}
                testId="item-showkey"
                width="54px"
                value={item.showKey}
                onCommit={(text) => {
                  onUpdate({ showKey: text.trim() })
                  return true
                }}
              />
              {item.camelot && (
                <span
                  title="Camelot"
                  style={{
                    background: 'var(--b-hover)',
                    border: '1px solid var(--b-border-strong)',
                    padding: '1px 6px',
                    borderRadius: 'var(--b-radius-field)',
                    fontSize: '10px',
                    color: 'var(--b-text)',
                  }}
                >
                  {item.camelot}
                </span>
              )}
            </div>
            {originalKey && originalKey !== item.showKey && <div className="sl-sub">orig. {originalKey}</div>}
          </div>

          <div className="sl-dur" style={{ fontFamily: mono, fontSize: '12px', whiteSpace: 'nowrap' }}>
            <span className="sl-mlabel">DURACIÓN</span>
            {formatDuration(dur.sec)}
            <div className="sl-sub">{dur.byBars ? 'por compases' : 'estimada'}</div>
          </div>
        </div>

        <div className="sl-entry">
          <span className="sl-mlabel">ENTRADA</span>
          <select
            aria-label={`Transición de ${item.title}`}
            data-testid="item-transition"
            value={item.transitionMode}
            onChange={(e) => onUpdate({ transitionMode: e.target.value as TransitionMode })}
            style={{
              background: 'var(--b-elevated)',
              border: '1px solid var(--b-border)',
              borderRadius: 'var(--b-radius-field)',
              padding: '4px 8px',
              color: MODE_COLOR[item.transitionMode],
              fontFamily: mono,
              fontSize: '11px',
              fontWeight: 700,
            }}
          >
            {TRANSITION_MODES.map((m) => (
              <option key={m} value={m}>
                {TRANSITION_LABELS[m]}
              </option>
            ))}
          </select>
          <div className="sl-summary" data-testid="item-entry-summary">
            {entrySummary(item)}
          </div>
        </div>

        <div className="sl-actions">
          <button
            type="button"
            className="sl-icon sl-toggle"
            data-testid="item-details-toggle"
            aria-expanded={expanded}
            aria-controls={detailId}
            aria-label={`Detalle de ${item.title}: conteo, voz, pausa y notas`}
            title="Conteo, voz, pausa y notas"
            onClick={onToggle}
          >
            <ChevronDown size={14} className="sl-chevron" />
            <span className="sl-toggle-text">Conteo y notas</span>
          </button>
          <button
            type="button"
            ref={(el) => registerControl('up', el)}
            className="sl-icon"
            disabled={isFirst || !canEdit}
            onClick={() => onMove(index, index - 1, 'up')}
            title="Mover arriba"
            aria-label={`Mover ${item.title} arriba`}
          >
            <ArrowUp size={13} />
          </button>
          <button
            type="button"
            ref={(el) => registerControl('down', el)}
            className="sl-icon"
            disabled={isLast || !canEdit}
            onClick={() => onMove(index, index + 1, 'down')}
            title="Mover abajo"
            aria-label={`Mover ${item.title} abajo`}
          >
            <ArrowDown size={13} />
          </button>
          <button
            type="button"
            className="sl-icon sl-icon-danger"
            disabled={!canEdit}
            onClick={onRemove}
            title="Quitar del setlist (la canción sigue en la librería)"
            aria-label={`Quitar ${item.title} del setlist`}
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {notice?.level === 'warn' && (
        <div data-testid="item-transition-warning" className="sl-notice" style={{ color: colors.warning }}>
          <AlertTriangle size={12} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>{notice.text}</span>
        </div>
      )}

      {expanded && (
        <div id={detailId} className="sl-detail" data-testid="item-detail">
          <div>
            <span className="sl-detail-label">CÓMO SE ENTRA</span>
            <div data-testid="item-transition-help" style={{ color: 'var(--b-text-soft)', lineHeight: 1.45 }}>
              {TRANSITION_EXPLANATIONS[item.transitionMode]}
            </div>
            {notice?.level === 'info' && (
              <div data-testid="item-transition-info" className="sl-notice" style={{ color: 'var(--b-muted)' }}>
                <Info size={12} style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>{notice.text}</span>
              </div>
            )}
          </div>

          <div>
            <span className="sl-detail-label">CONTEO Y PAUSA</span>
            <div className="sl-detail-controls">
              {usesCountIn ? (
                <>
                  <label>
                    Conteo
                    <select
                      aria-label={`Compases de conteo de ${item.title}`}
                      data-testid="item-countin"
                      value={item.countInBars}
                      onChange={(e) => onUpdate({ countInBars: Number(e.target.value) })}
                      style={{
                        background: 'var(--b-elevated)',
                        border: '1px solid var(--b-border)',
                        borderRadius: 'var(--b-radius-field)',
                        color: 'var(--b-text)',
                        fontFamily: mono,
                        fontSize: '11px',
                        padding: '2px 4px',
                      }}
                    >
                      {Array.from({ length: COUNT_IN_BARS_MAX + 1 }, (_, n) => (
                        <option key={n} value={n}>
                          {n} {n === 1 ? 'compás' : 'compases'}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label style={{ cursor: item.countInBars === 0 ? 'not-allowed' : 'pointer' }}>
                    <input
                      type="checkbox"
                      aria-label={`Conteo hablado de ${item.title}`}
                      data-testid="item-countin-voice"
                      checked={item.countInVoice}
                      disabled={item.countInBars === 0}
                      onChange={(e) => onUpdate({ countInVoice: e.target.checked })}
                      style={{ accentColor: 'var(--b-accent)' }}
                    />
                    Voz
                  </label>
                </>
              ) : (
                <span style={{ color: 'var(--b-muted)' }}>Sin conteo: entra pegada a la anterior.</span>
              )}
              {item.transitionMode === 'auto_count_in' && (
                <label>
                  Pausa
                  <CommitInput
                    ariaLabel={`Pausa en segundos antes de ${item.title}`}
                    testId="item-gap"
                    inputMode="decimal"
                    width="52px"
                    value={String(item.gapSec)}
                    onCommit={(text) => {
                      const n = Number(text.replace(',', '.'))
                      if (text.trim() === '' || !Number.isFinite(n) || n < 0 || n > GAP_SEC_MAX) return false
                      onUpdate({ gapSec: n })
                      return true
                    }}
                    title={`0 a ${GAP_SEC_MAX} segundos`}
                  />
                  s
                </label>
              )}
            </div>
          </div>

          <div>
            <label htmlFor={`setlist-notes-${item.id}`} className="sl-detail-label">
              NOTAS DEL DIRECTOR
            </label>
            <input
              id={`setlist-notes-${item.id}`}
              type="text"
              className="sl-notes"
              aria-label={`Notas de ${item.title}`}
              value={item.notes || ''}
              onChange={(e) => onUpdate({ notes: e.target.value })}
              placeholder="Ej: final con corte seco"
            />
          </div>
        </div>
      )}
    </li>
  )
}
