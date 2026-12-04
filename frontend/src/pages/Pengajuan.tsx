import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { Check, CheckCircle2, Clock, Search, X, XCircle } from 'lucide-react'
import { getActiveBrand, subscribeActiveBrand } from '../lib/brandStore'
import { cardStyle, ghostBtnStyle, inputStyle, primaryBtnStyle } from '../lib/styles'
import Select from '../components/Select'
import CardTable from '../components/mobile/CardTable'
import { useNarrow } from '../lib/useNarrow'
import { SkeletonTableRows } from '../components/Skeleton'
import {
  CATEGORY_LABEL,
  fetchLeadPengajuan,
  formatRupiah,
  PENGAJUAN_CATEGORIES,
  reviewLeadPengajuan,
  STATUS_META,
  todayWibIso,
  type PengajuanCategory,
  type PengajuanCategoryBreakdown,
  type PengajuanItem,
  type PengajuanPeriod,
  type PengajuanStatus,
  type PengajuanSummary,
} from '../lib/pengajuanApi'

const EMPTY_SUMMARY: PengajuanSummary = {
  total_count: 0, total_amount: 0,
  pending_count: 0, pending_amount: 0,
  approved_count: 0, approved_amount: 0,
  rejected_count: 0, rejected_amount: 0,
  not_approved_count: 0, not_approved_amount: 0,
}

