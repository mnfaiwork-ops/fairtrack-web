import { useEffect, useRef, useState } from 'react'
import { getCsGmvRanking, getPerformaCsDailyTrend, type CsGmvRankRow } from '../lib/laporanQueries'
import type { Brand } from '../lib/brandStore'
import { cardStyle, selectStyle } from '../lib/styles'
import CardTable from './mobile/CardTable'

function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

function formatJt(n: number): string {
  return `${Math.round(n / 1_000_000)} Jt`
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

// 'YYYY-MM' -> { from: 'YYYY-MM-01', to: 'YYYY-MM-<lastDay>', daysInMonth }
function monthBounds(month: string): { from: string, to: string, daysInMonth: number } {
  const [y, m] = month.split('-').map(Number)
  const daysInMonth = new Date(y, m, 0).getDate()
  return { from: `${month}-01`, to: `${month}-${pad2(daysInMonth)}`, daysInMonth }
}

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
]

/** 'YYYY-MM' -> 'Agustus 2026'. The raw key is unreadable in a picker people scan quickly. */
function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${MONTH_NAMES[m - 1]} ${y}`
}

function lastNMonths(n: number): string[] {
  const now = new Date()
  const months: string[] = []
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    months.push(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`)
  }
  return months
}

function cumulativeByDay(points: { bucket: string, gmv: number }[], daysInMonth: number): number[] {
  const daily = new Array(daysInMonth).fill(0)
  for (const p of points) {
    const day = Number(p.bucket.slice(-2))
    if (day >= 1 && day <= daysInMonth) daily[day - 1] += p.gmv
  }
  const cumulative: number[] = []
  let sum = 0
  for (const v of daily) { sum += v; cumulative.push(sum) }
  return cumulative
}

interface HoverInfo { x: number, y: number, label: string }

// Fixed conceptual coordinate space for the chart geometry. The SVG scales this responsively
// via viewBox + width:100%, which is fine for lines/circles — but text must NOT live inside
// that scaled SVG (a wide render container would blow up unitless SVG font-size along with
// it). Instead, axis labels are plain HTML positioned with percentages of this same space, so
// they land in the right spot at any render width while staying a real, constant CSS px size.
const CHART_WIDTH = 720
const CHART_HEIGHT = 260
const CHART_PADDING = { top: 10, right: 16, bottom: 28, left: 60 }

