import { useEffect, useState, useSyncExternalStore } from 'react'
import * as XLSX from 'xlsx'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { ChevronLeft, ChevronRight, Download, Phone } from 'lucide-react'
import { qs } from '../web/api'
import {
  getEverproBlasts, getEverproSummary, getEverproCampaigns, getBlastedNotClosing, getBlastCsPrefixes,
  type EverproBlastRow, type EverproSummary, type EverproCampaignRow, type CrossReferenceRow, type EverproFilters,
} from '../lib/everproQueries'
import { computeRoas, getEverproDataRange, type RoasSummary } from '../lib/roasEngine'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import Select from '../components/Select'
import DatePicker from '../components/DatePicker'
import EverproReadStatusPanel from '../components/EverproReadStatusPanel'
import { SkeletonTableRows } from '../components/Skeleton'
import StatCard from '../components/StatCard'
import Pager, { pageSlice } from '../components/Pager'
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

// Same attribution window as the Dashboard's Everpro ROAS and Kirimdev Blast, so the numbers compare.
const ROAS_WINDOW_DAYS = 14
const fmt = (n: number | undefined) => (n ?? 0).toLocaleString('id-ID')
const num = { padding: '10px', textAlign: 'right' } as const
const today = () => new Date().toLocaleDateString('sv-SE')

