import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { Download, Search, Trash2, UserX, X } from 'lucide-react'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import {
  DEAD_CATEGORY_LABELS,
  DEAD_STATUS_META,
  DEAD_STATUS_ORDER,
  exportLeadDeadCustomers,
  getLeadDeadCustomerSummary,
  leadDeleteDeadCustomer,
  leadUpdateDeadCustomerStatus,
  listLeadDeadCustomers,
  type DeadCustomerStatus,
  type LeadDeadCustomerFilters,
  type LeadDeadCustomerRow,
  type LeadDeadCustomerSummary,
} from '../lib/deadCustomerQueries'
import { cardStyle } from '../lib/styles'
import { useNarrow } from '../lib/useNarrow'
import CustomerDrawer from '../components/CustomerDrawer'
import Select from '../components/Select'
import { Skeleton } from '../components/Skeleton'

const PAGE_SIZE = 50

function formatRupiah(n: number): string {
  return 'Rp ' + Math.round(n).toLocaleString('id-ID')
}

function fmtDate(iso: string | null): string {
  if (!iso) return '—'
  return iso.slice(0, 10)
}

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function KpiCard({
  label,
  value,
  sub,
  color,
  active,
  onClick,
}: {
  label: string
  value: string
  sub?: string
  color?: string
  active?: boolean
  onClick?: () => void
}) {
  return (
    <div
      onClick={onClick}
      style={{
        ...cardStyle,
        padding: '14px 16px',
        flex: 1,
        minWidth: 150,
        cursor: onClick ? 'pointer' : 'default',
        borderColor: active ? 'var(--color-primary)' : undefined,
        boxShadow: active ? '0 0 0 1px var(--color-primary)' : undefined,
      }}
    >
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>
        {label}
      </div>
      <div style={{ fontSize: 20, fontWeight: 700, color: color ?? 'var(--color-text-primary)', letterSpacing: '-0.01em' }}>
        {value}
      </div>
      {sub && <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>{sub}</div>}
    </div>
  )
}

