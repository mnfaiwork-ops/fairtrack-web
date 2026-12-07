import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { AlertTriangle, CheckCircle2, Trophy } from 'lucide-react'
import {
  getTopPerforming, getFastMoving, getSlowMoving, getProductBySegment, getProductByCs,
  getProductRepeatHealth, getRepeatProbability, HEALTHY_REPEAT_THRESHOLD,
  type ProductRow, type FastMovingRow, type SlowMovingRow, type ProductSegmentMatrix,
  type ProductRepeatHealthRow, type RepeatProbabilityRow, type ProductFilters, type TeamScope, type OrderStatusScope,
} from '../lib/analisisProdukQueries'
import { cutoffMonthWindow, cutoffWindowLabel, type CutoffWindow } from '../lib/monthRange'
import { getDB } from '../lib/db'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import { useNarrow } from '../lib/useNarrow'
import { useSkuNames } from '../lib/skuNames'
import { SkuLabel, skuShort } from '../components/SkuLabel'
import Select from '../components/Select'
import { SkeletonTableRows } from '../components/Skeleton'
import { cardStyle } from '../lib/styles'
import CardTable from '../components/mobile/CardTable'
import ProductRepeatHealthChart from '../components/ProductRepeatHealthChart'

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

const TABS = ['Peluang Repeat', 'Top Performing', 'Fast Moving', 'Slow Moving', 'Repeat Health', 'Per Segmen', 'Per CS'] as const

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
  const narrow = useNarrow()
  const [tab, setTab] = useState<typeof TABS[number]>('Peluang Repeat')
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const skuNames = useSkuNames(brand)
  const [cs, setCs] = useState('')
  const [csOptions, setCsOptions] = useState<string[]>([])
  const [periodDays, setPeriodDays] = useState('180')
  const [team, setTeam] = useState<TeamScope>('retention')
  const [status, setStatus] = useState<OrderStatusScope>('valid')
  const [threshold, setThreshold] = useState(30)
  const [minBuyers, setMinBuyers] = useState(5)
  const [healthFilter, setHealthFilter] = useState<'all' | 'healthy' | 'unhealthy'>('all')
  const [healthSort, setHealthSort] = useState<'repeat_rate' | 'unique_buyers'>('repeat_rate')

  const [repeatRows, setRepeatRows] = useState<RepeatProbabilityRow[]>([])
  const [topPerforming, setTopPerforming] = useState<ProductRow[]>([])
  const [fastMoving, setFastMoving] = useState<FastMovingRow[]>([])
  const [slowMoving, setSlowMoving] = useState<SlowMovingRow[]>([])
  const [repeatHealth, setRepeatHealth] = useState<ProductRepeatHealthRow[]>([])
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
      if (tab === 'Peluang Repeat') setRepeatRows(await getRepeatProbability(f))
      else if (tab === 'Top Performing') setTopPerforming(await getTopPerforming(f))
      else if (tab === 'Fast Moving') setFastMoving(await getFastMoving(f))
      else if (tab === 'Slow Moving') setSlowMoving(await getSlowMoving(f, threshold))
      else if (tab === 'Repeat Health') setRepeatHealth(await getProductRepeatHealth(f, minBuyers))
      else if (tab === 'Per Segmen') setMatrix(await getProductBySegment(f))
      else { const r = await getProductByCs(f); setMatrix(r.matrix); setCsNames(r.csNames) }
      setLoading(false)
    })()
  }, [tab, brand, team, status, cs, periodDays, threshold, minBuyers])

  const filteredRepeatHealth = useMemo(() => {
    const list = repeatHealth.filter(r =>
      healthFilter === 'all' ? true : healthFilter === 'healthy' ? r.is_healthy : !r.is_healthy
    )
    return [...list].sort((a, b) =>
      healthSort === 'unique_buyers'
        ? b.unique_buyers - a.unique_buyers || b.repeat_rate - a.repeat_rate
        : b.repeat_rate - a.repeat_rate || b.unique_buyers - a.unique_buyers
    )
  }, [repeatHealth, healthFilter, healthSort])

  const healthSummary = useMemo(() => {
    const total = repeatHealth.length
    const healthy = repeatHealth.filter(r => r.is_healthy).length
    const avgRate = total > 0
      ? Math.round((repeatHealth.reduce((s, r) => s + r.repeat_rate, 0) / total) * 10) / 10
      : 0
    return { total, healthy, unhealthy: total - healthy, avgRate }
  }, [repeatHealth])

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
        {tab === 'Repeat Health' && (
          <>
            <Select value={String(minBuyers)} onChange={v => setMinBuyers(Number(v))} style={{ width: 155 }}>
              <option value="1">Min. 1 pembeli</option>
              <option value="5">Min. 5 pembeli</option>
              <option value="10">Min. 10 pembeli</option>
              <option value="25">Min. 25 pembeli</option>
              <option value="50">Min. 50 pembeli</option>
            </Select>
            <Select value={healthFilter} onChange={v => setHealthFilter(v as 'all' | 'healthy' | 'unhealthy')} style={{ width: 175 }}>
              <option value="all">Semua Status</option>
              <option value="healthy">Healthy (≥ {HEALTHY_REPEAT_THRESHOLD}%)</option>
              <option value="unhealthy">Perlu Perhatian (&lt; {HEALTHY_REPEAT_THRESHOLD}%)</option>
            </Select>
            <Select value={healthSort} onChange={v => setHealthSort(v as 'repeat_rate' | 'unique_buyers')} style={{ width: 175 }}>
              <option value="repeat_rate">Urut: Repeat Rate</option>
              <option value="unique_buyers">Urut: Pembeli Terbanyak</option>
            </Select>
          </>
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

      {tab === 'Peluang Repeat' && !loading && repeatRows.length > 0 && (() => {
        const topSku = repeatRows.find(r => r.unique_buyers >= 3) ?? repeatRows[0]
        const totalBuyers = repeatRows.reduce((s, r) => s + r.unique_buyers, 0)
        const totalRepeats = repeatRows.reduce((s, r) => s + r.repeat_buyers, 0)
        const avgRate = totalBuyers > 0 ? Math.round((totalRepeats / totalBuyers) * 1000) / 10 : 0
        const readyFollowup = repeatRows.reduce((s, r) => s + r.ready_followup_count, 0)
        return (
          <div style={{
            ...cardStyle, padding: 0, overflow: 'hidden',
            display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 1, background: 'var(--color-border)',
          }}>
            <div style={{ background: 'var(--color-surface)', padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>
                SKU Peluang Repeat Tertinggi
              </span>
              <span style={{ fontSize: 19, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", color: 'var(--color-success-text)' }}>
                {topSku.repeat_rate}% · {skuShort(topSku.sku, skuNames)}
              </span>
              <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>
                {topSku.unique_buyers} pembeli unik{topSku.avg_repeat_days != null ? ` · rata-rata repeat ${topSku.avg_repeat_days} hari` : ''}
              </span>
            </div>
            <div style={{ background: 'var(--color-surface)', padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>
                Rata-Rata Peluang Repeat Katalog
              </span>
              <span style={{ fontSize: 19, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", color: 'var(--color-text-primary)' }}>
                {avgRate}%
              </span>
              <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>
                Dari {repeatRows.length} SKU yang pernah dibeli pada periode terpilih
              </span>
            </div>
            <div style={{ background: 'var(--color-surface)', padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>
                Pembeli 1x Siap Follow Up
              </span>
              <span style={{ fontSize: 19, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", color: 'var(--color-primary)' }}>
                {readyFollowup.toLocaleString('id-ID')} peluang
              </span>
              <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>
                Order terakhir 25–45 hari lalu · prioritas penawaran repeat
              </span>
            </div>
          </div>
        )
      })()}

      {tab === 'Repeat Health' && !loading && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
            <div style={{ ...cardStyle, padding: '14px 16px' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>SKU Dianalisis</div>
              <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{healthSummary.total}</div>
              <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 2 }}>Min. {minBuyers} pembeli unik</div>
            </div>
            <div style={{ ...cardStyle, padding: '14px 16px' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#059669', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Healthy (≥ {HEALTHY_REPEAT_THRESHOLD}%)</div>
              <div style={{ fontSize: 22, fontWeight: 700, color: '#059669', marginTop: 4 }}>{healthSummary.healthy}</div>
              <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 2 }}>
                {healthSummary.total > 0 ? `${Math.round((healthSummary.healthy / healthSummary.total) * 100)}% dari SKU` : '—'}
              </div>
            </div>
            <div style={{ ...cardStyle, padding: '14px 16px' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#D97706', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Perlu Perhatian (&lt; {HEALTHY_REPEAT_THRESHOLD}%)</div>
              <div style={{ fontSize: 22, fontWeight: 700, color: '#D97706', marginTop: 4 }}>{healthSummary.unhealthy}</div>
              <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 2 }}>Cenderung sekali beli</div>
            </div>
            <div style={{ ...cardStyle, padding: '14px 16px' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Rata-rata Repeat Rate</div>
              <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{healthSummary.avgRate}%</div>
              <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 2 }}>Target healthy ≥ {HEALTHY_REPEAT_THRESHOLD}%</div>
            </div>
          </div>

          <div style={{ ...cardStyle, padding: 16 }}>
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 14, fontWeight: 700 }}>Grafik Repeat Health per Produk (Top 15)</div>
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2 }}>
                Persentase customer yang kembali melakukan pembelian setelah membeli produk ini. Garis hijau menandai ambang sehat {HEALTHY_REPEAT_THRESHOLD}%.
              </div>
            </div>
            <ProductRepeatHealthChart rows={filteredRepeatHealth} max={15} labelOf={sku => skuShort(sku, skuNames)} />
          </div>
        </>
      )}

      <div style={{ ...cardStyle, padding: 4 }}>
        {loading ? (
          <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <tbody>
              <SkeletonTableRows cols={tab === 'Peluang Repeat' ? 6 : tab === 'Slow Moving' ? 4 : tab === 'Top Performing' || tab === 'Fast Moving' ? 5 : tab === 'Repeat Health' ? 8 : 1 + matrixCols.length} />
            </tbody>
          </table></CardTable>
        ) : tab === 'Peluang Repeat' ? (
          repeatRows.length === 0 ? <Empty /> : (
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                  <th style={{ padding: '10px 12px', fontWeight: 600 }}>SKU Produk</th>
                  <th style={{ padding: '10px 12px', fontWeight: 600 }}>Pembeli Unik</th>
                  <th style={{ padding: '10px 12px', fontWeight: 600, color: 'var(--color-primary)' }}>Peluang Beli Lagi (%) ▼</th>
                  <th style={{ padding: '10px 12px', fontWeight: 600 }}>Jarak Repeat</th>
                  <th style={{ padding: '10px 12px', fontWeight: 600 }}>Sering Lanjut ke SKU</th>
                  <th style={{ padding: '10px 12px', fontWeight: 600, textAlign: 'right' }}>Siap Follow Up</th>
                </tr>
              </thead>
              <tbody>
                {repeatRows.map(r => {
                  const tier = r.repeat_rate >= 45
                    ? { label: 'Tinggi', color: 'var(--color-success-text)', bar: 'var(--color-success)', bg: 'var(--color-success-subtle)' }
                    : r.repeat_rate >= 25
                      ? { label: 'Sedang', color: 'var(--color-primary)', bar: 'var(--color-primary)', bg: 'var(--color-primary-subtle)' }
                      : { label: 'Rendah', color: 'var(--color-warning-text)', bar: 'var(--color-warning)', bg: 'var(--color-warning-subtle)' }
                  return (
                    <tr key={r.sku} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td style={{ padding: '12px', fontWeight: 600, color: 'var(--color-text-primary)' }}><SkuLabel sku={r.sku} names={skuNames} /></td>
                      <td className="font-mono" style={{ padding: '12px', color: 'var(--color-text-primary)' }}>
                        {r.unique_buyers} org <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>({r.repeat_buyers} repeat)</span>
                      </td>
                      <td style={{ padding: '12px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <div style={{ width: narrow ? 64 : 110, height: 8, borderRadius: 99, background: tier.bg, overflow: 'hidden', flexShrink: 0 }}>
                            <div style={{ width: `${Math.min(100, r.repeat_rate)}%`, height: '100%', borderRadius: 99, background: tier.bar }} />
                          </div>
                          <span className="font-mono" style={{ fontWeight: 700, color: tier.color, minWidth: 46 }}>
                            {r.repeat_rate}%
                          </span>
                          <span style={{
                            fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 4, whiteSpace: 'nowrap',
                            background: tier.bg, color: tier.color,
                          }}>
                            {tier.label}
                          </span>
                        </div>
                      </td>
                      <td className="font-mono" style={{ padding: '12px', color: 'var(--color-text-secondary)' }}>
                        {r.avg_repeat_days != null ? `${r.avg_repeat_days} hari` : '—'}
                      </td>
                      <td style={{ padding: '12px', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                        {r.top_next_skus.length > 0
                          ? r.top_next_skus.map(n => `${skuShort(n.sku, skuNames)} (${n.pct}%)`).join(' · ')
                          : '—'}
                      </td>
                      <td className="font-mono" style={{ padding: '12px', textAlign: 'right', fontWeight: 600, color: r.ready_followup_count > 0 ? 'var(--color-primary)' : 'var(--color-text-muted)' }}>
                        {r.ready_followup_count > 0 ? `${r.ready_followup_count} org` : '—'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table></CardTable>
          )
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
                    <td style={{ padding: '10px' }}><SkuLabel sku={p.sku} names={skuNames} /></td>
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
                    <td style={{ padding: '10px' }}><SkuLabel sku={p.sku} names={skuNames} /></td>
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
                    <td style={{ padding: '10px' }}><SkuLabel sku={p.sku} names={skuNames} /></td>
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
        ) : tab === 'Repeat Health' ? (
          filteredRepeatHealth.length === 0 ? <Empty text="Belum ada produk yang memenuhi filter Repeat Health." /> : (
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>SKU</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Status</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Pembeli Unik</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Repeat Buyers</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Repeat Rate</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Beli SKU Sama</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Rata-rata Jeda</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Produk Selanjutnya</th>
                </tr>
              </thead>
              <tbody>
                {filteredRepeatHealth.map(r => (
                  <tr key={r.sku} style={{ borderTop: '1px solid var(--color-border)' }}>
                    <td style={{ padding: '10px', fontWeight: 600 }}><SkuLabel sku={r.sku} names={skuNames} /></td>
                    <td style={{ padding: '10px' }}>
                      {r.is_healthy ? (
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px',
                          borderRadius: 999, fontSize: 11, fontWeight: 700,
                          background: 'rgba(16, 185, 129, 0.14)', color: '#059669',
                        }}>
                          <CheckCircle2 size={12} /> Healthy
                        </span>
                      ) : (
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px',
                          borderRadius: 999, fontSize: 11, fontWeight: 700,
                          background: 'rgba(245, 158, 11, 0.16)', color: '#B45309',
                        }}>
                          <AlertTriangle size={12} /> &lt; {HEALTHY_REPEAT_THRESHOLD}%
                        </span>
                      )}
                    </td>
                    <td style={{ padding: '10px' }}>{r.unique_buyers.toLocaleString('id-ID')}</td>
                    <td style={{ padding: '10px' }}>
                      {r.repeat_buyers.toLocaleString('id-ID')}
                      {r.avg_subsequent_orders > 0 && (
                        <span style={{ fontSize: 11, color: 'var(--color-text-muted)', marginLeft: 4 }}>
                          ({r.avg_subsequent_orders}× lanjutan)
                        </span>
                      )}
                    </td>
                    <td style={{ padding: '10px', fontWeight: 700, color: r.is_healthy ? '#059669' : '#B45309' }}>
                      {r.repeat_rate}%
                    </td>
                    <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>
                      {r.same_sku_rate}% <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>({r.same_sku_repeat_buyers})</span>
                    </td>
                    <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>
                      {r.avg_days_to_repeat != null ? `${r.avg_days_to_repeat} hari` : '—'}
                    </td>
                    <td style={{ padding: '10px', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                      {r.top_next_sku ? `${skuShort(r.top_next_sku, skuNames)} (${r.top_next_sku_count})` : '—'}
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
                      <td style={{ padding: '10px' }}><SkuLabel sku={sku} names={skuNames} /></td>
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
