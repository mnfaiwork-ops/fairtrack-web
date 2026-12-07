import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { ExternalLink, X } from 'lucide-react'
import { getActiveBrand, subscribeActiveBrand } from '../lib/brandStore'
import { cardStyle, ghostBtnStyle, inputStyle, primaryBtnStyle } from '../lib/styles'
import Select from '../components/Select'
import { Skeleton } from '../components/Skeleton'
import { useNarrow } from '../lib/useNarrow'
import { useSkuNames } from '../lib/skuNames'
import { skuShort } from '../components/SkuLabel'
import {
  categoryLabel, fetchLeadIssues, STATUS_META, TYPE_LABEL, updateLeadIssue,
  type IssueItem, type IssueLeadData, type IssuePeriod, type IssueStatus, type IssueType,
} from '../lib/issueReportApi'

const PRODUK_COLOR = '#B45309'
const KIRIM_COLOR = '#2563EB'
const sectionTitle: CSSProperties = { fontSize: 14, fontWeight: 700, margin: 0 }
const sectionHint: CSSProperties = { fontSize: 12, color: 'var(--color-text-secondary)', margin: '2px 0 0' }

/**
 * Laporan issue produk dan pengiriman dari CS. Halaman ini menjawab dua pertanyaan Lead:
 * produk/batch mana yang berulang dikeluhkan, dan laporan mana yang belum ditanggapi.
 */
