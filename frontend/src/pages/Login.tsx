import { useState, type FormEvent } from 'react'
import { Download, Eye, EyeOff } from 'lucide-react'
import { leadLogin, setSession } from '../lib/db'
import { usePwaInstall } from '../lib/pwaInstall'
import fairtrackIcon from '../assets/fairtrack.svg'

// Web: satu halaman masuk untuk semua role (owner, admin, CS), jadi tidak lagi mengikuti Login FT Lead desktop
// (layar "Buat akun Lead" dan statistik order dibuang: akun dibuat dari server, angka baru terbaca setelah masuk).
// Desain disetujui Fai 26 Nov 2026 (Claude Design "FairTrack Web - Revamp Login", art Prisma data).

// Prisma data: order yang tersebar menyatu jadi satu aliran, masuk prisma FairTrack, lalu terpecah jadi
// kelompok pelanggan. Lima pita warna: hijau Amura, indigo FairTrack, oranye Reglow.
const BANDS = ['#86EFAC', '#A5B4FC', '#E0E7FF', '#818CF8', '#FDBA74']
const RAYS = Array.from({ length: 44 }, (_, i) => {
  const t = i / 43
  return {
    x1: 300 + 38 * t, y1: 140 + 66 * t, y2: 6 + 328 * t + Math.sin(i * 1.7) * 3,
    color: BANDS[Math.min(4, Math.floor(t * 5))], bold: i % 4 === 0,
  }
})
const DOTS = Array.from({ length: 18 }, (_, i) => {
  const x = 4 + i * 8.6
  return { x, y: 182 - x * 0.05 + Math.sin(i * 2.3) * (1 - x / 160) * 46, r: 1.6 + (i % 3) * 0.7, o: 0.3 + 0.7 * (x / 160) }
})
const HATCH = Array.from({ length: 14 }, (_, i) => 206 + i * 11)

function PrismArt({ compact }: { compact?: boolean }) {
  return (
    <svg
      className={compact ? 'login-art login-art--compact' : 'login-art login-art--wide'}
      viewBox={compact ? '100 40 500 240' : '0 0 600 340'}
      {...(compact
        ? { 'aria-hidden': true }
        : { role: 'img', 'aria-label': 'Order yang tersebar menyatu jadi satu aliran, masuk ke prisma FairTrack, lalu terpecah jadi kelompok pelanggan.' })}
    >
      {!compact && HATCH.map(x => <line key={x} x1={x} y1={262} x2={x + 10} y2={252} stroke="#4338CA" strokeWidth={1} />)}
      {!compact && <line x1={120} y1={248} x2={420} y2={248} stroke="#4338CA" strokeWidth={1} strokeDasharray="2 5" />}
      {!compact && <line x1={262} y1={40} x2={262} y2={262} stroke="#4338CA" strokeWidth={1} strokeDasharray="2 5" />}
      {DOTS.map((d, i) => <circle key={i} cx={d.x} cy={d.y} r={d.r} fill="#C7D2FE" fillOpacity={d.o} />)}
      <line x1={150} y1={174} x2={227} y2={166} stroke="#E0E7FF" strokeWidth={2.4} strokeLinecap="round" />
      {RAYS.map((r, i) => (
        <line key={i} x1={r.x1} y1={r.y1} x2={600} y2={r.y2} stroke={r.color}
          strokeWidth={r.bold ? 1.6 : 0.9} strokeOpacity={r.bold ? 0.95 : 0.5} />
      ))}
      <polygon points="262,92 292,76 356,210 326,226" fill="#2A2670" stroke="#E0E7FF" strokeWidth={1.6} strokeLinejoin="round" />
      <polygon points="262,92 326,226 198,226" fill="#1E1B4B" stroke="#E0E7FF" strokeWidth={1.6} strokeLinejoin="round" />
      <line x1={198} y1={226} x2={228} y2={210} stroke="#818CF8" strokeWidth={1} strokeDasharray="3 3" />
      <line x1={228} y1={210} x2={356} y2={210} stroke="#818CF8" strokeWidth={1} strokeDasharray="3 3" />
      {[[300, 140], [319, 173], [338, 206]].map(([x, y]) => (
        <line key={x} x1={227} y1={166} x2={x} y2={y} stroke="#C7D2FE" strokeWidth={1} strokeOpacity={0.7} />
      ))}
      <circle cx={227} cy={166} r={3} fill="#FFFFFF" />
    </svg>
  )
}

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
          <PrismArt />
          <PrismArt compact />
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
