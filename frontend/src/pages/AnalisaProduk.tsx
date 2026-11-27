import { useEffect, useState, useSyncExternalStore } from 'react'
import { AlertTriangle, Trophy } from 'lucide-react'
import {
  getTopPerforming, getFastMoving, getSlowMoving, getProductBySegment, getProductByCs,
  type ProductRow, type FastMovingRow, type SlowMovingRow, type ProductSegmentMatrix,
  type ProductFilters, type TeamScope, type OrderStatusScope,
} from '../lib/analisisProdukQueries'
import { cutoffMonthWindow, cutoffWindowLabel, type CutoffWindow } from '../lib/monthRange'
import { getDB } from '../lib/db'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import Select from '../components/Select'
import { SkeletonTableRows } from '../components/Skeleton'
import { cardStyle } from '../lib/styles'
import CardTable from '../components/mobile/CardTable'

const SEGMENT_META: Record<string, { label: string, color: string }> = {
  new_customer: { label: 'New', color: '#8B5CF6' },
  developing: { label: 'Developing', color: '#3B82F6' },
  active: { label: 'Active', color: '#06B6D4' },
  loyal: { label: 'Loyal', color: '#10B981' },
  at_risk: { label: 'At-Risk', color: '#F97316' },
  lost: { label: 'Lost', color: '#EF4444' },
  unsegmented: { label: 'Belum', color: '#94A3B8' },
}
const SEGMENT_ORDER = ['new_customer', 'developing', 'active', 'loyal', 'at_risk', 'lost', 'unsegmented']

function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

const TABS = ['Top Performing', 'Fast Moving', 'Slow Moving', 'Per Segmen', 'Per CS'] as const

const TEAM_OPTIONS: { value: TeamScope, label: string }[] = [
  { value: 'retention', label: 'Tim Retention' },
  { value: 'new', label: 'Tim New' },
  { value: 'all', label: 'Semua Tim' },
]

const STATUS_OPTIONS: { value: OrderStatusScope, label: string }[] = [
  { value: 'valid', label: 'Semua Order Valid' },
  { value: 'complete', label: 'Sudah Selesai' },
]

// 'month:0' is the cut-off window running right now, 'month:1' the one before it. Both are resolved
// against the clock at render time, so the label always shows the window the table actually covers.
function resolvePeriod(periodDays: string): { filter: Pick<ProductFilters, 'periodDays' | 'from' | 'to'>, window: CutoffWindow | null } {
  if (periodDays.startsWith('month:')) {
    const w = cutoffMonthWindow(new Date(), Number(periodDays.slice(6)))
    return { filter: { from: w.from, to: w.to }, window: w }
  }
  if (periodDays === 'all') return { filter: {}, window: null }
  return { filter: { periodDays: Number(periodDays) }, window: null }
}

