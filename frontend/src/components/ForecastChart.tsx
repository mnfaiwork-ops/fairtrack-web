import type { ForecastPoint } from '../lib/forecastQueries'

const W = 640
const H = 260
const PAD_L = 52
const PAD_R = 14
const PAD_T = 26
const PAD_B = 26

// Compact rupiah-ish label for the axis gutter, matching KpiComparisonChart.tsx.
function compact(n: number): string {
  if (Math.abs(n) >= 1_000_000_000) return (n / 1_000_000_000).toFixed(1).replace('.', ',') + ' M'
  if (Math.abs(n) >= 1_000_000) return (n / 1_000_000).toFixed(1).replace('.', ',') + ' jt'
  if (Math.abs(n) >= 1_000) return Math.round(n / 1_000) + ' rb'
  return String(Math.round(n))
}

/**
 * Cumulative GMV chart for Forecast: a solid actual line, a dashed projection continuing from the
 * last actual point, a translucent ±10% band over the projected stretch, and an optional flat
 * target line. Inline SVG, no interaction — the hover/pick behaviour Sinetrack had via matplotlib
 * is a Non-goal (spec 2026-10-10-forecast F4/Non-goals).
 */
export default function ForecastChart({
  actualSeries, futureSeries, upperSeries, lowerSeries, targetLine, targetGmv,
}: {
  actualSeries: ForecastPoint[]
  futureSeries: ForecastPoint[]
  upperSeries: ForecastPoint[]
  lowerSeries: ForecastPoint[]
  targetLine: ForecastPoint[]
  targetGmv: number
}) {
  const all = [
    ...actualSeries, ...futureSeries, ...upperSeries, ...lowerSeries, ...targetLine,
  ]
  const maxVal = Math.max(...all.map(p => p.value), 1) * 1.08
  const daysInMonth = Math.max(
    actualSeries.length ? actualSeries[actualSeries.length - 1].dayOfMonth : 1,
    futureSeries.length ? futureSeries[futureSeries.length - 1].dayOfMonth : 1,
    targetLine.length ? targetLine[targetLine.length - 1].dayOfMonth : 1,
    1,
  )

  const plotW = W - PAD_L - PAD_R
  const plotH = H - PAD_T - PAD_B
  const xStep = daysInMonth > 1 ? plotW / (daysInMonth - 1) : 0

  const xAt = (day: number) => PAD_L + (day - 1) * xStep
  const yAt = (v: number) => PAD_T + plotH * (1 - v / maxVal)
  const pathFor = (pts: ForecastPoint[]) =>
    pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(p.dayOfMonth)},${yAt(p.value)}`).join(' ')

  // The projection line is drawn from the last actual point so it visually connects, without
  // fabricating a value the model didn't compute (the join point is the real last actual).
  const join = actualSeries.length ? [actualSeries[actualSeries.length - 1]] : []
  const projPath = pathFor([...join, ...futureSeries])

  const bandPath = (() => {
    if (!upperSeries.length || !lowerSeries.length) return ''
    const up = upperSeries.map(p => `${xAt(p.dayOfMonth)},${yAt(p.value)}`)
    const lo = [...lowerSeries].reverse().map(p => `${xAt(p.dayOfMonth)},${yAt(p.value)}`)
    return `M${up.join(' L')} L${lo.join(' L')} Z`
  })()

  const gridSteps = [0, 0.25, 0.5, 0.75, 1]
  const tickEvery = Math.max(1, Math.ceil(daysInMonth / 10))

  return (
    <div>
      <div style={{ display: 'flex', gap: 16, marginBottom: 8, fontSize: 11, flexWrap: 'wrap' }}>
        <Legend color="var(--color-primary)" label="Aktual" solid />
        <Legend color="var(--color-text-muted)" label="Proyeksi (regresi)" />
        <Legend color="var(--color-success, #1a7f37)" label="Rentang ±10%" band />
        {targetGmv > 0 && <Legend color="var(--color-warning)" label={`Target (${compact(targetGmv)})`} dotted />}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: H, display: 'block', overflow: 'visible' }}>
        {gridSteps.map(step => {
          const v = maxVal * step
          const y = yAt(v)
          return (
            <g key={step}>
              <line x1={PAD_L} x2={W - PAD_R} y1={y} y2={y} stroke="var(--color-border)" strokeWidth={1} />
              <text x={PAD_L - 8} y={y + 3} textAnchor="end" fontSize={9} fill="var(--color-text-muted)">{compact(v)}</text>
            </g>
          )
        })}
        {Array.from({ length: daysInMonth }, (_, i) => i + 1).filter(d => d === 1 || d % tickEvery === 0 || d === daysInMonth).map(d => (
          <text key={d} x={xAt(d)} y={H - PAD_B + 14} textAnchor="middle" fontSize={9} fill="var(--color-text-muted)">{d}</text>
        ))}
        {bandPath && <path d={bandPath} fill="var(--color-success, #1a7f37)" fillOpacity={0.12} stroke="none" />}
        {targetGmv > 0 && (
          <path d={pathFor(targetLine)} fill="none" stroke="var(--color-warning)" strokeWidth={1.5} strokeDasharray="2,3" />
        )}
        <path d={projPath} fill="none" stroke="var(--color-text-muted)" strokeWidth={2} strokeDasharray="5,4" strokeLinecap="round" strokeLinejoin="round" />
        <path d={pathFor(actualSeries)} fill="none" stroke="var(--color-primary)" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
        {actualSeries.map((p, i) => (
          <circle key={`a-${i}`} cx={xAt(p.dayOfMonth)} cy={yAt(p.value)} r={2.6} fill="var(--color-primary)" />
        ))}
      </svg>
    </div>
  )
}

function Legend({ color, label, solid, dotted, band }: {
  color: string, label: string, solid?: boolean, dotted?: boolean, band?: boolean
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
      {band
        ? <span style={{ width: 14, height: 10, background: color, opacity: 0.25, display: 'inline-block' }} />
        : <span style={{
            width: 14, height: 0, display: 'inline-block',
            borderTop: `${solid ? '2px solid' : dotted ? '2px dotted' : '2px dashed'} ${color}`,
          }} />}
      <span style={{ color: 'var(--color-text-secondary)' }}>{label}</span>
    </div>
  )
}