function CumulativeChart({ currentLabel, compareLabel, currentData, compareData }: {
  currentLabel: string, compareLabel: string, currentData: number[], compareData: number[],
}) {
  const [hover, setHover] = useState<HoverInfo | null>(null)

  const maxDays = Math.max(currentData.length, compareData.length)
  if (maxDays === 0) {
    return <div style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Belum ada data untuk bulan ini.</div>
  }

  // Pad the shorter series flat at its last known value so both lines span the full axis.
  function pad(data: number[]): number[] {
    const out = data.slice()
    const last = out.length > 0 ? out[out.length - 1] : 0
    while (out.length < maxDays) out.push(last)
    return out
  }
  const current = pad(currentData)
  const compare = pad(compareData)
  const maxValue = Math.max(1, ...current, ...compare)

  const plotW = CHART_WIDTH - CHART_PADDING.left - CHART_PADDING.right
  const plotH = CHART_HEIGHT - CHART_PADDING.top - CHART_PADDING.bottom

  function xAt(dayIdx: number): number { return CHART_PADDING.left + (maxDays <= 1 ? 0 : (dayIdx / (maxDays - 1)) * plotW) }
  function yAt(v: number): number { return CHART_PADDING.top + plotH - (v / maxValue) * plotH }
  const pct = (px: number, axis: 'x' | 'y') => `${(px / (axis === 'x' ? CHART_WIDTH : CHART_HEIGHT)) * 100}%`

  function pathFor(data: number[]): string {
    return data.map((v, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i)} ${yAt(v)}`).join(' ')
  }

  const ticks = [0, 0.25, 0.5, 0.75, 1]
  const xTickEvery = maxDays > 20 ? 5 : maxDays > 10 ? 2 : 1

  return (
    <div style={{ position: 'relative' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--color-text-secondary)' }}>
          <span style={{ width: 16, height: 2, background: 'var(--color-warning)' }} />
          {currentLabel}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--color-text-secondary)' }}>
          <svg width={16} height={2}><line x1={0} y1={1} x2={16} y2={1} stroke="var(--color-danger)" strokeWidth={2} strokeDasharray="3,2" /></svg>
          {compareLabel}
        </div>
      </div>
      <div style={{ position: 'relative' }}>
        <svg viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
          {ticks.map(f => (
            <line key={f} x1={CHART_PADDING.left} x2={CHART_WIDTH - CHART_PADDING.right} y1={yAt(f * maxValue)} y2={yAt(f * maxValue)} stroke="var(--color-border)" strokeWidth={1} />
          ))}
          <path d={pathFor(compare)} fill="none" stroke="var(--color-danger)" strokeWidth={2} strokeDasharray="5,3" />
          <path d={pathFor(current)} fill="none" stroke="var(--color-warning)" strokeWidth={2} />
          {current.map((v, i) => (
            <circle key={`c${i}`} cx={xAt(i)} cy={yAt(v)} r={7} fill="transparent"
              onMouseMove={e => setHover({ x: e.clientX, y: e.clientY, label: `Hari ${i} · ${currentLabel}: ${rupiah(v)}` })}
              onMouseLeave={() => setHover(null)} />
          ))}
          {compare.map((v, i) => (
            <circle key={`p${i}`} cx={xAt(i)} cy={yAt(v)} r={7} fill="transparent"
              onMouseMove={e => setHover({ x: e.clientX, y: e.clientY, label: `Hari ${i} · ${compareLabel}: ${rupiah(v)}` })}
              onMouseLeave={() => setHover(null)} />
          ))}
        </svg>
        {ticks.map(f => (
          <div key={f} style={{
            position: 'absolute', left: 0, top: pct(yAt(f * maxValue), 'y'), transform: 'translateY(-50%)',
            width: CHART_PADDING.left - 8, textAlign: 'right', fontSize: 10, color: 'var(--color-text-secondary)', pointerEvents: 'none',
          }}>{formatJt(f * maxValue)}</div>
        ))}
        {current.map((_, i) => (i % xTickEvery === 0 || i === maxDays - 1) && (
          <div key={`x${i}`} style={{
            position: 'absolute', top: pct(CHART_HEIGHT - CHART_PADDING.bottom + 8, 'y'), left: pct(xAt(i), 'x'), transform: 'translateX(-50%)',
            fontSize: 10, color: 'var(--color-text-secondary)', pointerEvents: 'none',
          }}>{i}</div>
        ))}
        <div style={{
          position: 'absolute', top: pct(CHART_HEIGHT - 10, 'y'), left: pct((CHART_PADDING.left + CHART_WIDTH - CHART_PADDING.right) / 2, 'x'), transform: 'translateX(-50%)',
          fontSize: 10, color: 'var(--color-text-muted)', pointerEvents: 'none',
        }}>Hari ke-</div>
      </div>
      {hover && (
        <div style={{
          position: 'fixed', top: hover.y + 12, left: hover.x + 12, zIndex: 3000,
          background: 'var(--color-text-primary)', color: 'var(--color-surface)',
          padding: '6px 10px', borderRadius: 8, fontSize: 12, fontWeight: 600, pointerEvents: 'none',
        }}>{hover.label}</div>
      )}
    </div>
  )
}

export default function CsPerformanceCompare({ brand, initialCs, initialMonth }: {
  brand: Brand | null,
  /** Deep-link seed (e.g. from Dashboard's decline alert). Applied once, after the first
   *  ranking load — a CS the user picks manually afterwards is never overridden. */
  initialCs?: string | null,
  /** Deep-link seed for the "Bulan Ini" selector, 'YYYY-MM'. Ignored if outside the 12-month window. */
  initialMonth?: string | null,
}) {
  const [ranking, setRanking] = useState<CsGmvRankRow[]>([])
  const [selectedCs, setSelectedCs] = useState<string | null>(null)
  const monthOptions = lastNMonths(12)
  // The seeded month must exist in the dropdown's own options, otherwise the <select> would show
  // a value it can't render. Unknown/absent seeds fall back to the newest month as before.
  const seededIdx = initialMonth ? monthOptions.indexOf(initialMonth) : -1
  const currentIdx = seededIdx >= 0 ? seededIdx : monthOptions.length - 1
  const [monthCurrent, setMonthCurrent] = useState(monthOptions[currentIdx])
  const [monthCompare, setMonthCompare] = useState(monthOptions[currentIdx - 1] ?? monthOptions[currentIdx])
  const [cumulativeCurrent, setCumulativeCurrent] = useState<number[]>([])
  const [cumulativeCompare, setCumulativeCompare] = useState<number[]>([])
  const appliedInitialCs = useRef(false)

  useEffect(() => {
    setSelectedCs(null)
    let cancelled = false
    ;(async () => {
      const bounds = monthBounds(monthCurrent)
      const rows = await getCsGmvRanking(brand ?? undefined, bounds.from, bounds.to)
      if (cancelled) return
      setRanking(rows)
      // Applied after the reset above (which fires on every brand/month change) and latched so it
      // only ever wins on the first successful load. Latching here rather than at effect entry
      // keeps it correct under StrictMode's double-invoke, where the first run is cancelled.
      if (initialCs && !appliedInitialCs.current) {
        appliedInitialCs.current = true
        setSelectedCs(initialCs)
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brand, monthCurrent])

  useEffect(() => {
    if (!selectedCs) { setCumulativeCurrent([]); setCumulativeCompare([]); return }
    let cancelled = false
    ;(async () => {
      const curBounds = monthBounds(monthCurrent)
      const cmpBounds = monthBounds(monthCompare)
      const [curPoints, cmpPoints] = await Promise.all([
        getPerformaCsDailyTrend([selectedCs], curBounds.from, curBounds.to, brand ?? undefined),
        getPerformaCsDailyTrend([selectedCs], cmpBounds.from, cmpBounds.to, brand ?? undefined),
      ])
      if (cancelled) return
      setCumulativeCurrent(cumulativeByDay(curPoints, curBounds.daysInMonth))
      setCumulativeCompare(cumulativeByDay(cmpPoints, cmpBounds.daysInMonth))
    })()
    return () => { cancelled = true }
  }, [selectedCs, monthCurrent, monthCompare, brand])

  return (
    <div style={{ ...cardStyle, padding: 18, display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* The month picker drives the ranking table, so it has to sit above it. It used to live
          inside the per-CS block below, which meant the table's own period could not be changed
          until a CS had already been picked out of that very table. */}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0, flex: 1 }}>CS Performance</h2>
        <label style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Bulan:</label>
        <select value={monthCurrent} onChange={e => setMonthCurrent(e.target.value)} style={{ ...selectStyle, width: 165 }}>
          {monthOptions.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
      </div>

      {ranking.length === 0 ? (
        <div style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Belum ada data untuk {monthLabel(monthCurrent)}.</div>
      ) : (
        <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
              <th style={{ padding: '6px 10px', fontWeight: 600 }}>CS</th>
              <th style={{ padding: '6px 10px', fontWeight: 600, textAlign: 'right' }}>Orders</th>
              <th style={{ padding: '6px 10px', fontWeight: 600, textAlign: 'right' }}>GMV</th>
            </tr>
          </thead>
          <tbody>
            {ranking.map(row => (
              <tr
                key={row.cs}
                onClick={() => setSelectedCs(row.cs)}
                style={{
                  borderTop: '1px solid var(--color-border)', cursor: 'pointer',
                  background: selectedCs === row.cs ? 'var(--color-surface-alt)' : 'transparent',
                }}
              >
                <td style={{ padding: '8px 10px', fontWeight: selectedCs === row.cs ? 700 : 500, color: 'var(--color-text-primary)' }}>{row.cs}</td>
                <td style={{ padding: '8px 10px', textAlign: 'right', color: 'var(--color-text-secondary)' }}>{row.order_count}</td>
                <td style={{ padding: '8px 10px', textAlign: 'right', color: 'var(--color-text-primary)', fontWeight: 600 }}>{rupiah(row.gmv)}</td>
              </tr>
            ))}
          </tbody>
        </table></CardTable>
      )}

      {selectedCs && (
        <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>{selectedCs}</h3>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Bandingkan {monthLabel(monthCurrent)} dengan:</label>
            <select value={monthCompare} onChange={e => setMonthCompare(e.target.value)} style={{ ...selectStyle, width: 165 }}>
              {monthOptions.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
          </div>
          <CumulativeChart currentLabel={monthLabel(monthCurrent)} compareLabel={monthLabel(monthCompare)} currentData={cumulativeCurrent} compareData={cumulativeCompare} />
        </div>
      )}
    </div>
  )
}
