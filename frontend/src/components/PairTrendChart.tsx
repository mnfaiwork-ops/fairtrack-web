import type { PairTrendPoint } from '../lib/kombinasiQueries'

// Daily order-count trend for one pair, inline SVG (spec C8). No hover picker.
const W = 640
const H = 200
const PAD_L = 40
const PAD_R = 14
const PAD_T = 16
const PAD_B = 28

export default function PairTrendChart({ points }: { points: PairTrendPoint[] }) {
  if (points.length === 0) {
    return <div style={{ padding: 24, color: 'var(--color-text-secondary)', fontSize: 13 }}>Belum ada tren untuk pasangan ini.</div>
  }

  const maxVal = Math.max(...points.map(p => p.orderCount), 1) * 1.1
  const plotW = W - PAD_L - PAD_R
  const plotH = H - PAD_T - PAD_B
  const n = points.length
  const xStep = n > 1 ? plotW / (n - 1) : 0

  const xAt = (i: number) => PAD_L + i * xStep
  const yAt = (v: number) => PAD_T + plotH * (1 - v / maxVal)

  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i)},${yAt(p.orderCount)}`).join(' ')
  const gridSteps = [0, 0.5, 1]
  const tickEvery = Math.max(1, Math.ceil(n / 8))

  return (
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
      {points.map((p, i) => (i % tickEvery === 0 || i === n - 1) && (
        <text key={p.date} x={xAt(i)} y={H - PAD_B + 14} textAnchor="middle" fontSize={9} fill="var(--color-text-muted)">{p.date.slice(5)}</text>
      ))}
      <path d={path} fill="none" stroke="var(--color-primary)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      {points.map((p, i) => (
        <circle key={p.date} cx={xAt(i)} cy={yAt(p.orderCount)} r={2.4} fill="var(--color-primary)" />
      ))}
    </svg>
  )
}
