import { useEffect, useState } from 'react'
import * as XLSX from 'xlsx'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import {
  getKirimdevReadByCs, getKirimdevBlastRows, getKirimdevCsOptions,
  type KirimdevStatus, type KirimdevReadByCsRow, type KirimdevBlastRow, type KirimdevCsOption,
} from '../lib/kirimdevQueries'
import Select from './Select'
import DatePicker from './DatePicker'
import Pager, { pageSlice } from './Pager'
import { Skeleton, SkeletonTableRows } from './Skeleton'
import { cardStyle } from '../lib/styles'
import ExportXlsxButton from './ExportXlsxButton'
import CardTable from './mobile/CardTable'

export const KD_STATUS_LABEL: Record<string, string> = {
  read: 'Read',
  delivered: 'Delivered (belum read)',
  sent: 'Terkirim (belum delivered)',
  failed: 'Gagal',
}
export const KD_STATUS_META: Record<string, { bg: string, color: string }> = {
  read: { bg: 'var(--color-success-subtle)', color: 'var(--color-success)' },
  delivered: { bg: 'var(--color-warning-subtle)', color: 'var(--color-warning)' },
  sent: { bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' },
  failed: { bg: 'var(--color-danger-subtle)', color: 'var(--color-danger)' },
}

// Same rule as the Everpro tab: a failed send never had a chance to be read, so it stays out of the rate.
function readRate(r: { read: number, delivered: number, sent: number }): number | null {
  const out = r.read + r.delivered + r.sent
  return out > 0 ? r.read / out : null
}
function pct(n: number | null): string {
  return n === null ? '-' : `${(n * 100).toFixed(1)}%`
}

function Stat({ label, value, sub, loading }: { label: string, value: number, sub?: string, loading?: boolean }) {
  return (
    <div style={{ ...cardStyle, padding: 16 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>{label}</div>
      {loading ? <Skeleton style={{ width: 48, height: 24 }} /> : (
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
          <span style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-primary)' }}>{value.toLocaleString('id-ID')}</span>
          {sub && <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{sub}</span>}
        </div>
      )}
    </div>
  )
}

export function StatusBadge({ status }: { status: string }) {
  const meta = KD_STATUS_META[status] ?? { bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' }
  return <span style={{ padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: meta.bg, color: meta.color, whiteSpace: 'nowrap' }}>{KD_STATUS_LABEL[status] ?? status}</span>
}

export default function KirimdevReadStatusPanel({ brand, refreshKey }: { brand: 'amura' | 'reglow' | null, refreshKey?: string | null }) {
  const [csOptions, setCsOptions] = useState<KirimdevCsOption[]>([])
  const [cs, setCs] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [status, setStatus] = useState<'' | KirimdevStatus>('')
  const [byCs, setByCs] = useState<KirimdevReadByCsRow[]>([])
  const [rows, setRows] = useState<KirimdevBlastRow[]>([])
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)

  useEffect(() => {
    if (!brand) return
    getKirimdevCsOptions(brand).then(setCsOptions)
  }, [brand])

  useEffect(() => {
    if (!brand) return
    let cancelled = false
    setLoading(true)
    const f = { brand, phoneNumberId: cs || undefined, dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, status: status || undefined }
    Promise.all([getKirimdevReadByCs(f), getKirimdevBlastRows(f)]).then(([agg, list]) => {
      if (cancelled) return
      setByCs(agg); setRows(list); setPage(1); setLoading(false)
    })
    return () => { cancelled = true }
  }, [brand, cs, dateFrom, dateTo, status, refreshKey])

  const totals = byCs.reduce(
    (a, r) => ({ total: a.total + r.total, read: a.read + r.read, delivered: a.delivered + r.delivered, sent: a.sent + r.sent, failed: a.failed + r.failed }),
    { total: 0, read: 0, delivered: 0, sent: 0, failed: 0 }
  )

  async function handleExport() {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(byCs.map(r => ({
      CS: r.cs, 'Total Blast': r.total, Read: r.read, 'Delivered (belum read)': r.delivered,
      'Terkirim (belum delivered)': r.sent, Gagal: r.failed, 'Read Rate': pct(readRate(r)),
    }))), 'Per CS')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map(r => ({
      CS: r.cs, Kampanye: r.campaign, Customer: r.customer_name ?? '', HP: r.customer_phone ?? '',
      Status: KD_STATUS_LABEL[r.status] ?? r.status, 'Alasan Gagal': r.error_message ?? r.error_code ?? '', 'Waktu Blast (WIB)': r.sent_at,
      'Segmen RFM': r.rfm_segment ?? '', 'Last Purchase': r.last_order_at?.slice(0, 10) ?? '',
    }))), 'Detail')
    const dest = await save({ defaultPath: 'kirimdev_status_baca.xlsx', filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
    if (!dest) return
    await writeFile(dest, new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })))
  }

  const th = { padding: '8px 10px', fontWeight: 600 } as const
  const num = { padding: '10px', textAlign: 'right' } as const
  const empty = 'Belum ada blast Kirimdev untuk filter ini. Blast dikenali dari isi template, jadi chat biasa tidak ikut terhitung.'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <Select value={cs} onChange={setCs} style={{ height: 38, width: 180 }}>
          <option value="">Semua CS</option>
          {csOptions.map(o => <option key={o.phone_number_id} value={o.phone_number_id}>{o.cs_name}</option>)}
        </Select>
        <DatePicker value={dateFrom} onChange={setDateFrom} style={{ height: 38, width: 150 }} placeholder="Blast dari" />
        <DatePicker value={dateTo} onChange={setDateTo} style={{ height: 38, width: 150 }} placeholder="Blast s.d." />
        <Select value={status} onChange={v => setStatus(v as typeof status)} style={{ height: 38, width: 220 }}>
          <option value="">Semua Status</option>
          {Object.entries(KD_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <ExportXlsxButton onExport={handleExport} disabled={rows.length === 0} label={`Export (${rows.length})`} style={{ height: 38, marginLeft: 'auto', cursor: rows.length === 0 ? 'not-allowed' : 'pointer' }} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 14 }}>
        <Stat label="Total Blast" value={totals.total} loading={loading} />
        <Stat label="Read" value={totals.read} sub={pct(readRate(totals))} loading={loading} />
        <Stat label="Delivered, belum read" value={totals.delivered} loading={loading} />
        <Stat label="Terkirim, belum delivered" value={totals.sent} loading={loading} />
        <Stat label="Gagal" value={totals.failed} loading={loading} />
      </div>

      <div style={{ ...cardStyle, padding: 4 }}>
        <div style={{ padding: '12px 10px 4px', fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>Per CS</div>
        <div style={{ fontSize: 11, color: 'var(--color-text-muted)', padding: '0 10px 8px' }}>
          CS diambil dari nomor pengirim. Read rate = read ÷ blast yang tidak gagal. Filter status tidak memengaruhi tabel ini.
        </div>
        <div style={{ overflowX: 'auto' }}>
          <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                <th style={th}>CS</th>
                {['Total', 'Read', 'Delivered (belum read)', 'Terkirim (belum delivered)', 'Gagal', 'Read Rate'].map(h => <th key={h} style={{ ...th, textAlign: 'right' }}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {loading ? <SkeletonTableRows cols={7} /> : byCs.length === 0 ? (
                <tr><td colSpan={7} style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-muted)' }}>{empty}</td></tr>
              ) : byCs.map(r => (
                <tr key={r.cs} style={{ borderTop: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '10px', fontWeight: 600 }}>{r.cs}</td>
                  <td style={num}>{r.total}</td>
                  <td style={num}>{r.read}</td>
                  <td style={num}>{r.delivered}</td>
                  <td style={num}>{r.sent}</td>
                  <td style={num}>{r.failed}</td>
                  <td style={{ ...num, fontWeight: 700 }}>{pct(readRate(r))}</td>
                </tr>
              ))}
            </tbody>
          </table></CardTable>
        </div>
      </div>

      <div style={{ ...cardStyle, padding: 4 }}>
        <div style={{ padding: '12px 10px 8px', fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>Detail Blast</div>
        {!loading && rows.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>{empty}</div>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    {['CS', 'Kampanye', 'Customer', 'HP', 'Status', 'Waktu Blast (WIB)', 'Segmen RFM'].map(h => <th key={h} style={th}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {loading ? <SkeletonTableRows cols={7} /> : pageSlice(rows, page).map(r => (
                    <tr key={r.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td style={{ padding: '10px' }}>{r.cs}</td>
                      <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.campaign}</td>
                      <td style={{ padding: '10px' }}>{r.customer_name ?? '-'}</td>
                      <td className="font-mono" style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.customer_phone ?? '-'}</td>
                      <td style={{ padding: '10px' }}>
                        <StatusBadge status={r.status} />
                        {(r.error_message ?? r.error_code) && <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>{r.error_message ?? r.error_code}</div>}
                      </td>
                      <td style={{ padding: '10px', color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>{r.sent_at}</td>
                      <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.rfm_segment ?? '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table></CardTable>
            </div>
            {!loading && <Pager page={page} total={rows.length} onPage={setPage} />}
          </>
        )}
      </div>
    </div>
  )
}
