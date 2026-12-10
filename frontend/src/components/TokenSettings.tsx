import { useEffect, useState } from 'react'
import { confirm } from '@tauri-apps/plugin-dialog'
import { Copy, KeyRound, Loader2, Plus } from 'lucide-react'
import { api } from '../web/api'
import Select from './Select'
import { cardStyle, ghostBtnStyle, infoBoxStyle, inputStyle, labelStyle, primaryBtnStyle } from '../lib/styles'

interface EligibleUser {
  id: number
  username: string
  display_name: string | null
  role: 'owner' | 'admin'
}

interface ApiTokenRow {
  id: number
  user_id: number
  username: string | null
  display_name: string | null
  role: 'owner' | 'admin' | null
  name: string
  scopes: string[]
  brand_scope: 'amura' | 'reglow' | null
  rate_limit: number
  allowed_ips: string[] | null
  status: 'active' | 'revoked' | 'expired'
  last_used_at: string | null
  expires_at: string | null
}

interface McpTokenRow {
  id: number
  user_id: number
  username: string | null
  display_name: string | null
  role: 'owner' | 'admin' | null
  name: string
  abilities: string[]
  status: 'active' | 'revoked' | 'expired'
  last_used_at: string | null
  expires_at: string | null
}

const API_SCOPE_OPTIONS = [
  { value: 'api:read', label: 'api:read (Semua endpoint baca)' },
  { value: 'kpi:read', label: 'kpi:read (KPI & Runrate)' },
  { value: 'cs:read', label: 'cs:read (Monitor CS)' },
  { value: 'orders:read', label: 'orders:read (Orders, Unassigned, Return Alert)' },
  { value: 'customers:read', label: 'customers:read (Customers & RFM/CLTV)' },
  { value: 'stock:read', label: 'stock:read (Stok Gudang)' },
  { value: 'sync:read', label: 'sync:read (Sync & Broadcast)' },
]

function fmtWib(iso: string | null, empty = 'Belum pernah'): string {
  if (!iso) return empty
  return new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' })
}

