import { useEffect, useState } from 'react'
import { Truck, AlertTriangle, CheckCircle2, X, Search, ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import {
  getReturnAlerts, getReturnAlertCount, getAttemptCounts, markHandled, RETURN_ALERTS_PAGE_SIZE,
  getProblemEscalationCounts, isPriorityMonth, ESCALATION_START, ESCALATION_DAYS,
  type ReturnAlertRow, type ReturnAlertFilters, type ReturnCategory, type ReturnResolution,
  type ProblemEscalationCounts,
} from '../lib/returnAlertQueries'
import { formatRupiah } from '../lib/rupiah'
import { getCurrentUser } from '../../lib/db'
import { exportToXLSX } from '../../lib/laporanQueries'
import { todayStr } from '../lib/trackerQueries'
import Select from '../../components/Select'
import PhoneCopyButton from '../components/PhoneCopyButton'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, textareaStyle, labelStyle, inputStyle } from '../../lib/styles'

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

// markHandled writes handled_at with SQLite's datetime('now','localtime'). When a delivery
// attempt is patched into the list without a refetch, the local copy has to match that shape and
// timezone, so build it by hand rather than reaching for toISOString() (which is UTC).
function localTimestamp(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

type RangeOption = '2m' | '3m' | 'all'

function dateFromMonthsAgo(months: number): string {
  const d = new Date()
  d.setMonth(d.getMonth() - months)
  return d.toISOString().slice(0, 10)
}

function HandleDialog({ nextAttempt, onConfirm, onCancel }: { nextAttempt: number, onConfirm: (note: string, resolution: ReturnResolution) => void, onCancel: () => void }) {
  const [note, setNote] = useState('')
  const [resolution, setResolution] = useState<ReturnResolution | ''>('')
  const noteRequired = resolution === 'delivery_attempt'
  const canConfirm = !!resolution && (!noteRequired || note.trim() !== '')
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }} onClick={onCancel}>
      <div style={{ ...cardStyle, width: 400, padding: 24 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 18 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>Tandai Ditangani</h2>
          <button onClick={onCancel} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}><X size={18} /></button>
        </div>
        <label style={labelStyle}>Status Akhir Retur</label>
        <Select value={resolution} onChange={v => setResolution(v as ReturnResolution | '')} style={{ marginBottom: 20 }} placeholder="Pilih status akhir...">
          <option value="">Pilih status akhir...</option>
          <option value="delivered">Terkirim ke Customer</option>
          <option value="returned_warehouse">Kembali ke Gudang</option>
          <option value="delivery_attempt">Percobaan Pengiriman</option>
        </Select>
        {/* The app counts the attempts now (return_handling_events), so CS no longer has to
            track the number in their head and type it into the note. Saying the number back to
            them before they confirm is also the only place a miscount would be visible. */}
        {noteRequired && (
          <div style={{ fontSize: 12, color: 'var(--color-warning)', marginBottom: 14, fontWeight: 600 }}>
            Ini akan tercatat sebagai percobaan pengiriman ke-{nextAttempt}.
          </div>
        )}
        <label style={labelStyle}>Catatan Penanganan{noteRequired && ' (wajib diisi)'}</label>
        <textarea
          value={note} onChange={e => setNote(e.target.value)}
          style={{ ...textareaStyle, marginBottom: 20 }}
          placeholder={noteRequired ? 'Contoh: kurir jadwal ulang, customer minta kirim besok' : 'Opsional'}
        />
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCancel} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center' }}>Batal</button>
          <button onClick={() => resolution && onConfirm(note, resolution)} disabled={!canConfirm} style={{ ...primaryBtnStyle, flex: 1, opacity: canConfirm ? 1 : 0.5, cursor: canConfirm ? 'pointer' : 'not-allowed' }}>Tandai Ditangani</button>
        </div>
      </div>
    </div>
  )
}

/**
 * The open `problem` book, split into what CS is expected to work and what they are not.
 *
 * The backlog tile never takes an alarm colour. Those alerts piled up across months when no report
 * showed the stage at all — colouring them red bills a reporting gap to CS as a handling failure,
 * and a queue of 2.000+ is one nobody can work anyway. It stays visible so the number is not
 * hidden, and stays neutral so it is not a demand.
 */
