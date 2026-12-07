import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties, type FormEvent } from 'react'
import { ExternalLink, Plus, Search, Trash2, X } from 'lucide-react'
import { getActiveBrand, subscribeActiveBrand } from '../../lib/brandStore'
import { cardStyle, ghostBtnStyle, inputStyle, primaryBtnStyle } from '../../lib/styles'
import Select from '../../components/Select'
import { useNarrow } from '../../lib/useNarrow'
import { Skeleton } from '../../components/Skeleton'
import {
  categoryLabel, createCsIssue, deleteCsIssue, dictionarySkuName, fetchCsIssues, fieldErrors,
  ISSUE_CATEGORIES, searchIssueOrders, skusOf, STATUS_META, TYPE_LABEL,
  type IssueItem, type IssueOrder, type IssuePeriod, type IssueType,
} from '../../lib/issueReportApi'

const labelStyle: CSSProperties = { fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }
const hintStyle: CSSProperties = { fontSize: 12, color: 'var(--color-text-secondary)', lineHeight: 1.45 }
const errStyle: CSSProperties = { fontSize: 12, color: 'var(--color-danger)', fontWeight: 600 }

export default function CsLaporanIssue() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const narrow = useNarrow()

  const [period, setPeriod] = useState<IssuePeriod>('this_month')
  const [items, setItems] = useState<IssueItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetchCsIssues({ brand: brand || undefined, period })
      setItems(res.items)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat laporan')
    } finally {
      setLoading(false)
    }
  }, [brand, period])

  useEffect(() => { void load() }, [load])

  async function handleDelete(item: IssueItem) {
    if (!window.confirm(`Hapus laporan order ${item.order_no}?`)) return
    try {
      await deleteCsIssue(item.id)
      setItems(prev => prev.filter(i => i.id !== item.id))
    } catch (e) {
      window.alert(e instanceof Error ? e.message : 'Gagal menghapus laporan')
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ maxWidth: 620 }}>
          <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>Laporan Issue Produk & Pengiriman</h1>
          <p style={{ ...hintStyle, fontSize: 13, margin: '4px 0 0' }}>
            Customer komplain soal produk atau paket? Catat di sini. Lead langsung dapat notifikasi, dan laporanmu ikut masuk ke analisis per produk dan batch.
          </p>
        </div>
        {!formOpen && (
          <button type="button" style={{ ...primaryBtnStyle, height: 44 }} onClick={() => { setFormOpen(true); setFlash(null) }}>
            <Plus size={16} /> Buat Laporan
          </button>
        )}
      </div>

      {flash && (
        <div role="status" style={{ ...cardStyle, padding: '12px 16px', fontSize: 13, color: '#047857', fontWeight: 600 }}>{flash}</div>
      )}

      {formOpen && (
        <IssueForm
          brand={brand}
          narrow={narrow}
          onCancel={() => setFormOpen(false)}
          onCreated={item => {
            setFormOpen(false)
            setItems(prev => [item, ...prev])
            setFlash(`Laporan order ${item.order_no} terkirim ke Lead.`)
          }}
        />
      )}

      <div style={{ ...cardStyle, padding: narrow ? 14 : 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h2 style={{ fontSize: 15, fontWeight: 700, margin: 0 }}>Laporan saya</h2>
          <div style={{ width: 190 }}>
            <Select value={period} onChange={v => setPeriod(v as IssuePeriod)} ariaLabel="Periode laporan">
              <option value="this_month">Bulan ini</option>
              <option value="last_month">Bulan lalu</option>
              <option value="90d">90 hari terakhir</option>
              <option value="all">Semua</option>
            </Select>
          </div>
        </div>

        {loading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {[0, 1, 2].map(i => <Skeleton key={i} style={{ height: 74, borderRadius: 10 }} />)}
          </div>
        ) : error ? (
          <div role="alert" style={{ padding: 16, fontSize: 13, color: 'var(--color-danger)' }}>
            {error}. <button type="button" onClick={() => void load()} style={{ ...ghostBtnStyle, display: 'inline-flex', height: 32, marginLeft: 8 }}>Coba lagi</button>
          </div>
        ) : items.length === 0 ? (
          <div style={{ padding: '22px 8px', fontSize: 13, color: 'var(--color-text-secondary)' }}>
            Belum ada laporan di periode ini. Kalau ada customer yang komplain soal produk atau paketnya, tekan <strong>Buat Laporan</strong>.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {items.map(item => (
              <IssueRow key={item.id} item={item} brand={brand} onDelete={() => void handleDelete(item)} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function IssueRow({ item, brand, onDelete }: { item: IssueItem, brand: string | null, onDelete: () => void }) {
  const st = STATUS_META[item.status]
  const skuName = item.sku ? dictionarySkuName(brand, item.sku) : null
  return (
    <div style={{ border: '1px solid var(--color-border)', borderRadius: 10, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ fontSize: 13, fontWeight: 700 }}>
          {item.order_no} · {item.customer_name}
        </div>
        <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 6, background: st.bg, color: st.fg }}>{st.label}</span>
      </div>
      <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
        {TYPE_LABEL[item.issue_type]}: {categoryLabel(item.category)}
        {item.sku ? ` · ${skuName ?? item.sku}` : ''}
        {' · '}Batch {item.batch_unknown ? 'belum diketahui' : item.batch_code}
        {' · '}{item.created_at}
      </div>
      <div style={{ fontSize: 13, lineHeight: 1.45 }}>{item.detail}</div>
      {item.lead_note && (
        <div style={{ fontSize: 12, padding: '8px 10px', borderRadius: 8, background: 'var(--color-surface-alt)' }}>
          <strong>Catatan {item.handled_by_name ?? 'Lead'}:</strong> {item.lead_note}
        </div>
      )}
      <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
        <a href={item.evidence_url} target="_blank" rel="noreferrer" style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-primary)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          Buka bukti <ExternalLink size={12} />
        </a>
        {item.status === 'baru' && (
          <button type="button" onClick={onDelete} style={{ border: 'none', background: 'none', padding: '6px 0', cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--color-danger)', display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'inherit' }}>
            <Trash2 size={12} /> Hapus
          </button>
        )}
      </div>
    </div>
  )
}

function IssueForm({ brand, narrow, onCancel, onCreated }: {
  brand: string | null
  narrow: boolean
  onCancel: () => void
  onCreated: (item: IssueItem) => void
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<IssueOrder[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [order, setOrder] = useState<IssueOrder | null>(null)

  const [type, setType] = useState<IssueType>('produk')
  const [category, setCategory] = useState(ISSUE_CATEGORIES.produk[0].value)
  const [sku, setSku] = useState('')
  const [batch, setBatch] = useState('')
  const [batchUnknown, setBatchUnknown] = useState(false)
  const [detail, setDetail] = useState('')
  const [evidence, setEvidence] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)

  const orderSkus = skusOf(order?.product_summary ?? null)
  const clearErr = (k: string) => setErrors(prev => {
    if (!(k in prev)) return prev
    const next = { ...prev }
    delete next[k]
    return next
  })

  async function runSearch(e?: FormEvent) {
    e?.preventDefault()
    const q = query.trim()
    if (q.length < 3) { setSearchError('Ketik minimal 3 huruf atau angka.'); return }
    setSearching(true)
    setSearchError(null)
    try {
      const res = await searchIssueOrders(q)
      setResults(res.orders)
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Pencarian gagal')
    } finally {
      setSearching(false)
    }
  }

  function pickOrder(o: IssueOrder) {
    setOrder(o)
    const skus = skusOf(o.product_summary)
    setSku(skus.length === 1 ? skus[0] : '')
  }

  function changeType(t: IssueType) {
    setType(t)
    setCategory(ISSUE_CATEGORIES[t][0].value)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!order) return
    setSubmitting(true)
    setErrors({})
    setSubmitError(null)
    try {
      const res = await createCsIssue({
        order_id: order.id, issue_type: type, category, sku,
        batch_code: batchUnknown ? '' : batch, batch_unknown: batchUnknown,
        detail, evidence_url: evidence.trim(),
      })
      onCreated(res.item)
    } catch (err) {
      const fe = fieldErrors(err)
      if (Object.keys(fe).length > 0) setErrors(fe)
      else setSubmitError(err instanceof Error ? err.message : 'Gagal mengirim laporan')
    } finally {
      setSubmitting(false)
    }
  }

  // minWidth 0: tanpa ini isi grid (Select dengan label produk panjang) melebar keluar kartu di layar HP.
  const fieldGap: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }

  return (
    <div style={{ ...cardStyle, padding: narrow ? 14 : 20, display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>Laporan baru</h2>
        <button type="button" aria-label="Tutup form" onClick={onCancel} style={{ ...ghostBtnStyle, height: 44, width: 44, padding: 0, justifyContent: 'center' }}>
          <X size={16} />
        </button>
      </div>

      {/* Langkah 1: order */}
      <div style={fieldGap}>
        <span style={labelStyle}>1. Order yang bermasalah</span>
        {order ? (
          <div style={{ border: '1px solid var(--color-primary)', borderRadius: 10, padding: '10px 12px', display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <OrderSummary o={order} brand={brand} />
            <button type="button" onClick={() => setOrder(null)} style={{ ...ghostBtnStyle, height: 36, fontSize: 13 }}>Ganti order</button>
          </div>
        ) : (
          <>
            <form onSubmit={e => void runSearch(e)} style={{ display: 'flex', gap: 8 }}>
              <input
                aria-label="Cari order"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Nomor order, nomor resi, nama, atau no HP customer"
                style={{ ...inputStyle, height: 44, fontSize: 14 }}
              />
              <button type="submit" disabled={searching} style={{ ...primaryBtnStyle, height: 44, flexShrink: 0 }}>
                <Search size={15} /> {searching ? 'Mencari...' : 'Cari'}
              </button>
            </form>
            {searchError && <span style={errStyle}>{searchError}</span>}
            {results && results.length === 0 && (
              <span style={hintStyle}>Order tidak ketemu di data customermu. Cek lagi nomor ordernya, atau coba cari pakai nama customer.</span>
            )}
            {results && results.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 320, overflowY: 'auto' }}>
                {results.map(o => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => pickOrder(o)}
                    style={{ textAlign: 'left', border: '1px solid var(--color-border)', borderRadius: 10, padding: '10px 12px', background: 'var(--color-surface)', cursor: 'pointer', fontFamily: 'inherit', color: 'inherit' }}
                  >
                    <OrderSummary o={o} brand={brand} />
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {order && (
        <form onSubmit={e => void submit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={fieldGap}>
            <span style={labelStyle} id="issue-type-label">2. Jenis issue</span>
            <div role="radiogroup" aria-labelledby="issue-type-label" style={{ display: 'flex', gap: 8 }}>
              {(['produk', 'pengiriman'] as const).map(t => (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={type === t}
                  onClick={() => changeType(t)}
                  style={{
                    flex: 1, height: 44, borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                    border: type === t ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                    background: type === t ? 'var(--color-primary-subtle)' : 'var(--color-surface)',
                    color: type === t ? 'var(--color-primary)' : 'var(--color-text-primary)',
                  }}
                >
                  {t === 'produk' ? 'Produknya bermasalah' : 'Rusak saat pengiriman'}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr' : '1fr 1fr', gap: 16 }}>
            <div style={fieldGap}>
              <span style={labelStyle}>3. Kategori</span>
              <Select value={category} onChange={v => { setCategory(v); clearErr('category') }} ariaLabel="Kategori issue">
                {ISSUE_CATEGORIES[type].map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </Select>
              {errors.category && <span style={errStyle}>{errors.category}</span>}
            </div>
            <div style={fieldGap}>
              <span style={labelStyle}>4. Produk {type === 'produk' ? 'yang bermasalah' : '(kalau hanya satu produk)'}</span>
              <Select value={sku} onChange={v => { setSku(v); clearErr('sku') }} ariaLabel="Produk bermasalah">
                <option value="">{type === 'produk' ? 'Pilih produk' : 'Seluruh paket'}</option>
                {orderSkus.map(s => {
                  const name = dictionarySkuName(brand, s)
                  return <option key={s} value={s}>{name ? `${name} (${s})` : s}</option>
                })}
              </Select>
              {errors.sku && <span style={errStyle}>{errors.sku}</span>}
            </div>
          </div>

          <div style={fieldGap}>
            <label htmlFor="issue-batch" style={labelStyle}>5. Nomor batch produksi</label>
            <span style={hintStyle}>
              Minta customer cek kode batch atau tanggal produksi di kemasan (biasanya di bawah botol, di ujung tube, atau di kardus). Kalau bisa, minta fotonya sekalian.
            </span>
            <input
              id="issue-batch"
              value={batch}
              disabled={batchUnknown}
              onChange={e => { setBatch(e.target.value); clearErr('batch_code') }}
              placeholder="Contoh: kode yang tercetak di kemasan"
              style={{ ...inputStyle, height: 44, fontSize: 14, opacity: batchUnknown ? 0.55 : 1 }}
            />
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer', minHeight: 32 }}>
              <input type="checkbox" checked={batchUnknown} onChange={e => { setBatchUnknown(e.target.checked); clearErr('batch_code') }} style={{ width: 18, height: 18 }} />
              Customer belum tahu atau tidak bisa cek nomor batch
            </label>
            {errors.batch_code && <span style={errStyle}>{errors.batch_code}</span>}
          </div>

          <div style={fieldGap}>
            <label htmlFor="issue-detail" style={labelStyle}>6. Detail keluhan</label>
            <textarea
              id="issue-detail"
              value={detail}
              onChange={e => { setDetail(e.target.value); clearErr('detail') }}
              rows={4}
              placeholder="Tulis apa yang dialami customer, misalnya: sunscreen keluar minyak saja, krimnya terpisah, baru dibuka 2 hari."
              style={{ ...inputStyle, height: 'auto', padding: '10px 14px', fontSize: 14, resize: 'vertical', lineHeight: 1.45 }}
            />
            {errors.detail && <span style={errStyle}>{errors.detail}</span>}
          </div>

          <div style={fieldGap}>
            <label htmlFor="issue-evidence" style={labelStyle}>7. Link Google Drive foto/video</label>
            <span style={hintStyle}>Set akses link ke "Siapa saja yang memiliki link" supaya Lead bisa membukanya.</span>
            <input
              id="issue-evidence"
              type="url"
              value={evidence}
              onChange={e => { setEvidence(e.target.value); clearErr('evidence_url') }}
              placeholder="https://drive.google.com/..."
              style={{ ...inputStyle, height: 44, fontSize: 14 }}
            />
            {errors.evidence_url && <span style={errStyle}>{errors.evidence_url}</span>}
          </div>

          {submitError && <div role="alert" style={errStyle}>{submitError}</div>}
          {Object.keys(errors).length > 0 && <div role="alert" style={errStyle}>Ada isian yang perlu dicek lagi.</div>}

          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button type="button" onClick={onCancel} style={{ ...ghostBtnStyle, height: 44 }}>Batal</button>
            <button type="submit" disabled={submitting} style={{ ...primaryBtnStyle, height: 44, opacity: submitting ? 0.7 : 1 }}>
              {submitting ? 'Mengirim...' : 'Kirim ke Lead'}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

function OrderSummary({ o, brand }: { o: IssueOrder, brand: string | null }) {
  const products = skusOf(o.product_summary).map(s => dictionarySkuName(brand, s) ?? s).join(', ')
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
      <span style={{ fontSize: 13, fontWeight: 700 }}>{o.order_no} · {o.customer_name ?? 'Tanpa nama'}</span>
      <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
        {o.order_date ?? '-'}{o.courier ? ` · ${o.courier}` : ''}{o.awb ? ` ${o.awb}` : ''}
      </span>
      <span style={{ fontSize: 12, color: 'var(--color-text-secondary)', overflowWrap: 'anywhere' }}>{products || 'Isi paket tidak tercatat'}</span>
    </div>
  )
}
