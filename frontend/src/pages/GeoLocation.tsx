import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import * as XLSX from 'xlsx'
import { MapPin, X, Search } from 'lucide-react'
import {
  getProvinceBreakdown, getCityBreakdown, getGeoTotals, metricValue, METRIC_LABEL,
  type GeoFilters, type GeoMetric, type GeoRow, type GeoTotals,
} from '../lib/geoQueries'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import { toLocalDateString } from '../lib/kpiDateUtils'
import IndonesiaChoropleth from '../components/IndonesiaChoropleth'
import DatePicker from '../components/DatePicker'
import Select from '../components/Select'
import { SkeletonTableRows } from '../components/Skeleton'
import { cardStyle, ghostBtnStyle } from '../lib/styles'
import ExportXlsxButton from '../components/ExportXlsxButton'
import CardTable from '../components/mobile/CardTable'

const TABS = ['Provinsi', 'Kota'] as const
type Tab = typeof TABS[number]

/** Named ranges, plus the empty pair that means "everything ever imported". */
const PERIOD_PRESETS: { value: string, label: string }[] = [
  { value: '30', label: '30 hari terakhir' },
  { value: '90', label: '90 hari terakhir' },
  { value: 'this_month', label: 'Bulan ini' },
  { value: 'last_month', label: 'Bulan lalu' },
  { value: 'this_year', label: 'Tahun ini' },
  { value: 'all', label: 'Semua periode' },
  { value: 'custom', label: 'Kustom' },
]

const DEFAULT_PRESET = 'this_month'

