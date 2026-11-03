import type { StockHistoryPoint } from '../lib/stockQueries'

const W = 640
const H = 240
const PAD_L = 46
const PAD_R = 14
const PAD_T = 20
const PAD_B = 30

// One colour per warehouse line, in a fixed order so a warehouse keeps its colour across renders.
const LINE_COLORS = ['var(--color-primary)', '#1a7f37', '#b7791f', '#9b59b6', '#c0392b', '#2c7be5']

export default function StockHistoryChart({ points }: { points: StockHistoryPoint[] }) {
  if (points.length === 0) {
    return <div style={{ padding: 24, color: 'var(--color-text-secondary)', fontSize: 13 }}>Belum ada riwayat stok.</div>
  }

  const dates = Array.from(new Set(points.map(p => p.snapshotDate))).sort()
  const warehouses = Array.from(new Set(points.map(p => p.warehouse)))
  // warehouse -> date -> available
  const byWh = new Map<string, Map<string, number>>()
  for (const p of points) {
    const m = byWh.get(p.warehouse) ?? new Map<string, number>()
    m.set(p.snapshotDate, (m.get(p.snapshotDate) ?? 0) + p.available)
    byWh.set(p.warehouse, m)
  }

  // Scale on the plotted (per warehouse per date, summed over variations) values, not the raw rows.
  const maxVal = Math.max(...Array.from(byWh.values()).flatMap(m => Array.from(m.values())), 1) * 1.1
  const plotW = W - PAD_L - PAD_R
  const plotH = H - PAD_T - PAD_B
  const n = Math.max(dates.length, 1)
  const xStep = n > 1 ? plotW / (n - 1) : 0

  const xAt = (i: number) => PAD_L + i * xStep
  const yAt = (v: number) => PAD_T + plotH * (1 - v / maxVal)

  const pathFor = (m: Map<string, number>) =>
    dates.map((d, i) => `${i === 0 ? 'M' : 'L'}${xAt(i)},${yAt(m.get(d) ?? 0)}`).join(' ')

  const gridSteps = [0, 0.5, 1]
  const tickEvery = Math.max(1, Math.ceil(dates.length / 8))

  return (
    <div>
      <div style={{ display: 'flex', gap: 14, marginBottom: 8, fontSize: 11, flexWrap: 'wrap' }}>
        {warehouses.map((wh, i) => (
          <div key={wh} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 14, height: 2, background: LINE_COLORS[i % LINE_COLORS.length], display: 'inline-block' }} />
            <span style={{ color: 'var(--color-text-secondary)' }}>{wh}</span>
          </div>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: H, display: 'block', overflow: 'visible' }}>
        {gridSteps.map(step => {
          const y = yAt(maxVal * step)
          return (
            <g key={step}>
              <line x1={PAD_L} x2={W - PAD_R} y1={y} y2={y} stroke="var(--color-border)" strokeWidth={1} />
              <text x={PAD_L - 8} y={y + 3} textAnchor="end" fontSize={9} fill="var(--color-text-muted)">{Math.round(maxVal * step)}</text>
            </g>
          )
        })}
        {dates.map((d, i) => (i % tickEvery === 0 || i === dates.length - 1) && (
          <text key={d} x={xAt(i)} y={H - PAD_B + 14} textAnchor="middle" fontSize={9} fill="var(--color-text-muted)">{d.slice(5)}</text>
        ))}
        {warehouses.map((wh, i) => (
          <g key={wh}>
            <path d={pathFor(byWh.get(wh)!)} fill="none" stroke={LINE_COLORS[i % LINE_COLORS.length]} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
            {dates.map((d, j) => (
              <circle key={d} cx={xAt(j)} cy={yAt(byWh.get(wh)!.get(d) ?? 0)} r={2.4} fill={LINE_COLORS[i % LINE_COLORS.length]} />
            ))}
          </g>
        ))}
      </svg>
    </div>
  )
}
