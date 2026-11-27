import { useEffect, useState, useSyncExternalStore } from 'react'
import * as XLSX from 'xlsx'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { Search, ChevronLeft, ChevronRight } from 'lucide-react'
import {
  searchCustomers, searchCustomersAll, getCurrentCsOptions, CUSTOMERS_PAGE_SIZE,
  type CustomerListRow, type CustomerSearchFilters,
} from '../lib/customersQueries'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import { LABEL_TEXT } from '../lib/btyd/btydQueries'
import Select from '../components/Select'
import CustomerDrawer from '../components/CustomerDrawer'
import ExportXlsxButton from '../components/ExportXlsxButton'
import { assertExportSize } from '../lib/xlsxSave'
import { Skeleton, SkeletonTableRows } from '../components/Skeleton'
import { useNarrow } from '../lib/useNarrow'
import { cardStyle, inputStyle } from '../lib/styles'

const SEGMENT_LABELS_FOR_EXPORT: Record<string, string> = {
  new_customer: 'New Customer', developing: 'Developing', active: 'Active',
  loyal: 'Loyal', at_risk: 'At-Risk', lost: 'Lost',
}

async function exportCustomers(rows: CustomerListRow[]) {
  const data = rows.map(r => ({
    Nama: r.customer_name, HP: r.customer_phone, Alamat: r.customer_address, District: r.customer_district, Brand: r.brand,
    CS: r.current_cs ?? '—', Segmen: r.rfm_segment ? (SEGMENT_LABELS_FOR_EXPORT[r.rfm_segment] ?? r.rfm_segment) : '—',
    'R Score': r.rfm_r, 'F Score': r.rfm_f, 'M Score': r.rfm_m,
    'Total Order': r.total_orders, 'Total Spend': r.total_spend,
    'Last Order': r.last_order_at?.slice(0, 10) ?? '—',
    'Peluang Beli Lagi': r.btyd_label ? LABEL_TEXT[r.btyd_label] : '—',
    'Ada Return Alert': r.has_return_alert ? 'Ya' : 'Tidak',
    'Ada Onboarding Aktif': r.has_open_onboarding ? 'Ya' : 'Tidak',
  }))
  const ws = XLSX.utils.json_to_sheet(data)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Pelanggan')
  const dest = await save({ defaultPath: 'pelanggan.xlsx', filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
  if (!dest) return
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
  await writeFile(dest, new Uint8Array(out))
}

const SEGMENT_LABELS: Record<string, string> = {
  new_customer: 'New Customer', developing: 'Developing', active: 'Active',
  loyal: 'Loyal', at_risk: 'At-Risk', lost: 'Lost',
}

function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

// Warna segmen untuk avatar dan badge kartu HP (bg, teks) lewat token CSS agar mode gelap ikut.
const SEG_TINT: Record<string, [string, string]> = {
  new_customer: ['var(--color-seg-new-bg)', 'var(--color-seg-new-fg)'],
  developing: ['var(--color-seg-developing-bg)', 'var(--color-seg-developing-fg)'],
  active: ['var(--color-seg-active-bg)', 'var(--color-seg-active-fg)'],
  loyal: ['var(--color-seg-loyal-bg)', 'var(--color-seg-loyal-fg)'],
  at_risk: ['var(--color-seg-at-risk-bg)', 'var(--color-seg-at-risk-fg)'],
  lost: ['var(--color-seg-lost-bg)', 'var(--color-seg-lost-fg)'],
}

function initials(name: string | null): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase()
}

export default function Pelanggan() {
  const activeBrand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [query, setQuery] = useState('')
  const [segment, setSegment] = useState('')
  const [currentCs, setCurrentCs] = useState('')
  const [csOptions, setCsOptions] = useState<string[]>([])
  const [hasReturnAlert, setHasReturnAlert] = useState(false)
  const [hasOpenOnboarding, setHasOpenOnboarding] = useState(false)
  const [rows, setRows] = useState<CustomerListRow[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(true)
  const [sort, setSort] = useState<'spend' | 'peluang'>('spend')
  const [detailId, setDetailId] = useState<number | null>(null)
  const narrow = useNarrow()
  const [exportProgress, setExportProgress] = useState('')

  useEffect(() => { getCurrentCsOptions().then(setCsOptions) }, [])

  function currentFilters(): CustomerSearchFilters {
    return {
      brand: activeBrand ?? undefined,
      rfmSegment: segment || undefined,
      currentCs: currentCs || undefined,
      hasReturnAlert: hasReturnAlert || undefined,
      hasOpenOnboarding: hasOpenOnboarding || undefined,
      sort,
    }
  }

  async function load(p: number) {
    setLoading(true)
    const result = await searchCustomers(query, currentFilters(), p)
    setRows(result.rows)
    setTotal(result.total)
    setLoading(false)
  }

  async function handleExport() {
    assertExportSize(total)
    try {
      const allRows = await searchCustomersAll(query, currentFilters(), (done, t) => setExportProgress(t > 0 ? `${Math.round(done / t * 100)}%` : ''))
      await exportCustomers(allRows)
    } finally {
      setExportProgress('')
    }
  }

  useEffect(() => { setPage(0) }, [query, activeBrand, segment, currentCs, hasReturnAlert, hasOpenOnboarding, sort])
  useEffect(() => { load(page) }, [page, query, activeBrand, segment, currentCs, hasReturnAlert, hasOpenOnboarding, sort])

  const pageCount = Math.max(1, Math.ceil(total / CUSTOMERS_PAGE_SIZE))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ position: 'relative' }}>
        <Search size={16} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Cari nama, HP, atau alamat..."
          style={{ ...inputStyle, height: 50, paddingLeft: 40, fontSize: 15 }}
        />
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <Select value={segment} onChange={setSegment} style={narrow ? { flex: '1 1 140px', minWidth: 0, height: 44 } : { width: 170 }}>
          <option value="">Semua Segmen</option>
          {Object.entries(SEGMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Select value={currentCs} onChange={setCurrentCs} style={narrow ? { flex: '1 1 140px', minWidth: 0, height: 44 } : { width: 170 }}>
          <option value="">Semua CS</option>
          {csOptions.map(name => <option key={name} value={name}>{name}</option>)}
        </Select>
        <Select value={sort} onChange={v => setSort(v as 'spend' | 'peluang')} style={narrow ? { flex: '1 1 100%', minWidth: 0, height: 44 } : { width: 210 }}>
          <option value="spend">Urutkan: Total spend</option>
          <option value="peluang">Urutkan: Peluang beli lagi</option>
        </Select>
        <button onClick={() => setHasReturnAlert(v => !v)} aria-pressed={hasReturnAlert} style={{
          height: narrow ? 44 : 40, flex: narrow ? '1 1 140px' : undefined, padding: '0 12px', borderRadius: 10, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
          border: hasReturnAlert ? 'none' : '1px solid var(--color-border)',
          background: hasReturnAlert ? 'var(--color-danger)' : 'var(--color-surface)',
          color: hasReturnAlert ? '#fff' : 'var(--color-text-primary)',
        }}>Ada Return Alert</button>
        <button onClick={() => setHasOpenOnboarding(v => !v)} aria-pressed={hasOpenOnboarding} style={{
          height: narrow ? 44 : 40, flex: narrow ? '1 1 140px' : undefined, padding: '0 12px', borderRadius: 10, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
          border: hasOpenOnboarding ? 'none' : '1px solid var(--color-border)',
          background: hasOpenOnboarding ? 'var(--color-primary)' : 'var(--color-surface)',
          color: hasOpenOnboarding ? '#fff' : 'var(--color-text-primary)',
        }}>Ada Onboarding Aktif</button>
        <div style={narrow ? { flex: '1 1 100%' } : { marginLeft: 'auto' }}>
          <ExportXlsxButton onExport={handleExport} disabled={total === 0} progress={exportProgress} style={narrow ? { height: 44, fontSize: 14, width: '100%', justifyContent: 'center' } : undefined} />
        </div>
      </div>

      <div style={narrow ? undefined : { ...cardStyle, padding: 4 }}>
        {!loading && rows.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Tidak ada customer ditemukan.</div>
        ) : narrow ? (
          // Layar sempit (desain HP v2): satu kartu per customer, avatar dan badge berwarna segmen.
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {loading ? Array.from({ length: 5 }, (_, i) => (
              <div key={i} style={{ ...cardStyle, padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <Skeleton style={{ width: '55%', height: 14 }} />
                <Skeleton style={{ width: '80%', height: 12 }} />
              </div>
            )) : rows.map(r => {
              const tint = (r.rfm_segment && SEG_TINT[r.rfm_segment]) || ['var(--color-surface-alt)', 'var(--color-text-secondary)']
              return (
                <button key={r.id} type="button" onClick={() => setDetailId(r.id)} style={{
                  ...cardStyle, boxShadow: 'none', display: 'flex', flexDirection: 'column', gap: 12, width: '100%', padding: 14, textAlign: 'left',
                  cursor: 'pointer', fontFamily: 'inherit', color: 'var(--color-text-primary)',
                }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%' }}>
                    <span aria-hidden="true" style={{ width: 40, height: 40, flexShrink: 0, borderRadius: 20, background: tint[0], color: tint[1], fontSize: 14, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{initials(r.customer_name)}</span>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ minWidth: 0, fontSize: 15, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.customer_name}</span>
                        {r.rfm_segment && <span style={{ flexShrink: 0, padding: '2px 8px', borderRadius: 6, background: tint[0], color: tint[1], fontSize: 11, fontWeight: 700 }}>{SEGMENT_LABELS[r.rfm_segment]}</span>}
                      </span>
                      <span style={{ display: 'block', marginTop: 2, fontSize: 12, color: 'var(--color-text-secondary)', overflowWrap: 'anywhere' }}>
                        <span className="font-mono">{r.customer_phone}</span>{r.customer_district ? ` · ${r.customer_district}` : ''} · CS {r.current_cs ?? '—'}
                      </span>
                    </span>
                  </span>
                  <span style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, width: '100%', paddingTop: 10, borderTop: '1px solid var(--color-border)', fontSize: 13, fontWeight: 700 }}>
                    <span><span style={{ display: 'block', fontSize: 11, fontWeight: 400, color: 'var(--color-text-secondary)' }}>Order · spend</span>{r.total_orders} · {rupiah(r.total_spend)}</span>
                    <span><span style={{ display: 'block', fontSize: 11, fontWeight: 400, color: 'var(--color-text-secondary)' }}>Order terakhir</span>{r.last_order_at?.slice(0, 10) ?? '—'}</span>
                    <span><span style={{ display: 'block', fontSize: 11, fontWeight: 400, color: 'var(--color-text-secondary)' }}>Peluang beli lagi</span>{r.btyd_label ? LABEL_TEXT[r.btyd_label] : '—'}</span>
                  </span>
                </button>
              )
            })}
          </div>
        ) : (
          <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Nama</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>HP</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>District</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>CS</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>R · F · M</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Order / Spend</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Last Order</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Peluang Beli Lagi</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}></th>
              </tr>
            </thead>
            <tbody>
              {loading ? <SkeletonTableRows cols={9} /> : rows.map(r => (
                <tr key={r.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '10px' }}>
                    <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.customer_name}</div>
                    {r.rfm_segment && <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--color-primary)' }}>{SEGMENT_LABELS[r.rfm_segment]}</span>}
                  </td>
                  <td className="font-mono" style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.customer_phone}</td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.customer_district}</td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.current_cs ?? '—'}</td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.rfm_r ?? '–'} · {r.rfm_f ?? '–'} · {r.rfm_m ?? '–'}</td>
                  <td style={{ padding: '10px' }}>{r.total_orders} · {rupiah(r.total_spend)}</td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.last_order_at?.slice(0, 10) ?? '—'}</td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.btyd_label ? LABEL_TEXT[r.btyd_label] : '—'}</td>
                  <td style={{ padding: '10px' }}>
                    <button onClick={() => setDetailId(r.id)} style={{
                      border: '1px solid var(--color-border)', background: 'var(--color-surface)', borderRadius: 8, padding: '5px 10px',
                      fontSize: 12, fontWeight: 600, color: 'var(--color-text-primary)', cursor: 'pointer', fontFamily: 'inherit',
                    }}>Detail</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {!loading && rows.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--color-text-secondary)' }}>
          <span>
            {page * CUSTOMERS_PAGE_SIZE + 1}–{page * CUSTOMERS_PAGE_SIZE + rows.length} dari {total}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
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
        </div>
      )}

      {detailId && <CustomerDrawer id={detailId} onClose={() => setDetailId(null)} />}
    </div>
  )
}
