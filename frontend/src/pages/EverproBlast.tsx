import { useEffect, useState, useSyncExternalStore } from 'react'
import * as XLSX from 'xlsx'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { ChevronLeft, ChevronRight, Download, Phone } from 'lucide-react'
import { qs } from '../web/api'
import {
  getEverproBlasts, getEverproSummary, getBlastedNotClosing, getBlastCsPrefixes,
  type EverproBlastRow, type EverproSummary, type CrossReferenceRow, type EverproFilters,
} from '../lib/everproQueries'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import Select from '../components/Select'
import DatePicker from '../components/DatePicker'
import EverproReadStatusPanel from '../components/EverproReadStatusPanel'
import { Skeleton, SkeletonTableRows } from '../components/Skeleton'
import { cardStyle, ghostBtnStyle, inputStyle } from '../lib/styles'
import ExportXlsxButton from '../components/ExportXlsxButton'
import CardTable from '../components/mobile/CardTable'

const PAGE_SIZE = 50
const STATUS_META: Record<string, { bg: string, color: string }> = {
  success: { bg: 'var(--color-success-subtle)', color: 'var(--color-success)' },
  delivered: { bg: 'var(--color-success-subtle)', color: 'var(--color-success)' },
  read: { bg: 'var(--color-success-subtle)', color: 'var(--color-success)' },
  failed: { bg: 'var(--color-danger-subtle)', color: 'var(--color-danger)' },
}

type Mode = 'semua' | 'status-baca' | 'belum-closing'

