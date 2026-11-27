import { useEffect, useState, useSyncExternalStore } from 'react'
import { Database, ChevronLeft, ChevronRight } from 'lucide-react'
import {
  getLaporanOnboarding, getLaporanFollowUp, getLaporanTracker, getLaporanReturnAlert,
  getLaporanSegmentasi, getLaporanTodo, getLaporanPerformaCs, getCsDbImportHistory,
  exportToXLSX, fetchAllPages, getCompletionRate, type CsDbImportRow,
} from '../lib/laporanQueries'
import { SCHEDULE_LIST_PAGE_SIZE } from '../lib/scheduleQueries'
import { RETURN_ALERT_PAGE_SIZE } from '../lib/returnAlertQueries'
import { getDB } from '../lib/db'
import { subscribeActiveBrand, getActiveBrand, type Brand } from '../lib/brandStore'
import Select from '../components/Select'
import ExportXlsxButton from '../components/ExportXlsxButton'
import { assertExportSize } from '../lib/xlsxSave'
import DatePicker from '../components/DatePicker'
import { useNarrow } from '../lib/useNarrow'
import { Skeleton, SkeletonTableRows } from '../components/Skeleton'
import { cardStyle } from '../lib/styles'

const REPORTS = [
  { key: 'onboarding', label: 'A. Onboarding' },
  { key: 'followup', label: 'B. Follow Up Manual' },
  { key: 'tracker', label: 'C. Daily Tracker' },
  { key: 'return_alert', label: 'D. Return Alert' },
  { key: 'segmentasi', label: 'E. Segmentasi & RFM' },
  { key: 'todo', label: 'F. To Do' },
  { key: 'performa_cs', label: 'I. Performa CS' },
] as const
type ReportKey = typeof REPORTS[number]['key']
type ActiveKey = ReportKey | 'import_verifikasi'

export function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

function Chip({ label, value }: { label: string, value: string | number }) {
  return (
    <div style={{ padding: '8px 14px', borderRadius: 10, background: 'var(--color-surface-alt)' }}>
      <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--color-text-primary)' }}>{value}</div>
    </div>
  )
}

// Onboarding/follow_ups can run into six figures of rows on a mature install (188k/93k seen live)
// — loading that unpaginated froze Laporan entirely. Return alert can run into the thousands too
// (4475 seen live) — paginated for the same reason. The rest (tracker, segmentasi, todo,
// performa_cs) are aggregate/bounded-scale queries that stay small enough to load in full.
const PAGINATED_REPORTS = new Set<ReportKey>(['onboarding', 'followup', 'return_alert'])

