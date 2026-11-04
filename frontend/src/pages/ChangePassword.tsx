import { useState } from 'react'
import { Eye, EyeOff, Lock } from 'lucide-react'
import { changePassword, clearSession, getCurrentUser } from '../lib/db'
import { labelStyle, primaryBtnStyle } from '../lib/styles'
import { FairTrackLogo } from '../components/FairTrackLogo'

// FairTrack Web: layar baru (Lead desktop tidak punya). Akun yang dibuat atau di-reset admin
// memakai password sementara dan baru bisa memakai app setelah menggantinya di sini.
export default function ChangePassword({ onChanged, onLogout }: { onChanged: () => void, onLogout: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const user = getCurrentUser()

  async function handleSubmit() {
    setError(null)
    if (!current || !next) { setError('Isi password sementara dan password baru'); return }
    if (next.length < 8) { setError('Password baru minimal 8 karakter'); return }
    if (next !== confirm) { setError('Ulangi password baru belum sama'); return }
    setSubmitting(true)
    try {
      await changePassword(current, next)
      onChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal mengganti password')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleLogout() {
    await clearSession().catch(() => {})
    onLogout()
  }

  const fields: { label: string, value: string, set: (v: string) => void, autoComplete: string }[] = [
    { label: 'Password Sementara', value: current, set: setCurrent, autoComplete: 'current-password' },
    { label: 'Password Baru', value: next, set: setNext, autoComplete: 'new-password' },
    { label: 'Ulangi Password Baru', value: confirm, set: setConfirm, autoComplete: 'new-password' },
  ]

  return (
    <div style={{ display: 'flex', height: '100%', width: '100%', alignItems: 'center', justifyContent: 'center', background: 'var(--color-surface)', padding: '48px 24px' }}>
      <div style={{ maxWidth: 380, width: '100%' }}>
        <div style={{ marginBottom: 28 }}>
          <FairTrackLogo size={40} showText={true} appLabel={getCurrentUser()?.role === 'cs' ? 'CS' : 'Lead'} />
        </div>
        <h1 style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 8px', letterSpacing: '-0.01em' }}>
          Ganti password
        </h1>
        <p style={{ fontSize: 14, color: 'var(--color-text-secondary)', margin: '0 0 28px' }}>
          {user ? `Akun ${user.display_name || user.username} masih memakai password sementara. ` : ''}
          Ganti dulu sebelum lanjut. Perangkat lain yang login dengan akun ini akan keluar.
        </p>

        {error && (
          <div style={{
            padding: '10px 13px', background: 'var(--color-danger-subtle)', borderRadius: 10,
            marginBottom: 16, fontSize: 12, color: 'var(--color-danger)', fontWeight: 500,
          }}>{error}</div>
        )}

        {fields.map((f, i) => (
          <div key={f.label}>
            <label style={labelStyle}>{f.label}</label>
            <div style={{
              display: 'flex', alignItems: 'center', gap: 8, height: 44, padding: '0 12px',
              border: '1px solid var(--color-border)', borderRadius: 10, background: 'var(--color-surface)',
              marginBottom: i === fields.length - 1 ? 24 : 16,
            }}>
              <Lock size={16} color="var(--color-text-muted)" />
              <input
                type={showPassword ? 'text' : 'password'} value={f.value} autoComplete={f.autoComplete}
                onChange={e => f.set(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleSubmit()}
                style={{ border: 'none', outline: 'none', background: 'transparent', flex: 1, fontSize: 14, color: 'var(--color-text-primary)', fontFamily: 'inherit', letterSpacing: 2 }}
              />
              {i === 0 && (
                <span onClick={() => setShowPassword(s => !s)} style={{ color: 'var(--color-text-muted)', display: 'flex', cursor: 'pointer' }}>
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </span>
              )}
            </div>
          </div>
        ))}

        <button onClick={handleSubmit} disabled={submitting} style={{ ...primaryBtnStyle, width: '100%', height: 44 }}>
          {submitting ? 'Menyimpan...' : 'Simpan & Lanjut'}
        </button>

        <button onClick={handleLogout} style={{
          marginTop: 16, width: '100%', background: 'none', border: 'none', cursor: 'pointer',
          fontSize: 13, color: 'var(--color-text-secondary)', fontFamily: 'inherit',
        }}>Keluar</button>
      </div>
    </div>
  )
}