export default function AnalisaProduk() {
  const [tab, setTab] = useState<typeof TABS[number]>('Top Performing')
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [cs, setCs] = useState('')
  const [csOptions, setCsOptions] = useState<string[]>([])
  const [periodDays, setPeriodDays] = useState('30')
  const [team, setTeam] = useState<TeamScope>('retention')
  const [status, setStatus] = useState<OrderStatusScope>('valid')
  const [threshold, setThreshold] = useState(30)

  const [topPerforming, setTopPerforming] = useState<ProductRow[]>([])
  const [fastMoving, setFastMoving] = useState<FastMovingRow[]>([])
  const [slowMoving, setSlowMoving] = useState<SlowMovingRow[]>([])
  const [matrix, setMatrix] = useState<ProductSegmentMatrix>({})
  const [csNames, setCsNames] = useState<string[]>([])
  const [loading, setLoading] = useState(true)

  const { filter: periodFilter, window: cutoffWindow } = resolvePeriod(periodDays)

  useEffect(() => {
    if (!brand) return
    (async () => {
      const d = getDB()
      const rows = await d.select<{ name: string }[]>(
        `SELECT DISTINCT cs_retention_name as name FROM orders WHERE cs_retention_name IS NOT NULL AND brand=$1
         UNION SELECT DISTINCT cs_retention_name as name FROM cs_new_mappings WHERE is_active=1 AND brand=$1`,
        [brand]
      )
      setCsOptions(rows.map(r => r.name).filter(Boolean).sort())
    })()
  }, [brand])

  useEffect(() => {
    setLoading(true)
    ;(async () => {
      const f: ProductFilters = { brand: brand || undefined, team, status, cs: cs || undefined, ...periodFilter }
      if (tab === 'Top Performing') setTopPerforming(await getTopPerforming(f))
      else if (tab === 'Fast Moving') setFastMoving(await getFastMoving(f))
      else if (tab === 'Slow Moving') setSlowMoving(await getSlowMoving(f, threshold))
      else if (tab === 'Per Segmen') setMatrix(await getProductBySegment(f))
      else { const r = await getProductByCs(f); setMatrix(r.matrix); setCsNames(r.csNames) }
      setLoading(false)
    })()
  }, [tab, brand, team, status, cs, periodDays, threshold])

  const matrixSkus = Object.keys(matrix).sort((a, b) => {
    const totalA = Object.values(matrix[a]).reduce((s, v) => s + v, 0)
    const totalB = Object.values(matrix[b]).reduce((s, v) => s + v, 0)
    return totalB - totalA
  })
  const matrixMax = Math.max(1, ...matrixSkus.flatMap(sku => Object.values(matrix[sku])))
  const matrixCols = tab === 'Per CS' ? csNames : SEGMENT_ORDER

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <Select value={team} onChange={v => setTeam(v as TeamScope)} style={{ width: 160 }}>
          {TEAM_OPTIONS.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
        </Select>
        <Select value={status} onChange={v => setStatus(v as OrderStatusScope)} style={{ width: 180 }}>
          {STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
        {tab !== 'Per CS' && (
          <Select value={cs} onChange={setCs} style={{ width: 170 }} searchable placeholder="Semua CS">
            <option value="">Semua CS</option>
            {csOptions.map(c => <option key={c} value={c}>{c}</option>)}
          </Select>
        )}
        {tab !== 'Slow Moving' && (
          <Select value={periodDays} onChange={setPeriodDays} style={{ width: 150 }}>
            <option value="7">7 Hari</option>
            <option value="30">30 Hari</option>
            <option value="90">90 Hari</option>
            <option value="month:0">Bulan Ini</option>
            <option value="month:1">Bulan Lalu</option>
            <option value="all">Semua Waktu</option>
          </Select>
        )}
        {cutoffWindow && tab !== 'Slow Moving' && (
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
            {cutoffWindow.label} · {cutoffWindowLabel(cutoffWindow)} (cut off 14:00 Sabtu terakhir)
          </span>
        )}
        {tab === 'Slow Moving' && (
          <Select value={String(threshold)} onChange={v => setThreshold(Number(v))} style={{ width: 170 }}>
            <option value="14">Tidak terjual 14+ hari</option>
            <option value="30">Tidak terjual 30+ hari</option>
            <option value="60">Tidak terjual 60+ hari</option>
            <option value="90">Tidak terjual 90+ hari</option>
          </Select>
        )}
      </div>

      {/* The FT-vs-SineTrack mismatch that prompted this filter was entirely this line: 'Sudah
          Selesai' counts a fraction of what a warehouse dashboard counts, and nothing on the page
          said so. */}
      <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '-6px 0 0' }}>
        {status === 'valid'
          ? 'Semua Order Valid — semua order masuk kecuali cancelled & returned, termasuk yang masih shipping/paid/packed. Ini definisi yang sama dengan SineTrack.'
          : 'Sudah Selesai — hanya order yang fulfillment-nya sudah complete. Angkanya jauh lebih kecil dari SineTrack karena order yang masih dalam perjalanan belum dihitung.'}
      </p>

      <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--color-border)', overflowX: 'auto' }}>
        {TABS.map(t => (
          <button key={t} onClick={() => setTab(t)} style={{
            border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
            flexShrink: 0, whiteSpace: 'nowrap', padding: '10px 16px', fontSize: 13, fontWeight: 600,
            color: tab === t ? 'var(--color-primary)' : 'var(--color-text-secondary)',
            borderBottom: tab === t ? '2px solid var(--color-primary)' : '2px solid transparent',
          }}>{t}</button>
        ))}
      </div>

      <div style={{ ...cardStyle, padding: 4 }}>
        {loading ? (
          <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <tbody>
              <SkeletonTableRows cols={tab === 'Slow Moving' ? 4 : tab === 'Top Performing' || tab === 'Fast Moving' ? 5 : 1 + matrixCols.length} />
            </tbody>
          </table></CardTable>
        ) : tab === 'Top Performing' ? (
          topPerforming.length === 0 ? <Empty /> : (
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Rank</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>SKU</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Qty Terjual</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Total Revenue</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>% Total</th>
                </tr>
              </thead>
              <tbody>
                {topPerforming.map((p, i) => (
                  <tr key={p.sku} style={{ borderTop: '1px solid var(--color-border)', background: i === 0 ? 'rgba(245,158,11,0.06)' : undefined }}>
                    <td style={{ padding: '10px' }}>{i === 0 ? <Trophy size={14} color="#F59E0B" /> : i + 1}</td>
                    <td className="font-mono" style={{ padding: '10px' }}>{p.sku}</td>
                    <td style={{ padding: '10px' }}>{p.total_qty}</td>
                    <td style={{ padding: '10px' }}>{rupiah(p.total_revenue)}</td>
                    <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{p.pct_of_revenue}%</td>
                  </tr>
                ))}
              </tbody>
            </table></CardTable>
          )
        ) : tab === 'Fast Moving' ? (
          fastMoving.length === 0 ? <Empty /> : (
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Rank</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>SKU</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Qty Terjual</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Order Count</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Avg Qty / Order</th>
                </tr>
              </thead>
              <tbody>
                {fastMoving.map((p, i) => (
                  <tr key={p.sku} style={{ borderTop: '1px solid var(--color-border)' }}>
                    <td style={{ padding: '10px' }}>{i + 1}</td>
                    <td className="font-mono" style={{ padding: '10px' }}>{p.sku}</td>
                    <td style={{ padding: '10px' }}>{p.total_qty}</td>
                    <td style={{ padding: '10px' }}>{p.order_count}</td>
                    <td style={{ padding: '10px' }}>{p.avg_qty_per_order}</td>
                  </tr>
                ))}
              </tbody>
            </table></CardTable>
          )
        ) : tab === 'Slow Moving' ? (
          slowMoving.length === 0 ? <Empty text="Tidak ada produk yang slow moving." /> : (
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>SKU</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Qty ({threshold} hari)</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Terakhir Terjual</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Hari Tidak Terjual</th>
                </tr>
              </thead>
              <tbody>
                {slowMoving.map(p => (
                  <tr key={p.sku} style={{ borderTop: '1px solid var(--color-border)' }}>
                    <td className="font-mono" style={{ padding: '10px' }}>{p.sku}</td>
                    <td style={{ padding: '10px' }}>{p.qty_recent}</td>
                    <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{p.last_sold_at?.slice(0, 10) ?? '—'}</td>
                    <td style={{ padding: '10px' }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: (p.days_since_sold ?? 0) > 30 ? 'var(--color-warning)' : 'var(--color-text-primary)', fontWeight: (p.days_since_sold ?? 0) > 30 ? 700 : 400 }}>
                        {(p.days_since_sold ?? 0) > 30 && <AlertTriangle size={12} />}
                        {p.days_since_sold} hari
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></CardTable>
          )
        ) : (
          matrixSkus.length === 0 ? <Empty /> : (
            <div style={{ overflowX: 'auto' }}>
              <CardTable><table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <th style={{ padding: '8px 10px', fontWeight: 600 }}>SKU</th>
                    {matrixCols.map(s => <th key={s} style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'center' }}>{tab === 'Per CS' ? s : SEGMENT_META[s].label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {matrixSkus.map(sku => (
                    <tr key={sku} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td className="font-mono" style={{ padding: '10px' }}>{sku}</td>
                      {matrixCols.map(s => {
                        const qty = matrix[sku][s] ?? 0
                        const opacity = qty > 0 ? 0.15 + 0.65 * (qty / matrixMax) : 0
                        const color = tab === 'Per CS' ? '#4F46E5' : SEGMENT_META[s].color
                        const label = tab === 'Per CS' ? s : SEGMENT_META[s].label
                        return (
                          <td key={s} title={qty > 0 ? `${qty} qty terjual ke ${label}` : ''} style={{
                            padding: '10px', textAlign: 'center', fontWeight: qty > 0 ? 700 : 400,
                            color: qty > 0 ? color : 'var(--color-text-muted)',
                            background: qty > 0 ? `${color}${Math.round(opacity * 255).toString(16).padStart(2, '0')}` : undefined,
                          }}>{qty || '—'}</td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table></CardTable>
            </div>
          )
        )}
      </div>
    </div>
  )
}

function Empty({ text = 'Tidak ada data.' }: { text?: string }) {
  return <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>{text}</div>
}
