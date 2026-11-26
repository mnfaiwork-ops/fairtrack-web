import { useEffect, useState } from 'react'
import { confirm } from '@tauri-apps/plugin-dialog'
import { Copy, Loader2, Plus } from 'lucide-react'
import { api } from '../web/api'
import { getCurrentUser } from '../lib/db'
import Select from './Select'
import { cardStyle, ghostBtnStyle, inputStyle, labelStyle, primaryBtnStyle } from '../lib/styles'

interface Account {
  id: number
  username: string
  display_name: string | null
  role: 'owner' | 'admin' | 'cs'
  brand_scope: 'amura' | 'reglow' | null
  is_active: boolean
  must_change_password: boolean
  last_login_at: string | null
}

const ROLE_LABEL: Record<Account['role'], string> = { owner: 'Owner', admin: 'Admin', cs: 'CS' }

function temporaryPassword(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from(crypto.getRandomValues(new Uint32Array(12)), n => alphabet[n % alphabet.length]).join('')
}

function lastLogin(iso: string | null): string {
  if (!iso) return 'Belum pernah'
  return new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' })
}

export default function AccountSettings() {
  const me = getCurrentUser()
  const isOwner = me?.role === 'owner'
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [issued, setIssued] = useState<{ username: string, password: string } | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [role, setRole] = useState<'cs' | 'admin'>('cs')
  const [brand, setBrand] = useState<'amura' | 'reglow' | ''>('')
  const [creating, setCreating] = useState(false)

  async function load() {
    try {
      setAccounts((await api.get<{ users: Account[] }>('/users')).users)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  useEffect(() => { load() }, [])

  function canManage(a: Account): boolean {
    if (a.id === me?.id || a.role === 'owner') return false
    return isOwner || a.role === 'cs'
  }

  async function handleCreate() {
    setError(null)
    setIssued(null)
    setCreating(true)
    const password = temporaryPassword()
    try {
      await api.post('/users', { username, display_name: displayName.trim() || null, role, brand_scope: role === 'cs' ? brand || null : null, password })
      setIssued({ username: username.trim().toLowerCase(), password })
      setUsername('')
      setDisplayName('')
      setBrand('')
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCreating(false)
    }
  }

  async function act(a: Account, run: () => Promise<void>) {
    setError(null)
    setBusyId(a.id)
    try {
      await run()
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyId(null)
    }
  }

  async function handleReset(a: Account) {
    const ok = await confirm(`Password ${a.username} diganti dan semua sesinya keluar. Lanjutkan?`, { title: 'Reset Password', kind: 'warning' })
    if (!ok) return
    const password = temporaryPassword()
    await act(a, async () => {
      await api.post(`/users/${a.id}/reset-password`, { password })
      setIssued({ username: a.username, password })
    })
  }

  async function handleToggle(a: Account) {
    if (a.is_active) {
      const ok = await confirm(`${a.username} tidak bisa login lagi sampai diaktifkan kembali. Lanjutkan?`, { title: 'Nonaktifkan Akun', kind: 'warning' })
      if (!ok) return
    }
    await act(a, async () => { await api.post(`/users/${a.id}/${a.is_active ? 'deactivate' : 'activate'}`) })
  }

  const cell = { padding: '10px 8px', fontSize: 13, textAlign: 'left' as const, borderTop: '1px solid var(--color-border)' }
  const nameRequired = role === 'cs' && (displayName.trim() === '' || brand === '')

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...cardStyle, padding: 24 }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 6px' }}>Buat Akun</h2>
        <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '0 0 16px' }}>
          Untuk CS, nama harus sama persis dengan nama CS retention di data order. Daftar pelanggannya dicocokkan dengan nama ini. Akun CS hanya bisa membuka brand yang dipilih.
        </p>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div style={{ flex: '1 1 180px' }}>
            <label htmlFor="account-username" style={labelStyle}>Username</label>
            <input id="account-username" value={username} onChange={e => setUsername(e.target.value)} autoComplete="off" style={{ ...inputStyle, height: 40, fontSize: 13, marginBottom: 0 }} />
          </div>
          <div style={{ flex: '1 1 220px' }}>
            <label htmlFor="account-name" style={labelStyle}>Nama</label>
            <input id="account-name" value={displayName} onChange={e => setDisplayName(e.target.value)} autoComplete="off" style={{ ...inputStyle, height: 40, fontSize: 13, marginBottom: 0 }} />
          </div>
          {isOwner && (
            <div style={{ flex: '0 1 130px' }}>
              <span style={labelStyle}>Role</span>
              <Select value={role} onChange={v => setRole(v as 'cs' | 'admin')} style={{ height: 40, width: '100%' }}>
                <option value="cs">CS</option>
                <option value="admin">Admin</option>
              </Select>
            </div>
          )}
          {role === 'cs' && (
            <div style={{ flex: '0 1 140px' }}>
              <span style={labelStyle}>Brand</span>
              <Select value={brand} onChange={v => setBrand(v as 'amura' | 'reglow' | '')} style={{ height: 40, width: '100%' }}>
                <option value="">Pilih brand</option>
                <option value="amura">Amura</option>
                <option value="reglow">Reglow</option>
              </Select>
            </div>
          )}
          <button type="button" onClick={handleCreate} disabled={creating || username.trim() === '' || nameRequired} style={{ ...primaryBtnStyle, height: 40, opacity: creating || username.trim() === '' || nameRequired ? 0.5 : 1 }}>
            {creating ? <Loader2 size={16} className="spin" /> : <Plus size={16} />} Buat Akun
          </button>
        </div>
      </div>

      {error && <div role="alert" style={{ padding: '12px 14px', borderRadius: 10, fontSize: 13, background: 'var(--color-danger-subtle)', color: 'var(--color-danger)' }}>{error}</div>}

      {issued && (
        <div role="status" style={{ ...cardStyle, padding: 16, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 240px', fontSize: 13, color: 'var(--color-text-primary)' }}>
            Password sementara <strong>{issued.username}</strong>: <code style={{ fontSize: 14, fontWeight: 600 }}>{issued.password}</code>
            <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 4 }}>Hanya tampil sekali. Pemilik akun wajib menggantinya saat login pertama.</div>
          </div>
          <button type="button" onClick={() => navigator.clipboard.writeText(issued.password)} style={ghostBtnStyle}><Copy size={14} /> Salin</button>
        </div>
      )}

      <div style={{ ...cardStyle, padding: 16, overflowX: 'auto' }}>
        {!accounts ? (
          <div style={{ padding: 16, fontSize: 13, color: 'var(--color-text-muted)' }}>{error ? 'Daftar akun gagal dimuat.' : 'Memuat akun...'}</div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
            <thead>
              <tr style={{ color: 'var(--color-text-muted)' }}>
                {['Nama', 'Username', 'Role', 'Brand', 'Status', 'Login terakhir', ''].map(h => <th key={h} style={{ padding: '6px 8px', fontSize: 12, fontWeight: 600, textAlign: 'left' }}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {accounts.map(a => (
                <tr key={a.id} style={{ opacity: a.is_active ? 1 : 0.6 }}>
                  <td style={cell}>{a.display_name ?? '—'}</td>
                  <td style={cell}>{a.username}</td>
                  <td style={cell}>{ROLE_LABEL[a.role]}</td>
                  <td style={cell}>{a.brand_scope === 'amura' ? 'Amura' : a.brand_scope === 'reglow' ? 'Reglow' : a.role === 'cs' ? 'Belum diatur' : 'Semua'}</td>
                  <td style={cell}>{!a.is_active ? 'Nonaktif' : a.must_change_password ? 'Belum ganti password' : 'Aktif'}</td>
                  <td style={cell}>{lastLogin(a.last_login_at)}</td>
                  <td style={{ ...cell, whiteSpace: 'nowrap', textAlign: 'right' }}>
                    {canManage(a) && (
                      <span style={{ display: 'inline-flex', gap: 8 }}>
                        <button type="button" disabled={busyId === a.id} onClick={() => handleReset(a)} style={{ ...ghostBtnStyle, height: 32, fontSize: 12 }}>Reset password</button>
                        <button type="button" disabled={busyId === a.id} onClick={() => handleToggle(a)} style={{ ...ghostBtnStyle, height: 32, fontSize: 12 }}>{a.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
