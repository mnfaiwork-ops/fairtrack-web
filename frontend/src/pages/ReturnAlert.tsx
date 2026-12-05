import { useEffect, useState, useSyncExternalStore } from 'react'
import { Truck, AlertTriangle, CheckCircle2, X, Search, Copy, Check, ChevronLeft, ChevronRight, BarChart3, ListFilter } from 'lucide-react'
import { getReturnAlerts, getAttemptCounts, markHandled, RETURN_ALERT_PAGE_SIZE, type ReturnAlertRow, type ReturnCategory, type ReturnResolution } from '../lib/returnAlertQueries'
import { getReturnAnalytics, type ReturnAnalyticsData, type ReturnAnalyticsPeriod } from '../lib/returnAnalyticsQueries'
import { getDB } from '../lib/db'
import { exportToXLSX } from '../lib/laporanQueries'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import Select from '../components/Select'
import DatePicker from '../components/DatePicker'
import { SkeletonCards, Skeleton } from '../components/Skeleton'
import ReturnAnalyticsPanel from '../components/ReturnAnalyticsPanel'
import ReturnDailyPerCs from '../components/ReturnDailyPerCs' // khusus web
import { cardStyle, primaryBtnStyle, ghostBtnStyle, textareaStyle, labelStyle, inputStyle } from '../lib/styles'
import ExportXlsxButton from '../components/ExportXlsxButton'

