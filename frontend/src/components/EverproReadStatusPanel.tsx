import { useEffect, useState } from 'react'
import * as XLSX from 'xlsx'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import {
  getReadStatusByCs, getReadStatusRows, getBlastCsPrefixes,
  type ReadStatus, type ReadStatusByCsRow, type ReadStatusRow, type ReadStatusFilters,
} from '../lib/everproQueries'
import Select from './Select'
import DatePicker from './DatePicker'
import { Skeleton, SkeletonTableRows } from './Skeleton'
import { cardStyle } from '../lib/styles'
import ExportXlsxButton from './ExportXlsxButton'
import CardTable from './mobile/CardTable'

const PAGE_SIZE = 50

const STATUS_LABEL: Record<string, string> = {
  read: 'Read',
  delivered: 'Delivered (belum read)',
  success: 'Terkirim (belum delivered)',
  failed: 'Gagal',
}
const STATUS_META: Record<string, { bg: string, color: string }> = {
  read: { bg: 'var(--color-success-subtle)', color: 'var(--color-success)' },
  delivered: { bg: 'var(--color-warning-subtle)', color: 'var(--color-warning)' },
  success: { bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' },
  failed: { bg: 'var(--color-danger-subtle)', color: 'var(--color-danger)' },
}

// Read rate is measured against the blasts that got out (everything but 'failed'): a failed send
// never had a chance to be read, and counting it would blame the CS for a number problem.
function readRate(r: { read: number, delivered: number, sent: number }): number | null {
  const out = r.read + r.delivered + r.sent
  return out > 0 ? r.read / out : null
}
function pct(n: number | null): string {
  return n === null ? '—' : `${(n * 100).toFixed(1)}%`
}

function Stat({ label, value, sub, loading }: { label: string, value: string | number, sub?: string, loading?: boolean }) {
  return (
    <div style={{ ...cardStyle, padding: 16 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>{label}</div>
      {loading ? <Skeleton style={{ width: 48, height: 24 }} /> : (
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
          <span style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-primary)' }}>{value}</span>
          {sub && <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{sub}</span>}
        </div>
      )}
    </div>
  )
}

export default function EverproReadStatusPanel({ brand }: { brand: 'amura' | 'reglow' | null }) {
  const [csOptions, setCsOptions] = useState<string[]>([])
  const [cs, setCs] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [status, setStatus] = useState<'' | ReadStatus>('')
  const [byCs, setByCs] = useState<ReadStatusByCsRow[]>([])
  const [rows, setRows] = useState<ReadStatusRow[]>([])
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)

  useEffect(() => {
    if (!brand) return
    getBlastCsPrefixes(brand).then(setCsOptions)
  }, [brand])

  useEffect(() => {
    if (!brand) return
    let cancelled = false
    setLoading(true)
    const filters: ReadStatusFilters = {
      brand, csPrefix: cs || undefined, dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, status: status || undefined,
    }
    Promise.all([getReadStatusByCs(filters), getReadStatusRows(filters)]).then(([agg, list]) => {
      if (cancelled) return
      setByCs(agg); setRows(list); setPage(1); setLoading(false)
    })
    return () => { cancelled = true }
  }, [brand, cs, dateFrom, dateTo, status])

  const totals = byCs.reduce(
    (acc, r) => ({ total: acc.total + r.total, read: acc.read + r.read, delivered: acc.delivered + r.delivered, sent: acc.sent + r.sent, failed: acc.failed + r.failed }),
    { total: 0, read: 0, delivered: 0, sent: 0, failed: 0 }
  )

  async function handleExport() {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(byCs.map(r => ({
      CS: r.cs, 'Total Blast': r.total, Read: r.read, 'Delivered (belum read)': r.delivered,
      'Terkirim (belum delivered)': r.sent, Gagal: r.failed, 'Read Rate': pct(readRate(r)),
    }))), 'Per CS')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map(r => ({
      CS: r.cs, 'Broadcast Name': r.broadcast_name ?? '—', Customer: r.customer_name ?? '—', HP: r.customer_phone ?? '—',
      Status: STATUS_LABEL[r.blast_status ?? ''] ?? r.blast_status ?? '—', 'Waktu Blast': r.created_at_wib ?? '—',
      'Segmen RFM': r.rfm_segment ?? '—', 'Last Purchase': r.last_order_at?.slice(0, 10) ?? '—',
    }))), 'Detail')
    const dest = await save({ defaultPath: 'everpro_status_baca.xlsx', filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
    if (!dest) return
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
    await writeFile(dest, new Uint8Array(out))
  }

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const pagedRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const th = { padding: '8px 10px', fontWeight: 600 } as const
  const num = { padding: '10px', textAlign: 'right' } as const

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <Select value={cs} onChange={setCs} style={{ height: 38, width: 180 }}>
          <option value="">Semua CS</option>
          {csOptions.map(c => <option key={c} value={c}>{c}</option>)}
        </Select>
        <DatePicker value={dateFrom} onChange={setDateFrom} style={{ height: 38, width: 150 }} placeholder="Blast dari" />
        <DatePicker value={dateTo} onChange={setDateTo} style={{ height: 38, width: 150 }} placeholder="Blast s.d." />
        <Select value={status} onChange={v => setStatus(v as typeof status)} style={{ height: 38, width: 220 }}>
          <option value="">Semua Status</option>
          <option value="read">Read</option>
          <option value="delivered">Delivered (belum read)</option>
          <option value="success">Terkirim (belum delivered)</option>
          <option value="failed">Gagal</option>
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
          CS diambil dari awalan nama broadcast. Read rate = read ÷ blast yang tidak gagal. Filter status tidak memengaruhi tabel ini.
        </div>
        <div style={{ overflowX: 'auto' }}>
          <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                <th style={th}>CS</th>
                <th style={{ ...th, textAlign: 'right' }}>Total</th>
                <th style={{ ...th, textAlign: 'right' }}>Read</th>
                <th style={{ ...th, textAlign: 'right' }}>Delivered (belum read)</th>
                <th style={{ ...th, textAlign: 'right' }}>Terkirim (belum delivered)</th>
                <th style={{ ...th, textAlign: 'right' }}>Gagal</th>
                <th style={{ ...th, textAlign: 'right' }}>Read Rate</th>
              </tr>
            </thead>
            <tbody>
              {loading ? <SkeletonTableRows cols={7} /> : byCs.length === 0 ? (
                <tr><td colSpan={7} style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-muted)' }}>Tidak ada data.</td></tr>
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
        {!loading && pagedRows.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Tidak ada data.</div>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <th style={th}>CS</th>
                    <th style={th}>Broadcast Name</th>
                    <th style={th}>Customer</th>
                    <th style={th}>HP</th>
                    <th style={th}>Status</th>
                    <th style={th}>Waktu Blast</th>
                    <th style={th}>Segmen RFM</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? <SkeletonTableRows cols={7} /> : pagedRows.map(r => {
                    const meta = STATUS_META[r.blast_status ?? ''] ?? { bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' }
                    return (
                      <tr key={r.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                        <td style={{ padding: '10px' }}>{r.cs}</td>
                        <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.broadcast_name ?? '—'}</td>
                        <td style={{ padding: '10px' }}>{r.customer_name ?? '—'}</td>
                        <td className="font-mono" style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.customer_phone ?? '—'}</td>
                        <td style={{ padding: '10px' }}>
                          <span style={{ padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: meta.bg, color: meta.color }}>{STATUS_LABEL[r.blast_status ?? ''] ?? r.blast_status ?? '—'}</span>
                        </td>
                        <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.created_at_wib ?? '—'}</td>
                        <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.rfm_segment ?? '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table></CardTable>
            </div>
            {!loading && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', borderTop: '1px solid var(--color-border)' }}>
                <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Menampilkan {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, rows.length)} dari {rows.length}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} style={{ display: 'flex', width: 30, height: 30, alignItems: 'center', justifyContent: 'center', border: '1px solid var(--color-border)', borderRadius: 8, background: 'var(--color-surface)', cursor: page === 1 ? 'not-allowed' : 'pointer', opacity: page === 1 ? 0.5 : 1 }}><ChevronLeft size={14} /></button>
                  <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Hal {page} / {totalPages}</span>
                  <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages} style={{ display: 'flex', width: 30, height: 30, alignItems: 'center', justifyContent: 'center', border: '1px solid var(--color-border)', borderRadius: 8, background: 'var(--color-surface)', cursor: page === totalPages ? 'not-allowed' : 'pointer', opacity: page === totalPages ? 0.5 : 1 }}><ChevronRight size={14} /></button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