export default function TokenSettings() {
  const [users, setUsers] = useState<EligibleUser[]>([])
  const [apiTokens, setApiTokens] = useState<ApiTokenRow[]>([])
  const [mcpTokens, setMcpTokens] = useState<McpTokenRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [issued, setIssued] = useState<{ kind: 'REST API' | 'MCP', name: string, plain: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  // Form REST API token
  const [apiUserId, setApiUserId] = useState<string>('')
  const [apiName, setApiName] = useState('')
  const [apiBrand, setApiBrand] = useState<'' | 'amura' | 'reglow'>('')
  const [apiScopes, setApiScopes] = useState<string[]>(['api:read'])
  const [apiRate, setApiRate] = useState('120')
  const [apiDays, setApiDays] = useState('90')
  const [apiIps, setApiIps] = useState('')
  const [creatingApi, setCreatingApi] = useState(false)

  // Form MCP token
  const [mcpUserId, setMcpUserId] = useState<string>('')
  const [mcpName, setMcpName] = useState('')
  const [mcpDays, setMcpDays] = useState('90')
  const [mcpWrite, setMcpWrite] = useState(false)
  const [mcpTodo, setMcpTodo] = useState(false)
  const [creatingMcp, setCreatingMcp] = useState(false)

  async function load() {
    setError(null)
    try {
      const res = await api.get<{ users: EligibleUser[], api_tokens: ApiTokenRow[], mcp_tokens: McpTokenRow[] }>('/owner/tokens')
      setUsers(res.users)
      setApiTokens(res.api_tokens)
      setMcpTokens(res.mcp_tokens)
      if (res.users.length > 0) {
        const firstId = String(res.users[0].id)
        setApiUserId(prev => prev || firstId)
        setMcpUserId(prev => prev || firstId)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  function toggleScope(scope: string) {
    if (scope === 'api:read') {
      setApiScopes(['api:read'])
      return
    }
    setApiScopes(prev => {
      const withoutAll = prev.filter(s => s !== 'api:read')
      const next = withoutAll.includes(scope)
        ? withoutAll.filter(s => s !== scope)
        : [...withoutAll, scope]
      return next.length === 0 ? ['api:read'] : next
    })
  }

  async function handleCreateApi() {
    setError(null)
    setIssued(null)
    setCopied(false)
    setCreatingApi(true)
    try {
      const ips = apiIps.split(',').map(s => s.trim()).filter(Boolean)
      const res = await api.post<{ token: ApiTokenRow, plain_token: string }>('/owner/tokens/api', {
        user_id: Number(apiUserId),
        name: apiName.trim(),
        scopes: apiScopes,
        brand_scope: apiBrand || null,
        rate_limit: Number(apiRate) || 120,
        days: Number(apiDays) >= 0 ? Number(apiDays) : 90,
        allowed_ips: ips.length > 0 ? ips : null,
      })
      setIssued({ kind: 'REST API', name: res.token.name, plain: res.plain_token })
      setApiName('')
      setApiIps('')
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCreatingApi(false)
    }
  }

  const mcpOwnerSelected = users.find(u => String(u.id) === mcpUserId)?.role === 'owner'

  async function handleCreateMcp() {
    setError(null)
    setIssued(null)
    setCopied(false)
    setCreatingMcp(true)
    try {
      const res = await api.post<{ token: McpTokenRow, plain_token: string }>('/owner/tokens/mcp', {
        user_id: Number(mcpUserId),
        name: mcpName.trim(),
        abilities: [
          'mcp:read',
          ...(mcpWrite && mcpOwnerSelected ? ['mcp:write'] : []),
          ...(mcpTodo && !(mcpWrite && mcpOwnerSelected) ? ['mcp:todo'] : []),
        ],
        days: Number(mcpDays) >= 0 ? Number(mcpDays) : 90,
      })
      setIssued({ kind: 'MCP', name: res.token.name, plain: res.plain_token })
      setMcpName('')
      setMcpWrite(false)
      setMcpTodo(false)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCreatingMcp(false)
    }
  }

  async function handleRevoke(kind: 'api' | 'mcp', id: number, name: string) {
    const ok = await confirm(`Token "${name}" akan langsung dicabut dan tidak bisa dipakai lagi. Lanjutkan?`, {
      title: 'Cabut Token',
      kind: 'warning',
    })
    if (!ok) return
    setError(null)
    setBusyKey(`${kind}:${id}`)
    try {
      await api.post(`/owner/tokens/${kind}/${id}/revoke`)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyKey(null)
    }
  }

  async function copyPlain(text: string) {
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const cell = { padding: '10px 8px', fontSize: 13, textAlign: 'left' as const, borderTop: '1px solid var(--color-border)' }
  const badgeStyle = (status: 'active' | 'revoked' | 'expired') => ({
    display: 'inline-block',
    padding: '2px 8px',
    borderRadius: 99,
    fontSize: 11,
    fontWeight: 600,
    background: status === 'active' ? '#dcfce7' : status === 'revoked' ? '#fee2e2' : '#fef3c7',
    color: status === 'active' ? '#166534' : status === 'revoked' ? '#991b1b' : '#92400e',
  })

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={infoBoxStyle}>
        <KeyRound size={16} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          Halaman ini khusus <strong>Owner</strong>. Plaintext token hanya ditampilkan sekali saat dibuat — database hanya menyimpan hash SHA-256. Jika password akun pemilik di-reset/diganti atau akun dinonaktifkan, seluruh token miliknya otomatis dicabut.
        </div>
      </div>

      {error && (
        <div style={{ ...cardStyle, padding: 14, color: 'var(--color-danger)', fontSize: 13 }}>{error}</div>
      )}

      {issued && (
        <div style={{ ...cardStyle, padding: 16, background: '#f0fdf4', border: '1px solid #86efac' }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#166534', marginBottom: 6 }}>
            Token {issued.kind} &ldquo;{issued.name}&rdquo; berhasil dibuat (salin sekarang, tidak akan tampil lagi):
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <code style={{ flex: 1, minWidth: 260, padding: '8px 10px', background: '#fff', border: '1px solid #bbf7d0', borderRadius: 6, fontSize: 12, wordBreak: 'break-all' }}>
              {issued.plain}
            </code>
            <button onClick={() => copyPlain(issued.plain)} style={{ ...primaryBtnStyle, height: 36, fontSize: 12 }}>
              <Copy size={14} /> {copied ? 'Tersalin' : 'Salin Token'}
            </button>
          </div>
        </div>
      )}

      {/* Bagian 1: Token REST API (/api/v1) */}
      <div style={{ ...cardStyle, padding: 24 }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 4px' }}>Token REST API Eksternal (/api/v1)</h2>
        <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '0 0 16px' }}>
          Dipakai untuk n8n, Google Sheets, Looker, atau layanan internal lain dengan header <code>Authorization: Bearer fta_...</code>.
        </p>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
          <div style={{ flex: '1 1 180px' }}>
            <label style={labelStyle}>Akun Pemilik</label>
            <Select value={apiUserId} onChange={setApiUserId} placeholder="Pilih akun">
              {users.map(u => (
                <option key={u.id} value={String(u.id)}>{u.username} ({u.role})</option>
              ))}
            </Select>
          </div>
          <div style={{ flex: '2 1 200px' }}>
            <label style={labelStyle}>Label Integrasi</label>
            <input value={apiName} onChange={e => setApiName(e.target.value)} style={inputStyle} placeholder="mis. n8n Production" />
          </div>
          <div style={{ flex: '1 1 130px' }}>
            <label style={labelStyle}>Brand</label>
            <Select value={apiBrand} onChange={v => setApiBrand(v as '' | 'amura' | 'reglow')}>
              <option value="">Semua brand</option>
              <option value="amura">Amura saja</option>
              <option value="reglow">Reglow saja</option>
            </Select>
          </div>
          <div style={{ flex: '0 1 110px' }}>
            <label style={labelStyle}>Rate / menit</label>
            <input type="number" min={1} max={5000} value={apiRate} onChange={e => setApiRate(e.target.value)} style={inputStyle} />
          </div>
          <div style={{ flex: '0 1 110px' }}>
            <label style={labelStyle}>Berlaku (hari)</label>
            <input type="number" min={0} max={3650} value={apiDays} onChange={e => setApiDays(e.target.value)} style={inputStyle} title="0 = tanpa kedaluwarsa" />
          </div>
        </div>

        <div style={{ marginBottom: 12 }}>
          <label style={labelStyle}>IP Allowlist (opsional, pisahkan koma)</label>
          <input value={apiIps} onChange={e => setApiIps(e.target.value)} style={inputStyle} placeholder="Kosongkan untuk semua IP, atau mis. 203.0.113.10, 198.51.100.25" />
        </div>

        <div style={{ marginBottom: 16 }}>
          <label style={labelStyle}>Scope Izin</label>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 4 }}>
            {API_SCOPE_OPTIONS.map(opt => {
              const checked = apiScopes.includes(opt.value)
              return (
                <label key={opt.value} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer', padding: '5px 10px', borderRadius: 8, border: '1px solid var(--color-border)', background: checked ? 'var(--color-primary-subtle)' : 'transparent' }}>
                  <input type="checkbox" checked={checked} onChange={() => toggleScope(opt.value)} />
                  <span>{opt.label}</span>
                </label>
              )
            })}
          </div>
        </div>

        <button onClick={handleCreateApi} disabled={creatingApi || !apiUserId || !apiName.trim()} style={primaryBtnStyle}>
          {creatingApi ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />} Buat Token REST API
        </button>

        <div style={{ overflowX: 'auto', marginTop: 18 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ color: 'var(--color-text-muted)', fontSize: 12 }}>
                <th style={cell}>Label</th>
                <th style={cell}>Pemilik</th>
                <th style={cell}>Brand</th>
                <th style={cell}>Scope</th>
                <th style={cell}>Rate</th>
                <th style={cell}>Status</th>
                <th style={cell}>Terakhir Dipakai</th>
                <th style={cell}>Kedaluwarsa</th>
                <th style={cell} />
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={9} style={cell}>Memuat...</td></tr>}
              {!loading && apiTokens.length === 0 && <tr><td colSpan={9} style={{ ...cell, color: 'var(--color-text-muted)' }}>Belum ada token REST API.</td></tr>}
              {apiTokens.map(t => (
                <tr key={t.id}>
                  <td style={{ ...cell, fontWeight: 600 }}>{t.name}</td>
                  <td style={cell}>{t.username ?? '-'}</td>
                  <td style={cell}>{t.brand_scope ?? 'Semua'}</td>
                  <td style={{ ...cell, fontSize: 12 }}>{t.scopes.join(', ')}</td>
                  <td style={cell}>{t.rate_limit}/m</td>
                  <td style={cell}><span style={badgeStyle(t.status)}>{t.status}</span></td>
                  <td style={cell}>{fmtWib(t.last_used_at)}</td>
                  <td style={cell}>{fmtWib(t.expires_at, 'Tanpa batas')}</td>
                  <td style={cell}>
                    {t.status === 'active' && (
                      <button
                        onClick={() => handleRevoke('api', t.id, t.name)}
                        disabled={busyKey === `api:${t.id}`}
                        style={{ ...ghostBtnStyle, height: 30, fontSize: 12, padding: '0 10px', color: 'var(--color-danger)' }}
                      >
                        {busyKey === `api:${t.id}` ? <Loader2 size={13} className="animate-spin" /> : 'Cabut'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bagian 2: Token MCP Server (/mcp) */}
      <div style={{ ...cardStyle, padding: 24 }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 4px' }}>Token MCP Server (/mcp)</h2>
        <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '0 0 16px' }}>
          Dipakai untuk menghubungkan Antigravity, Claude Code, atau OpenCode ke FairTrack MCP Server via HTTP. Token biasa hanya bisa baca. Izin tulis (isi harga SKU, target, pasangan CS, alias, buat dan reset akun) hanya untuk akun owner. Izin tulis To Do (buat, ubah, dan tautkan To Do CS, serta kelola To Do Program: tutup, deadline, naskah, pindah customer) boleh untuk owner dan admin.
        </p>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div style={{ flex: '1 1 180px' }}>
            <label style={labelStyle}>Akun Pemilik</label>
            <Select value={mcpUserId} onChange={setMcpUserId} placeholder="Pilih akun">
              {users.map(u => (
                <option key={u.id} value={String(u.id)}>{u.username} ({u.role})</option>
              ))}
            </Select>
          </div>
          <div style={{ flex: '2 1 220px' }}>
            <label style={labelStyle}>Label Perangkat / Client</label>
            <input value={mcpName} onChange={e => setMcpName(e.target.value)} style={inputStyle} placeholder="mis. Claude Code Laptop" />
          </div>
          <div style={{ flex: '0 1 120px' }}>
            <label style={labelStyle}>Berlaku (hari)</label>
            <input type="number" min={0} max={3650} value={mcpDays} onChange={e => setMcpDays(e.target.value)} style={inputStyle} title="0 = tanpa kedaluwarsa" />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 40, fontSize: 13, color: mcpOwnerSelected ? 'var(--color-text-primary)' : 'var(--color-text-muted)', cursor: mcpOwnerSelected ? 'pointer' : 'not-allowed' }}
            title={mcpOwnerSelected ? undefined : 'Pilih akun owner untuk memberi izin tulis'}>
            <input type="checkbox" checked={mcpWrite && mcpOwnerSelected} disabled={!mcpOwnerSelected}
              onChange={e => setMcpWrite(e.target.checked)} style={{ width: 18, height: 18, margin: 0, accentColor: 'var(--color-primary)' }} />
            Izin tulis (setup)
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 40, fontSize: 13, color: 'var(--color-text-primary)', cursor: 'pointer' }}
            title="Lead (admin) bisa membuat, mengubah, dan menautkan To Do CS, serta mengelola To Do Program lewat MCP. Tool tulis lain tetap khusus owner.">
            <input type="checkbox" checked={mcpTodo || (mcpWrite && mcpOwnerSelected)} disabled={mcpWrite && mcpOwnerSelected}
              onChange={e => setMcpTodo(e.target.checked)} style={{ width: 18, height: 18, margin: 0, accentColor: 'var(--color-primary)' }} />
            Izin tulis To Do
          </label>
          <button onClick={handleCreateMcp} disabled={creatingMcp || !mcpUserId || !mcpName.trim()} style={primaryBtnStyle}>
            {creatingMcp ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />} Buat Token MCP
          </button>
        </div>

        <div style={{ overflowX: 'auto', marginTop: 18 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ color: 'var(--color-text-muted)', fontSize: 12 }}>
                <th style={cell}>Label</th>
                <th style={cell}>Pemilik</th>
                <th style={cell}>Abilities</th>
                <th style={cell}>Status</th>
                <th style={cell}>Terakhir Dipakai</th>
                <th style={cell}>Kedaluwarsa</th>
                <th style={cell} />
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={7} style={cell}>Memuat...</td></tr>}
              {!loading && mcpTokens.length === 0 && <tr><td colSpan={7} style={{ ...cell, color: 'var(--color-text-muted)' }}>Belum ada token MCP.</td></tr>}
              {mcpTokens.map(t => (
                <tr key={t.id}>
                  <td style={{ ...cell, fontWeight: 600 }}>{t.name}</td>
                  <td style={cell}>{t.username ?? '-'}</td>
                  <td style={{ ...cell, fontSize: 12 }}>{t.abilities.join(', ')}</td>
                  <td style={cell}><span style={badgeStyle(t.status)}>{t.status}</span></td>
                  <td style={cell}>{fmtWib(t.last_used_at)}</td>
                  <td style={cell}>{fmtWib(t.expires_at, 'Tanpa batas')}</td>
                  <td style={cell}>
                    {t.status === 'active' && (
                      <button
                        onClick={() => handleRevoke('mcp', t.id, t.name)}
                        disabled={busyKey === `mcp:${t.id}`}
                        style={{ ...ghostBtnStyle, height: 30, fontSize: 12, padding: '0 10px', color: 'var(--color-danger)' }}
                      >
                        {busyKey === `mcp:${t.id}` ? <Loader2 size={13} className="animate-spin" /> : 'Cabut'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
