import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { CheckCircle2, Clock, Plus, Search, Trash2, X, XCircle } from 'lucide-react'
import { getActiveBrand, subscribeActiveBrand } from '../../lib/brandStore'
import { cardStyle, ghostBtnStyle, inputStyle, primaryBtnStyle } from '../../lib/styles'
import Select from '../../components/Select'
import CardTable from '../../components/mobile/CardTable'
import { useNarrow } from '../../lib/useNarrow'
import { SkeletonTableRows } from '../../components/Skeleton'
import {
  CATEGORY_LABEL,
  createCsPengajuan,
  deleteCsPengajuan,
  fetchCsCustomerOrders,
  fetchCsPengajuan,
  formatRupiah,
  PENGAJUAN_CATEGORIES,
  searchCsPengajuanCustomers,
  STATUS_META,
  todayWibIso,
  type PengajuanCategory,
  type PengajuanCustomerOption,
  type PengajuanCustomerOrder,
  type PengajuanItem,
  type PengajuanPeriod,
  type PengajuanStatus,
  type PengajuanSummary,
} from '../../lib/pengajuanApi'

const EMPTY_SUMMARY: PengajuanSummary = {
  total_count: 0, total_amount: 0,
  pending_count: 0, pending_amount: 0,
  approved_count: 0, approved_amount: 0,
  rejected_count: 0, rejected_amount: 0,
  not_approved_count: 0, not_approved_amount: 0,
}

