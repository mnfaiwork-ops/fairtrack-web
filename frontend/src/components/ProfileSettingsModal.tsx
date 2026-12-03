import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Camera, Check, KeyRound, Loader2, Trash2, X } from 'lucide-react'
import {
  changePassword,
  deleteUserAvatar,
  getCurrentUser,
  subscribeCurrentUser,
  uploadUserAvatar,
} from '../lib/db'
import { inputStyle, labelStyle, primaryBtnStyle } from '../lib/styles'

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  admin: 'Admin / Lead',
  cs: 'Customer Service',
}

export default function ProfileSettingsModal({ onClose }: { onClose: () => void }) {
  const user = useSyncExternalStore(subscribeCurrentUser, getCurrentUser)
  const fileRef = useRef<HTMLInputElement | null>(null)

  const [avatarBusy, setAvatarBusy] = useState(false)
  const [avatarMsg, setAvatarMsg] = useState<{ ok: boolean, text: string } | null>(null)

  const [currentPw, setCurrentPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [pwBusy, setPwBusy] = useState(false)
  const [pwMsg, setPwMsg] = useState<{ ok: boolean, text: string } | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!user) return null
  const displayName = user.display_name || user.username
  const initials = displayName.split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase() || 'U'

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setAvatarMsg(null)
    setAvatarBusy(true)
    try {
      await uploadUserAvatar(file)
      setAvatarMsg({ ok: true, text: 'Foto profil berhasil diperbarui.' })
    } catch (err) {
      setAvatarMsg({ ok: false, text: err instanceof Error ? err.message : 'Gagal mengunggah foto.' })
    } finally {
      setAvatarBusy(false)
    }
  }

  async function handleRemoveAvatar() {
    setAvatarMsg(null)
    setAvatarBusy(true)
    try {
      await deleteUserAvatar()
      setAvatarMsg({ ok: true, text: 'Foto profil dihapus.' })
    } catch (err) {
      setAvatarMsg({ ok: false, text: err instanceof Error ? err.message : 'Gagal menghapus foto.' })
    } finally {
      setAvatarBusy(false)
    }
  }

  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault()
    setPwMsg(null)
    if (newPw.length < 8) {
      setPwMsg({ ok: false, text: 'Password baru minimal 8 karakter.' })
      return
    }
    if (newPw !== confirmPw) {
      setPwMsg({ ok: false, text: 'Konfirmasi password baru tidak sama.' })
      return
    }
    setPwBusy(true)
    try {
      await changePassword(currentPw, newPw)
      setCurrentPw('')
      setNewPw('')
      setConfirmPw('')
      setPwMsg({ ok: true, text: 'Password berhasil diubah. Sesi di perangkat lain otomatis keluar.' })
    } catch (err) {
      setPwMsg({ ok: false, text: err instanceof Error ? err.message : 'Gagal mengubah password.' })
    } finally {
      setPwBusy(false)
    }
  }

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 1100,
        background: 'rgba(15, 23, 42, 0.45)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
      }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Pengaturan Profil"
        onClick={e => e.stopPropagation()}
        style={{
          width: 'min(480px, 100%)', maxHeight: '90vh', overflowY: 'auto',
          background: 'var(--color-surface)', borderRadius: 16,
          border: '1px solid var(--color-border)', boxShadow: '0 20px 48px rgba(0,0,0,0.22)',
          padding: 22, display: 'flex', flexDirection: 'column', gap: 20,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)' }}>
              Pengaturan Profil
            </h2>
            <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>
              @{user.username} · {ROLE_LABELS[user.role] ?? user.role}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            style={{
              width: 32, height: 32, borderRadius: 8, border: '1px solid var(--color-border)',
              background: 'transparent', color: 'var(--color-text-secondary)',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Bagian Foto Profil */}
        <div style={{
          padding: 16, borderRadius: 12, background: 'var(--color-surface-alt)',
          border: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column', gap: 12,
        }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>Foto Profil</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <div style={{
              width: 72, height: 72, borderRadius: '50%', overflow: 'hidden', flexShrink: 0,
              background: 'var(--color-primary-subtle)', color: 'var(--color-primary)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 24, fontWeight: 700, border: '2px solid var(--color-border)',
            }}>
              {user.avatar_path ? (
                <img src={user.avatar_path} alt={displayName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : initials}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                Format JPG, PNG, atau WebP (maks. 5 MB). Otomatis dipotong persegi &amp; dikompresi.
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  style={{ display: 'none' }}
                />
                <button
                  type="button"
                  disabled={avatarBusy}
                  onClick={() => fileRef.current?.click()}
                  style={{
                    ...primaryBtnStyle, height: 34, padding: '0 12px', fontSize: 12,
                    display: 'inline-flex', alignItems: 'center', gap: 6,
                    opacity: avatarBusy ? 0.6 : 1,
                  }}
                >
                  {avatarBusy ? <Loader2 size={14} className="spin" /> : <Camera size={14} />}
                  {user.avatar_path ? 'Ganti Foto' : 'Unggah Foto'}
                </button>
                {user.avatar_path && (
                  <button
                    type="button"
                    disabled={avatarBusy}
                    onClick={() => void handleRemoveAvatar()}
                    style={{
                      height: 34, padding: '0 12px', fontSize: 12, fontWeight: 600,
                      borderRadius: 8, border: '1px solid var(--color-border)',
                      background: 'var(--color-surface)', color: 'var(--color-danger, #dc2626)',
                      display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontFamily: 'inherit',
                    }}
                  >
                    <Trash2 size={14} /> Hapus
                  </button>
                )}
              </div>
            </div>
          </div>
          {avatarMsg && (
            <div style={{ fontSize: 12, fontWeight: 500, color: avatarMsg.ok ? 'var(--color-success-text, #15803d)' : 'var(--color-danger, #dc2626)' }}>
              {avatarMsg.text}
            </div>
          )}
        </div>

        {/* Bagian Ubah Password */}
        <form onSubmit={handlePasswordSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>
            <KeyRound size={15} /> Ubah Password
          </div>
          <div>
            <label style={labelStyle}>Password Lama</label>
            <input
              type="password"
              value={currentPw}
              onChange={e => setCurrentPw(e.target.value)}
              required
              autoComplete="current-password"
              style={inputStyle}
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label style={labelStyle}>Password Baru (min. 8)</label>
              <input
                type="password"
                value={newPw}
                onChange={e => setNewPw(e.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Ulangi Password Baru</label>
              <input
                type="password"
                value={confirmPw}
                onChange={e => setConfirmPw(e.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
                style={inputStyle}
              />
            </div>
          </div>
          {pwMsg && (
            <div style={{ fontSize: 12, fontWeight: 500, color: pwMsg.ok ? 'var(--color-success-text, #15803d)' : 'var(--color-danger, #dc2626)' }}>
              {pwMsg.text}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button
              type="submit"
              disabled={pwBusy || !currentPw || !newPw || !confirmPw}
              style={{
                ...primaryBtnStyle, height: 36, padding: '0 16px', fontSize: 13,
                display: 'inline-flex', alignItems: 'center', gap: 6,
                opacity: pwBusy || !currentPw || !newPw || !confirmPw ? 0.55 : 1,
              }}
            >
              {pwBusy ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
              Simpan Password
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