function presetRange(preset: string): { from: string, to: string } {
  const today = new Date()
  const end = toLocalDateString(today)
  if (preset === 'all' || preset === 'custom') return { from: '', to: '' }
  if (preset === 'this_month') {
    return { from: toLocalDateString(new Date(today.getFullYear(), today.getMonth(), 1)), to: end }
  }
  if (preset === 'last_month') {
    return {
      from: toLocalDateString(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
      // Day 0 of this month is the last day of the previous one.
      to: toLocalDateString(new Date(today.getFullYear(), today.getMonth(), 0)),
    }
  }
  if (preset === 'this_year') {
    return { from: toLocalDateString(new Date(today.getFullYear(), 0, 1)), to: end }
  }
  const days = Number(preset)
  const from = new Date(today)
  from.setDate(from.getDate() - (days - 1))
  return { from: toLocalDateString(from), to: end }
}

function rupiah(n: number): string {
  return 'Rp ' + Math.round(n).toLocaleString('id-ID')
}

function percent(part: number, whole: number): string {
  if (whole <= 0) return '0,0%'
  return ((part / whole) * 100).toFixed(1).replace('.', ',') + '%'
}

const CITY_PAGE_SIZE = 50

export default function GeoLocation() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [tab, setTab] = useState<Tab>('Provinsi')
  const [metric, setMetric] = useState<GeoMetric>('orders')
  // Opens on the current month rather than all time. "All time" answers where the customer base
  // has settled over years, which barely moves month to month; the question this page gets opened
  // for is where sales are landing now, and an all-time default buries that under history.
  const [preset, setPreset] = useState(DEFAULT_PRESET)
  const [dateFrom, setDateFrom] = useState(() => presetRange(DEFAULT_PRESET).from)
  const [dateTo, setDateTo] = useState(() => presetRange(DEFAULT_PRESET).to)

  const [provinces, setProvinces] = useState<GeoRow[]>([])
  const [cities, setCities] = useState<GeoRow[]>([])
  const [totals, setTotals] = useState<GeoTotals>({ orders: 0, gmv: 0, qty: 0, withoutLocation: 0 })
  const [loading, setLoading] = useState(true)

  const [selected, setSelected] = useState<string | null>(null)
  const [drawerRows, setDrawerRows] = useState<GeoRow[] | null>(null)
  const [citySearch, setCitySearch] = useState('')
  const [cityLimit, setCityLimit] = useState(CITY_PAGE_SIZE)

  const filters: GeoFilters = useMemo(
    () => ({ brand, dateFrom: dateFrom || null, dateTo: dateTo || null }),
    [brand, dateFrom, dateTo]
  )

  function applyPreset(next: string) {
    setPreset(next)
    if (next === 'custom') return
    const { from, to } = presetRange(next)
    setDateFrom(from)
    setDateTo(to)
  }

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    ;(async () => {
      const [prov, city, tot] = await Promise.all([
        getProvinceBreakdown(filters),
        getCityBreakdown(filters),
        getGeoTotals(filters),
      ])
      if (cancelled) return
      setProvinces(prov)
      setCities(city)
      setTotals(tot)
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [filters])

  // The drawer is a separate query rather than a client-side filter of `cities`: it has to stay
  // correct when a province has more cities than the national list happens to be showing.
  useEffect(() => {
    let cancelled = false
    if (!selected) { setDrawerRows(null); return }
    ;(async () => {
      const rows = await getCityBreakdown(filters, selected)
      if (!cancelled) setDrawerRows(rows)
    })()
    return () => { cancelled = true }
  }, [selected, filters])

  useEffect(() => { setCityLimit(CITY_PAGE_SIZE) }, [citySearch, tab, filters])

  const total = metric === 'gmv' ? totals.gmv : metric === 'qty' ? totals.qty : totals.orders

  const sortedProvinces = useMemo(
    () => [...provinces].sort((a, b) => metricValue(b, metric) - metricValue(a, metric)),
    [provinces, metric]
  )

  const filteredCities = useMemo(() => {
    const q = citySearch.trim().toLowerCase()
    const base = [...cities].sort((a, b) => metricValue(b, metric) - metricValue(a, metric))
    if (!q) return base
    return base.filter(c => c.name.toLowerCase().includes(q) || c.province.toLowerCase().includes(q))
  }, [cities, metric, citySearch])

  function periodLabel(): string {
    if (!dateFrom && !dateTo) return 'Semua periode'
    return `${dateFrom || 'awal'} sd ${dateTo || 'sekarang'}`
  }

  async function handleExport() {
    const stamp = toLocalDateString(new Date())
    const brandTag = brand ?? 'semua-brand'

    const provinceSheet = sortedProvinces.map((r, i) => ({
      Peringkat: i + 1,
      Provinsi: r.name,
      'Jumlah Order': r.orders,
      GMV: r.gmv,
      Kuantiti: r.qty,
      '% Order': totals.orders > 0 ? r.orders / totals.orders : 0,
      '% GMV': totals.gmv > 0 ? r.gmv / totals.gmv : 0,
      '% Kuantiti': totals.qty > 0 ? r.qty / totals.qty : 0,
    }))

    const citySorted = [...cities].sort((a, b) => metricValue(b, metric) - metricValue(a, metric))
    const citySheet = citySorted.map((r, i) => ({
      Peringkat: i + 1,
      'Kota/Kabupaten': r.name,
      Provinsi: r.province,
      'Jumlah Order': r.orders,
      GMV: r.gmv,
      Kuantiti: r.qty,
      '% Order': totals.orders > 0 ? r.orders / totals.orders : 0,
      '% GMV': totals.gmv > 0 ? r.gmv / totals.gmv : 0,
      '% Kuantiti': totals.qty > 0 ? r.qty / totals.qty : 0,
    }))

    // The filters the numbers were produced under travel with the file. A geo export without its
    // period and brand is indistinguishable from any other geo export a month later.
    const infoSheet = [
      { Keterangan: 'Brand', Nilai: brand ?? 'Semua brand' },
      { Keterangan: 'Periode', Nilai: periodLabel() },
      { Keterangan: 'Metrik urutan', Nilai: METRIC_LABEL[metric] },
      { Keterangan: 'Total order', Nilai: totals.orders },
      { Keterangan: 'Total GMV', Nilai: totals.gmv },
      { Keterangan: 'Total kuantiti', Nilai: totals.qty },
      { Keterangan: 'Order tanpa data lokasi', Nilai: totals.withoutLocation },
      { Keterangan: 'Scope', Nilai: 'Order cancelled & returned tidak dihitung' },
      { Keterangan: 'Diekspor', Nilai: stamp },
    ]

    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(infoSheet), 'Info')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(provinceSheet), 'Provinsi')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(citySheet), 'Kota')

    const dest = await save({
      defaultPath: `geo-location-${brandTag}-${stamp}.xlsx`,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }],
    })
    if (!dest) return
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
    await writeFile(dest, new Uint8Array(out))
  }

  const thStyle: React.CSSProperties = {
    textAlign: 'left', padding: '10px 12px', fontSize: 11, fontWeight: 600,
    color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: 0.4,
    borderBottom: '1px solid var(--color-border)', whiteSpace: 'nowrap',
  }
  const tdStyle: React.CSSProperties = {
    padding: '9px 12px', fontSize: 13, color: 'var(--color-text-primary)',
    borderBottom: '1px solid var(--color-border)',
  }
  const numTd: React.CSSProperties = { ...tdStyle, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }
  const numTh: React.CSSProperties = { ...thStyle, textAlign: 'right' }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--color-border)' }}>
        {TABS.map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            style={{
              padding: '10px 16px', border: 'none', background: 'transparent', cursor: 'pointer',
              fontFamily: 'inherit', fontSize: 14, fontWeight: tab === t ? 600 : 500,
              color: tab === t ? 'var(--color-primary)' : 'var(--color-text-secondary)',
              borderBottom: tab === t ? '2px solid var(--color-primary)' : '2px solid transparent',
              marginBottom: -1,
            }}
          >{t}</button>
        ))}
      </div>

      <div style={{ ...cardStyle, padding: 14, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <Select value={preset} onChange={applyPreset} style={{ height: 38, width: 170 }}>
          {PERIOD_PRESETS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
        </Select>
        <DatePicker
          value={dateFrom}
          onChange={v => { setDateFrom(v); setPreset('custom') }}
          style={{ height: 38, width: 150 }}
          placeholder="Dari tanggal"
        />
        <DatePicker
          value={dateTo}
          onChange={v => { setDateTo(v); setPreset('custom') }}
          style={{ height: 38, width: 150 }}
          placeholder="Sampai tanggal"
        />
        <Select value={metric} onChange={v => setMetric(v as GeoMetric)} style={{ height: 38, width: 160 }}>
          <option value="orders">Jumlah Order</option>
          <option value="gmv">GMV</option>
          <option value="qty">Kuantiti</option>
        </Select>
        <div style={{ flex: 1 }} />
        <ExportXlsxButton onExport={handleExport} style={{ height: 38 }} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        <StatCard label="Provinsi dengan order" value={sortedProvinces.filter(p => p.orders > 0).length.toLocaleString('id-ID')} />
        <StatCard label="Total order" value={totals.orders.toLocaleString('id-ID')} />
        <StatCard label="Total GMV" value={rupiah(totals.gmv)} />
        <StatCard label="Total kuantiti" value={totals.qty.toLocaleString('id-ID')} />
      </div>

      {totals.withoutLocation > 0 && (
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
          {totals.withoutLocation.toLocaleString('id-ID')} order valid tidak punya data lokasi dan tidak masuk hitungan di halaman ini.
        </div>
      )}

      {tab === 'Provinsi' ? (
        <>
          <div style={{ ...cardStyle, padding: 18 }}>
            <IndonesiaChoropleth
              rows={provinces}
              metric={metric}
              total={total}
              selected={selected}
              onSelect={setSelected}
            />
          </div>

          <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
            <CardTable><table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={{ ...thStyle, width: 52 }}>#</th>
                  <th style={thStyle}>Provinsi</th>
                  <th style={numTh}>Jumlah Order</th>
                  <th style={numTh}>GMV</th>
                  <th style={numTh}>Kuantiti</th>
                  <th style={numTh}>% {METRIC_LABEL[metric]}</th>
                </tr>
              </thead>
              <tbody>
                {loading ? <SkeletonTableRows cols={6} /> : sortedProvinces.map((r, i) => (
                  <tr
                    key={r.name}
                    onClick={() => setSelected(selected === r.name ? null : r.name)}
                    style={{
                      cursor: 'pointer',
                      background: selected === r.name ? 'var(--color-primary-subtle)' : 'transparent',
                    }}
                  >
                    <td style={{ ...tdStyle, color: 'var(--color-text-secondary)', fontVariantNumeric: 'tabular-nums' }}>{i + 1}</td>
                    <td style={{ ...tdStyle, fontWeight: 500 }}>{r.name}</td>
                    <td style={numTd}>{r.orders.toLocaleString('id-ID')}</td>
                    <td style={numTd}>{rupiah(r.gmv)}</td>
                    <td style={numTd}>{r.qty.toLocaleString('id-ID')}</td>
                    <td style={numTd}>{percent(metricValue(r, metric), total)}</td>
                  </tr>
                ))}
              </tbody>
            </table></CardTable>
          </div>
        </>
      ) : (
        <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: 14, borderBottom: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Search size={15} color="var(--color-text-secondary)" />
            <input
              value={citySearch}
              onChange={e => setCitySearch(e.target.value)}
              placeholder="Cari kota atau provinsi..."
              style={{
                flex: 1, border: 'none', outline: 'none', background: 'transparent',
                fontSize: 13, fontFamily: 'inherit', color: 'var(--color-text-primary)',
              }}
            />
            <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
              {filteredCities.length.toLocaleString('id-ID')} kota/kabupaten
            </span>
          </div>
          <CardTable><table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={{ ...thStyle, width: 52 }}>#</th>
                <th style={thStyle}>Kota / Kabupaten</th>
                <th style={thStyle}>Provinsi</th>
                <th style={numTh}>Jumlah Order</th>
                <th style={numTh}>GMV</th>
                <th style={numTh}>Kuantiti</th>
                <th style={numTh}>% {METRIC_LABEL[metric]}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? <SkeletonTableRows cols={7} /> : filteredCities.slice(0, cityLimit).map((r, i) => (
                <tr key={`${r.province}-${r.name}`}>
                  <td style={{ ...tdStyle, color: 'var(--color-text-secondary)', fontVariantNumeric: 'tabular-nums' }}>{i + 1}</td>
                  <td style={{ ...tdStyle, fontWeight: 500 }}>{r.name}</td>
                  <td style={{ ...tdStyle, color: 'var(--color-text-secondary)' }}>{r.province}</td>
                  <td style={numTd}>{r.orders.toLocaleString('id-ID')}</td>
                  <td style={numTd}>{rupiah(r.gmv)}</td>
                  <td style={numTd}>{r.qty.toLocaleString('id-ID')}</td>
                  <td style={numTd}>{percent(metricValue(r, metric), total)}</td>
                </tr>
              ))}
            </tbody>
          </table></CardTable>
          {!loading && filteredCities.length > cityLimit && (
            <div style={{ padding: 14, textAlign: 'center' }}>
              <button onClick={() => setCityLimit(n => n + CITY_PAGE_SIZE)} style={{ ...ghostBtnStyle, height: 38, margin: '0 auto' }}>
                Tampilkan {Math.min(CITY_PAGE_SIZE, filteredCities.length - cityLimit)} lagi
              </button>
            </div>
          )}
        </div>
      )}

      {selected && (
        <ProvinceDrawer
          province={selected}
          rows={drawerRows}
          metric={metric}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  )
}

function StatCard({ label, value }: { label: string, value: string }) {
  return (
    <div style={{ ...cardStyle, padding: 16 }}>
      <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--color-text-primary)', marginTop: 6, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
    </div>
  )
}

function ProvinceDrawer({ province, rows, metric, onClose }: {
  province: string
  rows: GeoRow[] | null
  metric: GeoMetric
  onClose: () => void
}) {
  const sorted = rows ? [...rows].sort((a, b) => metricValue(b, metric) - metricValue(a, metric)) : null
  // Percentages inside the drawer are shares of this province, not of the country — the question a
  // drilldown answers is which cities carry this province.
  const provinceTotal = sorted ? sorted.reduce((sum, r) => sum + metricValue(r, metric), 0) : 0

  return (
    <div
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.35)', zIndex: 40, display: 'flex', justifyContent: 'flex-end' }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          width: 'min(520px, 92vw)', height: '100%', background: 'var(--color-surface)',
          borderLeft: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column',
        }}
      >
        <div style={{ padding: '18px 20px', borderBottom: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', gap: 10 }}>
          <MapPin size={17} color="var(--color-primary)" />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--color-text-primary)' }}>{province}</div>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
              {sorted ? `${sorted.length} kota/kabupaten · kontribusi ${METRIC_LABEL[metric]}` : 'Memuat...'}
            </div>
          </div>
          <button onClick={onClose} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-secondary)', padding: 4 }}>
            <X size={18} />
          </button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto' }}>
          <CardTable><table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', padding: '10px 20px', fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: 0.4, borderBottom: '1px solid var(--color-border)' }}>Kota / Kabupaten</th>
                <th style={{ textAlign: 'right', padding: '10px 12px', fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: 0.4, borderBottom: '1px solid var(--color-border)' }}>Order</th>
                <th style={{ textAlign: 'right', padding: '10px 12px', fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: 0.4, borderBottom: '1px solid var(--color-border)' }}>GMV</th>
                <th style={{ textAlign: 'right', padding: '10px 20px', fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: 0.4, borderBottom: '1px solid var(--color-border)' }}>%</th>
              </tr>
            </thead>
            <tbody>
              {sorted === null ? (
                <SkeletonTableRows cols={4} rows={6} />
              ) : sorted.length === 0 ? (
                <tr><td colSpan={4} style={{ padding: 24, textAlign: 'center', fontSize: 13, color: 'var(--color-text-secondary)' }}>Belum ada order di provinsi ini pada periode terpilih.</td></tr>
              ) : sorted.map(r => (
                <tr key={r.name}>
                  <td style={{ padding: '9px 20px', fontSize: 13, color: 'var(--color-text-primary)', borderBottom: '1px solid var(--color-border)' }}>{r.name}</td>
                  <td style={{ padding: '9px 12px', fontSize: 13, textAlign: 'right', color: 'var(--color-text-primary)', borderBottom: '1px solid var(--color-border)', fontVariantNumeric: 'tabular-nums' }}>{r.orders.toLocaleString('id-ID')}</td>
                  <td style={{ padding: '9px 12px', fontSize: 13, textAlign: 'right', color: 'var(--color-text-primary)', borderBottom: '1px solid var(--color-border)', fontVariantNumeric: 'tabular-nums' }}>{rupiah(r.gmv)}</td>
                  <td style={{ padding: '9px 20px', fontSize: 13, textAlign: 'right', color: 'var(--color-text-secondary)', borderBottom: '1px solid var(--color-border)', fontVariantNumeric: 'tabular-nums' }}>{percent(metricValue(r, metric), provinceTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table></CardTable>
        </div>
      </div>
    </div>
  )
}