export default function LeadLaporanIssue() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const narrow = useNarrow()
  const skuNames = useSkuNames(brand)

  const [period, setPeriod] = useState<IssuePeriod>('this_month')
  const [type, setType] = useState<IssueType | ''>('')
  const [status, setStatus] = useState<IssueStatus | ''>('')
  const [csUserId, setCsUserId] = useState('')
  const [sku, setSku] = useState('')
  const [search, setSearch] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')

  const [data, setData] = useState<IssueLeadData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setData(await fetchLeadIssues({
        brand: brand || undefined, period, issue_type: type, status, cs_user_id: csUserId, sku, q: appliedSearch,
      }))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat laporan issue')
    } finally {
      setLoading(false)
    }
  }, [brand, period, type, status, csUserId, sku, appliedSearch])

  useEffect(() => { void load() }, [load])

  const name = (code: string) => skuShort(code, skuNames)

  function replaceItem(item: IssueItem) {
    setData(prev => prev ? { ...prev, items: prev.items.map(i => i.id === item.id ? item : i) } : prev)
  }

  const s = data?.summary
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>Laporan Issue Produk & Pengiriman</h1>
        <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '4px 0 0', maxWidth: 680 }}>
          Keluhan customer yang dicatat CS, lengkap dengan batch produksi dan bukti foto/video. Batch yang dilaporkan lebih dari sekali perlu dicek ke tim produksi.
        </p>
      </div>

      <div style={{ ...cardStyle, padding: 14, display: 'grid', gridTemplateColumns: narrow ? '1fr 1fr' : 'repeat(5, minmax(0, 1fr)) 1.4fr', gap: 10, alignItems: 'end' }}>
        <Filter label="Periode">
          <Select value={period} onChange={v => setPeriod(v as IssuePeriod)} ariaLabel="Periode">
            <option value="this_month">Bulan ini</option>
            <option value="last_month">Bulan lalu</option>
            <option value="90d">90 hari terakhir</option>
            <option value="all">Semua</option>
          </Select>
        </Filter>
        <Filter label="Jenis">
          <Select value={type} onChange={v => setType(v as IssueType | '')} ariaLabel="Jenis issue">
            <option value="">Semua jenis</option>
            <option value="produk">Produk</option>
            <option value="pengiriman">Pengiriman</option>
          </Select>
        </Filter>
        <Filter label="Status">
          <Select value={status} onChange={v => setStatus(v as IssueStatus | '')} ariaLabel="Status">
            <option value="">Semua status</option>
            <option value="baru">Belum ditinjau</option>
            <option value="ditinjau">Ditinjau</option>
            <option value="selesai">Selesai</option>
          </Select>
        </Filter>
        <Filter label="CS">
          <Select value={csUserId} onChange={setCsUserId} ariaLabel="CS">
            <option value="">Semua CS</option>
            {(data?.cs_options ?? []).map(c => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
          </Select>
        </Filter>
        <Filter label="Produk">
          <Select value={sku} onChange={setSku} ariaLabel="Produk">
            <option value="">Semua produk</option>
            {sku && !(data?.by_sku ?? []).some(r => r.sku === sku) && <option value={sku}>{name(sku)}</option>}
            {(data?.by_sku ?? []).map(r => <option key={r.sku} value={r.sku}>{name(r.sku)}</option>)}
          </Select>
        </Filter>
        <form
          onSubmit={e => { e.preventDefault(); setAppliedSearch(search.trim()) }}
          style={{ gridColumn: narrow ? 'span 2' : undefined, display: 'flex', flexDirection: 'column', gap: 4 }}
        >
          <label htmlFor="issue-search" style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)' }}>Cari</label>
          <input
            id="issue-search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Order, customer, batch, isi keluhan"
            style={{ ...inputStyle, height: 44, fontSize: 14 }}
          />
        </form>
      </div>

      {loading && !data ? (
        <div style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr' : '1fr 1fr', gap: 12 }}>
          {[0, 1, 2, 3].map(i => <Skeleton key={i} style={{ height: 180, borderRadius: 16 }} />)}
        </div>
      ) : error ? (
        <div role="alert" style={{ ...cardStyle, padding: 18, fontSize: 13, color: 'var(--color-danger)' }}>
          {error}. <button type="button" onClick={() => void load()} style={{ ...ghostBtnStyle, display: 'inline-flex', height: 36, marginLeft: 8 }}>Muat ulang</button>
        </div>
      ) : data && s && s.total === 0 ? (
        <div style={{ ...cardStyle, padding: 22, fontSize: 13, color: 'var(--color-text-secondary)' }}>
          Belum ada laporan issue dengan filter ini. CS membuat laporan dari menu Laporan Issue di FT CS; laporan baru akan muncul di sini dan di notifikasi.
        </div>
      ) : data && s ? (
        <>
          <div style={{ ...cardStyle, padding: 0, overflow: 'hidden', display: 'grid', gridTemplateColumns: narrow ? '1fr 1fr' : 'repeat(5, 1fr)', gap: 1, background: 'var(--color-border)' }}>
            <Stat label="Belum ditinjau" value={s.baru} accent={s.baru > 0} sub={s.baru > 0 ? 'Perlu tanggapan Lead' : 'Semua sudah ditanggapi'} />
            <Stat label="Total laporan" value={s.total} sub={`${s.ditinjau} ditinjau · ${s.selesai} selesai`} />
            <Stat label="Issue produk" value={s.produk} />
            <Stat label="Issue pengiriman" value={s.pengiriman} />
            <Stat label="Batch belum diketahui" value={s.batch_unknown} sub="Customer tidak bisa cek batch" span={narrow} />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr' : '1.2fr 1fr', gap: 12 }}>
            <Panel title="Batch yang dilaporkan" hint="Batch dengan 2 laporan atau lebih ditandai. Huruf besar/kecil dan spasi disamakan.">
              {data.by_batch.length === 0 ? (
                <Muted>Belum ada laporan yang mencantumkan nomor batch.</Muted>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)', fontSize: 12 }}>
                        <th style={{ padding: '6px 8px', fontWeight: 600 }}>Produk</th>
                        <th style={{ padding: '6px 8px', fontWeight: 600 }}>Batch</th>
                        <th style={{ padding: '6px 8px', fontWeight: 600, textAlign: 'right' }}>Laporan</th>
                        <th style={{ padding: '6px 8px', fontWeight: 600 }}>Keluhan</th>
                        <th style={{ padding: '6px 8px', fontWeight: 600 }}>Terakhir</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.by_batch.map(b => {
                        const repeat = b.cnt >= 2
                        return (
                          <tr key={`${b.sku}-${b.batch_code}`} style={{ borderTop: '1px solid var(--color-border)', background: repeat ? 'rgba(220, 38, 38, 0.06)' : undefined }}>
                            <td style={{ padding: '8px' }}>{b.sku ? name(b.sku) : 'Seluruh paket'}</td>
                            <td className="font-mono" style={{ padding: '8px', fontWeight: 600 }}>{b.batch_code}</td>
                            <td style={{ padding: '8px', textAlign: 'right', fontWeight: 700, color: repeat ? '#B91C1C' : undefined }}>{b.cnt}</td>
                            <td style={{ padding: '8px', fontSize: 12, color: 'var(--color-text-secondary)' }}>{b.categories.split(',').map(categoryLabel).join(', ')}</td>
                            <td style={{ padding: '8px', fontSize: 12, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>{b.last_at}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            <Panel title="Produk paling sering dilaporkan" hint="Klik nama produk untuk menyaring daftar laporan.">
              {data.by_sku.length === 0 ? <Muted>Belum ada laporan yang menyebut produk.</Muted> : (
                <Bars
                  rows={data.by_sku.map(r => ({ key: r.sku, label: name(r.sku), parts: [{ v: r.produk_cnt, color: PRODUK_COLOR }, { v: r.pengiriman_cnt, color: KIRIM_COLOR }] }))}
                  onPick={k => setSku(k)}
                />
              )}
              <Legend />
            </Panel>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr' : '1fr 1fr 1fr', gap: 12 }}>
            <Panel title="Kategori keluhan">
              <Bars rows={data.by_category.map(r => ({
                key: r.category, label: categoryLabel(r.category),
                parts: [{ v: r.cnt, color: r.issue_type === 'produk' ? PRODUK_COLOR : KIRIM_COLOR }],
              }))} />
            </Panel>
            <Panel title="Laporan per minggu" hint="Minggu dimulai hari Senin.">
              <WeekBars rows={data.by_week} />
              <Legend />
            </Panel>
            <Panel title="Kurir pada issue pengiriman">
              {data.by_courier.length === 0 ? <Muted>Belum ada issue pengiriman.</Muted> : (
                <Bars rows={data.by_courier.map(r => ({ key: r.courier, label: r.courier, parts: [{ v: r.cnt, color: KIRIM_COLOR }] }))} />
              )}
            </Panel>
          </div>

          <div style={{ ...cardStyle, padding: narrow ? 12 : 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2 style={sectionTitle}>Daftar laporan ({data.items.length})</h2>
              {sku && (
                <button type="button" onClick={() => setSku('')} style={{ ...ghostBtnStyle, height: 36, fontSize: 12 }}>
                  {name(sku)} <X size={13} aria-label="Hapus filter produk" />
                </button>
              )}
            </div>
            {data.items.length === 0 ? <Muted>Tidak ada laporan dengan status ini.</Muted> : data.items.map(item => (
              <LeadIssueRow key={item.id} item={item} narrow={narrow} skuName={item.sku ? name(item.sku) : null} onSaved={replaceItem} />
            ))}
          </div>
        </>
      ) : null}
    </div>
  )
}

function Filter({ label, children }: { label: string, children: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
      <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)' }}>{label}</span>
      {children}
    </div>
  )
}

function Stat({ label, value, sub, accent, span }: { label: string, value: number, sub?: string, accent?: boolean, span?: boolean }) {
  return (
    <div style={{ background: 'var(--color-surface)', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 2, gridColumn: span ? 'span 2' : undefined }}>
      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' }}>{label}</span>
      <span style={{ fontSize: 22, fontWeight: 700, color: accent ? '#B91C1C' : 'var(--color-text-primary)' }}>{value.toLocaleString('id-ID')}</span>
      {sub && <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{sub}</span>}
    </div>
  )
}

function Panel({ title, hint, children }: { title: string, hint?: string, children: ReactNode }) {
  return (
    <div style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div>
        <h2 style={sectionTitle}>{title}</h2>
        {hint && <p style={sectionHint}>{hint}</p>}
      </div>
      {children}
    </div>
  )
}

function Muted({ children }: { children: ReactNode }) {
  return <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', padding: '6px 0' }}>{children}</div>
}

function Legend() {
  return (
    <div style={{ display: 'flex', gap: 14, fontSize: 11, color: 'var(--color-text-secondary)' }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><span style={{ width: 10, height: 10, borderRadius: 2, background: PRODUK_COLOR }} />Produk</span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><span style={{ width: 10, height: 10, borderRadius: 2, background: KIRIM_COLOR }} />Pengiriman</span>
    </div>
  )
}

/** Batang horizontal; tiap baris bisa terdiri dari beberapa bagian (produk + pengiriman). */
function Bars({ rows, onPick }: {
  rows: { key: string, label: string, parts: { v: number, color: string }[] }[]
  onPick?: (key: string) => void
}) {
  const max = Math.max(1, ...rows.map(r => r.parts.reduce((t, p) => t + p.v, 0)))
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {rows.map(r => {
        const total = r.parts.reduce((t, p) => t + p.v, 0)
        const label = onPick ? (
          <button type="button" onClick={() => onPick(r.key)} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, color: 'var(--color-primary)', fontWeight: 600, textAlign: 'left' }}>
            {r.label}
          </button>
        ) : <span style={{ fontSize: 12 }}>{r.label}</span>
        return (
          <div key={r.key} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              {label}
              <span style={{ fontSize: 12, fontWeight: 700 }}>{total}</span>
            </div>
            <div style={{ display: 'flex', height: 8, borderRadius: 4, background: 'var(--color-surface-alt)', overflow: 'hidden' }}>
              {r.parts.filter(p => p.v > 0).map((p, i) => (
                <div key={i} style={{ width: `${(p.v / max) * 100}%`, background: p.color }} />
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function WeekBars({ rows }: { rows: { week: string, produk: number, pengiriman: number }[] }) {
  if (rows.length === 0) return <Muted>Belum ada data.</Muted>
  const max = Math.max(1, ...rows.map(r => r.produk + r.pengiriman))
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 140, overflowX: 'auto', paddingBottom: 2 }}>
      {rows.map(r => {
        const total = r.produk + r.pengiriman
        const [, m, d] = r.week.split('-')
        return (
          <div key={r.week} title={`Minggu ${r.week}: ${r.produk} produk, ${r.pengiriman} pengiriman`} style={{ flex: '1 0 26px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, height: '100%', justifyContent: 'flex-end' }}>
            <span style={{ fontSize: 11, fontWeight: 700 }}>{total}</span>
            <div style={{ width: '70%', display: 'flex', flexDirection: 'column-reverse', height: `${(total / max) * 90}px`, borderRadius: 3, overflow: 'hidden' }}>
              <div style={{ flex: r.produk, background: PRODUK_COLOR }} />
              <div style={{ flex: r.pengiriman, background: KIRIM_COLOR }} />
            </div>
            <span style={{ fontSize: 10, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>{d}/{m}</span>
          </div>
        )
      })}
    </div>
  )
}

function LeadIssueRow({ item, narrow, skuName, onSaved }: { item: IssueItem, narrow: boolean, skuName: string | null, onSaved: (i: IssueItem) => void }) {
  const [open, setOpen] = useState(item.status === 'baru')
  const [status, setStatus] = useState<IssueStatus>(item.status === 'baru' ? 'ditinjau' : item.status)
  const [note, setNote] = useState(item.lead_note ?? '')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const st = STATUS_META[item.status]

  async function save() {
    setSaving(true)
    setErr(null)
    try {
      const res = await updateLeadIssue(item.id, status, note)
      onSaved(res.item)
      setOpen(false)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Gagal menyimpan')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={{ border: '1px solid var(--color-border)', borderRadius: 10, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={{ fontSize: 13, fontWeight: 700 }}>
          {TYPE_LABEL[item.issue_type]}: {categoryLabel(item.category)}{skuName ? ` · ${skuName}` : ''}
        </span>
        <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 6, background: st.bg, color: st.fg }}>{st.label}</span>
      </div>
      <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', overflowWrap: 'anywhere' }}>
        Batch <strong className="font-mono" style={{ color: 'var(--color-text-primary)' }}>{item.batch_unknown ? 'belum diketahui' : item.batch_code}</strong>
        {' · '}Order {item.order_no} ({item.order_date ?? '-'}){item.courier ? ` · ${item.courier}` : ''}{item.awb ? ` ${item.awb}` : ''}
        {' · '}{item.customer_name} · oleh {item.cs_name}, {item.created_at}
      </div>
      <div style={{ fontSize: 13, lineHeight: 1.45 }}>{item.detail}</div>
      <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
        <a href={item.evidence_url} target="_blank" rel="noreferrer" style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-primary)', display: 'inline-flex', alignItems: 'center', gap: 4, minHeight: 32 }}>
          Buka bukti foto/video <ExternalLink size={12} />
        </a>
        {!open && (
          <button type="button" onClick={() => setOpen(true)} style={{ border: 'none', background: 'none', padding: '6px 0', cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--color-primary)', fontFamily: 'inherit' }}>
            {item.lead_note ? 'Ubah tanggapan' : 'Beri tanggapan'}
          </button>
        )}
      </div>
      {!open && item.lead_note && (
        <div style={{ fontSize: 12, padding: '8px 10px', borderRadius: 8, background: 'var(--color-surface-alt)' }}>
          <strong>Catatan {item.handled_by_name ?? 'Lead'}:</strong> {item.lead_note}
        </div>
      )}
      {open && (
        <div style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr' : 'minmax(150px, 200px) 1fr auto', gap: 8, alignItems: 'start' }}>
          <Select value={status} onChange={v => setStatus(v as IssueStatus)} ariaLabel="Ubah status">
            <option value="ditinjau">Ditinjau</option>
            <option value="selesai">Selesai</option>
            <option value="baru">Belum ditinjau</option>
          </Select>
          <textarea
            aria-label="Catatan untuk CS"
            value={note}
            onChange={e => setNote(e.target.value)}
            rows={2}
            placeholder="Catatan untuk CS, misalnya: kirim pengganti, batch dicek ke produksi"
            style={{ ...inputStyle, height: 'auto', minHeight: 48, padding: '10px 12px', fontSize: 13, resize: 'vertical' }}
          />
          <button type="button" disabled={saving} onClick={() => void save()} style={{ ...primaryBtnStyle, height: 48, opacity: saving ? 0.7 : 1 }}>
            {saving ? 'Menyimpan...' : 'Simpan'}
          </button>
          {err && <span role="alert" style={{ fontSize: 12, color: 'var(--color-danger)', gridColumn: '1 / -1' }}>{err}</span>}
        </div>
      )}
    </div>
  )
}
