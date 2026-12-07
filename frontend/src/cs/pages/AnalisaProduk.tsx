import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Trophy } from 'lucide-react'
import {
  getRepeatProbability, getTopPerforming, getFastMoving, getSlowMoving, getProductBySegment,
  type RepeatProbabilityRow, type ProductRow, type FastMovingRow, type SlowMovingRow, type ProductSegmentMatrix,
} from '../lib/analisisProdukQueries'
import { useNarrow } from '../../lib/useNarrow'
import Select from '../../components/Select'
import { cardStyle } from '../../lib/styles'
import CardTable from '../components/mobile/CardTable'
import { getDictionarySkuNameMap } from '../../lib/skuNames'
import { SkuLabel, skuShort } from '../../components/SkuLabel'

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

const TABS = ['Peluang Repeat', 'Top Performing', 'Fast Moving', 'Slow Moving', 'Per Segmen'] as const

export default function AnalisaProduk() {
  const narrow = useNarrow()
  const [tab, setTab] = useState<typeof TABS[number]>('Peluang Repeat')
  const [brand, setBrand] = useState<'amura' | 'reglow' | ''>('')
  const [periodDays, setPeriodDays] = useState('180')
  const [threshold, setThreshold] = useState(30)

  const [repeatRows, setRepeatRows] = useState<RepeatProbabilityRow[]>([])
  const [topPerforming, setTopPerforming] = useState<ProductRow[]>([])
  const [fastMoving, setFastMoving] = useState<FastMovingRow[]>([])
  const [slowMoving, setSlowMoving] = useState<SlowMovingRow[]>([])
  const [matrix, setMatrix] = useState<ProductSegmentMatrix>({})
  const [loading, setLoading] = useState(true)

  const period = periodDays === 'all' ? undefined : Number(periodDays)
  const skuNames = useMemo(() => getDictionarySkuNameMap(brand || undefined), [brand])

  useEffect(() => {
    setLoading(true)
    ;(async () => {
      if (tab === 'Peluang Repeat') setRepeatRows(await getRepeatProbability(brand || undefined, period))
      else if (tab === 'Top Performing') setTopPerforming(await getTopPerforming(brand || undefined, period))
      else if (tab === 'Fast Moving') setFastMoving(await getFastMoving(brand || undefined, period))
      else if (tab === 'Slow Moving') setSlowMoving(await getSlowMoving(brand || undefined, threshold))
      else setMatrix(await getProductBySegment(brand || undefined, period))
      setLoading(false)
    })()
  }, [tab, brand, periodDays, threshold])

  const matrixSkus = Object.keys(matrix).sort((a, b) => {
    const totalA = Object.values(matrix[a]).reduce((s, v) => s + v, 0)
    const totalB = Object.values(matrix[b]).reduce((s, v) => s + v, 0)
    return totalB - totalA
  })
  const matrixMax = Math.max(1, ...matrixSkus.flatMap(sku => Object.values(matrix[sku])))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Select value={brand} onChange={v => setBrand(v as 'amura' | 'reglow' | '')} style={{ width: 140 }}>
          <option value="">Semua Brand</option>
          <option value="amura">Amura</option>
          <option value="reglow">Reglow</option>
        </Select>
        {tab !== 'Slow Moving' && (
          <Select value={periodDays} onChange={setPeriodDays} style={{ width: 150 }}>
            <option value="7">7 Hari</option>
            <option value="30">30 Hari</option>
            <option value="90">90 Hari</option>
            <option value="180">180 Hari</option>
            <option value="all">Semua Waktu</option>
          </Select>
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

      <div style={{ ...cardStyle, padding: 4 }}>
        {loading ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-secondary)' }}>Memuat...</div>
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
                      <td style={{ padding: '12px' }}><SkuLabel sku={r.sku} names={skuNames} /></td>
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
        ) : (
          matrixSkus.length === 0 ? <Empty /> : (
            <div style={{ overflowX: 'auto' }}>
              <CardTable><table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <th style={{ padding: '8px 10px', fontWeight: 600 }}>SKU</th>
                    {SEGMENT_ORDER.map(s => <th key={s} style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'center' }}>{SEGMENT_META[s].label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {matrixSkus.map(sku => (
                    <tr key={sku} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td style={{ padding: '10px' }}><SkuLabel sku={sku} names={skuNames} /></td>
                      {SEGMENT_ORDER.map(s => {
                        const qty = matrix[sku][s] ?? 0
                        const opacity = qty > 0 ? 0.15 + 0.65 * (qty / matrixMax) : 0
                        return (
                          <td key={s} title={qty > 0 ? `${qty} qty terjual ke segmen ${SEGMENT_META[s].label}` : ''} style={{
                            padding: '10px', textAlign: 'center', fontWeight: qty > 0 ? 700 : 400,
                            color: qty > 0 ? SEGMENT_META[s].color : 'var(--color-text-muted)',
                            background: qty > 0 ? `${SEGMENT_META[s].color}${Math.round(opacity * 255).toString(16).padStart(2, '0')}` : undefined,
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