export default function CsPengajuan() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const narrow = useNarrow()

  const [period, setPeriod] = useState<PengajuanPeriod>('this_month')
  const [date, setDate] = useState(todayWibIso())
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [status, setStatus] = useState<PengajuanStatus | ''>('')
  const [category, setCategory] = useState<PengajuanCategory | ''>('')
  const [search, setSearch] = useState('')

  const [items, setItems] = useState<PengajuanItem[]>([])
  const [summary, setSummary] = useState<PengajuanSummary>(EMPTY_SUMMARY)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Form state
  const [formOpen, setFormOpen] = useState(false)
  const [custQuery, setCustQuery] = useState('')
  const [custResults, setCustResults] = useState<PengajuanCustomerOption[]>([])
  const [custSearching, setCustSearching] = useState(false)
  const [selectedCust, setSelectedCust] = useState<PengajuanCustomerOption | null>(null)
  const [custOrders, setCustOrders] = useState<PengajuanCustomerOrder[]>([])
  const [selectedOrderId, setSelectedOrderId] = useState<string>('')
  const [purchaseDate, setPurchaseDate] = useState(todayWibIso())
  const [formCategory, setFormCategory] = useState<PengajuanCategory>('diskon_ongkir')
  const [amountStr, setAmountStr] = useState('')
  const [productDetail, setProductDetail] = useState('')
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetchCsPengajuan({
        brand: brand || undefined,
        period,
        date,
        date_from: dateFrom,
        date_to: dateTo,
        status,
        category,
        q: search,
      })
      setItems(res.items)
      setSummary(res.summary)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat data pengajuan.')
    } finally {
      setLoading(false)
    }
  }, [brand, period, date, dateFrom, dateTo, status, category, search])

  useEffect(() => {
    void load()
  }, [load])

  // Debounced customer search
  useEffect(() => {
    const q = custQuery.trim()
    if (!formOpen || selectedCust || q.length < 2) {
      setCustResults([])
      return
    }
    const timer = setTimeout(() => {
      setCustSearching(true)
      searchCsPengajuanCustomers(q, brand || undefined)
        .then(r => setCustResults(r.customers))
        .catch(() => setCustResults([]))
        .finally(() => setCustSearching(false))
    }, 250)
    return () => clearTimeout(timer)
  }, [custQuery, formOpen, selectedCust, brand])

  async function selectCustomer(c: PengajuanCustomerOption) {
    setSelectedCust(c)
    setCustQuery('')
    setCustResults([])
    setSelectedOrderId('')
    try {
      const res = await fetchCsCustomerOrders(c.id)
      setCustOrders(res.orders)
    } catch {
      setCustOrders([])
    }
  }

  function handleSelectOrder(orderIdStr: string) {
    setSelectedOrderId(orderIdStr)
    const found = custOrders.find(o => String(o.id) === orderIdStr)
    if (found) {
      if (found.purchase_date) setPurchaseDate(found.purchase_date)
      if (!productDetail && found.product_summary) setProductDetail(found.product_summary)
      if (!amountStr && (formCategory === 'gratis_ongkir' || formCategory === 'diskon_ongkir') && found.shipping_fee) {
        setAmountStr(String(Math.round(found.shipping_fee)))
      }
    }
  }

  function resetForm() {
    setSelectedCust(null)
    setCustQuery('')
    setCustResults([])
    setCustOrders([])
    setSelectedOrderId('')
    setPurchaseDate(todayWibIso())
    setFormCategory('diskon_ongkir')
    setAmountStr('')
    setProductDetail('')
    setReason('')
    setFormError(null)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!selectedCust) {
      setFormError('Pilih customer terlebih dahulu.')
      return
    }
    const amount = Number(amountStr.replace(/[^\d]/g, ''))
    if (!Number.isFinite(amount) || amount < 0 || amountStr.trim() === '') {
      setFormError('Masukkan nominal pengajuan yang valid.')
      return
    }
    if (!reason.trim()) {
      setFormError('Isi alasan pengajuan terlebih dahulu.')
      return
    }
    setSubmitting(true)
    setFormError(null)
    try {
      await createCsPengajuan({
        customer_id: selectedCust.id,
        order_id: selectedOrderId ? Number(selectedOrderId) : null,
        purchase_date: purchaseDate,
        category: formCategory,
        amount,
        product_detail: productDetail.trim() || undefined,
        reason: reason.trim(),
        brand: brand || undefined,
      })
      resetForm()
      setFormOpen(false)
      await load()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal mengirim pengajuan.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleCancel(item: PengajuanItem) {
    if (!window.confirm(`Batalkan pengajuan ${CATEGORY_LABEL[item.category]} untuk ${item.customer_name}?`)) return
    try {
      await deleteCsPengajuan(item.id)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membatalkan pengajuan.')
    }
  }

  const today = todayWibIso()
  const recentApproved = items.filter(i => i.status === 'approved' && (i.reviewed_at ?? '').startsWith(today))
  const recentRejected = items.filter(i => i.status === 'rejected' && (i.reviewed_at ?? '').startsWith(today))

  // Di HP daftar pengajuan naik ke bawah form supaya pengajuan yang baru dikirim langsung terlihat;
  // di layar lebar urutannya tetap seperti semula (daftar di paling bawah).
  const listSection = (
    <>
      {narrow && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, padding: '0 4px' }}>
          <div style={{ fontSize: 15, fontWeight: 700 }}>Pengajuan terbaru</div>
          <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>urut terbaru di atas</span>
        </div>
      )}
        {error && <div style={{ fontSize: 13, color: 'var(--color-danger)', fontWeight: 600 }}>{error}</div>}

        {/* Table */}
        <div style={{ ...cardStyle, padding: 4 }}>
          {loading ? (
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <tbody><SkeletonTableRows cols={7} /></tbody>
            </table></CardTable>
          ) : items.length === 0 ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>
              Belum ada pengajuan pada filter ini.
            </div>
          ) : (
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Tgl Beli</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Customer</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Kategori</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Nominal</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Alasan & Produk</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Status & Info Lead</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {items.map(item => {
                  const st = STATUS_META[item.status]
                  return (
                    <tr key={item.id} style={{ borderTop: '1px solid var(--color-border)', verticalAlign: 'top' }}>
                      <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                        <div style={{ fontWeight: 600 }}>{item.purchase_date}</div>
                        {item.order_no && (
                          <div className="font-mono" style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{item.order_no}</div>
                        )}
                      </td>
                      <td style={{ padding: '10px' }}>
                        <div style={{ fontWeight: 600 }}>{item.customer_name}</div>
                        {item.customer_phone && (
                          <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{item.customer_phone}</div>
                        )}
                      </td>
                      <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>{CATEGORY_LABEL[item.category]}</td>
                      <td style={{ padding: '10px', fontWeight: 700, whiteSpace: 'nowrap' }}>{formatRupiah(item.amount)}</td>
                      <td style={{ padding: '10px', maxWidth: 260 }}>
                        {item.product_detail && (
                          <div className="font-mono" style={{ fontSize: 11, color: 'var(--color-primary)', marginBottom: 2 }}>
                            {item.product_detail}
                          </div>
                        )}
                        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{item.reason}</div>
                      </td>
                      <td style={{ padding: '10px', maxWidth: 240 }}>
                        <span style={{
                          display: 'inline-block', padding: '2px 8px', borderRadius: 999,
                          fontSize: 11, fontWeight: 700, background: st.bg, color: st.fg,
                        }}>
                          {st.label}
                        </span>
                        {item.reviewed_by_name && (
                          <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                            oleh {item.reviewed_by_name} · {item.reviewed_at}
                          </div>
                        )}
                        {item.review_note && (
                          <div style={{ fontSize: 12, color: 'var(--color-text-primary)', marginTop: 4, fontStyle: 'italic' }}>
                            "{item.review_note}"
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '10px' }}>
                        {item.status === 'pending' ? (
                          <button
                            type="button"
                            onClick={() => void handleCancel(item)}
                            title="Batalkan pengajuan"
                            style={{ ...ghostBtnStyle, padding: '5px 8px', color: 'var(--color-danger)', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                          >
                            <Trash2 size={13} /> Batal
                          </button>
                        ) : (
                          <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>—</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table></CardTable>
          )}
        </div>
    </>
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Alert Banner Approval Hari Ini (sesuai desain Figcraft) */}
      {recentApproved.length > 0 && (
        <div style={{
          padding: '13px 16px', borderRadius: 12,
          background: 'rgba(220, 252, 231, 0.65)', border: '1px solid rgba(22, 163, 74, 0.4)',
          display: 'flex', alignItems: 'flex-start', gap: 10,
        }}>
          <CheckCircle2 size={18} color="#15803D" style={{ marginTop: 2, flexShrink: 0 }} />
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#166534' }}>
              {recentApproved.length} pengajuanmu baru disetujui hari ini!
            </div>
            <div style={{ fontSize: 12, color: '#15803D', marginTop: 2 }}>
              {CATEGORY_LABEL[recentApproved[0].category]} {formatRupiah(recentApproved[0].amount)} ({recentApproved[0].customer_name})
              {recentApproved[0].review_note ? ` · Catatan Lead: "${recentApproved[0].review_note}"` : ''}
            </div>
          </div>
        </div>
      )}
      {recentRejected.length > 0 && (
        <div style={{
          padding: '13px 16px', borderRadius: 12,
          background: 'rgba(254, 243, 199, 0.55)', border: '1px solid rgba(245, 158, 11, 0.45)',
          display: 'flex', alignItems: 'flex-start', gap: 10,
        }}>
          <XCircle size={18} color="#B45309" style={{ marginTop: 2, flexShrink: 0 }} />
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#92400E' }}>
              {recentRejected.length} pengajuanmu ditolak hari ini
            </div>
            <div style={{ fontSize: 12, color: '#B45309', marginTop: 2 }}>
              {CATEGORY_LABEL[recentRejected[0].category]} {formatRupiah(recentRejected[0].amount)} ({recentRejected[0].customer_name})
              {recentRejected[0].review_note ? ` · Catatan Lead: "${recentRejected[0].review_note}"` : ''}
            </div>
          </div>
        </div>
      )}
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 700 }}>Pengajuan Diskon & Gratis Ongkir / Produk</div>
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2 }}>
            Ajukan diskon atau gratis ongkir/produk ke Lead/Admin dan pantau status persetujuannya.
          </div>
        </div>
        <button
          type="button"
          onClick={() => { setFormOpen(o => !o); setFormError(null) }}
          style={{ ...primaryBtnStyle, display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          {formOpen ? <X size={15} /> : <Plus size={15} />}
          {formOpen ? 'Tutup Form' : 'Buat Pengajuan'}
        </button>
      </div>

      {/* Form Pengajuan */}
      {formOpen && (
        <form onSubmit={handleSubmit} style={{ ...cardStyle, padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 700 }}>Form Pengajuan Baru</div>

          {/* Customer picker */}
          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
              Customer <span style={{ color: 'var(--color-danger)' }}>*</span>
            </label>
            {selectedCust ? (
              <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                padding: '9px 12px', borderRadius: 9, border: '1px solid var(--color-primary)',
                background: 'var(--color-bg-subtle, rgba(79,70,229,0.05))',
              }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>{selectedCust.customer_name || 'Tanpa Nama'}</div>
                  <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{selectedCust.customer_phone || 'Tanpa No. HP'}</div>
                </div>
                <button
                  type="button"
                  onClick={() => { setSelectedCust(null); setCustOrders([]); setSelectedOrderId('') }}
                  style={{ ...ghostBtnStyle, padding: '4px 10px', fontSize: 12 }}
                >
                  Ganti
                </button>
              </div>
            ) : (
              <div style={{ position: 'relative' }}>
                <input
                  type="text"
                  value={custQuery}
                  onChange={e => setCustQuery(e.target.value)}
                  placeholder="Ketik nama atau nomor HP customer (min. 2 karakter)..."
                  style={{ ...inputStyle, width: '100%' }}
                />
                {custSearching && (
                  <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>Mencari customer...</div>
                )}
                {custResults.length > 0 && (
                  <div style={{
                    position: 'absolute', left: 0, right: 0, top: '100%', marginTop: 4, zIndex: 20,
                    background: 'var(--color-surface)', border: '1px solid var(--color-border)',
                    borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,0.12)', maxHeight: 220, overflowY: 'auto',
                  }}>
                    {custResults.map(c => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => void selectCustomer(c)}
                        style={{
                          width: '100%', textAlign: 'left', padding: '9px 12px', border: 'none',
                          borderBottom: '1px solid var(--color-border)', background: 'transparent',
                          cursor: 'pointer', fontFamily: 'inherit', color: 'var(--color-text-primary)',
                        }}
                      >
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{c.customer_name || 'Tanpa Nama'}</div>
                        <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{c.customer_phone || '—'}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Optional linked order */}
          {selectedCust && custOrders.length > 0 && (
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                Tautkan ke Order (Opsional — otomatis isi tanggal pembelian)
              </label>
              <Select value={selectedOrderId} onChange={handleSelectOrder} style={{ width: '100%' }}>
                <option value="">— Tidak ditautkan / order belum masuk —</option>
                {custOrders.map(o => (
                  <option key={o.id} value={String(o.id)}>
                    {o.purchase_date} · {o.order_no} · {o.product_summary || 'Produk'} ({formatRupiah(o.total ?? 0)})
                  </option>
                ))}
              </Select>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                Tanggal Pembelian <span style={{ color: 'var(--color-danger)' }}>*</span>
              </label>
              <input
                type="date"
                value={purchaseDate}
                onChange={e => setPurchaseDate(e.target.value)}
                required
                style={{ ...inputStyle, width: '100%' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                Kategori Pengajuan <span style={{ color: 'var(--color-danger)' }}>*</span>
              </label>
              <Select value={formCategory} onChange={v => setFormCategory(v as PengajuanCategory)} style={{ width: '100%' }}>
                {PENGAJUAN_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </Select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                Nominal Pengajuan (Rp) <span style={{ color: 'var(--color-danger)' }}>*</span>
              </label>
              <input
                type="number"
                min={0}
                step={500}
                value={amountStr}
                onChange={e => setAmountStr(e.target.value)}
                placeholder="Contoh: 25000"
                required
                style={{ ...inputStyle, width: '100%' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                Detail Produk / SKU {(formCategory === 'diskon_produk' || formCategory === 'gratis_produk') ? '(Disarankan)' : '(Opsional)'}
              </label>
              <input
                type="text"
                value={productDetail}
                onChange={e => setProductDetail(e.target.value)}
                placeholder="Contoh: 1 AM-TS-20"
                style={{ ...inputStyle, width: '100%' }}
              />
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
              Alasan / Keterangan Pengajuan <span style={{ color: 'var(--color-danger)' }}>*</span>
            </label>
            <textarea
              value={reason}
              onChange={e => setReason(e.target.value)}
              rows={2}
              required
              placeholder="Jelaskan alasan pengajuan untuk Lead/Admin..."
              style={{ ...inputStyle, width: '100%', resize: 'vertical', fontFamily: 'inherit' }}
            />
          </div>

          {formError && <div style={{ fontSize: 12, color: 'var(--color-danger)', fontWeight: 600 }}>{formError}</div>}

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => { resetForm(); setFormOpen(false) }} style={ghostBtnStyle}>
              Batal
            </button>
            <button type="submit" disabled={submitting} style={primaryBtnStyle}>
              {submitting ? 'Mengirim...' : 'Kirim Pengajuan'}
            </button>
          </div>
        </form>
      )}

      {narrow && listSection}

      {/* KPI Summary */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 12 }}>
        <div style={{ ...cardStyle, padding: '14px 16px' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>Total Diajukan</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{summary.total_count}</div>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>{formatRupiah(summary.total_amount)}</div>
        </div>
        <div style={{ ...cardStyle, padding: '14px 16px' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#B45309', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 5 }}>
            <Clock size={12} /> Menunggu Review
          </div>
          <div style={{ fontSize: 20, fontWeight: 700, color: '#B45309', marginTop: 4 }}>{summary.pending_count}</div>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>{formatRupiah(summary.pending_amount)}</div>
        </div>
        <div style={{ ...cardStyle, padding: '14px 16px' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#059669', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 5 }}>
            <CheckCircle2 size={12} /> Disetujui
          </div>
          <div style={{ fontSize: 20, fontWeight: 700, color: '#059669', marginTop: 4 }}>{summary.approved_count}</div>
          <div style={{ fontSize: 12, color: '#059669', marginTop: 2, fontWeight: 600 }}>{formatRupiah(summary.approved_amount)}</div>
        </div>
        <div style={{ ...cardStyle, padding: '14px 16px' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#DC2626', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 5 }}>
            <XCircle size={12} /> Ditolak
          </div>
          <div style={{ fontSize: 20, fontWeight: 700, color: '#DC2626', marginTop: 4 }}>{summary.rejected_count}</div>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>{formatRupiah(summary.rejected_amount)}</div>
        </div>
      </div>

      {/* Filters */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <Select value={period} onChange={v => setPeriod(v as PengajuanPeriod)} style={{ width: 150 }}>
          <option value="this_month">Bulan Ini</option>
          <option value="last_month">Bulan Lalu</option>
          <option value="date">Per Tanggal</option>
          <option value="custom">Custom Rentang</option>
          <option value="all">Semua Waktu</option>
        </Select>
        {period === 'date' && (
          <input type="date" value={date} onChange={e => setDate(e.target.value)} style={{ ...inputStyle, width: 155 }} />
        )}
        {period === 'custom' && (
          <>
            <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} style={{ ...inputStyle, width: 150 }} />
            <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>s.d.</span>
            <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} style={{ ...inputStyle, width: 150 }} />
          </>
        )}
        <Select value={status} onChange={v => setStatus(v as PengajuanStatus | '')} style={{ width: 150 }}>
          <option value="">Semua Status</option>
          <option value="pending">Menunggu</option>
          <option value="approved">Disetujui</option>
          <option value="rejected">Ditolak</option>
        </Select>
        <Select value={category} onChange={v => setCategory(v as PengajuanCategory | '')} style={{ width: 160 }}>
          <option value="">Semua Kategori</option>
          {PENGAJUAN_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
        <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 180 }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Cari customer / alasan..."
            style={{ ...inputStyle, width: '100%', paddingLeft: 30 }}
          />
        </div>
      </div>

      {!narrow && listSection}
    </div>
  )
}
