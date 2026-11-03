import { useEffect, useState, useSyncExternalStore } from 'react'
import { Loader2 } from 'lucide-react'
import type { Brand } from '../lib/brandStore'
import { loadKirimdevKeys, loadSavedKirimdevKeys, builtInKirimdevKey, saveKirimdevKey, isValidKirimdevKey, maskKey, type KirimdevKeys } from '../lib/kirimdevKeys'
import { getMe, type KdMe } from '../lib/kirimdevApi'
import { syncKirimdev, getKirimdevSyncStatus, subscribeKirimdevSync } from '../lib/kirimdevSync'
import { getKirimdevAccountStats, type KirimdevAccountStat } from '../lib/kirimdevQueries'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle, labelStyle } from '../lib/styles'

const BRANDS: { id: Brand, label: string }[] = [
  { id: 'amura', label: 'Amura' },
  { id: 'reglow', label: 'Reglow' },
]

function formatTime(iso: string | null): string {
  if (!iso) return 'belum pernah'
  return new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function BrandKeyRow({ brand, label, savedKey, onChanged }: {
  brand: Brand, label: string, savedKey: string | undefined, onChanged: () => void
}) {
  const builtInKey = builtInKirimdevKey(brand)
  const activeKey = savedKey ?? builtInKey
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [me, setMe] = useState<KdMe | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleSave() {
    const key = draft.trim()
    if (!isValidKirimdevKey(key)) { setError('Format key tidak cocok. Key Kirimdev diawali kdv_live_ lalu 24 karakter.'); return }
    setBusy(true); setError(null)
    try {
      // Check the key against the API before it is stored, so a typo never reaches the sync.
      setMe(await getMe(key))
      await saveKirimdevKey(brand, key)
      setDraft('')
      onChanged()
    } catch (e) {
      setError(`Key ditolak Kirimdev: ${errorText(e)}`)
    } finally {
      setBusy(false)
    }
  }

  async function handleTest() {
    if (!activeKey) return
    setBusy(true); setError(null)
    try { setMe(await getMe(activeKey)) } catch (e) { setMe(null); setError(`Koneksi gagal: ${errorText(e)}`) } finally { setBusy(false) }
  }

  async function handleRemove() {
    setBusy(true); setError(null)
    try { await saveKirimdevKey(brand, null); setMe(null); onChanged() } catch (e) { setError(errorText(e)) } finally { setBusy(false) }
  }

  return (
    <div style={{ padding: '14px 0', borderTop: '1px solid var(--color-border)' }}>
      <label style={labelStyle}>{label}</label>
      {savedKey ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="font-mono" style={{ fontSize: 13, color: 'var(--color-text-primary)' }}>{maskKey(savedKey)}</span>
          <button onClick={handleTest} disabled={busy} style={ghostBtnStyle}>{busy ? 'Mengecek…' : 'Tes koneksi'}</button>
          <button onClick={handleRemove} disabled={busy} style={{ ...ghostBtnStyle, color: 'var(--color-danger)' }}>
            {builtInKey ? 'Kembali ke key bawaan' : 'Hapus key'}
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {builtInKey && (
            <>
              <span className="font-mono" style={{ fontSize: 13, color: 'var(--color-text-primary)' }}>{maskKey(builtInKey)}</span>
              <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>bawaan aplikasi</span>
              <button onClick={handleTest} disabled={busy} style={ghostBtnStyle}>{busy ? 'Mengecek…' : 'Tes koneksi'}</button>
            </>
          )}
          <input
            type="password" value={draft} onChange={e => setDraft(e.target.value)} placeholder={builtInKey ? 'Ganti dengan key lain (kdv_live_…)' : 'kdv_live_…'}
            autoComplete="off" spellCheck={false}
            style={{ ...inputStyle, height: 40, fontSize: 13, textAlign: 'left', width: 320, maxWidth: '100%' }}
          />
          <button onClick={handleSave} disabled={busy || !draft.trim()} style={primaryBtnStyle}>{busy ? 'Mengecek…' : 'Simpan'}</button>
        </div>
      )}
      {me && (
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 8 }}>
          Terhubung ke {me.organization.name}, paket {me.rate_limits.tier}.
        </div>
      )}
      {error && <div role="alert" style={{ fontSize: 12, color: 'var(--color-danger)', marginTop: 8 }}>{error}</div>}
    </div>
  )
}

