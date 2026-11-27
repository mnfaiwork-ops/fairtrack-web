import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { GitCompareArrows, ArrowUpDown } from 'lucide-react'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import {
  getKombinasi, getPairDrilldown,
  type KombinasiResult, type PairRow, type PairDrilldown, type KombinasiTeam,
} from '../lib/kombinasiQueries'
import { cardStyle } from '../lib/styles'
import Select from '../components/Select'
import { Skeleton } from '../components/Skeleton'
import PairRankingChart from '../components/PairRankingChart'
import PairTrendChart from '../components/PairTrendChart'
import CardTable from '../components/mobile/CardTable'

const PERIOD_OPTIONS = [
  { value: '30', label: '30 hari terakhir' },
  { value: '90', label: '90 hari terakhir' },
  { value: '180', label: '180 hari terakhir' },
  { value: 'all', label: 'Semua waktu' },
]

const MIN_SUPPORT_OPTIONS = [
  { value: '5', label: '≥ 5 order' },
  { value: '20', label: '≥ 20 order' },
  { value: '50', label: '≥ 50 order' },
  { value: '100', label: '≥ 100 order' },
]

type SortKey = 'support' | 'confidenceAB' | 'confidenceBA' | 'lift' | 'pair'

function pct(n: number): string {
  return `${(n * 100).toFixed(1)}%`
}

function PillToggle<T extends string>({ value, onChange, options }: {
  value: T
  onChange: (v: T) => void
  options: { value: T, label: string }[]
}) {
  return (
    <div style={{ display: 'inline-flex', border: '1px solid var(--color-border)', borderRadius: 9, overflow: 'hidden' }}>
      {options.map(o => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          style={{
            border: 'none', cursor: 'pointer', fontFamily: 'inherit', padding: '7px 12px', fontSize: 12, fontWeight: 600,
            background: value === o.value ? 'var(--color-primary)' : 'transparent',
            color: value === o.value ? '#fff' : 'var(--color-text-secondary)',
          }}
        >{o.label}</button>
      ))}
    </div>
  )
}

