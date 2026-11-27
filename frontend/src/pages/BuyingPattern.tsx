import { useEffect, useState, useSyncExternalStore } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import Select from '../components/Select'
import { SkeletonTableRows } from '../components/Skeleton'
import { cardStyle, infoBoxStyle, ghostBtnStyle } from '../lib/styles'
import { exportToXLSX } from '../lib/laporanQueries'
import ChurnByPurchaseChart from '../components/ChurnByPurchaseChart'
import ExportXlsxButton from '../components/ExportXlsxButton'
import {
  BUYING_PATTERN_PAGE_SIZE,
  getGapDistribution, getCustomersInGapBucket,
  getChurnByPurchaseNumber, getChurnedCustomersAtPurchaseNumber,
  getSkuChurnRates, getBundleVsSingleRepeatRate,
  type GapBucketCount, type CadenceCustomerRow, type ProductFilter, type CsTransitionFilter,
  type ChurnByPurchaseRow, type ChurnedCustomerRow,
  type SkuChurnRow, type BundleVsSingleRow,
  type SortDirection, type CadenceSortColumn, type ChurnSortColumn,
} from '../lib/buyingPatternQueries'
import CardTable from '../components/mobile/CardTable'

const TABS = ['Repeat Cadence', 'Churn Pattern', 'Churn by SKU'] as const

const GAP_OPTIONS: { value: number, label: string }[] = [
  { value: 1, label: '1 → 2' },
  { value: 2, label: '2 → 3' },
  { value: 3, label: '3 → 4' },
  { value: 4, label: '4 → 5' },
  { value: 5, label: '5 → 6' },
]

const PRODUCT_FILTER_OPTIONS: { value: ProductFilter, label: string }[] = [
  { value: 'all', label: 'Semua produk' },
  { value: 'same_sku', label: 'Produk sama (qty diabaikan)' },
  { value: 'same_exact', label: 'Produk sama persis (qty juga)' },
  { value: 'different', label: 'Produk beda' },
]

const CS_TRANSITION_OPTIONS: { value: CsTransitionFilter, label: string }[] = [
  { value: 'all', label: 'Semua transisi CS' },
  { value: 'new_new', label: 'New → New' },
  { value: 'new_repeat', label: 'New → Repeat' },
  { value: 'repeat_new', label: 'Repeat → New' },
  { value: 'repeat_repeat', label: 'Repeat → Repeat' },
]

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })
}