export default function KirimdevSettings() {
  const [keys, setKeys] = useState<KirimdevKeys | null>(null)
  const [stats, setStats] = useState<KirimdevAccountStat[] | null>(null)
  const [syncError, setSyncError] = useState<string | null>(null)
  const sync = useSyncExternalStore(subscribeKirimdevSync, getKirimdevSyncStatus)

  const [activeKeys, setActiveKeys] = useState<KirimdevKeys>({})
  const reloadKeys = () => {
    loadSavedKirimdevKeys().then(setKeys)
    loadKirimdevKeys().then(setActiveKeys)
  }
  const reloadStats = () => { getKirimdevAccountStats().then(setStats).catch(e => setSyncError(errorText(e))) }

  useEffect(reloadKeys, [])
  // Refresh the table whenever a run finishes, including the automatic ones.
  useEffect(reloadStats, [sync.lastFinishedAt])

  async function handleSyncNow() {
    setSyncError(null)
    try { await syncKirimdev() } catch (e) { setSyncError(errorText(e)) }
  }

  const hasKey = Object.keys(activeKeys).length > 0

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...cardStyle, padding: 24 }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 6px' }}>API Key Kirimdev</h2>
        <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '0 0 4px' }}>
          Satu key per brand, dibuat di dashboard Kirimdev bagian Settings, API Keys.
          Aplikasi sudah membawa key bawaan untuk kedua brand. Key yang disimpan di sini hanya berlaku di komputer ini dan dipakai menggantikan key bawaan.
        </p>
        {keys === null
          ? <div style={{ fontSize: 12, color: 'var(--color-text-muted)', paddingTop: 12 }}>Memuat key…</div>
          : BRANDS.map(b => <BrandKeyRow key={b.id} brand={b.id} label={b.label} savedKey={keys[b.id]} onChanged={reloadKeys} />)}
      </div>

      <div style={{ ...cardStyle, padding: 24 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
          <div>
            <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 6px' }}>Sinkronisasi</h2>
            <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: 0 }}>
              Berjalan otomatis saat aplikasi dibuka dan tiap 15 menit. Terakhir selesai: {formatTime(sync.lastFinishedAt)}.
            </p>
          </div>
          <button onClick={handleSyncNow} disabled={sync.running || !hasKey} style={{ ...primaryBtnStyle, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {sync.running && <Loader2 size={14} className="animate-spin" />}
            {sync.running ? 'Menyinkronkan…' : 'Sinkron sekarang'}
          </button>
        </div>
        {syncError && <div role="alert" style={{ fontSize: 12, color: 'var(--color-danger)', marginBottom: 10 }}>{syncError}</div>}
        {sync.lastResults.filter(r => r.error).map(r => (
          <div key={r.brand} role="alert" style={{ fontSize: 12, color: 'var(--color-danger)', marginBottom: 10 }}>
            {r.brand === 'amura' ? 'Amura' : 'Reglow'}: daftar nomor gagal diambil ({r.error}).
          </div>
        ))}
        {sync.lastResults.filter(r => r.broadcastError).map(r => (
          <div key={`${r.brand}-bc`} role="alert" style={{ fontSize: 12, color: 'var(--color-danger)', marginBottom: 10 }}>
            {r.brand === 'amura' ? 'Amura' : 'Reglow'}: data broadcast gagal diambil ({r.broadcastError}).
          </div>
        ))}
        {stats === null ? (
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Memuat status…</div>
        ) : stats.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
            {hasKey ? 'Belum ada data. Klik Sinkron sekarang untuk menarik data pertama kali.' : 'Belum ada data. Simpan API key di atas dulu.'}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--color-text-muted)' }}>
                  {['Brand', 'CS', 'Nomor', 'Pesan', 'Percakapan', 'Broadcast', 'Penerima broadcast', 'Terakhir sinkron', 'Status'].map(h => (
                    <th key={h} style={{ padding: '6px 8px', fontWeight: 600, whiteSpace: 'nowrap' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {stats.map(s => (
                  <tr key={s.phone_number_id} style={{ borderTop: '1px solid var(--color-border)', color: 'var(--color-text-primary)' }}>
                    <td style={{ padding: '6px 8px' }}>{s.brand === 'amura' ? 'Amura' : 'Reglow'}</td>
                    <td style={{ padding: '6px 8px', fontWeight: 600 }}>{s.cs_name}</td>
                    <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }} className="font-mono">{s.phone_number ?? '-'}</td>
                    <td style={{ padding: '6px 8px', textAlign: 'right' }}>{s.messages.toLocaleString('id-ID')}</td>
                    <td style={{ padding: '6px 8px', textAlign: 'right' }}>{s.conversations.toLocaleString('id-ID')}</td>
                    <td style={{ padding: '6px 8px', textAlign: 'right' }}>{s.broadcasts.toLocaleString('id-ID')}</td>
                    <td style={{ padding: '6px 8px', textAlign: 'right' }}>{s.broadcast_recipients.toLocaleString('id-ID')}</td>
                    <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{formatTime(s.last_run_at)}</td>
                    <td style={{ padding: '6px 8px', color: s.last_error ? 'var(--color-danger)' : 'var(--color-text-secondary)' }}>
                      {s.last_error ? `Gagal: ${s.last_error}` : s.last_run_at ? 'OK' : 'Menunggu'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