function EscalationPanel({ esc }: { esc: ProblemEscalationCounts }) {
  const tileStyle = (color: string): React.CSSProperties => ({
    flex: 1, minWidth: 150, padding: '12px 14px', borderRadius: 10,
    background: 'var(--color-surface-alt)', borderLeft: `3px solid ${color}`,
  })
  const labelStyle: React.CSSProperties = { fontSize: 11, color: 'var(--color-text-muted)', marginBottom: 3 }
  const numStyle = (color: string): React.CSSProperties => ({ fontSize: 20, fontWeight: 700, color })

  return (
    <div style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <div style={tileStyle('var(--color-warning)')}>
          <div style={labelStyle}>Lewat {ESCALATION_DAYS.warn} hari</div>
          <div style={numStyle(esc.warn > 0 ? 'var(--color-warning)' : 'var(--color-text-secondary)')}>{esc.warn}</div>
        </div>
        <div style={tileStyle('var(--color-danger)')}>
          <div style={labelStyle}>Lewat {ESCALATION_DAYS.overdue} hari</div>
          <div style={numStyle(esc.overdue > 0 ? 'var(--color-danger)' : 'var(--color-text-secondary)')}>{esc.overdue}</div>
        </div>
        <div style={tileStyle('var(--color-border)')}>
          <div style={labelStyle}>Backlog (order sebelum {ESCALATION_START})</div>
          <div style={numStyle('var(--color-text-secondary)')}>{esc.backlog}</div>
          <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 2 }}>{formatRupiah(esc.backlogValue)}</div>
        </div>
      </div>
      <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
        Umur dihitung dari tanggal order, bukan tanggal import.
        {esc.warn === 0 && esc.backlog > 0 && ` Belum ada order baru yang lewat ${ESCALATION_DAYS.warn} hari — wajar kalau aturan ini baru mulai ${ESCALATION_START}, angkanya terisi hari-hari berikutnya.`}
        {' '}Backlog tidak masuk hitungan eskalasi dan tidak dinotifikasi: alert itu menumpuk saat stage ini belum pernah muncul di laporan mana pun.
      </div>
    </div>
  )
}

