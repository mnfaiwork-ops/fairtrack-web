// Web: key ada di server, jadi bagian isi/tes/hapus key versi desktop diganti keterangan terisi atau belum.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Loader2 } from 'lucide-react'
import type { Brand } from '../lib/brandStore'
import { syncKirimdev, getKirimdevSyncStatus, subscribeKirimdevSync } from '../lib/kirimdevSync'
import { getKirimdevAccountStats, type KirimdevAccountStat } from '../lib/kirimdevQueries'
import { cardStyle, primaryBtnStyle, labelStyle } from '../lib/styles'
import CardTable from './mobile/CardTable'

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

export default function KirimdevSettings() {
  const [stats, setStats] = useState<KirimdevAccountStat[] | null>(null)
  const [syncError, setSyncError] = useState<string | null>(null)
  const sync = useSyncExternalStore(subscribeKirimdevSync, getKirimdevSyncStatus)

  const reloadStats = () => { getKirimdevAccountStats().then(setStats).catch(e => setSyncError(errorText(e))) }

  // Refresh the table whenever a run finishes, including the automatic ones.
  useEffect(reloadStats, [sync.lastFinishedAt])

  async function handleSyncNow() {
    setSyncError(null)
    try { await syncKirimdev() } catch (e) { setSyncError(errorText(e)) }
  }

  const hasKey = sync.brands.some(b => b.has_key)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...cardStyle, padding: 24 }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 6px' }}>API Key Kirimdev</h2>
        <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '0 0 4px' }}>
          Key Kirimdev disimpan di server, satu per brand. Browser tidak pernah menerima isinya.
          Untuk mengganti key, ubah file .env di server lalu jalankan php artisan config:clear.
        </p>
        {sync.brands.length === 0
          ? <div style={{ fontSize: 12, color: 'var(--color-text-muted)', paddingTop: 12 }}>Memuat status key…</div>
          : BRANDS.map(b => {
            const s = sync.brands.find(x => x.brand === b.id)
            return (
              <div key={b.id} style={{ padding: '14px 0', borderTop: '1px solid var(--color-border)' }}>
                <label style={labelStyle}>{b.label}</label>
                <div style={{ fontSize: 13, color: s?.has_key ? 'var(--color-text-primary)' : 'var(--color-danger)' }}>
                  {s?.has_key ? 'Key terisi' : 'Key belum diisi'}
                  {s?.has_key && (
                    <span style={{ color: 'var(--color-text-secondary)' }}>
                      {' '}· {s.broadcasts.toLocaleString('id-ID')} broadcast, {s.recipients.toLocaleString('id-ID')} penerima ditarik pada sinkron terakhir ({formatTime(s.finished_at)})
                    </span>
                  )}
                </div>
              </div>
            )
          })}
      </div>

      <div style={{ ...cardStyle, padding: 24 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
          <div>
            <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 6px' }}>Sinkronisasi</h2>
            <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: 0 }}>
              Server menarik broadcast dan penerimanya tiap 15 menit. Terakhir selesai: {formatTime(sync.lastFinishedAt)}.
            </p>
          </div>
          <button onClick={handleSyncNow} disabled={sync.running || !hasKey} style={{ ...primaryBtnStyle, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {sync.running && <Loader2 size={14} className="animate-spin" />}
            {sync.running ? 'Menunggu giliran di server…' : 'Sinkron sekarang'}
          </button>
        </div>
        {syncError && <div role="alert" style={{ fontSize: 12, color: 'var(--color-danger)', marginBottom: 10 }}>{syncError}</div>}
        {sync.brands.filter(b => b.error).map(b => (
          <div key={b.brand} role="alert" style={{ fontSize: 12, color: 'var(--color-danger)', marginBottom: 10 }}>
            {b.brand === 'amura' ? 'Amura' : 'Reglow'}: sinkron terakhir gagal ({b.error}).
          </div>
        ))}
        <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '0 0 10px' }}>
          Kolom Pesan, Percakapan, dan Terakhir sinkron di tabel berasal dari data desktop sampai 21 Okt 2026. Server belum menarik pesan chat.
        </p>
        {stats === null ? (
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Memuat status…</div>
        ) : stats.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
            {hasKey ? 'Belum ada data. Klik Sinkron sekarang untuk menarik data pertama kali.' : 'Belum ada data. Isi key di server dulu.'}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <CardTable><table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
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
            </table></CardTable>
          </div>
        )}
      </div>
    </div>
  )
}
