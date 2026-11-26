import { useEffect, useState } from 'react'
import { HashRouter, Route, Routes } from 'react-router-dom'
import { getCurrentUser, isLoggedIn } from './lib/db'
import { loadActiveBrand, setActiveBrand } from './lib/brandStore'
import Login from './pages/Login'
import ChangePassword from './pages/ChangePassword'
import SelectWorkspace from './pages/SelectWorkspace'
import AppShell from './components/AppShell'
import CsShell from './cs/CsShell'
import fairtrackIcon from './assets/fairtrack.svg'

type AppState = 'loading' | 'login' | 'password' | 'workspace' | 'app'

export default function App() {
  const [state, setState] = useState<AppState>('loading')
  const [error, setError] = useState<string | null>(null)

  async function afterLogin() {
    // Web: password sementara harus diganti dulu; endpoint lain (termasuk preferensi brand) ditolak server.
    if (getCurrentUser()?.must_change_password) { setState('password'); return }
    // Web: akun CS terkunci ke satu brand (users.brand_scope), jadi tidak lewat layar Pilih Workspace.
    const user = getCurrentUser()
    if (user?.role === 'cs' && user.brand_scope) {
      if ((await loadActiveBrand()) !== user.brand_scope) await setActiveBrand(user.brand_scope)
      setState('app')
      return
    }
    setState((await loadActiveBrand()) ? 'app' : 'workspace')
  }

  // FairTrack Web: skema, backfill, dan seed yang di desktop jalan saat app dibuka sudah
  // dikerjakan server (migrasi + ETL), jadi startup cukup cek sesi login.
  useEffect(() => {
    isLoggedIn()
      .then(async loggedIn => {
        if (loggedIn) await afterLogin()
        else setState('login')
      })
      .catch(err => {
        console.error(err)
        setError(String(err))
      })
  }, [])

  if (error) return (
    <div style={{ display: 'flex', height: '100vh', alignItems: 'center', justifyContent: 'center', padding: 32, background: 'var(--color-bg)' }}>
      <div style={{ textAlign: 'center' }}>
        <p style={{ color: 'var(--color-danger)', fontWeight: 600, marginBottom: 12 }}>Gagal memuat: {error}</p>
        <button onClick={() => window.location.reload()} style={{
          padding: '10px 20px', borderRadius: 10, border: 'none', background: 'var(--color-primary)',
          color: '#fff', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
        }}>Coba lagi</button>
      </div>
    </div>
  )

  if (state === 'loading') return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, height: '100vh', alignItems: 'center', justifyContent: 'center', background: 'var(--color-bg)' }}>
      <img src={fairtrackIcon} alt="" width={44} height={44} className="splash-logo" />
      <div style={{ color: 'var(--color-text-secondary)', fontSize: 13 }}>Memuat FairTrack...</div>
    </div>
  )

  if (state === 'login') return <Login onLogin={afterLogin} />

  if (state === 'password') return <ChangePassword onChanged={afterLogin} onLogout={() => setState('login')} />

  if (state === 'workspace') return <SelectWorkspace onSelected={() => setState('app')} />

  // Akun CS tidak punya akses gateway SQL Lead, jadi tidak boleh masuk shell Lead.
  const Shell = getCurrentUser()?.role === 'cs' ? CsShell : AppShell

  return (
    <HashRouter>
      <Routes>
        <Route path="/*" element={<Shell onLogout={() => setState('login')} onSwitchWorkspace={() => setState('workspace')} />} />
      </Routes>
    </HashRouter>
  )
}