function KpiCard({ title, value, color }: { title: string, value: string, color?: string }) {
  return (
    <div style={{ ...cardStyle, padding: '14px 16px', flex: 1, minWidth: 140 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>{title}</div>
      <div style={{ fontSize: 20, fontWeight: 700, color: color ?? 'var(--color-text-primary)', letterSpacing: '-0.01em' }}>{value}</div>
    </div>
  )
}

export default function AnalisisKombinasi() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)

  const [team, setTeam] = useState<KombinasiTeam>('retention')
  const [period, setPeriod] = useState('90')
  const [minSupport, setMinSupport] = useState('20')

  const [result, setResult] = useState<KombinasiResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)

  const [sortKey, setSortKey] = useState<SortKey>('support')
  const [sortDesc, setSortDesc] = useState(true)

  const [selected, setSelected] = useState<PairRow | null>(null)
  const [drill, setDrill] = useState<PairDrilldown | null>(null)
  const [drillLoading, setDrillLoading] = useState(false)
  const [drillError, setDrillError] = useState(false)

  const days = period === 'all' ? undefined : Number(period)
  const minSup = Number(minSupport)

  useEffect(() => {
    if (!brand) return
    let alive = true
    setLoading(true)
    setLoadError(false)
    getKombinasi({ brand, team, days, minSupport: minSup })
      .then(r => { if (alive) { setResult(r); setLoading(false) } })
      .catch(() => { if (alive) { setResult(null); setLoadError(true); setLoading(false) } })
    return () => { alive = false }
  }, [brand, team, days, minSup])

  useEffect(() => {
    if (!brand || !selected) { setDrill(null); setDrillError(false); return }
    let alive = true
    setDrillLoading(true)
    setDrillError(false)
    getPairDrilldown(brand, selected.a, selected.b, { brand, team, days, minSupport: minSup })
      .then(d => { if (alive) { setDrill(d); setDrillLoading(false) } })
      .catch(() => { if (alive) { setDrill(null); setDrillError(true); setDrillLoading(false) } })
    return () => { alive = false }
  }, [brand, selected, team, days, minSup])

  const sortedPairs = useMemo(() => {
    const pairs = [...(result?.pairs ?? [])]
    const dir = sortDesc ? -1 : 1
    pairs.sort((x, y) => {
      if (sortKey === 'pair') return dir * `${x.a}+${x.b}`.localeCompare(`${y.a}+${y.b}`)
      return dir * (x[sortKey] - y[sortKey])
    })
    return pairs
  }, [result, sortKey, sortDesc])

  // Chart ranking selalu urut support (judulnya "menurut jumlah order") — tabel boleh disort user,
  // chart tidak, supaya judulnya tetap benar.
  const pairsBySupport = useMemo(
    () => [...(result?.pairs ?? [])].sort((x, y) => y.support - x.support),
    [result]
  )

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDesc(d => !d)
    else { setSortKey(key); setSortDesc(true) }
  }

  if (!brand) {
    return <div style={{ padding: 24, color: 'var(--color-text-secondary)' }}>Pilih workspace dulu.</div>
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Controls */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Periode:</span>
          <Select value={period} onChange={setPeriod} style={{ width: 170 }}>
            {PERIOD_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Minimal kemunculan:</span>
          <Select value={minSupport} onChange={setMinSupport} style={{ width: 140 }}>
            {MIN_SUPPORT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </div>
        <div style={{ marginLeft: 'auto' }}>
          <PillToggle value={team} onChange={setTeam} options={[
            { value: 'retention', label: 'Tim Repeat' },
            { value: 'all', label: 'Semua Tim' },
          ]} />
        </div>
      </div>

      <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '-6px 0 0' }}>
        Pasangan SKU yang sering dibeli bersama (market-basket). Merch/gift dikecualikan dari pasangan ·
        {' '}status = order valid (bukan cancelled/returned) · hari operasional 14:00 WIB.
      </p>

      {loadError ? (
        <div style={{ ...cardStyle, padding: 24, color: 'var(--color-danger, #d33)' }}>
          Gagal memuat analisis kombinasi. Coba ubah periode atau pilih brand lain lalu kembali.
        </div>
      ) : loading || !result ? (
        <Skeleton style={{ width: '100%', height: 300, borderRadius: 12 }} />
      ) : result.pairs.length === 0 ? (
        <div style={{ ...cardStyle, padding: 40, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, color: 'var(--color-text-secondary)' }}>
          <GitCompareArrows size={30} />
          <div style={{ fontSize: 14 }}>Belum ada pasangan yang memenuhi ambang. Coba turunkan minimal kemunculan atau perlebar periode.</div>
        </div>
      ) : (
        <>
          {/* KPIs */}
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <KpiCard title="Order dalam scope" value={result.totalOrders.toLocaleString('id-ID')} />
            <KpiCard title="Order multi-produk" value={result.orderCount.toLocaleString('id-ID')} />
            <KpiCard title="SKU inti" value={String(result.skuCount)} />
            <KpiCard title="Pasangan lolos ambang" value={String(result.pairs.length)} color="var(--color-primary)" />
          </div>

          {/* Ranking chart */}
          <div style={{ ...cardStyle, padding: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>Pasangan Teratas (menurut jumlah order)</div>
            <PairRankingChart pairs={pairsBySupport} max={12} />
          </div>

          {/* Table */}
          <div style={{ ...cardStyle, maxHeight: 460, overflowY: 'auto' }}>
            <CardTable><table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ position: 'sticky', top: 0, background: 'var(--color-surface)' }}>
                  <th style={{ ...th, textAlign: 'left' }} onClick={() => toggleSort('pair')}>
                    <span style={thBtn}>Pasangan SKU <ArrowUpDown size={11} /></span>
                  </th>
                  <th style={th} onClick={() => toggleSort('support')}><span style={thBtn}>Support <ArrowUpDown size={11} /></span></th>
                  <th style={th} onClick={() => toggleSort('confidenceAB')}><span style={thBtn}>A→B <ArrowUpDown size={11} /></span></th>
                  <th style={th} onClick={() => toggleSort('confidenceBA')}><span style={thBtn}>B→A <ArrowUpDown size={11} /></span></th>
                  <th style={th} onClick={() => toggleSort('lift')}><span style={thBtn}>Lift <ArrowUpDown size={11} /></span></th>
                </tr>
              </thead>
              <tbody>
                {sortedPairs.map(p => (
                  <tr
                    key={`${p.a}-${p.b}`}
                    onClick={() => setSelected(p.a === selected?.a && p.b === selected?.b ? null : p)}
                    style={{
                      borderTop: '1px solid var(--color-border)', cursor: 'pointer',
                      background: selected && selected.a === p.a && selected.b === p.b ? 'var(--color-surface-hover, rgba(0,0,0,0.03))' : undefined,
                    }}
                  >
                    <td style={{ ...td, textAlign: 'left', fontWeight: 600 }}>{p.a} <span style={{ color: 'var(--color-text-muted)' }}>+</span> {p.b}</td>
                    <td style={td}>{p.support.toLocaleString('id-ID')}</td>
                    <td style={td}>{pct(p.confidenceAB)}</td>
                    <td style={td}>{pct(p.confidenceBA)}</td>
                    <td style={{ ...td, fontWeight: 600, color: p.lift >= 1.5 ? 'var(--color-success, #1a7f37)' : p.lift >= 1 ? undefined : 'var(--color-text-muted)' }}>
                      {p.lift.toFixed(2)}×
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></CardTable>
          </div>
        </>
      )}

      {/* Drill-down */}
      {selected && (
        <div style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{selected.a} + {selected.b}</div>
            <button
              onClick={() => setSelected(null)}
              style={{ border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, color: 'var(--color-text-secondary)' }}
            >Tutup</button>
          </div>

          {drillError ? (
            <div style={{ padding: 16, color: 'var(--color-danger, #d33)' }}>
              Gagal memuat detail pasangan ini.
            </div>
          ) : drillLoading || !drill ? (
            <Skeleton style={{ width: '100%', height: 200, borderRadius: 12 }} />
          ) : (
            <>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                <KpiCard title="Frekuensi A" value={drill.freqA.toLocaleString('id-ID')} />
                <KpiCard title="Frekuensi B" value={drill.freqB.toLocaleString('id-ID')} />
                <KpiCard title="Support" value={drill.support.toLocaleString('id-ID')} />
                <KpiCard title="Confidence A→B" value={pct(drill.confidenceAB)} />
                <KpiCard title="Confidence B→A" value={pct(drill.confidenceBA)} />
                <KpiCard title="Lift" value={`${drill.lift.toFixed(2)}×`} color="var(--color-primary)" />
              </div>
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Tren Harian (order memuat kedua SKU)</div>
                <PairTrendChart points={drill.trend} />
              </div>
              {drill.related.length > 0 && (
                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Pasangan Terkait</div>
                  <CardTable><table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <tbody>
                      {drill.related.map(r => (
                        <tr key={`${r.a}-${r.b}`} style={{ borderTop: '1px solid var(--color-border)' }}>
                          <td style={{ ...td, textAlign: 'left' }}>{r.a} + {r.b}</td>
                          <td style={td}>{r.support.toLocaleString('id-ID')}</td>
                          <td style={td}>{r.lift.toFixed(2)}×</td>
                        </tr>
                      ))}
                    </tbody>
                  </table></CardTable>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

const th: React.CSSProperties = { textAlign: 'right', padding: '6px 8px', fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap', cursor: 'pointer' }
const thBtn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, justifyContent: 'flex-end' }
const td: React.CSSProperties = { textAlign: 'right', padding: '5px 8px', fontSize: 12 }
