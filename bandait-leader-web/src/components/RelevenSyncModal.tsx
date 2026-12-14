import React, { useRef, useState } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, Check, FileJson, LogIn, LogOut, RefreshCw } from 'lucide-react'
import { HubModal } from './HubModal'
import { cardStyle, colors, ghostButton, inputStyle, mono, primaryButton } from './hubStyles'
import type { Song } from '../types/hub'
import {
  diffRelevenImport,
  fetchRelevenCatalog,
  loginToReleven,
  logoutFromReleven,
  parseRelevenSession,
  pushBandaitCatalogToReleven,
  type RelevenImportDiff,
  type RelevenPushResponse,
  type RelevenSession,
  type RelevenSyncConfig,
  type RelevenSyncPayload,
} from '../services/relevenSync'

interface Props {
  bandName: string
  songs: readonly Song[]
  onSaveSongs: (songs: readonly Song[]) => void
  onClose: () => void
}

const STORAGE_URL_KEY = 'bandait.releven.apiBaseUrl'
const STORAGE_SLUG_KEY = 'bandait.releven.bandSlug'
// La sesion vive en sessionStorage: se borra al cerrar la pestana. El access dura 15 minutos y el
// refresh rota en cada renovacion. La clave vieja del JWT pegado a mano se borra al abrir.
const SESSION_KEY = 'bandait.releven.session'
const LEGACY_TOKEN_KEY = 'bandait.releven.authToken'

function readStorage(store: Storage, key: string, fallback: string): string {
  try {
    return store.getItem(key) || fallback
  } catch {
    return fallback
  }
}

function loadSession(): RelevenSession | null {
  try {
    sessionStorage.removeItem(LEGACY_TOKEN_KEY)
    return parseRelevenSession(sessionStorage.getItem(SESSION_KEY))
  } catch {
    return null
  }
}

function storeSession(session: RelevenSession | null): void {
  try {
    if (session) sessionStorage.setItem(SESSION_KEY, JSON.stringify(session))
    else sessionStorage.removeItem(SESSION_KEY)
  } catch {
    // Modo privado o cuota llena: la sesion sigue en memoria mientras el modal este abierto.
  }
}

/** Valor de un campo del diff de Releven en una linea (ChordPro y letras se cortan). */
function shortValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '(vacío)'
  const text = String(value).replace(/\s+/g, ' ').trim()
  return text.length > 48 ? `${text.slice(0, 47)}…` : text
}

