import { useEffect, useMemo, useState } from 'react'
import { BarChart3, Table2, Info } from 'lucide-react'
import type { Brand } from '../lib/brandStore'
import {
  getReturnReasonBreakdown, getReturnMonthlyTrend, getReturnMonths, monthShift,
  REASON_KEYS, REASON_LABELS,
  type ReturnCategory, type ReasonRow, type ReturnMonthPoint,
} from '../lib/returnReasonQueries'
import { cardStyle, selectStyle } from '../lib/styles'
import CardTable from './mobile/CardTable'

const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${MONTH_NAMES[m - 1]} ${y}`
}

function monthShort(month: string): string {
  const [, m] = month.split('-').map(Number)
  return MONTH_SHORT[m - 1]
}

type CategoryFilter = 'all' | ReturnCategory

// Ordered as the parcel travels, not by severity: Bermasalah -> Request Return -> Returned.
const CATEGORY_TABS: { key: CategoryFilter, label: string }[] = [
  { key: 'all', label: 'Semua' },
  { key: 'problem', label: 'Bermasalah' },
  { key: 'return_process', label: 'Request Return' },
  { key: 'returned', label: 'Returned' },
]

interface Bar { key: string, label: string, now: number, prev: number }

const TREND_W = 640
const TREND_H = 120
const TREND_PAD_L = 34
const TREND_PAD_R = 10
const TREND_PAD_T = 12
const TREND_PAD_B = 20

/**
 * Return reasons for one month against the month before it, for the CS selected in Monitor CS's
 * header (or for everyone when that filter is "semua").
 *
 * The comparison is the point of the panel — the question behind it is "which cause do we attack
 * next month", so every reason carries its own delta rather than only the total moving.
 */
export default function ReturnReasonPanel({ brand, csRetention }: { brand: Brand | null, csRetention: string | null }) {
  const [months, setMonths] = useState<string[]>([])
  const [month, setMonth] = useState<string>('')
  const [category, setCategory] = useState<CategoryFilter>('all')
  const [rows, setRows] = useState<ReasonRow[]>([])
  const [trend, setTrend] = useState<ReturnMonthPoint[]>([])
  const [loading, setLoading] = useState(true)
  const [showTable, setShowTable] = useState(false)

  useEffect(() => {
    let cancelled = false
    getReturnMonths(brand).then(list => {
      if (cancelled) return
      setMonths(list)
      // Keep the chosen month across a brand switch when that brand also has data for it —
      // switching brands to compare the same month is the whole reason to switch.
      setMonth(prev => (prev && list.includes(prev)) ? prev : (list[0] ?? ''))
    })
    return () => { cancelled = true }
  }, [brand])

  useEffect(() => {
    if (!month) { setRows([]); setTrend([]); setLoading(false); return }
    setLoading(true)
    let cancelled = false
    ;(async () => {
      const [breakdown, trendPoints] = await Promise.all([
        getReturnReasonBreakdown(brand, csRetention, month, monthShift(month, -1)),
        getReturnMonthlyTrend(brand, csRetention, month, 6),
      ])
      if (cancelled) return
      setRows(breakdown.rows)
      setTrend(trendPoints)
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [brand, csRetention, month])

  const bars: Bar[] = useMemo(() => {
    const acc = new Map<string, Bar>()
    for (const key of REASON_KEYS) acc.set(key, { key, label: REASON_LABELS[key], now: 0, prev: 0 })
    for (const r of rows) {
      if (category !== 'all' && r.category !== category) continue
      const bar = acc.get(r.reasonKey)
      if (!bar) continue
      bar.now += r.now
      bar.prev += r.prev
    }
    // A reason that was zero in both months is noise, not a data point.
    return [...acc.values()].filter(b => b.now > 0 || b.prev > 0).sort((a, b) => b.now - a.now || b.prev - a.prev)
  }, [rows, category])

  const totalNow = bars.reduce((s, b) => s + b.now, 0)
  const totalPrev = bars.reduce((s, b) => s + b.prev, 0)
  const maxBar = Math.max(...bars.map(b => Math.max(b.now, b.prev)), 1)
  const prevMonth = month ? monthShift(month, -1) : ''

  const trendMax = Math.max(...trend.map(p => p.problem + p.returnProcess + p.returned), 1) * 1.15
  const trendPlotW = TREND_W - TREND_PAD_L - TREND_PAD_R
  const trendPlotH = TREND_H - TREND_PAD_T - TREND_PAD_B
  const trendSlot = trend.length > 0 ? trendPlotW / trend.length : 0

  // The month the user is looking at is only complete once its orders have finished their
  // delivery attempts; the newest month in the list is by definition still collecting returns.
  const isCurrentMonthImmature = months.length > 0 && month === months[0]

  return (
    <section style={{ ...cardStyle, padding: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
        <div>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>Alasan Retur</h2>
          <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '3px 0 0' }}>
            {csRetention ? `CS ${csRetention}` : 'Semua CS'} · {month ? monthLabel(month) : '—'} vs {prevMonth ? monthLabel(prevMonth) : '—'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <div style={{ display: 'flex', border: '1px solid var(--color-border)', borderRadius: 9, overflow: 'hidden' }}>
            {CATEGORY_TABS.map(t => (
              <button
                key={t.key}
                onClick={() => setCategory(t.key)}
                style={{
                  padding: '7px 12px', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12,
                  fontWeight: category === t.key ? 700 : 500,
                  background: category === t.key ? 'var(--color-primary-subtle)' : 'transparent',
                  color: category === t.key ? 'var(--color-primary)' : 'var(--color-text-secondary)',
                }}
              >{t.label}</button>
            ))}
          </div>
          <select
            value={month}
            onChange={e => setMonth(e.target.value)}
            style={{ ...selectStyle, width: 'auto', height: 36, fontSize: 12, padding: '0 28px 0 12px' }}
          >
            {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
          <button
            onClick={() => setShowTable(s => !s)}
            style={{ display: 'flex', alignItems: 'center', gap: 5, border: 'none', background: 'transparent', color: 'var(--color-text-muted)', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit', padding: 4 }}
          >
            {showTable ? <BarChart3 size={12} /> : <Table2 size={12} />}
            {showTable ? 'Lihat grafik' : 'Lihat tabel'}
          </button>
        </div>
      </div>

      {loading ? (
        <p style={{ fontSize: 13, color: 'var(--color-text-muted)', padding: '24px 0', textAlign: 'center' }}>Memuat…</p>
      ) : bars.length === 0 ? (
        <p style={{ fontSize: 13, color: 'var(--color-text-muted)', padding: '24px 0', textAlign: 'center' }}>
          Tidak ada retur di bulan ini untuk filter yang dipilih.
        </p>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 20, marginBottom: 14, flexWrap: 'wrap' }}>
            <Total label={monthLabel(month)} value={totalNow} />
            <Total label={prevMonth ? monthLabel(prevMonth) : '—'} value={totalPrev} muted />
            <DeltaBadge now={totalNow} prev={totalPrev} />
          </div>

          {showTable ? (
            <div style={{ border: '1px solid var(--color-border)', borderRadius: 10, overflowX: 'auto' }}>
              <CardTable><table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse', minWidth: 420 }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <th style={{ padding: '7px 10px' }}>Alasan</th>
                    <th style={{ padding: '7px 10px', textAlign: 'right' }}>{month ? monthLabel(month) : ''}</th>
                    <th style={{ padding: '7px 10px', textAlign: 'right' }}>{prevMonth ? monthLabel(prevMonth) : ''}</th>
                    <th style={{ padding: '7px 10px', textAlign: 'right' }}>Selisih</th>
                    <th style={{ padding: '7px 10px', textAlign: 'right' }}>% dari total</th>
                  </tr>
                </thead>
                <tbody>
                  {bars.map(b => (
                    <tr key={b.key} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td style={{ padding: '7px 10px' }}>{b.label}</td>
                      <td style={{ padding: '7px 10px', textAlign: 'right', fontWeight: 600 }}>{b.now.toLocaleString('id-ID')}</td>
                      <td style={{ padding: '7px 10px', textAlign: 'right', color: 'var(--color-text-secondary)' }}>{b.prev.toLocaleString('id-ID')}</td>
                      <td style={{ padding: '7px 10px', textAlign: 'right', color: diffColor(b.now - b.prev) }}>{signed(b.now - b.prev)}</td>
                      <td style={{ padding: '7px 10px', textAlign: 'right', color: 'var(--color-text-secondary)' }}>
                        {totalNow > 0 ? `${((b.now / totalNow) * 100).toFixed(1).replace('.', ',')}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table></CardTable>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {bars.map(b => (
                <div key={b.key}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4, gap: 10 }}>
                    <span style={{ color: 'var(--color-text-primary)' }}>{b.label}</span>
                    <span style={{ whiteSpace: 'nowrap' }}>
                      <strong>{b.now.toLocaleString('id-ID')}</strong>
                      <span style={{ color: 'var(--color-text-muted)' }}> vs {b.prev.toLocaleString('id-ID')}</span>
                      <span style={{ color: diffColor(b.now - b.prev), marginLeft: 8, fontWeight: 600 }}>{signed(b.now - b.prev)}</span>
                    </span>
                  </div>
                  {/* Two stacked tracks rather than one grouped pair: the eye compares the two
                      lengths against a shared left edge, which is what "seberapa bedanya" asks. */}
                  <div style={{ height: 9, background: 'var(--color-surface-alt)', borderRadius: 5, overflow: 'hidden' }}>
                    <div style={{ width: `${(b.now / maxBar) * 100}%`, height: '100%', background: 'var(--color-primary)', borderRadius: 5 }} />
                  </div>
                  <div style={{ height: 5, background: 'var(--color-surface-alt)', borderRadius: 3, overflow: 'hidden', marginTop: 3 }}>
                    <div style={{ width: `${(b.prev / maxBar) * 100}%`, height: '100%', background: 'var(--color-text-muted)', borderRadius: 3 }} />
                  </div>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 14, fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 2 }}>
                <Legend color="var(--color-primary)" label={month ? monthLabel(month) : ''} />
                <Legend color="var(--color-text-muted)" label={prevMonth ? monthLabel(prevMonth) : ''} />
              </div>
            </div>
          )}

          {trend.length > 0 && (
            <div style={{ marginTop: 18, borderTop: '1px solid var(--color-border)', paddingTop: 14 }}>
              <p style={{ fontSize: 12, fontWeight: 600, margin: '0 0 6px' }}>Tren 6 bulan</p>
              <svg viewBox={`0 0 ${TREND_W} ${TREND_H}`} style={{ width: '100%', height: TREND_H, display: 'block' }}>
                {trend.map((p, i) => {
                  const total = p.problem + p.returnProcess + p.returned
                  const x = TREND_PAD_L + i * trendSlot + trendSlot * 0.225
                  const barW = trendSlot * 0.55
                  // Stacked bottom-up in journey order, so the segment nearest the axis is the
                  // final outcome and the one on top is the stage still in play.
                  const hReturned = (p.returned / trendMax) * trendPlotH
                  const hProcess = (p.returnProcess / trendMax) * trendPlotH
                  const hProblem = (p.problem / trendMax) * trendPlotH
                  const yReturned = TREND_PAD_T + trendPlotH - hReturned
                  const yProcess = yReturned - hProcess
                  const yProblem = yProcess - hProblem
                  return (
                    <g key={p.month}>
                      <rect x={x} y={yReturned} width={barW} height={hReturned} fill="var(--color-danger)" opacity={0.85} />
                      <rect x={x} y={yProcess} width={barW} height={hProcess} fill="var(--color-warning)" opacity={0.85} />
                      <rect x={x} y={yProblem} width={barW} height={hProblem} fill="var(--color-info)" opacity={0.85} />
                      <text x={x + barW / 2} y={TREND_H - 6} textAnchor="middle" fontSize={9} fill="var(--color-text-muted)">{monthShort(p.month)}</text>
                      <text x={x + barW / 2} y={yProblem - 4} textAnchor="middle" fontSize={9} fill="var(--color-text-secondary)">{total || ''}</text>
                    </g>
                  )
                })}
                <line x1={TREND_PAD_L} x2={TREND_W - TREND_PAD_R} y1={TREND_PAD_T + trendPlotH} y2={TREND_PAD_T + trendPlotH} stroke="var(--color-border)" strokeWidth={1} />
              </svg>
              <div style={{ display: 'flex', gap: 14, fontSize: 11, color: 'var(--color-text-secondary)' }}>
                <Legend color="var(--color-info)" label="Bermasalah" />
                <Legend color="var(--color-warning)" label="Request Return" />
                <Legend color="var(--color-danger)" label="Returned" />
              </div>
            </div>
          )}
        </>
      )}

      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 14, fontSize: 11, color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
        <Info size={13} style={{ flexShrink: 0, marginTop: 1 }} />
        <span>
          Bulan dihitung dari tanggal order, bukan tanggal retur terdeteksi — tanggal deteksi mengikuti kapan import warehouse dijalankan, bukan kapan paketnya benar-benar balik.
          {isCurrentMonthImmature && ' Bulan terbaru masih berjalan: paketnya belum selesai percobaan kirim, jadi angkanya masih akan naik.'}
        </span>
      </div>
    </section>
  )
}

