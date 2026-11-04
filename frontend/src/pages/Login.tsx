import { useEffect, useState } from 'react'
import { Eye, EyeOff, Lock, User } from 'lucide-react'
import { countLeadUsers, createLeadUser, leadLogin, setSession } from '../lib/db'
import { api } from '../web/api'
import { sha256 } from '../lib/crypto'
import { labelStyle, primaryBtnStyle } from '../lib/styles'
import { FairTrackLogo } from '../components/FairTrackLogo'

export default function Login({ onLogin }: { onLogin: () => void }) {
  const [hasUsers, setHasUsers] = useState<boolean | null>(null)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [stats, setStats] = useState<{ orders: number | null, customers: number | null, csCount: number | null }>({ orders: null, customers: null, csCount: null })

  useEffect(() => {
    (async () => {
      setHasUsers((await countLeadUsers()) > 0)
      // Web: angka ini hanya untuk akun yang sudah login (halaman login terbuka di internet), jadi
      // sebelum login tampil "—". CS aktif tetap dihitung dari order retention 12 bulan terakhir.
      try {
        const r = await api.get<{ orders: number, customers: number, cs_count: number }>('/lead/login-stats')
        setStats({ orders: r.orders, customers: r.customers, csCount: r.cs_count })
      } catch {
        /* belum login */
      }
    })()
  }, [])

  async function handleLogin() {
    setError(null)
    if (!username || !password) { setError('Isi username dan password'); return }
    setSubmitting(true)
    try {
      const result = await leadLogin(username.trim(), password)
      if (!result) { setError('Username atau password salah'); return }
      await setSession(username.trim())
      onLogin()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal masuk')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleCreateAccount() {
    setError(null)
    if (!username.trim() || password.length < 6) { setError('Username wajib, password minimal 6 karakter'); return }
    setSubmitting(true)
    try {
      const hash = await sha256(password)
      await createLeadUser(username.trim(), hash, displayName.trim() || username.trim())
      await setSession(username.trim())
      onLogin()
    } finally {
      setSubmitting(false)
    }
  }

  if (hasUsers === null) return null

  return (
    <div style={{ display: 'flex', height: '100%', width: '100%' }}>
      <div style={{
        width: '46%', position: 'relative', background: 'linear-gradient(135deg,#1E1B4B 0%,#312E81 100%)',
        display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', padding: 64, overflow: 'hidden',
      }}>
        <div style={{
          position: 'absolute', inset: 0, opacity: 0.05,
          backgroundImage: 'repeating-linear-gradient(135deg,#fff 0,#fff 1px,transparent 1px,transparent 22px)',
        }} />
        <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', maxWidth: 380 }}>
          <div style={{ marginBottom: 22 }}>
            <FairTrackLogo size={64} showText={true} appLabel={null} textColor="#fff" accentColor="#C7D2FE" />
          </div>
          <p style={{ fontSize: 16, color: '#C7D2FE', margin: '0 0 48px' }}>Pantau. Deteksi. Pertahankan.</p>
          <div style={{ display: 'flex', gap: 14, width: '100%' }}>
            {[
              { label: 'Total Order', value: stats.orders },
              { label: 'Pelanggan', value: stats.customers },
              { label: 'CS Aktif', value: stats.csCount },
            ].map(s => (
              <div key={s.label} style={{
                flex: 1, background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)',
                borderRadius: 14, padding: '16px 14px',
              }}>
                <div style={{ fontSize: 12, color: '#A5B4FC', marginBottom: 8 }}>{s.label}</div>
                <div style={{ fontSize: 26, fontWeight: 700, color: '#fff' }}>{s.value ?? '—'}</div>
              </div>
            ))}
          </div>
        </div>
        <div style={{ position: 'absolute', bottom: 28, left: 64, fontSize: 12, color: 'rgba(255,255,255,0.45)' }}>
          © 2026 Sinergi Group
        </div>
      </div>

      <div style={{ flex: 1, background: 'var(--color-surface)', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '48px 56px' }}>
        <div style={{ maxWidth: 380, width: '100%', margin: '0 auto' }}>
          <h1 style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 8px', letterSpacing: '-0.01em' }}>
            {hasUsers ? 'Selamat datang kembali' : 'Buat akun Lead'}
          </h1>
          <p style={{ fontSize: 14, color: 'var(--color-text-secondary)', margin: '0 0 28px' }}>
            {hasUsers ? 'Masuk ke akun FairTrack kamu.' : 'Belum ada akun Lead, buat satu untuk mulai.'}
          </p>

          {error && (
            <div style={{
              padding: '10px 13px', background: 'var(--color-danger-subtle)', borderRadius: 10,
              marginBottom: 16, fontSize: 12, color: 'var(--color-danger)', fontWeight: 500,
            }}>{error}</div>
          )}

          {!hasUsers && (
            <>
              <label style={labelStyle}>Nama Tampilan</label>
              <div style={{
                display: 'flex', alignItems: 'center', gap: 8, height: 44, padding: '0 12px',
                border: '1px solid var(--color-border)', borderRadius: 10, background: 'var(--color-surface)', marginBottom: 16,
              }}>
                <User size={16} color="var(--color-text-muted)" />
                <input
                  value={displayName} onChange={e => setDisplayName(e.target.value)}
                  style={{ border: 'none', outline: 'none', background: 'transparent', flex: 1, fontSize: 14, color: 'var(--color-text-primary)', fontFamily: 'inherit' }}
                />
              </div>
            </>
          )}

          <label style={labelStyle}>Username</label>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8, height: 44, padding: '0 12px',
            border: '1px solid var(--color-border)', borderRadius: 10, background: 'var(--color-surface)', marginBottom: 16,
          }}>
            <User size={16} color="var(--color-text-muted)" />
            <input
              value={username} onChange={e => setUsername(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && (hasUsers ? handleLogin() : handleCreateAccount())}
              style={{ border: 'none', outline: 'none', background: 'transparent', flex: 1, fontSize: 14, color: 'var(--color-text-primary)', fontFamily: 'inherit' }}
            />
          </div>

          <label style={labelStyle}>Password</label>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8, height: 44, padding: '0 12px',
            border: '1px solid var(--color-border)', borderRadius: 10, background: 'var(--color-surface)', marginBottom: 24,
          }}>
            <Lock size={16} color="var(--color-text-muted)" />
            <input
              type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && (hasUsers ? handleLogin() : handleCreateAccount())}
              style={{ border: 'none', outline: 'none', background: 'transparent', flex: 1, fontSize: 14, color: 'var(--color-text-primary)', fontFamily: 'inherit', letterSpacing: 2 }}
            />
            <span onClick={() => setShowPassword(s => !s)} style={{ color: 'var(--color-text-muted)', display: 'flex', cursor: 'pointer' }}>
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </span>
          </div>

          <button onClick={hasUsers ? handleLogin : handleCreateAccount} disabled={submitting} style={{ ...primaryBtnStyle, width: '100%', height: 44 }}>
            {submitting ? 'Memeriksa...' : hasUsers ? 'Masuk' : 'Buat Akun & Masuk'}
          </button>

          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 32, fontSize: 12, color: 'var(--color-text-muted)' }}>
            <span className="font-mono">v1.0.0</span>
            <span>© 2026 Sinergi Group</span>
          </div>
        </div>
      </div>
    </div>
  )
}