export const RelevenSyncModal: React.FC<Props> = ({ bandName, songs, onSaveSongs, onClose }) => {
  const [apiBaseUrl, setApiBaseUrl] = useState(() => readStorage(localStorage, STORAGE_URL_KEY, 'https://api.releven.cc'))
  const [bandSlug, setBandSlug] = useState(() => readStorage(localStorage, STORAGE_SLUG_KEY, 'sic'))
  const [session, setSession] = useState<RelevenSession | null>(loadSession)
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [importPreview, setImportPreview] = useState<RelevenImportDiff | null>(null)
  const [pushPreview, setPushPreview] = useState<RelevenPushResponse | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const persistConfig = () => {
    try {
      localStorage.setItem(STORAGE_URL_KEY, apiBaseUrl.trim())
      localStorage.setItem(STORAGE_SLUG_KEY, bandSlug.trim())
    } catch {
      // Ignore storage quota / private mode errors
    }
  }

  const updateSession = (next: RelevenSession | null) => {
    setSession(next)
    storeSession(next)
  }

  /** Config de una operacion: si el access vence a mitad de camino, la sesion renovada se guarda. */
  const syncConfig = (): RelevenSyncConfig => ({ apiBaseUrl, bandSlug, session, onSession: updateSession })

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    persistConfig()
    setBusy(true)
    setError(null)
    setStatusMsg(null)
    try {
      const opened = await loginToReleven(apiBaseUrl, identifier, password)
      updateSession(opened)
      setPassword('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo entrar a Releven.')
    } finally {
      setBusy(false)
    }
  }

  const handleLogout = async () => {
    const closing = session
    updateSession(null)
    setImportPreview(null)
    setPushPreview(null)
    if (closing) await logoutFromReleven(apiBaseUrl, closing)
  }

  const handlePullPreview = async () => {
    persistConfig()
    setBusy(true)
    setError(null)
    setStatusMsg(null)
    setPushPreview(null)
    try {
      const data = await fetchRelevenCatalog(syncConfig())
      const diff = diffRelevenImport(songs, data.songs ?? [])
      setImportPreview(diff)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo consultar Releven.')
    } finally {
      setBusy(false)
    }
  }

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(null)
    setStatusMsg(null)
    setPushPreview(null)
    try {
      const text = await file.text()
      const parsed = JSON.parse(text) as RelevenSyncPayload
      if (!Array.isArray(parsed.songs)) {
        throw new Error('El archivo JSON no contiene un arreglo "songs".')
      }
      const diff = diffRelevenImport(songs, parsed.songs)
      setImportPreview(diff)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo leer el archivo JSON maestro.')
    }
  }

  const handleApplyImport = () => {
    if (!importPreview) return
    const toSave = importPreview.items.filter((it) => it.changeType !== 'unchanged').map((it) => it.mergedSong)
    onSaveSongs(toSave)
    setStatusMsg(`Importadas ${toSave.length} canciones en la librería de Bandait (${importPreview.added} nuevas, ${importPreview.updated} actualizadas).`)
    setImportPreview(null)
  }

  const handlePushDryRun = async () => {
    persistConfig()
    setBusy(true)
    setError(null)
    setStatusMsg(null)
    setImportPreview(null)
    try {
      const preview = await pushBandaitCatalogToReleven(syncConfig(), songs, {
        dryRun: true,
        bandName,
      })
      setPushPreview(preview)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo previsualizar el envío a Releven.')
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmPush = async () => {
    persistConfig()
    setBusy(true)
    setError(null)
    try {
      const result = await pushBandaitCatalogToReleven(syncConfig(), songs, {
        dryRun: false,
        bandName,
      })
      setStatusMsg(
        `Sincronizado con Releven: ${result.summary.added} nuevas, ${result.summary.updated} actualizadas, ${result.summary.unchanged} sin cambios.`,
      )
      setPushPreview(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al enviar el catálogo a Releven.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <HubModal title="SINCRONIZAR CON RELEVEN" onClose={onClose} maxWidth="580px" testId="releven-sync-modal">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', fontSize: '13px', color: colors.text }}>
        <p style={{ margin: 0, color: colors.muted, lineHeight: 1.45 }}>
          Conecta el catálogo de <strong>{bandName}</strong> con <code>/api/core/tracks/bandait-sync/</code> (originales, maquetas sin grabar, covers,
          ChordPro y enlaces de Spotify) o importa un JSON maestro con Diff Preview.
        </p>
        <p data-testid="releven-sync-order" style={{ margin: 0, color: colors.muted, lineHeight: 1.45 }}>
          La primera vez, <strong>ENVIAR A RELEVEN</strong> antes de traer: enlaza cada canción de Releven con su canción de Bandait. Bandait
          manda en BPM, tono, secciones y stems; Releven, en origen, etapa, maqueta y Spotify. Una canción que ya está en Bandait conserva su
          id, sus stems y sus setlists.
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 130px', gap: '8px' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '11px', color: colors.muted, fontFamily: mono }}>
            API RELEVEN
            <input value={apiBaseUrl} onChange={(e) => setApiBaseUrl(e.target.value)} placeholder="https://api.releven.cc" style={inputStyle} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '11px', color: colors.muted, fontFamily: mono }}>
            BAND SLUG
            <input value={bandSlug} onChange={(e) => setBandSlug(e.target.value)} placeholder="sic" style={inputStyle} />
          </label>
        </div>

        {session ? (
          <div
            data-testid="releven-session"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontFamily: mono, fontSize: '12px' }}
          >
            <span>
              <span style={{ color: colors.muted }}>CONECTADO COMO </span>
              {session.user}
            </span>
            <button type="button" disabled={busy} onClick={handleLogout} style={ghostButton}>
              <LogOut size={14} /> SALIR
            </button>
          </div>
        ) : (
          <form data-testid="releven-login" onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '11px', color: colors.muted, fontFamily: mono }}>
                USUARIO O CORREO DE RELEVEN
                <input
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  autoComplete="username"
                  style={inputStyle}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '11px', color: colors.muted, fontFamily: mono }}>
                CONTRASEÑA
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  style={inputStyle}
                />
              </label>
            </div>
            <p style={{ margin: 0, color: colors.muted, fontSize: '12px', lineHeight: 1.45 }}>
              La sesión dura hasta cerrar esta pestaña y se renueva sola. Si entras a Releven con Google, crea primero una contraseña con
              "Olvidé mi contraseña" en ecosystem.releven.cc.
            </p>
            <div>
              <button type="submit" disabled={busy} style={primaryButton()}>
                <LogIn size={14} /> ENTRAR A RELEVEN
              </button>
            </div>
          </form>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          <button type="button" disabled={busy || !session} onClick={handlePullPreview} style={primaryButton()}>
            <ArrowDownToLine size={14} /> TRAER DE RELEVEN
          </button>
          <button type="button" disabled={busy || !session || songs.length === 0} onClick={handlePushDryRun} style={ghostButton}>
            <ArrowUpFromLine size={14} /> ENVIAR A RELEVEN ({songs.length})
          </button>
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} style={ghostButton}>
            <FileJson size={14} /> IMPORTAR JSON MAESTRO
          </button>
          <input ref={fileRef} type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={handleFileImport} />
        </div>

        {busy && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontFamily: mono, fontSize: '12px', color: colors.muted }}>
            <RefreshCw size={13} /> Consultando...
          </div>
        )}

        {error && (
          <div style={{ ...cardStyle, borderColor: colors.danger, color: colors.danger, padding: '10px', fontSize: '12px' }}>
            {error}
          </div>
        )}

        {statusMsg && (
          <div style={{ ...cardStyle, borderColor: colors.success, color: colors.success, padding: '10px', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Check size={14} /> {statusMsg}
          </div>
        )}

        {importPreview && (
          <div style={{ ...cardStyle, padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ fontFamily: mono, fontSize: '12px', fontWeight: 700 }}>
              DIFF PREVIEW (IMPORTAR A BANDAIT): +{importPreview.added} nuevas · ~{importPreview.updated} actualizadas · ={importPreview.unchanged} sin cambios
            </div>
            <div style={{ maxHeight: '180px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px', fontFamily: mono, fontSize: '11px' }}>
              {importPreview.items
                .filter((it) => it.changeType !== 'unchanged')
                .map((it) => (
                  <div key={it.songId} style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', color: it.changeType === 'added' ? colors.success : colors.warning }}>
                    <span>
                      [{it.changeType === 'added' ? '+' : '~'}] {it.title} ({it.origin}/{it.stage})
                    </span>
                    {it.changedFields.length > 0 && <span style={{ color: colors.muted }}>{it.changedFields.join(', ')}</span>}
                  </div>
                ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" onClick={() => setImportPreview(null)} style={ghostButton}>
                DESCARTAR
              </button>
              <button
                type="button"
                disabled={importPreview.added + importPreview.updated === 0}
                onClick={handleApplyImport}
                style={primaryButton()}
              >
                APLICAR EN BANDAIT ({importPreview.added + importPreview.updated})
              </button>
            </div>
          </div>
        )}

        {pushPreview && (
          <div style={{ ...cardStyle, padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ fontFamily: mono, fontSize: '12px', fontWeight: 700 }}>
              DIFF PREVIEW (ENVIAR A RELEVEN): +{pushPreview.summary.added} nuevas · ~{pushPreview.summary.updated} actualizadas · ={pushPreview.summary.unchanged} sin cambios
            </div>
            <div
              data-testid="releven-push-items"
              style={{ maxHeight: '220px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px', fontFamily: mono, fontSize: '11px' }}
            >
              {pushPreview.items
                .filter((it) => it.change_type !== 'unchanged')
                .map((it) => (
                  <div key={`${it.change_type}:${it.bandait_song_id}`} style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <span style={{ color: it.change_type === 'added' ? colors.success : colors.warning }}>
                      [{it.change_type === 'added' ? '+' : '~'}] {it.title} ({it.origin}/{it.stage})
                    </span>
                    {Object.entries(it.diff_fields ?? {}).map(([field, change]) => (
                      <span key={field} style={{ color: colors.muted, paddingLeft: '18px', overflowWrap: 'anywhere' }}>
                        {field}: {shortValue(change.before)} → {shortValue(change.after)}
                      </span>
                    ))}
                  </div>
                ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" onClick={() => setPushPreview(null)} style={ghostButton}>
                CANCELAR
              </button>
              <button
                type="button"
                disabled={busy || pushPreview.summary.added + pushPreview.summary.updated === 0}
                onClick={handleConfirmPush}
                style={primaryButton()}
              >
                CONFIRMAR ENVÍO ({pushPreview.summary.added + pushPreview.summary.updated})
              </button>
            </div>
          </div>
        )}
      </div>
    </HubModal>
  )
}