function ReportPanel({ report, dateFrom, dateTo, brand, cs }: { report: ReportKey, dateFrom: string, dateTo: string, brand: Brand | null, cs: string }) {
  const [rows, setRows] = useState<unknown[]>([])
  const [total, setTotal] = useState<number | null>(null)
  const [page, setPage] = useState(0)
  const [completion, setCompletion] = useState<{ total: number, done: number, rate: number } | null>(null)
  const [loading, setLoading] = useState(true)
  const [exportProgress, setExportProgress] = useState('')
  const filters = { dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, brand: brand ?? undefined, cs: cs || undefined }
  const paginated = PAGINATED_REPORTS.has(report)
  const narrow = useNarrow()

  useEffect(() => { setPage(0) }, [report, dateFrom, dateTo, brand, cs])

  useEffect(() => {
    if (!brand) return
    setLoading(true)
    ;(async () => {
      if (report === 'onboarding') {
        const r = await getLaporanOnboarding(filters, page)
        setRows(r.rows); setTotal(r.total)
        setCompletion(await getCompletionRate('onboarding', brand))
      } else if (report === 'followup') {
        const r = await getLaporanFollowUp(filters, page)
        setRows(r.rows); setTotal(r.total)
        setCompletion(await getCompletionRate('follow_ups', brand))
      } else if (report === 'tracker') { setRows(await getLaporanTracker(filters)); setTotal(null); setCompletion(null) }
      else if (report === 'return_alert') {
        const r = await getLaporanReturnAlert(filters, page)
        setRows(r.rows); setTotal(r.total)
      }
      else if (report === 'segmentasi') { setRows(await getLaporanSegmentasi(filters)); setTotal(null); setCompletion(null) }
      else if (report === 'performa_cs') { setRows(await getLaporanPerformaCs(brand, dateFrom || undefined, dateTo || undefined)); setTotal(null); setCompletion(null) }
      else { setRows(await getLaporanTodo(filters)); setTotal(null); setCompletion(null) }
      setLoading(false)
    })()
  }, [report, dateFrom, dateTo, brand, cs, page])

  async function handleExport() {
    if (paginated) assertExportSize(total ?? 0)
    const filename = `laporan_${report}_${new Date().toISOString().slice(0, 10)}.xlsx`
    const onProgress = (done: number, t: number) => setExportProgress(t > 0 ? `${Math.round(done / t * 100)}%` : '')
    try {
      if (report === 'onboarding' || report === 'followup') {
        const fetchPage = report === 'onboarding' ? getLaporanOnboarding : getLaporanFollowUp
        const allRows = await fetchAllPages((p, size) => fetchPage(filters, p, size), onProgress)
        await exportToXLSX(allRows as unknown as Record<string, unknown>[], filename, report)
      } else if (report === 'return_alert') {
        const allRows = await fetchAllPages((p, size) => getLaporanReturnAlert(filters, p, size), onProgress)
        await exportToXLSX(allRows as unknown as Record<string, unknown>[], filename, report)
      } else {
        await exportToXLSX(rows as Record<string, unknown>[], filename, report)
      }
    } finally {
      setExportProgress('')
    }
  }

  if (loading) return (
    <div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
        <Skeleton style={{ width: 90, height: 46, borderRadius: 10 }} />
        <Skeleton style={{ width: 90, height: 46, borderRadius: 10 }} />
      </div>
      <div style={{ ...cardStyle, padding: 4, overflowX: 'auto' }}>
        <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
          <tbody><SkeletonTableRows cols={5} /></tbody>
        </table>
      </div>
    </div>
  )

  const pageSize = report === 'return_alert' ? RETURN_ALERT_PAGE_SIZE : SCHEDULE_LIST_PAGE_SIZE
  const pageCount = paginated ? Math.max(1, Math.ceil((total ?? 0) / pageSize)) : 1

  return (
    <div>
      {/* Layar sempit (desain HP v2): completion rate jadi kartu utama dengan progress bar. */}
      {narrow && completion && (
        <div style={{ ...cardStyle, boxShadow: 'none', padding: 18, marginBottom: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)' }}>Completion rate</span>
            <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}><b style={{ color: 'var(--color-text-primary)' }}>{completion.done}</b> selesai dari <b style={{ color: 'var(--color-text-primary)' }}>{paginated ? (total ?? 0) : rows.length}</b></span>
          </div>
          <div style={{ fontSize: 32, fontWeight: 700, lineHeight: 1, color: 'var(--color-text-primary)' }}>{completion.rate}%</div>
          <div aria-hidden="true" style={{ height: 10, borderRadius: 5, background: 'var(--color-surface-alt)', overflow: 'hidden' }}>
            <div style={{ width: `${Math.min(100, Number(completion.rate) || 0)}%`, height: '100%', borderRadius: 5, background: 'var(--color-primary)' }} />
          </div>
        </div>
      )}
      <div style={{ display: narrow && completion ? 'none' : 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
        <Chip label="Total" value={paginated ? (total ?? 0) : rows.length} />
        {completion && <Chip label="Completion Rate" value={`${completion.rate}%`} />}
        {completion && <Chip label="Selesai" value={completion.done} />}
      </div>

      <div style={{ ...cardStyle, padding: 4, marginBottom: 12, overflowX: 'auto' }}>
        {rows.length === 0 ? (
          <div style={{ padding: 32, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Tidak ada data.</div>
        ) : report === 'onboarding' || report === 'followup' ? (
          <Table headers={['Customer', 'HP', 'Stage', 'Jatuh Tempo', 'Status']} rows={(rows as any[]).map(r => [r.customer_name, r.customer_phone, `Day ${r.stage}`, r.scheduled_date?.slice(0, 10), r.status])} />
        ) : report === 'tracker' ? (
          <Table headers={['Tanggal', 'Customer', 'HP', 'Channel', 'Status']} rows={(rows as any[]).map(r => [r.track_date, r.customer_name, r.customer_phone, r.channel, r.status])} />
        ) : report === 'return_alert' ? (
          <Table headers={['Customer', 'HP', 'Kategori', 'Total', 'Ditangani']} rows={(rows as any[]).map(r => [r.customer_name, r.customer_phone, r.category, rupiah(r.total ?? 0), r.is_handled ? 'Ya' : 'Belum'])} />
        ) : report === 'segmentasi' ? (
          <Table headers={['Segmen', 'Jumlah', 'Persentase', 'Avg Spend']} rows={(rows as any[]).map(r => [r.segment, r.count, `${r.percentage}%`, rupiah(r.avg_spend)])} />
        ) : report === 'performa_cs' ? (
          <Table headers={['CS', 'Total Customer', 'GMV', 'Jumlah Order', 'Conversion Rate', 'Closing Rate (Self-Report)', 'Onboarding Done%', 'FU Done%', 'Tracker Consistency%', 'Last Export']} rows={(rows as any[]).map(r => [r.cs, r.total_customer, rupiah(r.gmv), r.order_count, `${r.conversion_rate}%`, `${r.closing_rate}%`, `${r.onboarding_done_pct}%`, `${r.fu_done_pct}%`, `${r.tracker_consistency_pct}%`, r.last_export_date?.slice(0, 10) ?? '—'])} />
        ) : (
          <Table headers={['Judul', 'Deadline', 'Prioritas', 'Status', 'Jumlah Customer']} rows={(rows as any[]).map(r => [r.title, r.deadline ?? '—', r.priority, r.status, r.customer_count])} />
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={narrow ? { width: '100%' } : undefined}>
          <ExportXlsxButton onExport={handleExport} disabled={rows.length === 0} progress={exportProgress} style={narrow ? { height: 44, fontSize: 14, width: '100%', justifyContent: 'center' } : undefined} />
        </div>
        {paginated && pageCount > 1 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>
            <span>{page * pageSize + 1}–{page * pageSize + rows.length} dari {total}</span>
            <button onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0} style={{
              display: 'flex', alignItems: 'center', gap: 4, height: narrow ? 44 : 32, padding: '0 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
              cursor: page === 0 ? 'default' : 'pointer', fontFamily: 'inherit',
              border: '1px solid var(--color-border)', background: 'var(--color-surface)',
              color: page === 0 ? 'var(--color-text-muted)' : 'var(--color-text-primary)', opacity: page === 0 ? 0.5 : 1,
            }}><ChevronLeft size={14} />Prev</button>
            <span>Hal {page + 1} / {pageCount}</span>
            <button onClick={() => setPage(p => Math.min(pageCount - 1, p + 1))} disabled={page >= pageCount - 1} style={{
              display: 'flex', alignItems: 'center', gap: 4, height: narrow ? 44 : 32, padding: '0 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
              cursor: page >= pageCount - 1 ? 'default' : 'pointer', fontFamily: 'inherit',
              border: '1px solid var(--color-border)', background: 'var(--color-surface)',
              color: page >= pageCount - 1 ? 'var(--color-text-muted)' : 'var(--color-text-primary)', opacity: page >= pageCount - 1 ? 0.5 : 1,
            }}>Next<ChevronRight size={14} /></button>
          </div>
        )}
      </div>
    </div>
  )
}

function Table({ headers, rows }: { headers: string[], rows: unknown[][] }) {
  const narrow = useNarrow()
  // Layar sempit: tabel 5-10 kolom tidak muat, jadi tiap baris jadi kartu. Kolom pertama jadi judul,
  // kolom lain tampil sebagai pasangan label dan nilai.
  if (narrow) {
    // Kolom Status jadi badge di samping judul supaya terbaca sekilas.
    const statusIdx = headers.indexOf('Status')
    const statusTone = (v: string) => /^(done|sudah|selesai|ditangani)/i.test(v)
      ? { bg: 'var(--color-success-subtle)', fg: 'var(--color-success)' }
      : { bg: 'var(--color-surface-alt)', fg: 'var(--color-text-secondary)' }
    return (
      <div>
        {rows.map((row, i) => {
          const status = statusIdx > 0 ? String(row[statusIdx]) : null
          const tone = status ? statusTone(status) : null
          return (
            <div key={i} style={{ padding: '12px 14px', borderTop: i ? '1px solid var(--color-border)' : 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                <div style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: 600, color: 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>{String(row[0])}</div>
                {status && tone && <span style={{ flexShrink: 0, padding: '2px 8px', borderRadius: 6, background: tone.bg, color: tone.fg, fontSize: 12, fontWeight: 700 }}>{status}</span>}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px 12px', fontSize: 13 }}>
                {row.slice(1).map((cell, j) => j + 1 === statusIdx ? null : (
                  <div key={j} style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{headers[j + 1]}</div>
                    <div style={{ color: 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>{String(cell)}</div>
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    )
  }
  return (
    <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
      <thead>
        <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
          {headers.map(h => <th key={h} style={{ padding: '8px 10px', fontWeight: 600 }}>{h}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} style={{ borderTop: '1px solid var(--color-border)' }}>
            {row.map((cell, j) => <td key={j} style={{ padding: '10px' }}>{String(cell)}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function ImportVerifikasiSection() {
  const [history, setHistory] = useState<CsDbImportRow[]>([])

  useEffect(() => { getCsDbImportHistory().then(setHistory) }, [])

  return (
    <div style={{ ...cardStyle, padding: 22, borderLeft: '4px solid var(--color-primary)' }}>
      <h2 style={{ fontSize: 17, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 4px' }}>Import .db &amp; Verifikasi</h2>
      <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '0 0 18px' }}>Semua file .db yang pernah diimport dari CS.</p>

      {history.length === 0 ? (
        <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Belum ada import .db.</div>
      ) : (
        <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>CS</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>Filename</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>Tanggal</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>Status</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>Rows Merged</th>
            </tr>
          </thead>
          <tbody>
            {history.map(h => (
              <tr key={h.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                <td style={{ padding: '10px', fontWeight: 600 }}>{h.cs_name ?? '—'}</td>
                <td style={{ padding: '10px' }}>{h.filename}</td>
                <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{h.imported_at}</td>
                <td style={{ padding: '10px' }}>
                  <span style={{
                    padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700,
                    background: h.is_valid ? 'var(--color-success-subtle)' : 'var(--color-danger-subtle)',
                    color: h.is_valid ? 'var(--color-success)' : 'var(--color-danger)',
                  }}>{h.is_valid ? 'Terverifikasi' : 'Hash Tidak Cocok'}</span>
                </td>
                <td style={{ padding: '10px' }}>{h.rows_merged}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

export default function Laporan() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [active, setActive] = useState<ActiveKey>('onboarding')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [cs, setCs] = useState('')
  const [csOptions, setCsOptions] = useState<string[]>([])
  const narrow = useNarrow()

  useEffect(() => {
    setCs('')
    if (!brand) { setCsOptions([]); return }
    (async () => {
      const d = getDB()
      const rows = await d.select<{ name: string }[]>(
        `SELECT cs_retention_name as name FROM orders WHERE cs_retention_name IS NOT NULL AND brand=$1 AND order_at >= date('now','-12 months')
         GROUP BY cs_retention_name HAVING COUNT(*) >= 5
         UNION SELECT DISTINCT cs_retention_name as name FROM cs_new_mappings WHERE is_active=1 AND brand=$1`,
        [brand]
      )
      setCsOptions(rows.map(r => r.name).filter(Boolean).sort())
    })()
  }, [brand])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', flexDirection: narrow ? 'column' : 'row', gap: narrow ? 12 : 20 }}>
        {/* Layar sempit: daftar jenis laporan jadi satu baris yang bisa digeser, di atas isi laporan. */}
        <div style={narrow
          ? { ...cardStyle, padding: 6, display: 'flex', gap: 4, overflowX: 'auto' }
          : { ...cardStyle, width: 'min(220px, calc(100vw - 32px))', flexShrink: 0, padding: 12 }}>
          {!narrow && <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-muted)', padding: '6px 12px 10px' }}>Jenis Laporan</div>}
          <div style={{ display: 'flex', flexDirection: narrow ? 'row' : 'column', gap: narrow ? 4 : 2 }}>
            {REPORTS.map(r => (
              <button key={r.key} onClick={() => setActive(r.key)} aria-pressed={active === r.key} style={{
                minHeight: narrow ? 44 : undefined, whiteSpace: narrow ? 'nowrap' : undefined, flexShrink: 0,
                textAlign: 'left', padding: '10px 12px', borderRadius: 9, border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                fontSize: 13, fontWeight: active === r.key ? 600 : 500,
                background: active === r.key ? 'var(--color-primary-subtle)' : 'transparent',
                color: active === r.key ? 'var(--color-primary)' : 'var(--color-text-secondary)',
              }}>{r.label}</button>
            ))}
          </div>
          <div style={narrow
            ? { borderLeft: '1px solid var(--color-border)', marginLeft: 4, paddingLeft: 4, flexShrink: 0 }
            : { borderTop: '1px solid var(--color-border)', marginTop: 12, paddingTop: 12 }}>
            <button onClick={() => setActive('import_verifikasi')} aria-pressed={active === 'import_verifikasi'} style={{
              minHeight: narrow ? 44 : undefined, whiteSpace: narrow ? 'nowrap' : undefined,
              display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '10px 12px',
              borderRadius: 9, border: 'none', cursor: 'pointer', fontFamily: 'inherit',
              fontSize: 13, fontWeight: active === 'import_verifikasi' ? 600 : 500,
              background: active === 'import_verifikasi' ? 'var(--color-primary-subtle)' : 'transparent',
              color: active === 'import_verifikasi' ? 'var(--color-primary)' : 'var(--color-text-secondary)',
            }}><Database size={14} /> Import .db &amp; Verifikasi</button>
          </div>
        </div>

        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {active === 'import_verifikasi' ? (
            <ImportVerifikasiSection />
          ) : (
            <>
              <div style={{ ...cardStyle, padding: narrow ? 10 : 14, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <DatePicker value={dateFrom} onChange={setDateFrom} style={narrow ? { height: 44, flex: '1 1 130px', minWidth: 0 } : { height: 38, width: 150 }} />
                <DatePicker value={dateTo} onChange={setDateTo} style={narrow ? { height: 44, flex: '1 1 130px', minWidth: 0 } : { height: 38, width: 150 }} />
                {active !== 'performa_cs' && (
                  <Select value={cs} onChange={setCs} style={narrow ? { height: 44, flex: '1 1 100%', minWidth: 0 } : { height: 38, width: 170 }} searchable placeholder="Semua CS">
                    <option value="">Semua CS</option>
                    {csOptions.map(c => <option key={c} value={c}>{c}</option>)}
                  </Select>
                )}
              </div>

              <ReportPanel report={active} dateFrom={dateFrom} dateTo={dateTo} brand={brand} cs={cs} />
            </>
          )}
        </div>
      </div>
    </div>
  )
}