function rupiah(n: number | null): string {
  if (n === null) return '—'
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

export default function BuyingPattern() {
  const [tab, setTab] = useState<typeof TABS[number]>('Repeat Cadence')
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [loading, setLoading] = useState(true)

  const [gapNumber, setGapNumber] = useState(1)
  const [productFilter, setProductFilter] = useState<ProductFilter>('all')
  const [csTransitionFilter, setCsTransitionFilter] = useState<CsTransitionFilter>('all')
  const [gapDist, setGapDist] = useState<GapBucketCount[]>([])
  const [activeBucket, setActiveBucket] = useState<string | null>(null)
  const [cadenceRows, setCadenceRows] = useState<CadenceCustomerRow[]>([])
  const [cadenceTotal, setCadenceTotal] = useState(0)
  const [cadencePage, setCadencePage] = useState(0)
  const [cadenceSortBy, setCadenceSortBy] = useState<CadenceSortColumn>('gapDays')
  const [cadenceSortDir, setCadenceSortDir] = useState<SortDirection>('asc')

  const [churnByPurchase, setChurnByPurchase] = useState<ChurnByPurchaseRow[]>([])
  const [activePurchaseNumber, setActivePurchaseNumber] = useState<string | null>(null)
  const [churnedRows, setChurnedRows] = useState<ChurnedCustomerRow[]>([])
  const [churnedTotal, setChurnedTotal] = useState(0)
  const [churnedPage, setChurnedPage] = useState(0)
  const [churnedSortBy, setChurnedSortBy] = useState<ChurnSortColumn>('daysSince')
  const [churnedSortDir, setChurnedSortDir] = useState<SortDirection>('desc')
  const [drilldownLoading, setDrilldownLoading] = useState(false)

  const [skuChurn, setSkuChurn] = useState<SkuChurnRow[]>([])
  const [skuSortAsc, setSkuSortAsc] = useState(false)
  const [bundleVsSingle, setBundleVsSingle] = useState<BundleVsSingleRow[]>([])

  useEffect(() => {
    if (!brand) return
    setActiveBucket(null); setCadenceRows([]); setCadenceTotal(0); setCadencePage(0)
    setCadenceSortBy('gapDays'); setCadenceSortDir('asc')
    setActivePurchaseNumber(null); setChurnedRows([]); setChurnedTotal(0); setChurnedPage(0)
    setChurnedSortBy('daysSince'); setChurnedSortDir('desc')
    setDrilldownLoading(false)
    setLoading(true)
    ;(async () => {
      if (tab === 'Repeat Cadence') setGapDist(await getGapDistribution(brand, gapNumber, productFilter, csTransitionFilter))
      else if (tab === 'Churn Pattern') setChurnByPurchase(await getChurnByPurchaseNumber(brand))
      else {
        const [sku, bvs] = await Promise.all([getSkuChurnRates(brand), getBundleVsSingleRepeatRate(brand)])
        setSkuChurn(sku); setBundleVsSingle(bvs)
      }
      setLoading(false)
    })()
  }, [tab, brand, gapNumber, productFilter, csTransitionFilter])

  // Separate from the reset effect above: fires whenever the active bucket, its page, or its sort
  // changes, so paging/sorting a bucket's drill-down doesn't need to go through selectBucket again.
  useEffect(() => {
    if (!brand || activeBucket === null) return
    setDrilldownLoading(true)
    ;(async () => {
      const { rows, total } = await getCustomersInGapBucket(brand, gapNumber, activeBucket, productFilter, csTransitionFilter, cadencePage, BUYING_PATTERN_PAGE_SIZE, cadenceSortBy, cadenceSortDir)
      setCadenceRows(rows); setCadenceTotal(total)
      setDrilldownLoading(false)
    })()
  }, [brand, gapNumber, productFilter, csTransitionFilter, activeBucket, cadencePage, cadenceSortBy, cadenceSortDir])

  useEffect(() => {
    if (!brand || activePurchaseNumber === null) return
    setDrilldownLoading(true)
    ;(async () => {
      const { rows, total } = await getChurnedCustomersAtPurchaseNumber(brand, activePurchaseNumber, churnedPage, BUYING_PATTERN_PAGE_SIZE, churnedSortBy, churnedSortDir)
      setChurnedRows(rows); setChurnedTotal(total)
      setDrilldownLoading(false)
    })()
  }, [brand, activePurchaseNumber, churnedPage, churnedSortBy, churnedSortDir])

  function selectBucket(bucket: string) {
    setActiveBucket(bucket)
    setCadencePage(0)
  }

  function selectPurchaseNumber(purchaseNumber: string) {
    setActivePurchaseNumber(purchaseNumber)
    setChurnedPage(0)
  }

  function toggleCadenceSort(column: CadenceSortColumn) {
    if (cadenceSortBy === column) setCadenceSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setCadenceSortBy(column); setCadenceSortDir('asc') }
    setCadencePage(0)
  }

  function toggleChurnedSort(column: ChurnSortColumn) {
    if (churnedSortBy === column) setChurnedSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setChurnedSortBy(column); setChurnedSortDir('asc') }
    setChurnedPage(0)
  }

  async function exportCadence() {
    if (!brand || !activeBucket) return
    const { rows } = await getCustomersInGapBucket(brand, gapNumber, activeBucket, productFilter, csTransitionFilter, 0, Math.max(cadenceTotal, 1), cadenceSortBy, cadenceSortDir)
    const data = rows.map(r => ({
      Nama: r.name, Telepon: r.phone ?? '',
      [`CS Beli ke-${gapNumber}`]: r.csN ?? '',
      [`CS Beli ke-${gapNumber + 1}`]: r.csN1 ?? '',
      [`Tanggal Beli ke-${gapNumber}`]: r.dateN.slice(0, 10),
      [`Produk Beli ke-${gapNumber}`]: r.productN ?? '',
      [`Rp Beli ke-${gapNumber}`]: r.totalN ?? 0,
      [`Tanggal Beli ke-${gapNumber + 1}`]: r.dateN1.slice(0, 10),
      [`Produk Beli ke-${gapNumber + 1}`]: r.productN1 ?? '',
      [`Rp Beli ke-${gapNumber + 1}`]: r.totalN1 ?? 0,
      'Gap (hari)': r.gapDays,
    }))
    await exportToXLSX(data, `buying_pattern_repeat_cadence_${new Date().toISOString().slice(0, 10)}.xlsx`, 'repeat_cadence')
  }

  async function exportChurn() {
    if (!brand || !activePurchaseNumber) return
    const { rows } = await getChurnedCustomersAtPurchaseNumber(brand, activePurchaseNumber, 0, Math.max(churnedTotal, 1), churnedSortBy, churnedSortDir)
    const data = rows.map(r => ({
      Nama: r.name, Telepon: r.phone ?? '', CS: r.cs ?? '',
      'Order Terakhir': r.lastOrderAt.slice(0, 10),
      Produk: r.lastProduct ?? '',
      'Hari Sejak': r.daysSince,
    }))
    await exportToXLSX(data, `buying_pattern_churn_pattern_${new Date().toISOString().slice(0, 10)}.xlsx`, 'churn_pattern')
  }

  const sortedSkuChurn = [...skuChurn].sort((a, b) => skuSortAsc ? a.churnRate - b.churnRate : b.churnRate - a.churnRate)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={infoBoxStyle}>
        <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
          Data dihitung per-brand: customer yang masih aktif di brand lain tetap bisa muncul sebagai churn di sini.
        </span>
      </div>

      <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--color-border)' }}>
        {TABS.map(t => (
          <button key={t} onClick={() => setTab(t)} style={{
            border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
            padding: '10px 16px', fontSize: 13, fontWeight: 600,
            color: tab === t ? 'var(--color-primary)' : 'var(--color-text-secondary)',
            borderBottom: tab === t ? '2px solid var(--color-primary)' : '2px solid transparent',
          }}>{t}</button>
        ))}
      </div>

      {tab === 'Repeat Cadence' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Select value={String(gapNumber)} onChange={v => setGapNumber(Number(v))} style={{ width: 200 }}>
              {GAP_OPTIONS.map(o => <option key={o.value} value={String(o.value)}>{`Gap pembelian ke-${o.label}`}</option>)}
            </Select>
            <Select value={productFilter} onChange={v => setProductFilter(v as ProductFilter)} style={{ width: 240 }}>
              {PRODUCT_FILTER_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
            <Select value={csTransitionFilter} onChange={v => setCsTransitionFilter(v as CsTransitionFilter)} style={{ width: 200 }}>
              {CS_TRANSITION_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </div>

          {loading ? (
            <div style={{ ...cardStyle, padding: 20 }}><SkeletonRow /></div>
          ) : (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {gapDist.map(b => (
                <button key={b.bucket} onClick={() => selectBucket(b.bucket)} style={{
                  ...cardStyle, padding: '12px 18px', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                  border: activeBucket === b.bucket ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                }}>
                  <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginBottom: 4 }}>{b.bucket} hari</div>
                  <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--color-text-primary)' }}>{b.count.toLocaleString('id-ID')}</div>
                </button>
              ))}
            </div>
          )}

          <div style={{ ...cardStyle, padding: 4 }}>
            {activeBucket === null ? (
              <Empty text="Klik salah satu bucket di atas untuk lihat daftar customer." />
            ) : drilldownLoading ? (
              <SkeletonRow />
            ) : cadenceRows.length === 0 ? (
              <Empty />
            ) : (
              <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <SortableTh label="Nama" column="name" activeColumn={cadenceSortBy} sortDir={cadenceSortDir} onClick={toggleCadenceSort} />
                    <th style={{ padding: '8px 10px', fontWeight: 600 }}>Telepon</th>
                    <th style={{ padding: '8px 10px', fontWeight: 600 }}>Pembelian ke-{gapNumber}</th>
                    <SortableTh label={`CS Beli-${gapNumber}`} column="csN" activeColumn={cadenceSortBy} sortDir={cadenceSortDir} onClick={toggleCadenceSort} />
                    <SortableTh label={`Rp Beli-${gapNumber}`} column="totalN" activeColumn={cadenceSortBy} sortDir={cadenceSortDir} onClick={toggleCadenceSort} />
                    <th style={{ padding: '8px 10px', fontWeight: 600 }}>Pembelian ke-{gapNumber + 1}</th>
                    <SortableTh label={`CS Beli-${gapNumber + 1}`} column="csN1" activeColumn={cadenceSortBy} sortDir={cadenceSortDir} onClick={toggleCadenceSort} />
                    <SortableTh label={`Rp Beli-${gapNumber + 1}`} column="totalN1" activeColumn={cadenceSortBy} sortDir={cadenceSortDir} onClick={toggleCadenceSort} />
                    <SortableTh label="Gap" column="gapDays" activeColumn={cadenceSortBy} sortDir={cadenceSortDir} onClick={toggleCadenceSort} />
                  </tr>
                </thead>
                <tbody>
                  {cadenceRows.map((r, i) => (
                    <tr key={i} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td style={{ padding: '10px' }}>{r.name}</td>
                      <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.phone ?? '—'}</td>
                      <td style={{ padding: '10px' }}>
                        <div>{formatDate(r.dateN)}</div>
                        <div className="font-mono" style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{r.productN ?? '—'}</div>
                      </td>
                      <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.csN ?? '—'}</td>
                      <td style={{ padding: '10px' }}>{rupiah(r.totalN)}</td>
                      <td style={{ padding: '10px' }}>
                        <div>{formatDate(r.dateN1)}</div>
                        <div className="font-mono" style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{r.productN1 ?? '—'}</div>
                      </td>
                      <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.csN1 ?? '—'}</td>
                      <td style={{ padding: '10px' }}>{rupiah(r.totalN1)}</td>
                      <td style={{ padding: '10px', fontWeight: 600 }}>{r.gapDays} hari</td>
                    </tr>
                  ))}
                </tbody>
              </table></CardTable>
            )}
          </div>
          {activeBucket !== null && cadenceTotal > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <PaginationBar page={cadencePage} total={cadenceTotal} onPageChange={setCadencePage} />
              <ExportXlsxButton onExport={exportCadence} style={{ alignSelf: 'flex-end', height: 36 }} />
            </div>
          )}
        </div>
      )}

      {tab === 'Churn Pattern' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ ...cardStyle, padding: 20 }}>
            {loading ? <SkeletonRow /> : (
              <ChurnByPurchaseChart points={churnByPurchase} activePurchaseNumber={activePurchaseNumber} onBarClick={selectPurchaseNumber} />
            )}
          </div>

          <div style={{ ...cardStyle, padding: 4 }}>
            {activePurchaseNumber === null ? (
              <Empty text="Klik salah satu bar di atas untuk lihat daftar customer yang churn." />
            ) : drilldownLoading ? (
              <SkeletonRow />
            ) : churnedRows.length === 0 ? (
              <Empty />
            ) : (
              <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <SortableTh label="Nama" column="name" activeColumn={churnedSortBy} sortDir={churnedSortDir} onClick={toggleChurnedSort} />
                    <th style={{ padding: '8px 10px', fontWeight: 600 }}>Telepon</th>
                    <SortableTh label="CS" column="cs" activeColumn={churnedSortBy} sortDir={churnedSortDir} onClick={toggleChurnedSort} />
                    <SortableTh label="Order Terakhir" column="lastOrderAt" activeColumn={churnedSortBy} sortDir={churnedSortDir} onClick={toggleChurnedSort} />
                    <th style={{ padding: '8px 10px', fontWeight: 600 }}>Produk</th>
                    <SortableTh label="Hari Sejak" column="daysSince" activeColumn={churnedSortBy} sortDir={churnedSortDir} onClick={toggleChurnedSort} />
                  </tr>
                </thead>
                <tbody>
                  {churnedRows.map((r, i) => (
                    <tr key={i} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td style={{ padding: '10px' }}>{r.name}</td>
                      <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.phone ?? '—'}</td>
                      <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.cs ?? '—'}</td>
                      <td style={{ padding: '10px' }}>{formatDate(r.lastOrderAt)}</td>
                      <td className="font-mono" style={{ padding: '10px' }}>{r.lastProduct ?? '—'}</td>
                      <td style={{ padding: '10px', fontWeight: 600 }}>{r.daysSince} hari</td>
                    </tr>
                  ))}
                </tbody>
              </table></CardTable>
            )}
          </div>
          {activePurchaseNumber !== null && churnedTotal > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <PaginationBar page={churnedPage} total={churnedTotal} onPageChange={setChurnedPage} />
              <ExportXlsxButton onExport={exportChurn} style={{ alignSelf: 'flex-end', height: 36 }} />
            </div>
          )}
        </div>
      )}

      {tab === 'Churn by SKU' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ ...cardStyle, padding: 4 }}>
            {loading ? (
              <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                <tbody><SkeletonTableRows cols={3} /></tbody>
              </table></CardTable>
            ) : sortedSkuChurn.length === 0 ? <Empty /> : (
              <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <th style={{ padding: '8px 10px', fontWeight: 600 }}>SKU</th>
                    <th style={{ padding: '8px 10px', fontWeight: 600 }}>Volume</th>
                    <th
                      style={{ padding: '8px 10px', fontWeight: 600, cursor: 'pointer', userSelect: 'none' }}
                      onClick={() => setSkuSortAsc(a => !a)}
                    >Churn Rate {skuSortAsc ? '▲' : '▼'}</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedSkuChurn.map(r => (
                    <tr key={r.sku} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td className="font-mono" style={{ padding: '10px' }}>{r.sku}</td>
                      <td style={{ padding: '10px' }}>{r.count.toLocaleString('id-ID')}</td>
                      <td style={{ padding: '10px', fontWeight: 600, color: r.churnRate >= 30 ? 'var(--color-warning)' : 'var(--color-text-primary)' }}>
                        {r.churnRate}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table></CardTable>
            )}
          </div>

          <div style={{ ...cardStyle, padding: 20 }}>
            <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 12px', color: 'var(--color-text-primary)' }}>Bundle vs Single-Product — First Purchase Repeat Rate</h3>
            {brand === 'reglow' ? (
              <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>
                Reglow mostly enters via bundle — no reliable single-product comparison group, see 2026-08-20 analysis.
              </div>
            ) : loading ? (
              <SkeletonRow />
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
                {bundleVsSingle.map(r => (
                  <div key={r.firstPurchaseType} style={{ ...cardStyle, padding: 16 }}>
                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginBottom: 4, textTransform: 'capitalize' }}>{r.firstPurchaseType}</div>
                    <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-text-primary)' }}>{r.repeatRate}%</div>
                    <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{r.repeated.toLocaleString('id-ID')} / {r.count.toLocaleString('id-ID')} repeat</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function SkeletonRow() {
  return <div className="skeleton" style={{ height: 40, borderRadius: 8 }} />
}

function SortableTh<T extends string>({ label, column, activeColumn, sortDir, onClick }: {
  label: string, column: T, activeColumn: T, sortDir: SortDirection, onClick: (column: T) => void,
}) {
  const active = activeColumn === column
  return (
    <th
      style={{ padding: '8px 10px', fontWeight: 600, cursor: 'pointer', userSelect: 'none' }}
      onClick={() => onClick(column)}
    >{label} {active ? (sortDir === 'asc' ? '▲' : '▼') : ''}</th>
  )
}

function PaginationBar({ page, total, onPageChange }: { page: number, total: number, onPageChange: (page: number) => void }) {
  const pageCount = Math.max(1, Math.ceil(total / BUYING_PATTERN_PAGE_SIZE))
  const from = page * BUYING_PATTERN_PAGE_SIZE + 1
  const to = Math.min(total, page * BUYING_PATTERN_PAGE_SIZE + BUYING_PATTERN_PAGE_SIZE)
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, color: 'var(--color-text-secondary)' }}>
      <span>{from}–{to} dari {total}</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <button
          onClick={() => onPageChange(Math.max(0, page - 1))} disabled={page === 0}
          style={{ ...ghostBtnStyle, height: 32, padding: '0 10px', opacity: page === 0 ? 0.5 : 1 }}
        ><ChevronLeft size={14} /> Prev</button>
        <span>Hal {page + 1} / {pageCount}</span>
        <button
          onClick={() => onPageChange(Math.min(pageCount - 1, page + 1))} disabled={page >= pageCount - 1}
          style={{ ...ghostBtnStyle, height: 32, padding: '0 10px', opacity: page >= pageCount - 1 ? 0.5 : 1 }}
        >Next <ChevronRight size={14} /></button>
      </div>
    </div>
  )
}

function Empty({ text = 'Tidak ada data.' }: { text?: string }) {
  return <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>{text}</div>
}