function Total({ label, value, muted }: { label: string, value: number, muted?: boolean }) {
  return (
    <div>
      <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: 0 }}>{label}</p>
      <p style={{ fontSize: 22, fontWeight: 700, margin: '2px 0 0', color: muted ? 'var(--color-text-secondary)' : 'var(--color-text-primary)' }}>
        {value.toLocaleString('id-ID')}
      </p>
    </div>
  )
}

function DeltaBadge({ now, prev }: { now: number, prev: number }) {
  const diff = now - prev
  // No baseline means no percentage — 0 → 12 is not "+1200%", it is "belum ada pembanding".
  const pct = prev === 0 ? null : Math.round((diff / prev) * 1000) / 10
  return (
    <div>
      <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: 0 }}>Selisih</p>
      <p style={{ fontSize: 22, fontWeight: 700, margin: '2px 0 0', color: diffColor(diff) }}>
        {signed(diff)}{pct !== null && <span style={{ fontSize: 13, fontWeight: 600 }}> ({signed(pct, true)}%)</span>}
      </p>
    </div>
  )
}

function Legend({ color, label }: { color: string, label: string }) {
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
      <span style={{ width: 10, height: 10, borderRadius: 3, background: color, display: 'inline-block' }} />
      {label}
    </span>
  )
}

function signed(n: number, decimal = false): string {
  const body = decimal ? Math.abs(n).toFixed(1).replace('.', ',') : Math.abs(n).toLocaleString('id-ID')
  if (n === 0) return decimal ? '0,0' : '0'
  return `${n > 0 ? '+' : '−'}${body}`
}

// Fewer returns is the goal, so down is green and up is red — the opposite of every other
// delta in this app.
function diffColor(diff: number): string {
  if (diff === 0) return 'var(--color-text-secondary)'
  return diff > 0 ? 'var(--color-danger)' : 'var(--color-success)'
}