export default function DeadCustomer() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const narrow = useNarrow()

  const [summary, setSummary] = useState<LeadDeadCustomerSummary | null>(null)
  const [rows, setRows] = useState<LeadDeadCustomerRow[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)

  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [csFilter, setCsFilter] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')

  const [drawerCustomerId, setDrawerCustomerId] = useState<number | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null)
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null)
  const [editingNoteText, setEditingNoteText] = useState('')
  const [toast, setToast] = useState<string | null>(null)

  useEffect(() => {
    const t = setTimeout(() => { setDebouncedSearch(search); setPage(0) }, 250)
    return () => clearTimeout(t)
  }, [search])

  // Reset filters when brand changes
  useEffect(() => {
    setPage(0)
    setStatusFilter('')
    setCategoryFilter('')
    setCsFilter('')
    setFromDate('')
    setToDate('')
    setSearch('')
    setDebouncedSearch('')
    setConfirmDeleteId(null)
    setEditingNoteId(null)
  }, [brand])

  const loadSummary = useCallback(async () => {
    if (!brand) return
    try {
      setSummary(await getLeadDeadCustomerSummary(brand))
    } catch {
      setSummary(null)
    }
  }, [brand])

  const loadRows = useCallback(async () => {
    if (!brand) return
    setLoading(true)
    try {
      const filters: LeadDeadCustomerFilters = {
        search: debouncedSearch || undefined,
        status: statusFilter || undefined,
        category: categoryFilter || undefined,
        cs: csFilter || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      }
      const res = await listLeadDeadCustomers(brand, filters, page, PAGE_SIZE)
      setRows(res.rows)
      setTotal(res.total)
    } catch {
      setRows([])
      setTotal(0)
    } finally {
      setLoading(false)
    }
  }, [brand, debouncedSearch, statusFilter, categoryFilter, csFilter, fromDate, toDate, page])

  useEffect(() => { void loadSummary() }, [loadSummary])
  useEffect(() => { void loadRows() }, [loadRows])

  function showToast(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(cur => (cur === msg ? null : cur)), 2500)
  }

  async function handleStatusChange(row: LeadDeadCustomerRow, nextStatus: DeadCustomerStatus) {
    setBusyId(row.id)
    try {
      await leadUpdateDeadCustomerStatus(row.id, nextStatus)
      showToast(`Status ${row.customer_name} diubah ke ${DEAD_STATUS_META[nextStatus].label}`)
      await Promise.all([loadRows(), loadSummary()])
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Gagal mengubah status')
    } finally {
      setBusyId(null)
    }
  }

  async function handleSaveNote(row: LeadDeadCustomerRow) {
    setBusyId(row.id)
    try {
      await leadUpdateDeadCustomerStatus(row.id, row.status, editingNoteText.trim() || null)
      setEditingNoteId(null)
      showToast('Catatan diperbarui')
      await loadRows()
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Gagal menyimpan catatan')
    } finally {
      setBusyId(null)
    }
  }

  async function handleDelete(row: LeadDeadCustomerRow) {
    setBusyId(row.id)
    try {
      await leadDeleteDeadCustomer(row.id)
      setConfirmDeleteId(null)
      showToast(`Tanda dead customer ${row.customer_name} dicabut`)
      await Promise.all([loadRows(), loadSummary()])
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Gagal mencabut tanda')
    } finally {
      setBusyId(null)
    }
  }

  async function handleExportCsv() {
    if (!brand || exporting) return
    setExporting(true)
    try {
      const filters: LeadDeadCustomerFilters = {
        search: debouncedSearch || undefined,
        status: statusFilter || undefined,
        category: categoryFilter || undefined,
        cs: csFilter || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      }
      const data = await exportLeadDeadCustomers(brand, filters)
      const header = [
        'Nama Pelanggan', 'No HP', 'Segmen RFM', 'Total Order', 'Total Spend',
        'Order Terakhir', 'CS Penandai', 'Kategori', 'Alasan Kustom', 'Catatan',
        'Status', 'Tanggal Ditandai', 'Terakhir Diubah',
      ]
      const lines = [
        header.map(csvCell).join(','),
        ...data.map(r => [
          r.customer_name,
          r.customer_phone,
          r.rfm_segment ?? '',
          r.total_orders,
          Math.round(r.total_spend),
          fmtDate(r.last_order_at),
          r.flagged_by ?? '',
          DEAD_CATEGORY_LABELS[r.category] ?? r.category,
          r.custom_reason ?? '',
          r.note ?? '',
          DEAD_STATUS_META[r.status]?.label ?? r.status,
          fmtDate(r.flagged_at),
          fmtDate(r.updated_at),
        ].map(csvCell).join(',')),
      ]
      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `dead_customers_${brand}_${new Date().toISOString().slice(0, 10)}.csv`
      a.click()
      URL.revokeObjectURL(url)
      showToast(`Berhasil export ${data.length} baris ke CSV`)
    } catch {
      showToast('Gagal export CSV')
    } finally {
      setExporting(false)
    }
  }

  function resetFilters() {
    setSearch('')
    setDebouncedSearch('')
    setStatusFilter('')
    setCategoryFilter('')
    setCsFilter('')
    setFromDate('')
    setToDate('')
    setPage(0)
  }

  if (!brand) {
    return <div style={{ padding: 24, color: 'var(--color-text-secondary)' }}>Pilih workspace dulu.</div>
  }

  const hasActiveFilters = Boolean(debouncedSearch || statusFilter || categoryFilter || csFilter || fromDate || toDate)
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const saveRate = summary && summary.total > 0
    ? ((summary.terselamatkan / summary.total) * 100).toFixed(1)
    : '0.0'

  const maxCatCount = Math.max(1, ...(summary?.by_category.map(c => c.count) ?? [1]))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {toast && (
        <div style={{
          position: 'fixed', bottom: 20, right: 20, zIndex: 900,
          background: 'var(--color-text-primary)', color: 'var(--color-surface)',
          padding: '10px 16px', borderRadius: 10, fontSize: 13, fontWeight: 500,
          boxShadow: '0 8px 24px rgba(0,0,0,0.2)',
        }}>
          {toast}
        </div>
      )}

      {/* KPI Strip */}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <KpiCard
          label="Total Ditandai"
          value={summary ? summary.total.toLocaleString('id-ID') : '—'}
          sub="Semua status dead customer"
          active={!statusFilter}
          onClick={() => { setStatusFilter(''); setPage(0) }}
        />
        <KpiCard
          label="Belum Ditindak"
          value={summary ? summary.belum_ditindak.toLocaleString('id-ID') : '—'}
          sub="Perlu ditinjau / ditangani"
          color="#b45309"
          active={statusFilter === 'belum_ditindak'}
          onClick={() => { setStatusFilter(s => s === 'belum_ditindak' ? '' : 'belum_ditindak'); setPage(0) }}
        />
        <KpiCard
          label="Sedang Diselamatkan"
          value={summary ? summary.sedang_diselamatkan.toLocaleString('id-ID') : '—'}
          sub="Dalam proses follow-up"
          color="#1d4ed8"
          active={statusFilter === 'sedang_diselamatkan'}
          onClick={() => { setStatusFilter(s => s === 'sedang_diselamatkan' ? '' : 'sedang_diselamatkan'); setPage(0) }}
        />
        <KpiCard
          label="Terselamatkan"
          value={summary ? summary.terselamatkan.toLocaleString('id-ID') : '—'}
          sub={`Save rate ${saveRate}%`}
          color="#15803d"
          active={statusFilter === 'terselamatkan'}
          onClick={() => { setStatusFilter(s => s === 'terselamatkan' ? '' : 'terselamatkan'); setPage(0) }}
        />
        <KpiCard
          label="Nilai Historis Terancam"
          value={summary ? formatRupiah(summary.at_risk_spend) : '—'}
          sub={summary ? `Lost: ${summary.lost} customer` : undefined}
          color="#b91c1c"
        />
      </div>

      {/* Breakdown by Category & CS */}
      {summary && summary.total > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr' : '1fr 1fr', gap: 12 }}>
          <div style={{ ...cardStyle, padding: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>Alasan / Kategori Terbanyak</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {summary.by_category.map(c => {
                const selected = categoryFilter === c.category
                return (
                  <button
                    key={c.category}
                    onClick={() => { setCategoryFilter(cur => cur === c.category ? '' : c.category); setPage(0) }}
                    style={{
                      display: 'flex', flexDirection: 'column', gap: 4, textAlign: 'left',
                      background: selected ? 'var(--color-surface-alt)' : 'transparent',
                      border: selected ? '1px solid var(--color-primary)' : '1px solid transparent',
                      borderRadius: 8, padding: '6px 8px', cursor: 'pointer', fontFamily: 'inherit',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                      <span style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>
                        {DEAD_CATEGORY_LABELS[c.category] ?? c.category}
                      </span>
                      <span style={{ color: 'var(--color-text-secondary)' }}>
                        <b>{c.count}</b> · {formatRupiah(c.spend)}
                      </span>
                    </div>
                    <div style={{ height: 6, borderRadius: 4, background: 'var(--color-surface-alt)', overflow: 'hidden' }}>
                      <div style={{
                        height: '100%',
                        width: `${Math.max(4, (c.count / maxCatCount) * 100)}%`,
                        background: 'var(--color-primary)',
                        borderRadius: 4,
                      }} />
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          <div style={{ ...cardStyle, padding: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>Ditandai oleh CS</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
              {summary.by_cs.map(c => {
                const selected = csFilter === c.cs
                return (
                  <button
                    key={c.cs}
                    onClick={() => { setCsFilter(cur => cur === c.cs ? '' : c.cs); setPage(0) }}
                    style={{
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                      background: selected ? 'var(--color-surface-alt)' : 'transparent',
                      border: selected ? '1px solid var(--color-primary)' : '1px solid var(--color-border)',
                      borderRadius: 8, padding: '7px 10px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12,
                    }}
                  >
                    <span style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{c.cs}</span>
                    <span style={{ display: 'flex', gap: 10, color: 'var(--color-text-secondary)' }}>
                      <span>Total: <b>{c.total}</b></span>
                      {c.belum_ditindak > 0 && <span style={{ color: '#b45309' }}>Belum: <b>{c.belum_ditindak}</b></span>}
                      {c.terselamatkan > 0 && <span style={{ color: '#15803d' }}>Selamat: <b>{c.terselamatkan}</b></span>}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div style={{ ...cardStyle, padding: 14, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: '1 1 220px', minWidth: 200 }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Cari nama, HP, alasan, catatan..."
            style={{
              width: '100%', height: 36, paddingLeft: 32, paddingRight: 10, boxSizing: 'border-box',
              border: '1px solid var(--color-border)', borderRadius: 8, fontSize: 13,
              background: 'var(--color-surface)', color: 'var(--color-text-primary)', fontFamily: 'inherit',
            }}
          />
        </div>

        <Select value={statusFilter} onChange={v => { setStatusFilter(v); setPage(0) }} style={{ width: 175, height: 36 }}>
          <option value="">Semua Status</option>
          {DEAD_STATUS_ORDER.map(s => (
            <option key={s} value={s}>{DEAD_STATUS_META[s].label}</option>
          ))}
        </Select>

        <Select value={categoryFilter} onChange={v => { setCategoryFilter(v); setPage(0) }} style={{ width: 185, height: 36 }}>
          <option value="">Semua Kategori</option>
          {Object.entries(DEAD_CATEGORY_LABELS).map(([k, lbl]) => (
            <option key={k} value={k}>{lbl}</option>
          ))}
        </Select>

        <Select value={csFilter} onChange={v => { setCsFilter(v); setPage(0) }} style={{ width: 165, height: 36 }}>
          <option value="">Semua CS</option>
          {(summary?.by_cs ?? []).map(c => (
            <option key={c.cs} value={c.cs}>{c.cs} ({c.total})</option>
          ))}
        </Select>

        <input
          type="date"
          value={fromDate}
          onChange={e => { setFromDate(e.target.value); setPage(0) }}
          title="Dari tanggal ditandai"
          style={{
            height: 36, padding: '0 8px', border: '1px solid var(--color-border)', borderRadius: 8,
            fontSize: 12, background: 'var(--color-surface)', color: 'var(--color-text-primary)', fontFamily: 'inherit',
          }}
        />
        <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>s.d.</span>
        <input
          type="date"
          value={toDate}
          onChange={e => { setToDate(e.target.value); setPage(0) }}
          title="Sampai tanggal ditandai"
          style={{
            height: 36, padding: '0 8px', border: '1px solid var(--color-border)', borderRadius: 8,
            fontSize: 12, background: 'var(--color-surface)', color: 'var(--color-text-primary)', fontFamily: 'inherit',
          }}
        />

        {hasActiveFilters && (
          <button
            onClick={resetFilters}
            style={{
              height: 36, padding: '0 10px', borderRadius: 8, border: '1px solid var(--color-border)',
              background: 'transparent', color: 'var(--color-text-secondary)', cursor: 'pointer',
              display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontFamily: 'inherit',
            }}
          >
            <X size={13} /> Reset
          </button>
        )}

        <button
          onClick={() => void handleExportCsv()}
          disabled={exporting || total === 0}
          style={{
            marginLeft: 'auto', height: 36, padding: '0 12px', borderRadius: 8,
            border: '1px solid var(--color-border)', background: 'var(--color-surface)',
            color: 'var(--color-text-primary)', cursor: exporting || total === 0 ? 'not-allowed' : 'pointer',
            display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600,
            fontFamily: 'inherit', opacity: exporting || total === 0 ? 0.5 : 1,
          }}
        >
          <Download size={14} /> {exporting ? 'Mengekspor...' : 'Export CSV'}
        </button>
      </div>

      {/* Table / List */}
      <div style={{ ...cardStyle, overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: 20 }}>
            <Skeleton style={{ width: '100%', height: 220, borderRadius: 8 }} />
          </div>
        ) : rows.length === 0 ? (
          <div style={{ padding: '48px 20px', textAlign: 'center', color: 'var(--color-text-muted)' }}>
            <UserX size={32} style={{ margin: '0 auto 10px', opacity: 0.45 }} />
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 4 }}>
              {hasActiveFilters ? 'Tidak ada dead customer yang cocok dengan filter.' : 'Belum ada customer yang ditandai Dead Customer oleh tim CS.'}
            </div>
            <div style={{ fontSize: 12 }}>
              Saat CS menandai pelanggan di tab Dead Customer (Daily Tracker), datanya langsung muncul di sini.
            </div>
          </div>
        ) : narrow ? (
          <div style={{ display: 'flex', flexDirection: 'column', divideY: '1px solid var(--color-border)' } as React.CSSProperties}>
            {rows.map(r => {
              const meta = DEAD_STATUS_META[r.status] ?? DEAD_STATUS_META.belum_ditindak
              return (
                <div key={r.id} style={{ padding: 14, borderBottom: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <button
                      onClick={() => setDrawerCustomerId(r.customer_id)}
                      style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit' }}
                    >
                      <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-primary)' }}>{r.customer_name}</div>
                      <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{r.customer_phone}</div>
                    </button>
                    <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: meta.bg, color: meta.color }}>
                      {meta.label}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                    <b>{DEAD_CATEGORY_LABELS[r.category] ?? r.category}</b>
                    {r.custom_reason ? ` — ${r.custom_reason}` : ''}
                    {r.note ? <div style={{ color: 'var(--color-text-muted)', marginTop: 2 }}>{r.note}</div> : null}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--color-text-muted)' }}>
                    <span>CS: <b>{r.flagged_by || '—'}</b> · {fmtDate(r.flagged_at)}</span>
                    <span>{r.total_orders}x · {formatRupiah(r.total_spend)}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <Select
                      value={r.status}
                      onChange={v => { if (busyId !== r.id) void handleStatusChange(r, v as DeadCustomerStatus) }}
                      style={{ flex: 1, height: 34, opacity: busyId === r.id ? 0.6 : 1 }}
                    >
                      {DEAD_STATUS_ORDER.map(s => <option key={s} value={s}>{DEAD_STATUS_META[s].label}</option>)}
                    </Select>
                    {confirmDeleteId === r.id ? (
                      <button
                        onClick={() => void handleDelete(r)}
                        disabled={busyId === r.id}
                        style={{ height: 34, padding: '0 10px', borderRadius: 8, border: 'none', background: '#dc2626', color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                      >
                        Yakin Cabut?
                      </button>
                    ) : (
                      <button
                        onClick={() => setConfirmDeleteId(r.id)}
                        title="Cabut tanda dead customer"
                        style={{ height: 34, width: 34, borderRadius: 8, border: '1px solid var(--color-border)', background: 'transparent', color: 'var(--color-text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: 'var(--color-surface-alt)', borderBottom: '1px solid var(--color-border)', textAlign: 'left', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--color-text-secondary)' }}>
                  <th style={{ padding: '10px 14px' }}>Pelanggan</th>
                  <th style={{ padding: '10px 12px', textAlign: 'right' }}>Nilai Historis</th>
                  <th style={{ padding: '10px 12px' }}>CS Penandai</th>
                  <th style={{ padding: '10px 12px' }}>Kategori & Catatan</th>
                  <th style={{ padding: '10px 12px' }}>Ditandai</th>
                  <th style={{ padding: '10px 12px' }}>Status</th>
                  <th style={{ padding: '10px 12px', width: 56 }}></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => {
                  const isEditing = editingNoteId === r.id
                  return (
                    <tr key={r.id} style={{ borderBottom: '1px solid var(--color-border)' }}>
                      <td style={{ padding: '10px 14px', verticalAlign: 'top' }}>
                        <button
                          onClick={() => setDrawerCustomerId(r.customer_id)}
                          style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit' }}
                        >
                          <div style={{ fontWeight: 600, color: 'var(--color-primary)' }}>{r.customer_name}</div>
                          <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                            {r.customer_phone}{r.rfm_segment ? ` · ${r.rfm_segment}` : ''}
                          </div>
                        </button>
                      </td>
                      <td style={{ padding: '10px 12px', textAlign: 'right', verticalAlign: 'top', whiteSpace: 'nowrap' }}>
                        <div style={{ fontWeight: 600 }}>{formatRupiah(r.total_spend)}</div>
                        <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{r.total_orders} order</div>
                      </td>
                      <td style={{ padding: '10px 12px', verticalAlign: 'top', whiteSpace: 'nowrap' }}>
                        <span style={{ fontWeight: 500 }}>{r.flagged_by || '—'}</span>
                      </td>
                      <td style={{ padding: '10px 12px', verticalAlign: 'top', maxWidth: 320 }}>
                        <div style={{ fontWeight: 600, fontSize: 12 }}>
                          {DEAD_CATEGORY_LABELS[r.category] ?? r.category}
                        </div>
                        {r.custom_reason && (
                          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2 }}>{r.custom_reason}</div>
                        )}
                        {isEditing ? (
                          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                            <input
                              value={editingNoteText}
                              onChange={e => setEditingNoteText(e.target.value)}
                              placeholder="Catatan tindak lanjut Lead..."
                              style={{
                                flex: 1, height: 30, padding: '0 8px', fontSize: 12,
                                border: '1px solid var(--color-primary)', borderRadius: 6,
                                background: 'var(--color-surface)', color: 'var(--color-text-primary)', fontFamily: 'inherit',
                              }}
                            />
                            <button
                              onClick={() => void handleSaveNote(r)}
                              disabled={busyId === r.id}
                              style={{ height: 30, padding: '0 10px', borderRadius: 6, border: 'none', background: 'var(--color-primary)', color: '#fff', fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                            >
                              Simpan
                            </button>
                            <button
                              onClick={() => setEditingNoteId(null)}
                              style={{ height: 30, padding: '0 8px', borderRadius: 6, border: '1px solid var(--color-border)', background: 'transparent', color: 'var(--color-text-secondary)', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit' }}
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
                            {r.note && <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{r.note}</span>}
                            <button
                              onClick={() => { setEditingNoteId(r.id); setEditingNoteText(r.note ?? '') }}
                              style={{ background: 'none', border: 'none', padding: 0, fontSize: 11, color: 'var(--color-primary)', cursor: 'pointer', fontFamily: 'inherit' }}
                            >
                              {r.note ? 'Edit catatan' : '+ Catatan'}
                            </button>
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '10px 12px', verticalAlign: 'top', whiteSpace: 'nowrap', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                        {fmtDate(r.flagged_at)}
                      </td>
                      <td style={{ padding: '10px 12px', verticalAlign: 'top' }}>
                        <Select
                          value={r.status}
                          onChange={v => { if (busyId !== r.id) void handleStatusChange(r, v as DeadCustomerStatus) }}
                          style={{ height: 32, minWidth: 165, fontSize: 12, opacity: busyId === r.id ? 0.6 : 1 }}
                        >
                          {DEAD_STATUS_ORDER.map(s => (
                            <option key={s} value={s}>{DEAD_STATUS_META[s].label}</option>
                          ))}
                        </Select>
                      </td>
                      <td style={{ padding: '10px 12px', verticalAlign: 'top', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {confirmDeleteId === r.id ? (
                          <div style={{ display: 'inline-flex', gap: 4 }}>
                            <button
                              onClick={() => void handleDelete(r)}
                              disabled={busyId === r.id}
                              style={{ height: 28, padding: '0 8px', borderRadius: 6, border: 'none', background: '#dc2626', color: '#fff', fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                            >
                              Cabut
                            </button>
                            <button
                              onClick={() => setConfirmDeleteId(null)}
                              style={{ height: 28, padding: '0 6px', borderRadius: 6, border: '1px solid var(--color-border)', background: 'transparent', color: 'var(--color-text-secondary)', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit' }}
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setConfirmDeleteId(r.id)}
                            title="Cabut tanda dead customer"
                            style={{ height: 30, width: 30, borderRadius: 7, border: '1px solid var(--color-border)', background: 'transparent', color: 'var(--color-text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {total > 0 && (
          <div style={{
            padding: '10px 14px', borderTop: '1px solid var(--color-border)',
            display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--color-text-secondary)',
          }}>
            <span>Menampilkan {page * PAGE_SIZE + 1}–{page * PAGE_SIZE + rows.length} dari {total.toLocaleString('id-ID')}</span>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <button
                disabled={page === 0}
                onClick={() => setPage(p => Math.max(0, p - 1))}
                style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid var(--color-border)', background: 'transparent', color: 'var(--color-text-primary)', cursor: page === 0 ? 'not-allowed' : 'pointer', opacity: page === 0 ? 0.45 : 1, fontFamily: 'inherit' }}
              >
                Sebelumnya
              </button>
              <span>Hal {page + 1} / {pageCount}</span>
              <button
                disabled={page + 1 >= pageCount}
                onClick={() => setPage(p => p + 1)}
                style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid var(--color-border)', background: 'transparent', color: 'var(--color-text-primary)', cursor: page + 1 >= pageCount ? 'not-allowed' : 'pointer', opacity: page + 1 >= pageCount ? 0.45 : 1, fontFamily: 'inherit' }}
              >
                Berikutnya
              </button>
            </div>
          </div>
        )}
      </div>

      {drawerCustomerId !== null && (
        <CustomerDrawer id={drawerCustomerId} onClose={() => setDrawerCustomerId(null)} />
      )}
    </div>
  )
}
