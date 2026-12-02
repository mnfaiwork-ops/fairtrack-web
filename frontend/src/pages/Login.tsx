import { useState, type FormEvent } from 'react'
import { Download, Eye, EyeOff } from 'lucide-react'
import { leadLogin, setSession } from '../lib/db'
import { usePwaInstall } from '../lib/pwaInstall'
import PrismScene3D from '../components/PrismScene3D'
import fairtrackIcon from '../assets/fairtrack.svg'

// Web: satu halaman masuk untuk semua role (owner, admin, CS), jadi tidak lagi mengikuti Login FT Lead desktop
// (layar "Buat akun Lead" dan statistik order dibuang: akun dibuat dari server, angka baru terbaca setelah masuk).
// Desain disetujui Fai 26 Nov 2026 (art Prisma data), di-upgrade ke prisma 3D interaktif (2 Des 2026).

export default function Login({ onLogin }: { onLogin: () => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [remember, setRemember] = useState(false)
  const pwa = usePwaInstall()
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleLogin(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    setError(null)
    if (!username.trim() || !password) { setError('Isi username dan password.'); return }
    setSubmitting(true)
    try {
      const result = await leadLogin(username.trim(), password, remember)
      if (!result) { setError('Username atau password salah.'); return }
      await setSession(username.trim())
      onLogin()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk. Coba lagi.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="login-root">
      <section className="login-aside">
        <div className="login-brand">
          <img src={fairtrackIcon} alt="" width={40} height={40} />
          <span>FairTrack</span>
        </div>
        <div className="login-story">
          <h2>Pantau.{' '}<br />Deteksi.{' '}<br />Pertahankan.</h2>
          <PrismScene3D energized={submitting} />
          <PrismScene3D compact energized={submitting} />
        </div>
        <p className="login-copy login-copy--aside">© 2026 Sinergi Group</p>
      </section>

      <main className="login-main">
        <form onSubmit={handleLogin} noValidate className="login-form">
          <div>
            <h1>Masuk</h1>
            <p className="login-sub">Pakai akun dari Lead atau admin.</p>
          </div>

          {error && <div role="alert" className="login-error">{error}</div>}

          <div className="login-field">
            <label htmlFor="login-username">Username</label>
            <input id="login-username" autoComplete="username" autoCapitalize="none" spellCheck={false}
              value={username} onChange={e => setUsername(e.target.value)} />
          </div>

          <div className="login-field">
            <label htmlFor="login-password">Password</label>
            <div className="login-password">
              <input id="login-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password"
                value={password} onChange={e => setPassword(e.target.value)} />
              <button type="button" className="login-eye" onClick={() => setShowPassword(s => !s)}
                aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'} aria-pressed={showPassword}>
                {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
              </button>
            </div>
          </div>

          <label className="login-remember">
            <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />
            Ingat saya di perangkat ini (30 hari)
          </label>

          <button type="submit" className="login-submit" disabled={submitting}>
            {submitting ? 'Memeriksa...' : 'Masuk'}
          </button>

          <p className="login-help">Lupa password? Minta Lead atau admin mereset akunmu.</p>

          {pwa.canInstall && (
            <button type="button" className="login-install" onClick={() => { void pwa.install() }}>
              <Download size={18} aria-hidden="true" /> Pasang FairTrack di perangkat ini
            </button>
          )}
          {pwa.iosHint && (
            <p className="login-help">Pakai di iPhone seperti aplikasi: buka di Safari, ketuk Bagikan, lalu Tambah ke Layar Utama.</p>
          )}
          <p className="login-copy login-copy--form">© 2026 Sinergi Group</p>
        </form>
      </main>
    </div>
  )
}