function formatCurrency(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

function StatCard({ label, value, loading }: { label: string, value: number, loading?: boolean }) {
  return (
    <div style={{ ...cardStyle, padding: 16 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>{label}</div>
      {loading ? <Skeleton style={{ width: 48, height: 24 }} /> : <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-primary)' }}>{value}</div>}
    </div>
  )
}

export default function EverproBlast() {
  const activeBrand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [mode, setMode] = useState<Mode>('semua')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [broadcastName, setBroadcastName] = useState('')
  const [status, setStatus] = useState('')
  const [rows, setRows] = useState<EverproBlastRow[]>([])
  const [summary, setSummary] = useState<EverproSummary>({ total: 0, terkirim: 0, gagal: 0, cocok: 0 })
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)

  const [crossRef, setCrossRef] = useState<CrossReferenceRow[]>([])
  const [crossRefLoading, setCrossRefLoading] = useState(false)
  const [crossRefCsOptions, setCrossRefCsOptions] = useState<string[]>([])
  const [crossRefCs, setCrossRefCs] = useState('')
  const [crossRefDateFrom, setCrossRefDateFrom] = useState('')
  const [crossRefDateTo, setCrossRefDateTo] = useState('')
  const [crossRefStatus, setCrossRefStatus] = useState<'' | 'belum_pernah_beli' | 'belum_closing_lagi'>('')
  // Belum Closing can return tens of thousands of rows (34,759 for Amura at the time of writing).
  // Rendering them all in one table freezes the WebView, so this list pages exactly like the
  // "Semua Blast" tab above — the full set stays in `crossRef` for the Export button.
  const [crossRefPage, setCrossRefPage] = useState(1)

  async function load() {
    if (!activeBrand) return
    setLoading(true)
    const filters: EverproFilters = { dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, broadcastName: broadcastName || undefined, status: status || undefined, brand: activeBrand }
    setRows(await getEverproBlasts(filters))
    setSummary(await getEverproSummary(filters))
    setPage(1)
    setLoading(false)
  }

  useEffect(() => { load() }, [dateFrom, dateTo, broadcastName, status, activeBrand])

  useEffect(() => {
    if (!activeBrand) return
    getBlastCsPrefixes(activeBrand).then(setCrossRefCsOptions)
  }, [activeBrand])

  useEffect(() => {
    if (mode !== 'belum-closing' || !activeBrand) return
    setCrossRefLoading(true)
    setCrossRefPage(1)
    getBlastedNotClosing({
      brand: activeBrand, csPrefix: crossRefCs || undefined,
      dateFrom: crossRefDateFrom || undefined, dateTo: crossRefDateTo || undefined,
      status: crossRefStatus || undefined,
    }).then(r => { setCrossRef(r); setCrossRefLoading(false) })
  }, [mode, activeBrand, crossRefCs, crossRefDateFrom, crossRefDateTo, crossRefStatus])

  async function handleExportList() {
    const ws = XLSX.utils.json_to_sheet(rows.map(r => ({
      'Broadcast Name': r.broadcast_name ?? '—', Customer: r.customer_name ?? '—', HP: r.customer_phone ?? '—',
      Status: r.blast_status ?? '—', 'Waktu Blast': r.created_at_wib ?? '—', CS: r.cs ?? '—',
      'Segmen RFM': r.rfm_segment ?? '—', 'Last Purchase': r.last_order_at ?? '—',
      'Jumlah Pembelian': r.total_orders ?? 0, 'Total Pembelian': r.total_spend ?? 0,
    })))
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Everpro Blast')
    const dest = await save({ defaultPath: 'everpro_blast.xlsx', filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
    if (!dest) return
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
    await writeFile(dest, new Uint8Array(out))
  }

  async function handleExportCrossRef() {
    const ws = XLSX.utils.json_to_sheet(crossRef.map(r => ({
      Nama: r.customer_name, HP: r.customer_phone, Segmen: r.rfm_segment,
      Status: r.status === 'belum_pernah_beli' ? 'Belum Pernah Beli' : 'Belum Closing Lagi',
      'Broadcast Name': r.broadcast_name ?? '—', 'Last Blast': r.last_blast, 'Last Closing': r.last_closing_at ?? '—',
    })))
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'BlastList')
    const dest = await save({ defaultPath: 'blast_list.xlsx', filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
    if (!dest) return
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
    await writeFile(dest, new Uint8Array(out))
  }

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const pagedRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  const crossRefTotalPages = Math.max(1, Math.ceil(crossRef.length / PAGE_SIZE))
  const pagedCrossRef = crossRef.slice((crossRefPage - 1) * PAGE_SIZE, crossRefPage * PAGE_SIZE)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--color-border)', overflowX: 'auto' }}>
        {(['semua', 'status-baca', 'belum-closing'] as Mode[]).map(m => (
          <button key={m} onClick={() => setMode(m)} style={{
            border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
            flexShrink: 0, whiteSpace: 'nowrap', padding: '10px 16px', fontSize: 13, fontWeight: 600,
            color: mode === m ? 'var(--color-primary)' : 'var(--color-text-secondary)',
            borderBottom: mode === m ? '2px solid var(--color-primary)' : '2px solid transparent',
          }}>{m === 'semua' ? 'Semua Blast' : m === 'status-baca' ? 'Status Baca' : 'Belum Closing'}</button>
        ))}
      </div>

      {mode === 'semua' && <>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <DatePicker value={dateFrom} onChange={setDateFrom} placeholder="Dari tanggal" style={{ height: 38, width: 155 }} />
        <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>s/d</span>
        <DatePicker value={dateTo} onChange={setDateTo} placeholder="Sampai tanggal" style={{ height: 38, width: 155 }} />
        <input value={broadcastName} onChange={e => setBroadcastName(e.target.value)} placeholder="Cari broadcast name..." style={{ ...inputStyle, height: 38, width: 220, fontSize: 14 }} />
        <Select value={status} onChange={setStatus} style={{ height: 38, width: 150 }}>
          <option value="">Semua Status</option>
          <option value="success">Success</option>
          <option value="delivered">Delivered</option>
          <option value="read">Read</option>
          <option value="failed">Failed</option>
        </Select>
        <div style={{ display: 'flex', gap: 8, marginLeft: 'auto', flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={!activeBrand}
            onClick={() => {
              if (!activeBrand) return
              const url = `/api/lead/everpro/export-csv${qs({
                brand: activeBrand,
                start_date: dateFrom || undefined,
                end_date: dateTo || undefined,
                broadcast_name: broadcastName || undefined,
                status: status || undefined,
              })}`
              window.location.href = url
            }}
            title="Unduh .csv dalam format persis Everpro sesuai filter tanggal di sebelah kiri"
            style={{
              ...ghostBtnStyle, height: 38,
              opacity: !activeBrand ? 0.5 : 1,
              cursor: !activeBrand ? 'not-allowed' : 'pointer',
            }}
          >
            <Download size={14} />{' '}
            {dateFrom || dateTo
              ? `Export CSV (${dateFrom || 'awal'} s/d ${dateTo || 'akhir'})`
              : 'Export CSV Everpro'}
          </button>
          <ExportXlsxButton onExport={handleExportList} disabled={rows.length === 0} label={`Export .xlsx (${rows.length})`} style={{ height: 38, cursor: rows.length === 0 ? 'not-allowed' : 'pointer' }} />
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 14 }}>
        <StatCard label="Total Blast" value={summary.total} loading={loading} />
        <StatCard label="Terkirim" value={summary.terkirim} loading={loading} />
        <StatCard label="Gagal" value={summary.gagal} loading={loading} />
        <StatCard label="Cocok ke Customer" value={summary.cocok} loading={loading} />
      </div>

      <div style={{ ...cardStyle, padding: 4 }}>
        {!loading && pagedRows.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Tidak ada data.</div>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Broadcast Name</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Customer</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>HP</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Status</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Waktu Blast</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>CS</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Segmen RFM</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Last Purchase</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Jumlah Pembelian</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Total Pembelian</th>
                </tr>
              </thead>
              <tbody>
                {loading ? <SkeletonTableRows cols={10} /> : pagedRows.map(r => {
                  const meta = STATUS_META[r.blast_status ?? ''] ?? { bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' }
                  return (
                    <tr key={r.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td style={{ padding: '10px' }}>{r.broadcast_name ?? '—'}</td>
                      <td style={{ padding: '10px' }}>{r.customer_name ?? '—'}</td>
                      <td className="font-mono" style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}><Phone size={11} />{r.customer_phone}</span>
                      </td>
                      <td style={{ padding: '10px' }}>
                        <span style={{ padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: meta.bg, color: meta.color }}>{r.blast_status ?? '—'}</span>
                      </td>
                      <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.created_at_wib ?? '—'}</td>
                      <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.cs ?? '—'}</td>
                      <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.rfm_segment ?? '—'}</td>
                      <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.last_order_at?.slice(0, 10) ?? '—'}</td>
                      <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.total_orders ?? 0}</td>
                      <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{formatCurrency(r.total_spend ?? 0)}</td>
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
      </>}

      {mode === 'status-baca' && <EverproReadStatusPanel brand={activeBrand} />}

      {mode === 'belum-closing' && (
        <div style={cardStyle}>
          <div style={{ padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>
              Customer yang di-blast tapi belum closing
            </div>
            <ExportXlsxButton onExport={handleExportCrossRef} disabled={crossRef.length === 0} label={`Export (${crossRef.length})`} style={{ cursor: crossRef.length === 0 ? 'not-allowed' : 'pointer' }} />
          </div>
          <div style={{ padding: '0 16px 14px', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Select value={crossRefCs} onChange={setCrossRefCs} style={{ height: 38, width: 180 }}>
              <option value="">Semua CS</option>
              {crossRefCsOptions.map(c => <option key={c} value={c}>{c}</option>)}
            </Select>
            <DatePicker value={crossRefDateFrom} onChange={setCrossRefDateFrom} style={{ height: 38, width: 150 }} placeholder="Blast dari" />
            <DatePicker value={crossRefDateTo} onChange={setCrossRefDateTo} style={{ height: 38, width: 150 }} placeholder="Blast s.d." />
            <Select value={crossRefStatus} onChange={v => setCrossRefStatus(v as typeof crossRefStatus)} style={{ height: 38, width: 190 }}>
              <option value="">Semua Status</option>
              <option value="belum_pernah_beli">Belum Pernah Beli</option>
              <option value="belum_closing_lagi">Belum Closing Lagi</option>
            </Select>
          </div>
          <div style={{ padding: '0 16px 16px' }}>
            {!crossRefLoading && crossRef.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Tidak ada data.</div>
            ) : (
              <>
              <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <th style={{ padding: '6px 8px', fontWeight: 600 }}>Nama</th>
                    <th style={{ padding: '6px 8px', fontWeight: 600 }}>HP</th>
                    <th style={{ padding: '6px 8px', fontWeight: 600 }}>Segmen</th>
                    <th style={{ padding: '6px 8px', fontWeight: 600 }}>Status</th>
                    <th style={{ padding: '6px 8px', fontWeight: 600 }}>Broadcast Name</th>
                    <th style={{ padding: '6px 8px', fontWeight: 600 }}>Last Blast</th>
                    <th style={{ padding: '6px 8px', fontWeight: 600 }}>Last Closing</th>
                  </tr>
                </thead>
                <tbody>
                  {crossRefLoading ? <SkeletonTableRows cols={7} /> : pagedCrossRef.map((r, i) => (
                    <tr key={i} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td style={{ padding: '8px' }}>{r.customer_name}</td>
                      <td className="font-mono" style={{ padding: '8px', color: 'var(--color-text-secondary)' }}>{r.customer_phone}</td>
                      <td style={{ padding: '8px', color: 'var(--color-text-secondary)' }}>{r.rfm_segment ?? '—'}</td>
                      <td style={{ padding: '8px' }}>
                        <span style={{
                          padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700,
                          background: r.status === 'belum_pernah_beli' ? 'var(--color-danger-subtle)' : 'var(--color-warning-subtle)',
                          color: r.status === 'belum_pernah_beli' ? 'var(--color-danger)' : 'var(--color-warning)',
                        }}>{r.status === 'belum_pernah_beli' ? 'Belum Pernah Beli' : 'Belum Closing Lagi'}</span>
                      </td>
                      <td style={{ padding: '8px', color: 'var(--color-text-secondary)' }}>{r.broadcast_name ?? '—'}</td>
                      <td style={{ padding: '8px', color: 'var(--color-text-secondary)' }}>{r.last_blast?.slice(0, 10)}</td>
                      <td style={{ padding: '8px', color: 'var(--color-text-secondary)' }}>{r.last_closing_at?.slice(0, 10) ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table></CardTable>
              {!crossRefLoading && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 2px 0' }}>
                  <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Menampilkan {(crossRefPage - 1) * PAGE_SIZE + 1}–{Math.min(crossRefPage * PAGE_SIZE, crossRef.length)} dari {crossRef.length}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button onClick={() => setCrossRefPage(p => Math.max(1, p - 1))} disabled={crossRefPage === 1} style={{ display: 'flex', width: 30, height: 30, alignItems: 'center', justifyContent: 'center', border: '1px solid var(--color-border)', borderRadius: 8, background: 'var(--color-surface)', cursor: crossRefPage === 1 ? 'not-allowed' : 'pointer', opacity: crossRefPage === 1 ? 0.5 : 1 }}><ChevronLeft size={14} /></button>
                    <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Hal {crossRefPage} / {crossRefTotalPages}</span>
                    <button onClick={() => setCrossRefPage(p => Math.min(crossRefTotalPages, p + 1))} disabled={crossRefPage === crossRefTotalPages} style={{ display: 'flex', width: 30, height: 30, alignItems: 'center', justifyContent: 'center', border: '1px solid var(--color-border)', borderRadius: 8, background: 'var(--color-surface)', cursor: crossRefPage === crossRefTotalPages ? 'not-allowed' : 'pointer', opacity: crossRefPage === crossRefTotalPages ? 0.5 : 1 }}><ChevronRight size={14} /></button>
                  </div>
                </div>
              )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