const CATEGORY_META: Record<ReturnCategory, { label: string, bg: string, color: string }> = {
  problem: { label: 'Bermasalah di Jalan', bg: 'var(--color-warning-subtle)', color: 'var(--color-warning)' },
  return_process: { label: 'Dalam Proses Return', bg: 'var(--color-danger-subtle)', color: 'var(--color-danger)' },
  returned: { label: 'Sudah Kembali Gudang', bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' },
}

const RESOLUTION_META: Record<ReturnResolution, { label: string, bg: string, color: string }> = {
  delivered: { label: 'Terkirim ke Customer', bg: 'var(--color-success-subtle)', color: 'var(--color-success)' },
  returned_warehouse: { label: 'Kembali ke Gudang', bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' },
  delivery_attempt: { label: 'Percobaan Pengiriman', bg: 'var(--color-warning-subtle)', color: 'var(--color-warning)' },
}

function rupiah(n: number | null): string {
  if (n == null) return '—'
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

/**
 * Age of the case in days, counted from the ORDER date.
 *
 * Not from `detected_at`, which is when an import happened to write the row rather than when the
 * package got into trouble: on the live database 564 open `problem` alerts share 2026-08-04
 * purely because that is the day a backlog was imported, and a badge built on it would tell CS
 * that a fresh case is five weeks old. `returnReasonQueries.ts` documents the same trap for its
 * month axis. `complete_date` is no use either — null on the overwhelming majority of rows.
 */
function ageInDays(orderAt: string | null): number | null {
  if (!orderAt) return null
  const then = new Date(orderAt.slice(0, 10))
  if (Number.isNaN(then.getTime())) return null
  const today = new Date()
  const days = Math.floor((Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
    - Date.UTC(then.getFullYear(), then.getMonth(), then.getDate())) / 86400000)
  return days >= 0 ? days : null
}

/**
 * Colour only, no behaviour. The 3-day and 7-day marks come from the cohort curve — the first
 * `request_return` appears on day 7, so the window in which a parcel can still be saved sits
 * below that — but they are a reading aid here, not an escalation rule. Wiring them to a
 * notification or a Lead worklist is deliberately NOT part of this change: 2.145 of the currently
 * open `problem` alerts are already past 14 days, so switching on an alarm at 3 days would fire
 * on the entire backlog at once. That needs a call on how to treat the backlog first.
 */
function ageStyle(days: number): { bg: string, color: string } {
  if (days > 7) return { bg: 'var(--color-danger-subtle)', color: 'var(--color-danger)' }
  if (days > 3) return { bg: 'var(--color-warning-subtle)', color: 'var(--color-warning)' }
  return { bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' }
}

function PhoneCopy({ phone }: { phone: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      onClick={() => { navigator.clipboard.writeText(phone); setCopied(true); setTimeout(() => setCopied(false), 1500) }}
      title="Salin nomor"
      style={{
        fontSize: 12, color: copied ? 'var(--color-success)' : 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', gap: 4,
        border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', fontFamily: 'inherit',
      }}
    >
      {copied ? <Check size={11} /> : <Copy size={11} />}{phone}
    </button>
  )
}

function HandleDialog({ onConfirm, onCancel }: { onConfirm: (note: string, resolution: ReturnResolution) => void, onCancel: () => void }) {
  const [note, setNote] = useState('')
  const [resolution, setResolution] = useState<ReturnResolution | ''>('')
  // A delivery attempt leaves the alert open, so the note is the only record of what was tried —
  // same rule fairtrack-cs enforces on its side.
  const noteRequired = resolution === 'delivery_attempt'
  const canConfirm = resolution !== '' && (!noteRequired || note.trim() !== '')
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }} onClick={onCancel}>
      <div style={{ ...cardStyle, width: 'min(400px, calc(100vw - 32px))', padding: 24 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 18 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>Tandai Ditangani</h2>
          <button onClick={onCancel} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}><X size={18} /></button>
        </div>
        <label style={labelStyle}>Status Akhir Retur</label>
        <Select value={resolution} onChange={v => setResolution(v as ReturnResolution | '')} style={{ marginBottom: 20 }} placeholder="Pilih status akhir...">
          <option value="">Pilih status akhir...</option>
          <option value="delivery_attempt">Percobaan Pengiriman (alert tetap terbuka)</option>
          <option value="delivered">Terkirim ke Customer</option>
          <option value="returned_warehouse">Kembali ke Gudang</option>
        </Select>
        <label style={labelStyle}>Catatan Penanganan{noteRequired ? ' (wajib)' : ''}</label>
        <textarea value={note} onChange={e => setNote(e.target.value)} style={{ ...textareaStyle, marginBottom: 20 }} placeholder={noteRequired ? 'Percobaan ke berapa, kendalanya apa...' : 'Opsional'} />
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCancel} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center' }}>Batal</button>
          <button onClick={() => canConfirm && resolution && onConfirm(note, resolution)} disabled={!canConfirm} style={{ ...primaryBtnStyle, flex: 1, opacity: canConfirm ? 1 : 0.5, cursor: canConfirm ? 'pointer' : 'not-allowed' }}>Tandai Ditangani</button>
        </div>
      </div>
    </div>
  )
}

const PERIOD_LABELS: Record<ReturnAnalyticsPeriod, string> = {
  '30d': '30 Hari Terakhir',
  '90d': '90 Hari Terakhir',
  '180d': '6 Bulan Terakhir',
  all: 'Semua Data',
}

export default function ReturnAlert() {
  const activeBrand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [view, setView] = useState<'analytics' | 'list'>('analytics')
  const [period, setPeriod] = useState<ReturnAnalyticsPeriod>('30d')
  const [analytics, setAnalytics] = useState<ReturnAnalyticsData | null>(null)
  const [analyticsLoading, setAnalyticsLoading] = useState(true)

  const [category, setCategory] = useState<ReturnCategory | ''>('')
  const [statusFilter, setStatusFilter] = useState<'belum' | 'sudah' | ''>('belum')
  const [search, setSearch] = useState('')
  const [cs, setCs] = useState('')
  const [csOptions, setCsOptions] = useState<string[]>([])
  const [courier, setCourier] = useState('')
  const [courierOptions, setCourierOptions] = useState<string[]>([])
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [rows, setRows] = useState<ReturnAlertRow[]>([])
  // Delivery attempts already logged for each row's order, from return_handling_events. Fetched
  // beside the list rather than joined into it so the list query stays untouched — and so a
  // database whose CS reports predate the event log simply renders no badges.
  const [attempts, setAttempts] = useState<Map<number, number>>(new Map())
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(true)
  const [handlingRow, setHandlingRow] = useState<ReturnAlertRow | null>(null)

  useEffect(() => {
    setCs('')
    setCourier('')
    if (!activeBrand) { setCsOptions([]); setCourierOptions([]); return }
    (async () => {
      const d = getDB()
      const [csRows, courierRows] = await Promise.all([
        d.select<{ name: string }[]>(
          `SELECT cs_retention_name as name FROM orders WHERE cs_retention_name IS NOT NULL AND brand=$1 AND order_at >= date('now','-12 months')
           GROUP BY cs_retention_name HAVING COUNT(*) >= 5
           UNION SELECT DISTINCT cs_retention_name as name FROM cs_new_mappings WHERE is_active=1 AND brand=$1`,
          [activeBrand]
        ),
        d.select<{ name: string }[]>(
          `SELECT DISTINCT COALESCE(NULLIF(trim(o.courier), ''), 'Tidak diketahui') AS name
             FROM return_alerts ra JOIN orders o ON o.id = ra.order_id
            WHERE o.brand = $1
            ORDER BY name ASC`,
          [activeBrand]
        ),
      ])
      setCsOptions(csRows.map(row => row.name).filter(Boolean).sort())
      setCourierOptions(courierRows.map(row => row.name).filter(Boolean))
    })()
  }, [activeBrand])

  useEffect(() => {
    if (!activeBrand) { setAnalytics(null); setAnalyticsLoading(false); return }
    let cancelled = false
    setAnalyticsLoading(true)
    getReturnAnalytics(activeBrand, period)
      .then(res => { if (!cancelled) setAnalytics(res) })
      .catch(() => { if (!cancelled) setAnalytics(null) })
      .finally(() => { if (!cancelled) setAnalyticsLoading(false) })
    return () => { cancelled = true }
  }, [activeBrand, period])

  const filters = {
    category: category || undefined,
    brand: activeBrand ?? undefined,
    isHandled: statusFilter === '' ? undefined : statusFilter === 'sudah',
    search: search.trim() || undefined,
    cs: cs || undefined,
    courier: courier || undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
  }

  async function load(p: number) {
    setLoading(true)
    const r = await getReturnAlerts(filters, p)
    setRows(r.rows)
    setAttempts(await getAttemptCounts(r.rows.map(x => x.id)))
    setTotal(r.total)
    setLoading(false)
  }

  useEffect(() => { setPage(0) }, [category, activeBrand, statusFilter, search, cs, courier, dateFrom, dateTo])
  useEffect(() => { load(page) }, [category, activeBrand, statusFilter, search, cs, courier, dateFrom, dateTo, page])

  const pageCount = Math.max(1, Math.ceil(total / RETURN_ALERT_PAGE_SIZE))

  function handleSearchChange(value: string) {
    const wasEmpty = search.trim() === ''
    const isEmpty = value.trim() === ''
    if (wasEmpty && !isEmpty) setStatusFilter('')
    else if (!wasEmpty && isEmpty) setStatusFilter('belum')
    setSearch(value)
  }

  function handleDrillDown(target: { cs?: string, courier?: string }) {
    setCs(target.cs ?? '')
    setCourier(target.courier ?? '')
    setStatusFilter('')
    setCategory('')
    setDateFrom('')
    setDateTo('')
    setView('list')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function handleConfirm(note: string, resolution: ReturnResolution) {
    if (!handlingRow) return
    await markHandled(handlingRow.id, note, resolution)
    setHandlingRow(null)
    await load(page)
  }

  async function handleExport() {
    const { rows: allRows } = await getReturnAlerts(filters, 0, Math.max(total, 1))
    const data = allRows.map(r => ({
      Nama: r.customer_name, HP: r.customer_phone, Alamat: r.customer_address,
      Kategori: CATEGORY_META[r.category].label,
      Status: r.is_handled ? 'Sudah Ditangani' : 'Belum Ditangani',
      'Status Retur': r.resolution ? RESOLUTION_META[r.resolution].label : '—',
      Produk: r.product_summary, Total: r.total, AWB: r.awb,
      Kurir: [r.courier, r.courier_services].filter(Boolean).join(' '),
      'Alasan Return': r.reason_return, 'Catatan Order': r.order_note, 'Catatan Penanganan': r.handling_note,
      CS: r.cs_retention_name, Brand: r.brand,
      'Tanggal Order': r.order_at?.slice(0, 10), 'Terdeteksi': r.detected_at?.slice(0, 10),
      'Umur (hari)': ageInDays(r.order_at) ?? '',
    }))
    await exportToXLSX(data, `return_alert_${new Date().toISOString().slice(0, 10)}.xlsx`, 'return_alert')
  }

  const brandLabel = activeBrand ? activeBrand.charAt(0).toUpperCase() + activeBrand.slice(1) : ''

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Header & View Switcher */}
      <div style={{
        ...cardStyle,
        padding: '14px 18px',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 12,
      }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)' }}>
            {view === 'analytics'
              ? `Analisis Retur — ${brandLabel} (${PERIOD_LABELS[period]})`
              : `Daftar Return Alert — ${brandLabel}`}
          </h2>
          <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--color-text-muted)' }}>
            {view === 'analytics'
              ? 'Perbandingan rasio retur terhadap total order per CS, performa ekspedisi, dan matriks kombinasi CS × Ekspedisi'
              : 'Pantau, filter, dan tandai penanganan paket bermasalah atau dalam proses retur'}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{
            display: 'inline-flex', gap: 4, background: 'var(--color-surface-alt)',
            padding: 3, borderRadius: 9, border: '1px solid var(--color-border)',
          }}>
            <button
              type="button"
              onClick={() => setView('analytics')}
              style={{
                border: 'none', borderRadius: 7, padding: '6px 12px', fontSize: 12, fontWeight: 600,
                cursor: 'pointer', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 6,
                background: view === 'analytics' ? 'var(--color-primary)' : 'transparent',
                color: view === 'analytics' ? '#fff' : 'var(--color-text-secondary)',
              }}
            >
              <BarChart3 size={14} /> Analisis &amp; Insight
            </button>
            <button
              type="button"
              onClick={() => setView('list')}
              style={{
                border: 'none', borderRadius: 7, padding: '6px 12px', fontSize: 12, fontWeight: 600,
                cursor: 'pointer', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 6,
                background: view === 'list' ? 'var(--color-primary)' : 'transparent',
                color: view === 'list' ? '#fff' : 'var(--color-text-secondary)',
              }}
            >
              <ListFilter size={14} /> Daftar Alert ({total.toLocaleString('id-ID')})
            </button>
          </div>

          {view === 'analytics' && (
            <Select
              value={period}
              onChange={v => setPeriod(v as ReturnAnalyticsPeriod)}
              style={{ width: 165 }}
            >
              <option value="30d">30 Hari Terakhir</option>
              <option value="90d">90 Hari Terakhir</option>
              <option value="180d">6 Bulan Terakhir</option>
              <option value="all">Semua Data</option>
            </Select>
          )}
        </div>
      </div>

      {view === 'analytics' && activeBrand && <ReturnDailyPerCs brand={activeBrand} />}
      {view === 'analytics' ? (
        analyticsLoading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
              {[1, 2, 3, 4].map(i => <Skeleton key={i} style={{ height: 92, borderRadius: 12 }} />)}
            </div>
            <Skeleton style={{ height: 320, borderRadius: 12 }} />
          </div>
        ) : analytics ? (
          <ReturnAnalyticsPanel data={analytics} period={period} onDrillDown={handleDrillDown} />
        ) : (
          <div style={{ ...cardStyle, padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>
            Gagal memuat analisis retur.
          </div>
        )
      ) : (
        <>
          <div style={{ position: 'relative' }}>
            <Search size={16} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
            <input
              value={search}
              onChange={e => handleSearchChange(e.target.value)}
              placeholder="Cari nama, HP, atau alamat..."
              style={{ ...inputStyle, height: 44, paddingLeft: 40 }}
            />
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <Select value={category} onChange={v => setCategory(v as ReturnCategory | '')} style={{ width: 190 }} placeholder="Semua Kategori">
              <option value="">Semua Kategori</option>
              <option value="problem">Bermasalah di Jalan</option>
              <option value="return_process">Dalam Proses Return</option>
              <option value="returned">Sudah Kembali Gudang</option>
            </Select>
            <Select value={statusFilter} onChange={v => setStatusFilter(v as 'belum' | 'sudah' | '')} style={{ width: 165 }}>
              <option value="belum">Belum Ditangani</option>
              <option value="sudah">Sudah Ditangani</option>
              <option value="">Semua Status</option>
            </Select>
            <Select value={cs} onChange={setCs} style={{ width: 165 }} searchable placeholder="Semua CS">
              <option value="">Semua CS</option>
              {csOptions.map(c => <option key={c} value={c}>{c}</option>)}
            </Select>
            <Select value={courier} onChange={setCourier} style={{ width: 170 }} searchable placeholder="Semua Ekspedisi">
              <option value="">Semua Ekspedisi</option>
              {courierOptions.map(c => <option key={c} value={c}>{c}</option>)}
            </Select>
            <DatePicker value={dateFrom} onChange={setDateFrom} style={{ height: 38, width: 145 }} />
            <DatePicker value={dateTo} onChange={setDateTo} style={{ height: 38, width: 145 }} />
            {(cs || courier) && (
              <button
                type="button"
                onClick={() => { setCs(''); setCourier(''); setStatusFilter('belum') }}
                style={{
                  ...ghostBtnStyle, height: 38, padding: '0 10px', fontSize: 12,
                  color: 'var(--color-primary)', borderColor: 'rgba(79,70,229,0.28)',
                }}
              >
                <X size={13} /> Reset CS/Kurir
              </button>
            )}
            <ExportXlsxButton onExport={handleExport} disabled={rows.length === 0} style={{ marginLeft: 'auto' }} />
          </div>

          {loading ? (
            <SkeletonCards />
          ) : rows.length === 0 ? (
            <div style={{ ...cardStyle, padding: 48, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Tidak ada return alert.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {rows.map(r => {
                const meta = CATEGORY_META[r.category]
                const age = ageInDays(r.order_at)
                const ageTone = ageStyle(age ?? 0)
            return (
              <div key={r.id} style={{ ...cardStyle, padding: 18 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)' }}>{r.customer_name ?? '—'}</span>
                      {r.customer_phone && <PhoneCopy phone={r.customer_phone} />}
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <span style={{ padding: '4px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700, background: meta.bg, color: meta.color }}>{meta.label}</span>
                      {!r.is_handled && age != null && (
                        <span
                          title="Umur dihitung dari tanggal order, bukan tanggal alert terdeteksi — tanggal deteksi mengikuti kapan import warehouse dijalankan."
                          style={{ padding: '4px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700, background: ageTone.bg, color: ageTone.color }}
                        >
                          {age === 0 ? 'hari ini' : `sudah ${age} hari`}
                        </span>
                      )}
                      <span style={{ padding: '4px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700, background: r.is_handled ? 'var(--color-success-subtle)' : 'var(--color-surface-alt)', color: r.is_handled ? 'var(--color-success)' : 'var(--color-text-secondary)' }}>
                        {r.is_handled ? 'Sudah Ditangani' : 'Belum Ditangani'}
                      </span>
                      {r.resolution && (
                        <span style={{ padding: '4px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700, background: RESOLUTION_META[r.resolution].bg, color: RESOLUTION_META[r.resolution].color }}>
                          {RESOLUTION_META[r.resolution].label}
                        </span>
                      )}
                      {(attempts.get(r.id) ?? 0) > 0 && (
                        <span title="Percobaan pengiriman ulang yang tercatat untuk order ini, dihitung dari riwayat penanganan CS" style={{ padding: '4px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700, background: 'var(--color-warning-subtle)', color: 'var(--color-warning)' }}>
                          {attempts.get(r.id)}x percobaan
                        </span>
                      )}
                    </div>
                  </div>
                  {!r.is_handled && (
                    <button onClick={() => setHandlingRow(r)} style={{ ...primaryBtnStyle, height: 36, padding: '0 12px', fontSize: 12 }}>
                      <CheckCircle2 size={13} /> Tandai Ditangani
                    </button>
                  )}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12, fontSize: 12, marginBottom: r.reason_return || r.order_note ? 12 : 0 }}>
                  <div>
                    <div style={{ color: 'var(--color-text-muted)', marginBottom: 2 }}>Produk</div>
                    <div style={{ color: 'var(--color-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.product_summary ?? ''}>{r.product_summary ?? '—'}</div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--color-text-muted)', marginBottom: 2 }}>Total</div>
                    <div style={{ color: 'var(--color-text-primary)' }}>{rupiah(r.total)}</div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--color-text-muted)', marginBottom: 2 }}>AWB</div>
                    <div className="font-mono" style={{ color: 'var(--color-text-primary)' }}>{r.awb ?? '—'}</div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--color-text-muted)', marginBottom: 2, display: 'flex', alignItems: 'center', gap: 4 }}><Truck size={11} /> Courier</div>
                    <div style={{ color: 'var(--color-text-primary)' }}>{r.courier ?? '—'} {r.courier_services ?? ''}</div>
                  </div>
                </div>

                {r.reason_return ? (
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '9px 12px', background: 'var(--color-danger-subtle)', borderRadius: 9, marginBottom: r.order_note ? 8 : 0 }}>
                    <AlertTriangle size={14} color="var(--color-danger)" style={{ flexShrink: 0, marginTop: 1 }} />
                    <span style={{ fontSize: 12, color: 'var(--color-danger)' }}>{r.reason_return}</span>
                  </div>
                ) : r.category === 'problem' ? (
                  // An empty cell reads as "not imported yet". It is not: SosCom only fills
                  // Reason Return once the parcel is on its way back, so a package still stuck in
                  // transit legitimately has no cause recorded. Say so, and point at where the
                  // cause actually lives.
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '9px 12px', background: 'var(--color-surface-alt)', borderRadius: 9, marginBottom: r.order_note ? 8 : 0 }}>
                    <AlertTriangle size={14} color="var(--color-text-muted)" style={{ flexShrink: 0, marginTop: 1 }} />
                    <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Belum ada alasan dari kurir — cek tracker Lincah lewat AWB.</span>
                  </div>
                ) : null}
                {r.order_note && (
                  <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 8 }}>Catatan: {r.order_note}</div>
                )}
                {r.handling_note && (
                  <div style={{ fontSize: 12, color: 'var(--color-success)', marginBottom: 8 }}>Penanganan: {r.handling_note}</div>
                )}

                <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                  {r.cs_retention_name ?? ''} · order {r.order_at?.slice(0, 10) ?? '—'}
                  {r.detected_at && ` · terdeteksi ${r.detected_at.slice(0, 10)}`}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {!loading && rows.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--color-text-secondary)' }}>
          <span>{page * RETURN_ALERT_PAGE_SIZE + 1}–{page * RETURN_ALERT_PAGE_SIZE + rows.length} dari {total}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0} style={{
              display: 'flex', alignItems: 'center', gap: 4, height: 32, padding: '0 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
              cursor: page === 0 ? 'default' : 'pointer', fontFamily: 'inherit',
              border: '1px solid var(--color-border)', background: 'var(--color-surface)',
              color: page === 0 ? 'var(--color-text-muted)' : 'var(--color-text-primary)', opacity: page === 0 ? 0.5 : 1,
            }}><ChevronLeft size={14} />Prev</button>
            <span>Hal {page + 1} / {pageCount}</span>
            <button onClick={() => setPage(p => Math.min(pageCount - 1, p + 1))} disabled={page >= pageCount - 1} style={{
              display: 'flex', alignItems: 'center', gap: 4, height: 32, padding: '0 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
              cursor: page >= pageCount - 1 ? 'default' : 'pointer', fontFamily: 'inherit',
              border: '1px solid var(--color-border)', background: 'var(--color-surface)',
              color: page >= pageCount - 1 ? 'var(--color-text-muted)' : 'var(--color-text-primary)', opacity: page >= pageCount - 1 ? 0.5 : 1,
            }}>Next<ChevronRight size={14} /></button>
          </div>
        </div>
      )}
        </>
      )}

      {handlingRow && (
        <HandleDialog onConfirm={handleConfirm} onCancel={() => setHandlingRow(null)} />
      )}
    </div>
  )
}
