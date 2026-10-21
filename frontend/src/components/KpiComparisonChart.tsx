export interface ComparisonPoint {
  dayOfMonth: number
  value: number
}

const W = 640
const H = 200
const PAD_L = 46
const PAD_R = 12
const PAD_T = 22
const PAD_B = 22

// Same compact-number formatting as RevenueTrendChart.tsx, copied rather than
// imported so this component stays self-contained — full-precision currency
// strings (e.g. "Rp 57.500.000") don't fit the 46px axis gutter.
function compact(n: number): string {
  if (n >= 1_000_000_000) return (n / 1_000_000_000).toFixed(1).replace('.', ',') + ' M'
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace('.', ',') + ' jt'
  if (n >= 1_000) return Math.round(n / 1_000) + ' rb'
  return String(Math.round(n))
}

// Overlay chart: two lines (solid = current, dashed = comparison) over a
// shared day-of-month x-axis. `value` is whatever the caller wants compared
// day-by-day — Task 4 uses this for both raw daily GMV and cumulative AOV,
// and the Return / Konversi Repeat trackers pass rates through `formatValue`.
//
// `referenceSeries` is an optional third line (dotted, faint): a target or an expectation the
// caller wants measured against without being mistaken for a month. The Konversi Repeat tracker
// uses it for the age-adjusted expectation curve, which is not a series over time but a flat bar
// that moves with the cohort's age — labelling it "Bulan Ini" or "Bulan Lalu" would be a lie.
export default function KpiComparisonChart({
  currentLabel, currentSeries, compareLabel, compareSeries, formatValue,
  referenceLabel, referenceSeries,
}: {
  currentLabel: string
  currentSeries: ComparisonPoint[]
  compareLabel: string
  compareSeries: ComparisonPoint[]
  /** Axis-label formatter. Defaults to the compact rupiah-ish form above. */
  formatValue?: (n: number) => string
  /** Optional third line: a reference/expectation, NOT a month. Both label and series required. */
  referenceLabel?: string
  referenceSeries?: ComparisonPoint[]
}) {
  const fmt = formatValue ?? compact
  const reference = referenceSeries ?? []
  const n = Math.max(currentSeries.length, compareSeries.length, reference.length, 1)
  const maxValue = Math.max(
    ...currentSeries.map(p => p.value), ...compareSeries.map(p => p.value),
    ...reference.map(p => p.value), 1,
  ) * 1.15
  const plotW = W - PAD_L - PAD_R
  const plotH = H - PAD_T - PAD_B
  const xStep = n > 1 ? plotW / (n - 1) : 0

  function xAt(dayOfMonth: number): number { return PAD_L + (dayOfMonth - 1) * xStep }
  function yAt(v: number): number { return PAD_T + plotH * (1 - v / maxValue) }

  function pathFor(points: ComparisonPoint[]): string {
    return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(p.dayOfMonth)},${yAt(p.value)}`).join(' ')
  }

  const currentPath = pathFor(currentSeries)
  const comparePath = pathFor(compareSeries)
  const referencePath = pathFor(reference)
  const gridSteps = [0, 0.5, 1]

  return (
    <div>
      <div style={{ display: 'flex', gap: 16, marginBottom: 8, fontSize: 11 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <span style={{ width: 14, height: 2, background: 'var(--color-primary)', display: 'inline-block' }} />
          <span style={{ color: 'var(--color-text-secondary)' }}>{currentLabel}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <span style={{ width: 14, height: 0, borderTop: '2px dashed var(--color-text-muted)', display: 'inline-block' }} />
          <span style={{ color: 'var(--color-text-secondary)' }}>{compareLabel}</span>
        </div>
        {referenceLabel && reference.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 14, height: 0, borderTop: '2px dotted var(--color-warning)', display: 'inline-block' }} />
            <span style={{ color: 'var(--color-text-secondary)' }}>{referenceLabel}</span>
          </div>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: H, display: 'block', overflow: 'visible' }}>
        {gridSteps.map(step => {
          const y = yAt(maxValue * step)
          return (
            <g key={step}>
              <line x1={PAD_L} x2={W - PAD_R} y1={y} y2={y} stroke="var(--color-border)" strokeWidth={1} />
              <text x={PAD_L - 8} y={y + 3} textAnchor="end" fontSize={9} fill="var(--color-text-muted)">{fmt(maxValue * step)}</text>
            </g>
          )
        })}
        <path d={comparePath} fill="none" stroke="var(--color-text-muted)" strokeWidth={2} strokeDasharray="5,4" strokeLinecap="round" strokeLinejoin="round" />
        <path d={referencePath} fill="none" stroke="var(--color-warning)" strokeWidth={2} strokeDasharray="2,3" strokeLinecap="round" strokeLinejoin="round" />
        <path d={currentPath} fill="none" stroke="var(--color-primary)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        {/* Point markers: without these, a single-point series (e.g. day 1 of the
            month) has a path with only a moveto — no stroked geometry renders at
            all in any browser engine, so the chart would look empty. */}
        {reference.map((p, i) => (
          <circle key={`reference-${i}`} cx={xAt(p.dayOfMonth)} cy={yAt(p.value)} r={2.5} fill="var(--color-warning)" />
        ))}
        {compareSeries.map((p, i) => (
          <circle key={`compare-${i}`} cx={xAt(p.dayOfMonth)} cy={yAt(p.value)} r={2.5} fill="var(--color-text-muted)" />
        ))}
        {currentSeries.map((p, i) => (
          <circle key={`current-${i}`} cx={xAt(p.dayOfMonth)} cy={yAt(p.value)} r={2.5} fill="var(--color-primary)" />
        ))}
      </svg>
    </div>
  )
}