function formatCurrency(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

export default function EverproBlast() {
  const activeBrand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [mode, setMode] = useState<Mode>('semua')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [broadcastName, setBroadcastName] = useState('')
  const [status, setStatus] = useState('')
  const [cs, setCs] = useState('')
  const [campaigns, setCampaigns] = useState<EverproCampaignRow[]>([])
  const [campaignPage, setCampaignPage] = useState(1)
  const [roas, setRoas] = useState<RoasSummary | null>(null)
  const [roasPeriod, setRoasPeriod] = useState<{ from: string, to: string } | null>(null)
  const [roasLoading, setRoasLoading] = useState(true)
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

  useEffect(() => {
    if (!activeBrand) return
    let cancelled = false
    setLoading(true)
    const filters: EverproFilters = { dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, broadcastName: broadcastName || undefined, status: status || undefined, csPrefix: cs || undefined, brand: activeBrand }
    ;(async () => {
      const [r, sm, c] = await Promise.all([getEverproBlasts(filters), getEverproSummary(filters), getEverproCampaigns(filters)])
      if (cancelled) return
      setRows(r); setSummary(sm); setCampaigns(c)
      setPage(1); setCampaignPage(1); setLoading(false)
    })()
    return () => { cancelled = true }
  }, [dateFrom, dateTo, broadcastName, status, cs, activeBrand])

  // ROAS reads every blast and order in the period (over 10 s for all Amura data), so it loads on
  // its own and the tables above do not wait for it. It only follows brand and dates.
  useEffect(() => {
    if (!activeBrand) return
    let cancelled = false
    setRoasLoading(true)
    ;(async () => {
      const range = await getEverproDataRange(activeBrand)
      // With no dates picked, ROAS covers all Everpro data FT holds for this brand, like Kirimdev Blast.
      const from = dateFrom || range.minDate || today()
      const to = dateTo || today()
      const ro = await computeRoas({ from, to, windowDays: ROAS_WINDOW_DAYS, brand: activeBrand })
      if (cancelled) return
      setRoas(ro); setRoasPeriod({ from, to }); setRoasLoading(false)
    })()
    return () => { cancelled = true }
  }, [dateFrom, dateTo, activeBrand])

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

  async function handleExportCampaigns() {
    const ws = XLSX.utils.json_to_sheet(campaigns.map(c => ({
      Kampanye: c.campaign ?? '(tanpa nama broadcast)', CS: c.cs_name ?? '', Kategori: c.category ?? 'belum ditag', 'Tanggal Kirim': c.send_date ?? '',
      Total: c.total, Read: c.read, 'Delivered (belum read)': c.delivered, 'Success (belum delivered)': c.success, Gagal: c.failed, 'Cocok ke Customer': c.matched,
    })))
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Kampanye')
    const dest = await save({ defaultPath: 'everpro_kampanye.xlsx', filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
    if (!dest) return
    await writeFile(dest, new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })))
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
        <Select value={cs} onChange={setCs} style={{ height: 38, width: 180 }}>
          <option value="">Semua CS</option>
          {crossRefCsOptions.map(c => <option key={c} value={c}>{c}</option>)}
        </Select>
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
          <ExportXlsxButton onExport={handleExportCampaigns} disabled={campaigns.length === 0} label={`Kampanye (${campaigns.length})`} style={{ height: 38, cursor: campaigns.length === 0 ? 'not-allowed' : 'pointer' }} />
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

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 14 }}>
        <StatCard label="Total Blast" value={fmt(summary.total)} loading={loading} />
        <StatCard label="Terkirim" value={fmt(summary.terkirim)} loading={loading} />
        <StatCard label="Gagal" value={fmt(summary.gagal)} loading={loading} />
        <StatCard label="Cocok ke Customer" value={fmt(summary.cocok)} loading={loading} />
      </div>

      <div style={{ ...cardStyle, padding: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>ROAS Everpro</div>
        <div style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '4px 0 12px' }}>
          {roasPeriod && !roasLoading ? `Blast ${roasPeriod.from} s.d. ${roasPeriod.to}. ` : ''}
          Order dihitung kalau blast Everpro terakhir sebelum order jatuh dalam {ROAS_WINDOW_DAYS} hari. Tarif per pesan memakai Pengaturan &gt; Biaya Blast. Angkanya sama dengan ROAS blast di Dashboard untuk periode yang sama; filter CS, broadcast, dan status tidak ikut.
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 14 }}>
          <StatCard label="Biaya Blast" value={formatCurrency(roas?.cost ?? 0)} sub={`${fmt(roas?.billedBlastCount)} pesan ditagih`} loading={roasLoading} />
          <StatCard label="Omzet Teratribusi" value={formatCurrency(roas?.revenue ?? 0)} sub={`${fmt(roas?.attributedOrderCount)} order`} loading={roasLoading} />
          <StatCard label="ROAS" value={roas?.roas == null ? '-' : `${roas.roas.toFixed(1)}x`} loading={roasLoading} />
        </div>
        {!roasLoading && (roas?.uncategorizedBlastCount ?? 0) > 0 && (
          <div style={{ fontSize: 11, color: 'var(--color-warning)', marginTop: 10 }}>
            {fmt(roas?.uncategorizedBlastCount)} pesan broadcast "Survey..." belum masuk biaya. Tag di Pengaturan kalau seharusnya dihitung.
          </div>
        )}
      </div>

      <div style={{ ...cardStyle, padding: 4 }}>
        <div style={{ padding: '12px 10px 4px', fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>Kampanye</div>
        <div style={{ fontSize: 11, color: 'var(--color-text-muted)', padding: '0 10px 8px' }}>
          Satu baris per nama broadcast Everpro. Klik kampanye untuk melihat penerimanya di Detail per Penerima.
        </div>
        {!loading && campaigns.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Belum ada blast Everpro untuk filter ini.</div>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <th style={{ padding: '8px 10px', fontWeight: 600 }}>Kampanye</th>
                    <th style={{ padding: '8px 10px', fontWeight: 600 }}>Kategori</th>
                    {['Total', 'Read', 'Delivered', 'Success', 'Gagal', 'Cocok'].map(h => <th key={h} style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {loading ? <SkeletonTableRows cols={8} /> : pageSlice(campaigns, campaignPage).map(c => (
                    <tr key={c.campaign ?? '(tanpa nama)'} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td style={{ padding: '10px' }}>
                        {c.campaign ? (
                          <button type="button" onClick={() => setBroadcastName(c.campaign ?? '')} title="Tampilkan penerima kampanye ini" style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', textAlign: 'left' }}>{c.campaign}</button>
                        ) : <span style={{ fontWeight: 600, color: 'var(--color-text-secondary)' }}>(tanpa nama broadcast)</span>}
                        <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{[c.cs_name, c.send_date].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{c.category ?? 'belum ditag'}</td>
                      <td style={num}>{fmt(c.total)}</td>
                      <td style={num}>{fmt(c.read)}</td>
                      <td style={num}>{fmt(c.delivered)}</td>
                      <td style={num}>{fmt(c.success)}</td>
                      <td style={num}>{fmt(c.failed)}</td>
                      <td style={num}>{fmt(c.matched)}</td>
                    </tr>
                  ))}
                </tbody>
              </table></CardTable>
            </div>
            {!loading && <Pager page={campaignPage} total={campaigns.length} onPage={setCampaignPage} />}
          </>
        )}
      </div>

      <div style={{ ...cardStyle, padding: 4 }}>
        <div style={{ padding: '12px 10px 4px', fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>Detail per Penerima</div>
        <div style={{ fontSize: 11, color: 'var(--color-text-muted)', padding: '0 10px 8px' }}>
          500 pesan terbaru sesuai filter, satu baris per penerima.
        </div>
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