export default function LeadPengajuan() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const narrow = useNarrow()

  const [period, setPeriod] = useState<PengajuanPeriod>('this_month')
  const [date, setDate] = useState(todayWibIso())
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [status, setStatus] = useState<PengajuanStatus | ''>('')
  const [category, setCategory] = useState<PengajuanCategory | ''>('')
  const [csUserId, setCsUserId] = useState('')
  const [search, setSearch] = useState('')

  const [items, setItems] = useState<PengajuanItem[]>([])
  const [summary, setSummary] = useState<PengajuanSummary>(EMPTY_SUMMARY)
  const [byCategory, setByCategory] = useState<PengajuanCategoryBreakdown[]>([])
  const [csOptions, setCsOptions] = useState<{ id: number, name: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Review modal state
  const [reviewTarget, setReviewTarget] = useState<{ item: PengajuanItem, decision: 'approved' | 'rejected' } | null>(null)
  const [reviewNote, setReviewNote] = useState('')
  const [savingReview, setSavingReview] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetchLeadPengajuan({
        brand: brand || undefined,
        period,
        date,
        date_from: dateFrom,
        date_to: dateTo,
        status,
        category,
        cs_user_id: csUserId,
        q: search,
      })
      setItems(res.items)
      setSummary(res.summary)
      setByCategory(res.by_category)
      setCsOptions(res.cs_options ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat data pengajuan.')
    } finally {
      setLoading(false)
    }
  }, [brand, period, date, dateFrom, dateTo, status, category, csUserId, search])

  useEffect(() => {
    void load()
  }, [load])

  function openReview(item: PengajuanItem, decision: 'approved' | 'rejected') {
    setReviewTarget({ item, decision })
    setReviewNote(item.review_note ?? '')
  }

  async function submitReview(e: React.FormEvent) {
    e.preventDefault()
    if (!reviewTarget) return
    setSavingReview(true)
    setError(null)
    try {
      await reviewLeadPengajuan(reviewTarget.item.id, reviewTarget.decision, reviewNote)
      setReviewTarget(null)
      setReviewNote('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan keputusan review.')
    } finally {
      setSavingReview(false)
    }
  }

  const latestPending = items.find(i => i.status === 'pending')

  // Di HP daftar pengajuan naik ke bawah filter supaya pengajuan baru langsung terlihat;
  // di layar lebar urutannya tetap seperti semula (daftar di paling bawah).
  const listSection = (
    <>
      {narrow && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, padding: '0 4px' }}>
          <div style={{ fontSize: 15, fontWeight: 700 }}>Pengajuan terbaru</div>
          {summary.pending_count > 0 && (
            <span style={{ fontSize: 12, fontWeight: 600, color: '#B45309' }}>{summary.pending_count} menunggu review</span>
          )}
        </div>
      )}
        {error && <div style={{ fontSize: 13, color: 'var(--color-danger)', fontWeight: 600 }}>{error}</div>}

        {/* Daftar Pengajuan */}
        <div style={{ ...cardStyle, padding: 4 }}>
          {loading ? (
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <tbody><SkeletonTableRows cols={8} /></tbody>
            </table></CardTable>
          ) : items.length === 0 ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>
              Tidak ada pengajuan pada filter ini.
            </div>
          ) : (
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Tgl Beli</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>CS Pengaju</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Customer</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Kategori</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Nominal</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Alasan & Produk</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Status & Info</th>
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
                        <div style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>Ajuan: {item.created_at}</div>
                      </td>
                      <td style={{ padding: '10px', fontWeight: 600, whiteSpace: 'nowrap' }}>{item.cs_name}</td>
                      <td style={{ padding: '10px' }}>
                        <div style={{ fontWeight: 600 }}>{item.customer_name}</div>
                        {item.customer_phone && (
                          <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{item.customer_phone}</div>
                        )}
                      </td>
                      <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>{CATEGORY_LABEL[item.category]}</td>
                      <td style={{ padding: '10px', fontWeight: 700, whiteSpace: 'nowrap' }}>{formatRupiah(item.amount)}</td>
                      <td style={{ padding: '10px', maxWidth: 250 }}>
                        {item.product_detail && (
                          <div className="font-mono" style={{ fontSize: 11, color: 'var(--color-primary)', marginBottom: 2 }}>
                            {item.product_detail}
                          </div>
                        )}
                        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{item.reason}</div>
                      </td>
                      <td style={{ padding: '10px', maxWidth: 210 }}>
                        <span style={{
                          display: 'inline-block', padding: '2px 8px', borderRadius: 999,
                          fontSize: 11, fontWeight: 700, background: st.bg, color: st.fg,
                        }}>
                          {st.label}
                        </span>
                        {item.reviewed_by_name && (
                          <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                            {item.reviewed_by_name} · {item.reviewed_at}
                          </div>
                        )}
                        {item.review_note && (
                          <div style={{ fontSize: 12, color: 'var(--color-text-primary)', marginTop: 4, fontStyle: 'italic' }}>
                            "{item.review_note}"
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', gap: 6 }}>
                          {item.status !== 'approved' && (
                            <button
                              type="button"
                              onClick={() => openReview(item, 'approved')}
                              style={{
                                border: 'none', borderRadius: 7, padding: '5px 9px', cursor: 'pointer',
                                background: 'rgba(16, 185, 129, 0.16)', color: '#059669',
                                fontSize: 12, fontWeight: 700, fontFamily: 'inherit',
                                display: 'inline-flex', alignItems: 'center', gap: 4,
                              }}
                            >
                              <Check size={13} /> Setujui
                            </button>
                          )}
                          {item.status !== 'rejected' && (
                            <button
                              type="button"
                              onClick={() => openReview(item, 'rejected')}
                              style={{
                                border: 'none', borderRadius: 7, padding: '5px 9px', cursor: 'pointer',
                                background: 'rgba(239, 68, 68, 0.14)', color: '#DC2626',
                                fontSize: 12, fontWeight: 700, fontFamily: 'inherit',
                                display: 'inline-flex', alignItems: 'center', gap: 4,
                              }}
                            >
                              <X size={13} /> Tolak
                            </button>
                          )}
                        </div>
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
      {/* Alert Banner Pending (sesuai desain Figcraft) */}
      {summary.pending_count > 0 && (
        <div style={{
          padding: '13px 16px', borderRadius: 12,
          background: 'rgba(254, 243, 199, 0.55)', border: '1px solid rgba(245, 158, 11, 0.45)',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap',
        }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
            <Clock size={18} color="#B45309" style={{ marginTop: 2, flexShrink: 0 }} />
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#92400E' }}>
                {summary.pending_count} pengajuan CS menunggu approval (Total {formatRupiah(summary.pending_amount)})
              </div>
              {latestPending && (
                <div style={{ fontSize: 12, color: '#B45309', marginTop: 2 }}>
                  Terbaru dari <b>{latestPending.cs_name}</b> ({CATEGORY_LABEL[latestPending.category]} {formatRupiah(latestPending.amount)} · {latestPending.customer_name}).
                </div>
              )}
            </div>
          </div>
          {status !== 'pending' && (
            <button
              type="button"
              onClick={() => setStatus('pending')}
              style={{
                height: 32, padding: '0 12px', borderRadius: 8, border: '1px solid #F59E0B',
                background: '#FFFFFF', color: '#B45309', fontSize: 12, fontWeight: 700,
                cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0,
              }}
            >
              Filter Menunggu ({summary.pending_count})
            </button>
          )}
        </div>
      )}

      {/* Filter Bar */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <Select value={period} onChange={v => setPeriod(v as PengajuanPeriod)} style={{ width: 155 }}>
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
        <Select value={status} onChange={v => setStatus(v as PengajuanStatus | '')} style={{ width: 145 }}>
          <option value="">Semua Status</option>
          <option value="pending">Menunggu</option>
          <option value="approved">Disetujui</option>
          <option value="rejected">Ditolak</option>
        </Select>
        <Select value={category} onChange={v => setCategory(v as PengajuanCategory | '')} style={{ width: 160 }}>
          <option value="">Semua Kategori</option>
          {PENGAJUAN_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
        <Select value={csUserId} onChange={setCsUserId} style={{ width: 165 }} searchable placeholder="Semua CS">
          <option value="">Semua CS</option>
          {csOptions.map(c => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
        </Select>
        <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 180 }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Cari CS, customer, alasan..."
            style={{ ...inputStyle, width: '100%', paddingLeft: 30 }}
          />
        </div>
      </div>

      {narrow && listSection}

      {/* Top KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: 12 }}>
        <div style={{ ...cardStyle, padding: '14px 16px' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>Total Pengajuan</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{summary.total_count}</div>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>{formatRupiah(summary.total_amount)}</div>
        </div>
        <div style={{ ...cardStyle, padding: '14px 16px' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#059669', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 5 }}>
            <CheckCircle2 size={12} /> Disetujui (Approved)
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, color: '#059669', marginTop: 4 }}>{formatRupiah(summary.approved_amount)}</div>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>{summary.approved_count} pengajuan</div>
        </div>
        <div style={{ ...cardStyle, padding: '14px 16px' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#DC2626', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 5 }}>
            <XCircle size={12} /> Tidak Disetujui (Ditolak)
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, color: '#DC2626', marginTop: 4 }}>{formatRupiah(summary.rejected_amount)}</div>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>{summary.rejected_count} pengajuan ditolak</div>
        </div>
        <div style={{ ...cardStyle, padding: '14px 16px' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#B45309', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 5 }}>
            <Clock size={12} /> Belum Direview (Pending)
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, color: '#B45309', marginTop: 4 }}>{formatRupiah(summary.pending_amount)}</div>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>{summary.pending_count} menunggu review</div>
        </div>
      </div>

      {/* Category Breakdown Table */}
      <div style={{ ...cardStyle, padding: 14 }}>
        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>
          Rekap per Kategori (Nilai Disetujui vs Tidak Disetujui)
        </div>
        <CardTable>
          <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                <th style={{ padding: '7px 10px', fontWeight: 600 }}>Kategori</th>
                <th style={{ padding: '7px 10px', fontWeight: 600 }}>Diajukan</th>
                <th style={{ padding: '7px 10px', fontWeight: 600, color: '#059669' }}>Disetujui (Approved)</th>
                <th style={{ padding: '7px 10px', fontWeight: 600, color: '#DC2626' }}>Ditolak</th>
                <th style={{ padding: '7px 10px', fontWeight: 600, color: '#B45309' }}>Menunggu</th>
                <th style={{ padding: '7px 10px', fontWeight: 600 }}>Total Tidak Diapprove</th>
              </tr>
            </thead>
            <tbody>
              {byCategory.map(row => (
                <tr key={row.category} style={{ borderTop: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '9px 10px', fontWeight: 600 }}>{CATEGORY_LABEL[row.category]}</td>
                  <td style={{ padding: '9px 10px' }}>
                    {row.total_count} <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>({formatRupiah(row.total_amount)})</span>
                  </td>
                  <td style={{ padding: '9px 10px', fontWeight: 700, color: '#059669' }}>
                    {formatRupiah(row.approved_amount)}{' '}
                    <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--color-text-muted)' }}>({row.approved_count})</span>
                  </td>
                  <td style={{ padding: '9px 10px', color: '#DC2626', fontWeight: 600 }}>
                    {formatRupiah(row.rejected_amount)}{' '}
                    <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--color-text-muted)' }}>({row.rejected_count})</span>
                  </td>
                  <td style={{ padding: '9px 10px', color: '#B45309' }}>
                    {formatRupiah(row.pending_amount)}{' '}
                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>({row.pending_count})</span>
                  </td>
                  <td style={{ padding: '9px 10px', fontWeight: 600 }}>
                    {formatRupiah(row.not_approved_amount)}{' '}
                    <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--color-text-muted)' }}>({row.not_approved_count})</span>
                  </td>
                </tr>
              ))}
              <tr style={{ borderTop: '2px solid var(--color-border)', fontWeight: 700, background: 'var(--color-bg-subtle, rgba(148,163,184,0.08))' }}>
                <td style={{ padding: '9px 10px' }}>Total</td>
                <td style={{ padding: '9px 10px' }}>{summary.total_count} ({formatRupiah(summary.total_amount)})</td>
                <td style={{ padding: '9px 10px', color: '#059669' }}>{formatRupiah(summary.approved_amount)} ({summary.approved_count})</td>
                <td style={{ padding: '9px 10px', color: '#DC2626' }}>{formatRupiah(summary.rejected_amount)} ({summary.rejected_count})</td>
                <td style={{ padding: '9px 10px', color: '#B45309' }}>{formatRupiah(summary.pending_amount)} ({summary.pending_count})</td>
                <td style={{ padding: '9px 10px' }}>{formatRupiah(summary.not_approved_amount)} ({summary.not_approved_count})</td>
              </tr>
            </tbody>
          </table>
        </CardTable>
      </div>

      {!narrow && listSection}

      {/* Review Modal (sesuai desain Figcraft) */}
      {reviewTarget && (() => {
        const it = reviewTarget.item
        const initials = (it.cs_name || 'CS').split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase()
        const isApprove = reviewTarget.decision === 'approved'
        return (
          <div
            onClick={() => !savingReview && setReviewTarget(null)}
            style={{
              position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.5)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, zIndex: 60,
            }}
          >
            <form
              onClick={e => e.stopPropagation()}
              onSubmit={submitReview}
              style={{
                ...cardStyle, width: '100%', maxWidth: 468, padding: 22, borderRadius: 16,
                display: 'flex', flexDirection: 'column', gap: 16, boxShadow: '0 20px 48px rgba(0,0,0,0.22)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{
                    fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 999,
                    background: isApprove ? 'rgba(22, 163, 74, 0.14)' : 'rgba(220, 38, 38, 0.12)',
                    color: isApprove ? '#15803D' : '#DC2626',
                  }}>
                    {isApprove ? 'KONFIRMASI SETUJUI' : 'KONFIRMASI TOLAK'}
                  </span>
                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-muted)' }}>
                    #PGJ-{it.id} · {it.brand.toUpperCase()}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={savingReview}
                  onClick={() => setReviewTarget(null)}
                  aria-label="Tutup"
                  style={{
                    width: 30, height: 30, borderRadius: 8, border: '1px solid var(--color-border)',
                    background: 'transparent', color: 'var(--color-text-secondary)',
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
                  }}
                >
                  <X size={15} />
                </button>
              </div>

              <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--color-text-primary)', marginTop: -6 }}>
                Tinjau Pengajuan {CATEGORY_LABEL[it.category]}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{
                  width: 36, height: 36, borderRadius: '50%', flexShrink: 0,
                  background: 'var(--color-primary-subtle)', color: 'var(--color-primary)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700,
                }}>
                  {initials}
                </div>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>
                    {it.cs_name} · CS Retention
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                    Tanggal pembelian: {it.purchase_date}{it.order_no ? ` · Order ${it.order_no}` : ''}
                  </div>
                </div>
              </div>

              <div style={{
                padding: 14, borderRadius: 12, background: 'var(--color-surface-alt)',
                border: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column', gap: 10,
              }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Kategori</div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', marginTop: 2 }}>{CATEGORY_LABEL[it.category]}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Nominal Pengajuan</div>
                    <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--color-primary)', marginTop: 2 }}>{formatRupiah(it.amount)}</div>
                  </div>
                </div>
                <div style={{ height: 1, background: 'var(--color-border)' }} />
                <div>
                  <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Pelanggan</div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', marginTop: 2 }}>
                    {it.customer_name} {it.customer_phone ? `(${it.customer_phone})` : ''}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Alasan CS</div>
                  <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2, lineHeight: 1.45 }}>{it.reason}</div>
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6, color: 'var(--color-text-primary)' }}>
                  Catatan Review Lead (dikirim ke notifikasi CS) {isApprove ? '(Opsional)' : '(Disarankan diisi)'}
                </label>
                <textarea
                  value={reviewNote}
                  onChange={e => setReviewNote(e.target.value)}
                  rows={3}
                  placeholder={
                    isApprove
                      ? 'Contoh: Oke disetujui, pastikan kirim hari ini ya...'
                      : 'Contoh: Belum memenuhi minimal belanja...'
                  }
                  style={{ ...inputStyle, width: '100%', resize: 'vertical', fontFamily: 'inherit', boxSizing: 'border-box' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button type="button" disabled={savingReview} onClick={() => setReviewTarget(null)} style={ghostBtnStyle}>
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingReview}
                  style={{
                    ...primaryBtnStyle,
                    background: isApprove ? '#16A34A' : '#DC2626',
                    display: 'inline-flex', alignItems: 'center', gap: 6,
                  }}
                >
                  {isApprove ? <Check size={14} /> : <X size={14} />}
                  {savingReview ? 'Menyimpan...' : isApprove ? 'Setujui Pengajuan' : 'Tolak Pengajuan'}
                </button>
              </div>
            </form>
          </div>
        )
      })()}
    </div>
  )
}