export default function ReturnAlert() {
  // "Bermasalah di Jalan" is the only category CS can still change the outcome of — the other two
  // are parcels already in, or already back at, the warehouse. Opening on it puts the workable
  // queue in front of them instead of a mixed list they have to filter down first; "Semua
  // Kategori" is still one click away.
  const [category, setCategory] = useState<ReturnCategory | ''>('problem')
  const [brand, setBrand] = useState<'amura' | 'reglow' | ''>('')
  const [statusFilter, setStatusFilter] = useState<'belum' | 'sudah' | ''>('belum')
  const [range, setRange] = useState<RangeOption>('2m')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const [rows, setRows] = useState<ReturnAlertRow[]>([])
  // Delivery attempts already logged, per alert id. Kept beside `rows` rather than joined into
  // the list query so the count stays a plain COUNT over return_handling_events — see
  // getAttemptCounts for why it is counted per order, not per alert row.
  const [attempts, setAttempts] = useState<Map<number, number>>(new Map())
  const [loading, setLoading] = useState(true)
  // Deliberately outside currentFilters(): the escalation queue is about the whole open `problem`
  // book, not the slice the filters happen to show, so it must not move when a filter changes.
  const [esc, setEsc] = useState<ProblemEscalationCounts | null>(null)
  const [handlingRow, setHandlingRow] = useState<ReturnAlertRow | null>(null)
  const [exporting, setExporting] = useState(false)
  const navigate = useNavigate()

  function currentFilters(): ReturnAlertFilters {
    return {
      category: category || undefined,
      brand: brand || undefined,
      isHandled: statusFilter === '' ? undefined : statusFilter === 'sudah',
      search: search.trim() || undefined,
      dateFrom: range === '2m' ? dateFromMonthsAgo(2) : range === '3m' ? dateFromMonthsAgo(3) : undefined,
    }
  }

  async function load() {
    setLoading(true)
    const filters = currentFilters()
    const [r, count, escalation] = await Promise.all([
      getReturnAlerts(filters, page),
      getReturnAlertCount(filters),
      getProblemEscalationCounts(),
    ])
    setRows(r)
    setAttempts(await getAttemptCounts(r.map(x => x.id)))
    setTotal(count)
    setEsc(escalation)
    setLoading(false)
  }

  useEffect(() => { load() }, [category, brand, statusFilter, range, search, page])

  function handleSearchChange(value: string) {
    const wasEmpty = search.trim() === ''
    const isEmpty = value.trim() === ''
    if (wasEmpty && !isEmpty) setStatusFilter('')
    else if (!wasEmpty && isEmpty) setStatusFilter('belum')
    setSearch(value)
    setPage(0)
  }

  const pageCount = Math.max(1, Math.ceil(total / RETURN_ALERTS_PAGE_SIZE))

  async function handleConfirm(note: string, resolution: ReturnResolution) {
    if (!handlingRow) return
    const id = handlingRow.id
    await markHandled(id, note, resolution)
    setHandlingRow(null)

    // A delivery attempt leaves the alert open, so its card belongs exactly where it already sits
    // in the list — patch that one row in place instead of reloading. Reloading would re-run the
    // list query, and CS reads any resulting movement as the card they just marked jumping away
    // from where they were working. The other two resolutions close the alert, so those still
    // reload: the card should leave the default "Belum Ditangani" list.
    if (resolution === 'delivery_attempt') {
      setRows(prev => prev.map(r => r.id === id
        ? { ...r, handling_note: note || null, handled_at: localTimestamp(), resolution }
        : r))
      setAttempts(prev => new Map(prev).set(id, (prev.get(id) ?? 0) + 1))
      return
    }
    await load()
  }

  async function handleExport() {
    setExporting(true)
    try {
      // pageSize -1 exports every row matching the active filters, not just the visible page.
      const all = await getReturnAlerts(currentFilters(), 0, -1)
      const sheetRows = all.map(r => ({
        Customer: r.customer_name ?? '',
        HP: r.customer_phone ?? '',
        Alamat: r.customer_address ?? '',
        Kategori: CATEGORY_META[r.category].label,
        Status: r.is_handled ? 'Sudah Ditangani' : 'Belum Ditangani',
        'Status Akhir': r.resolution ? RESOLUTION_META[r.resolution].label : '',
        Produk: r.product_summary ?? '',
        Total: r.total ?? 0,
        AWB: r.awb ?? '',
        Kurir: [r.courier, r.courier_services].filter(Boolean).join(' '),
        'Alasan Retur': r.reason_return ?? '',
        'Catatan Order': r.order_note ?? '',
        'Catatan Penanganan': r.handling_note ?? '',
        'Tanggal Order': r.order_at?.slice(0, 10) ?? '',
        Terdeteksi: r.detected_at?.slice(0, 10) ?? '',
        Ditangani: r.handled_at?.slice(0, 10) ?? '',
        CS: r.cs_retention_name ?? '',
        Brand: r.brand ?? '',
      }))
      const user = getCurrentUser()
      const csName = user?.display_name || user?.username || 'cs'
      const slug = csName.trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '')
      await exportToXLSX(sheetRows, `CS_${slug}_ReturnAlert_${todayStr().replace(/-/g, '')}.xlsx`, 'Return Alert')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {esc && (esc.warn > 0 || esc.backlog > 0) && <EscalationPanel esc={esc} />}

      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: 1 }}>
          <Search size={16} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
          <input
            value={search}
            onChange={e => handleSearchChange(e.target.value)}
            placeholder="Cari nama, HP, atau alamat..."
            style={{ ...inputStyle, height: 44, paddingLeft: 40 }}
          />
        </div>
        <button onClick={handleExport} disabled={exporting || total === 0} style={{ ...ghostBtnStyle, height: 44, opacity: exporting || total === 0 ? 0.6 : 1 }}>
          <Download size={14} /> {exporting ? 'Mengekspor...' : 'Export .xlsx'}
        </button>
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Select value={category} onChange={v => { setCategory(v as ReturnCategory | ''); setPage(0) }} style={{ width: 200 }} placeholder="Semua Kategori">
          <option value="">Semua Kategori</option>
          <option value="problem">Bermasalah di Jalan</option>
          <option value="return_process">Dalam Proses Return</option>
          <option value="returned">Sudah Kembali Gudang</option>
        </Select>
        <Select value={brand} onChange={v => { setBrand(v as 'amura' | 'reglow' | ''); setPage(0) }} style={{ width: 150 }}>
          <option value="">Semua Brand</option>
          <option value="amura">Amura</option>
          <option value="reglow">Reglow</option>
        </Select>
        <Select value={statusFilter} onChange={v => { setStatusFilter(v as 'belum' | 'sudah' | ''); setPage(0) }} style={{ width: 170 }}>
          <option value="belum">Belum Ditangani</option>
          <option value="sudah">Sudah Ditangani</option>
          <option value="">Semua Status</option>
        </Select>
        <Select value={range} onChange={v => { setRange(v as RangeOption); setPage(0) }} style={{ width: 150 }}>
          <option value="2m">2 Bulan Terakhir</option>
          <option value="3m">3 Bulan Terakhir</option>
          <option value="all">Semua</option>
        </Select>
      </div>

      {loading ? (
        <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-secondary)' }}>Memuat...</div>
      ) : rows.length === 0 ? (
        <div style={{ ...cardStyle, padding: 48, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Tidak ada return alert.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {rows.map(r => {
            const meta = CATEGORY_META[r.category]
            return (
              <div key={r.id} style={{ ...cardStyle, padding: 18 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)' }}>{r.customer_name ?? '—'}</span>
                      {r.customer_phone && <PhoneCopyButton phone={r.customer_phone} />}
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <span style={{ padding: '4px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700, background: meta.bg, color: meta.color }}>{meta.label}</span>
                      {isPriorityMonth(r.order_at) && (
                        <span title="Order bulan ini — dikerjakan lebih dulu, makanya ada di urutan paling atas" style={{ padding: '4px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700, background: 'var(--color-danger-subtle)', color: 'var(--color-danger)' }}>
                          Prioritas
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
                        <span title="Jumlah percobaan pengiriman ulang yang sudah tercatat untuk order ini" style={{ padding: '4px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700, background: 'var(--color-warning-subtle)', color: 'var(--color-warning)' }}>
                          {attempts.get(r.id)}x percobaan
                        </span>
                      )}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {!r.is_handled && (
                      <button onClick={() => setHandlingRow(r)} style={{ ...primaryBtnStyle, height: 36, padding: '0 12px', fontSize: 12 }}>
                        <CheckCircle2 size={13} /> Tandai Ditangani
                      </button>
                    )}
                    {r.customer_phone && (
                      <button onClick={() => navigate(`/data-pelanggan?phone=${encodeURIComponent(r.customer_phone!)}`)} style={{ ...ghostBtnStyle, height: 36, fontSize: 12 }}>
                        Lihat Customer
                      </button>
                    )}
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, fontSize: 12, marginBottom: r.reason_return || r.order_note ? 12 : 0 }}>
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

                {r.reason_return && (
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '9px 12px', background: 'var(--color-danger-subtle)', borderRadius: 9, marginBottom: r.order_note ? 8 : 0 }}>
                    <AlertTriangle size={14} color="var(--color-danger)" style={{ flexShrink: 0, marginTop: 1 }} />
                    <span style={{ fontSize: 12, color: 'var(--color-danger)' }}>{r.reason_return}</span>
                  </div>
                )}
                {r.order_note && (
                  <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 8 }}>Catatan: {r.order_note}</div>
                )}
                {r.handling_note && (
                  <div style={{ fontSize: 12, color: 'var(--color-success)', marginBottom: 8 }}>Penanganan: {r.handling_note}</div>
                )}

                <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                  {r.cs_retention_name ?? ''} · {r.order_at?.slice(0, 10) ?? ''}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {!loading && rows.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--color-text-secondary)' }}>
          <span>{page * RETURN_ALERTS_PAGE_SIZE + 1}–{page * RETURN_ALERTS_PAGE_SIZE + rows.length} dari {total}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0} style={{
              display: 'flex', alignItems: 'center', gap: 4, height: 32, padding: '0 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
              cursor: page === 0 ? 'default' : 'pointer', fontFamily: 'inherit',
              border: '1px solid var(--color-border)', background: 'var(--color-surface)',
              color: page === 0 ? 'var(--color-text-muted)' : 'var(--color-text-primary)', opacity: page === 0 ? 0.5 : 1,
            }}><ChevronLeft size={14} />Prev</button>
            <span>Hal</span>
            <input
              type="number" min={1} max={pageCount} value={page + 1}
              onChange={e => {
                const n = Number(e.target.value)
                if (n >= 1 && n <= pageCount) setPage(n - 1)
              }}
              style={{
                width: 48, height: 32, textAlign: 'center', borderRadius: 8, fontSize: 12, fontFamily: 'inherit',
                border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text-primary)',
              }}
            />
            <span>/ {pageCount}</span>
            <button onClick={() => setPage(p => Math.min(pageCount - 1, p + 1))} disabled={page >= pageCount - 1} style={{
              display: 'flex', alignItems: 'center', gap: 4, height: 32, padding: '0 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
              cursor: page >= pageCount - 1 ? 'default' : 'pointer', fontFamily: 'inherit',
              border: '1px solid var(--color-border)', background: 'var(--color-surface)',
              color: page >= pageCount - 1 ? 'var(--color-text-muted)' : 'var(--color-text-primary)', opacity: page >= pageCount - 1 ? 0.5 : 1,
            }}>Next<ChevronRight size={14} /></button>
          </div>
        </div>
      )}

      {handlingRow && (
        <HandleDialog nextAttempt={(attempts.get(handlingRow.id) ?? 0) + 1} onConfirm={handleConfirm} onCancel={() => setHandlingRow(null)} />
      )}
    </div>
  )
}
