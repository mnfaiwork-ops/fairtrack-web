import { useEffect, useRef, useState } from 'react'

export interface MoMChartProps {
  title: string
  /** Cumulative value per day of the running month, index 0 = day 1. */
  current: number[]
  /** Same, for the previous month. Lengths may differ (28..31 days). */
  previous: number[]
  /** Day-of-month of "today" — the current line stops here. */
  today: number
  currentLabel: string
  previousLabel: string
  /** Axis ticks — keep it short, it competes with the plot for space. */
  formatAxis: (n: number) => string
  /** Tooltip values — can be the full, unabbreviated form. */
  formatValue: (n: number) => string
  /** Optional horizontal target line, e.g. a KPI threshold. Counts towards the Y scale. */
  referenceLine?: { value: number, label: string }
  height?: number
}

const PAD = { top: 12, right: 12, bottom: 22, left: 52 }

function niceMax(v: number): number {
  if (v <= 0) return 1
  const magnitude = Math.pow(10, Math.floor(Math.log10(v)))
  return Math.ceil(v / (magnitude / 2)) * (magnitude / 2)
}

function buildPath(values: number[], x: (i: number) => number, y: (v: number) => number): string {
  return values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
}

export default function MoMChart({
  title, current, previous, today, currentLabel, previousLabel, formatAxis, formatValue,
  referenceLine, height = 240,
}: MoMChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hoverDay, setHoverDay] = useState<number | null>(null)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    // contentRect excludes the card's padding, so this is already the plot's usable width.
    const ro = new ResizeObserver(entries => setWidth(entries[0].contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const dayCount = Math.max(current.length, previous.length, 1)
  // The current month's line only runs up to today; the rest of the month is not data yet.
  const currentVisible = current.slice(0, Math.min(today, current.length))
  // The reference line joins the scale: a KPI target above every plotted value must still be
  // visible, otherwise the one thing the chart exists to answer sits off the top edge.
  const max = niceMax(Math.max(...currentVisible, ...previous, referenceLine?.value ?? 0, 0))

  const plotW = Math.max(width - PAD.left - PAD.right, 1)
  const plotH = height - PAD.top - PAD.bottom
  const x = (i: number) => PAD.left + (dayCount > 1 ? (i / (dayCount - 1)) * plotW : plotW / 2)
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH

  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => f * max)
  const dayLabels = Array.from(new Set([1, 5, 10, 15, 20, 25, dayCount])).filter(d => d <= dayCount)

  const hoverIdx = hoverDay !== null ? hoverDay - 1 : null
  const hoverCurrent = hoverIdx !== null ? currentVisible[hoverIdx] : undefined
  const hoverPrevious = hoverIdx !== null ? previous[hoverIdx] : undefined

  function handleMove(e: React.MouseEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    const rel = e.clientX - rect.left - PAD.left
    const idx = Math.round((rel / plotW) * (dayCount - 1))
    setHoverDay(Math.min(Math.max(idx, 0), dayCount - 1) + 1)
  }

  return (
    <div ref={wrapRef} style={{
      background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12,
      padding: 16, boxShadow: 'var(--shadow-sm)', position: 'relative', flex: 1, minWidth: 0,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
        <h2 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>{title}</h2>
        <div style={{ display: 'flex', gap: 12, fontSize: 11, color: 'var(--color-text-secondary)' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 14, height: 2, background: 'var(--color-primary)', borderRadius: 2 }} />{currentLabel}
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 14, height: 0, borderTop: '2px dashed var(--color-text-muted)' }} />{previousLabel}
          </span>
        </div>
      </div>

      {width > 0 && (
        <svg
          width={width} height={height}
          onMouseMove={handleMove} onMouseLeave={() => setHoverDay(null)}
          style={{ display: 'block', overflow: 'visible' }}
        >
          {ticks.map(t => (
            <g key={t}>
              <line x1={PAD.left} x2={PAD.left + plotW} y1={y(t)} y2={y(t)} stroke="var(--color-border)" strokeWidth={1} />
              <text x={PAD.left - 8} y={y(t) + 3.5} textAnchor="end" fontSize={10} fill="var(--color-text-muted)">{formatAxis(t)}</text>
            </g>
          ))}

          {dayLabels.map(d => (
            <text key={d} x={x(d - 1)} y={PAD.top + plotH + 15} textAnchor="middle" fontSize={10} fill="var(--color-text-muted)">{d}</text>
          ))}

          {referenceLine && referenceLine.value <= max && (
            <g>
              <line
                x1={PAD.left} x2={PAD.left + plotW} y1={y(referenceLine.value)} y2={y(referenceLine.value)}
                stroke="var(--color-success)" strokeWidth={1.5} strokeDasharray="2 3"
              />
              <text
                x={PAD.left + plotW} y={y(referenceLine.value) - 5} textAnchor="end"
                fontSize={10} fontWeight={700} fill="var(--color-success)"
              >{referenceLine.label}</text>
            </g>
          )}

          <path d={buildPath(previous, x, y)} fill="none" stroke="var(--color-text-muted)" strokeWidth={1.75} strokeDasharray="5 4" strokeLinejoin="round" />
          <path d={buildPath(currentVisible, x, y)} fill="none" stroke="var(--color-primary)" strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />
          {currentVisible.length > 0 && (
            <circle cx={x(currentVisible.length - 1)} cy={y(currentVisible[currentVisible.length - 1])} r={3.5} fill="var(--color-primary)" />
          )}

          {hoverDay !== null && (
            <g>
              <line x1={x(hoverDay - 1)} x2={x(hoverDay - 1)} y1={PAD.top} y2={PAD.top + plotH} stroke="var(--color-text-muted)" strokeWidth={1} />
              {hoverPrevious !== undefined && <circle cx={x(hoverDay - 1)} cy={y(hoverPrevious)} r={3} fill="var(--color-text-muted)" />}
              {hoverCurrent !== undefined && <circle cx={x(hoverDay - 1)} cy={y(hoverCurrent)} r={3.5} fill="var(--color-primary)" />}
            </g>
          )}
        </svg>
      )}

      {hoverDay !== null && (
        <div style={{
          position: 'absolute', top: 44,
          // +16 shifts from the svg's coordinate space into the padded card's.
          left: Math.min(Math.max(x(hoverDay - 1) + 16 + 16, 16), Math.max(width - 130, 16)),
          background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 8,
          boxShadow: 'var(--shadow)', padding: '7px 10px', pointerEvents: 'none', fontSize: 11, minWidth: 130,
        }}>
          <div style={{ fontWeight: 700, color: 'var(--color-text-primary)', marginBottom: 4 }}>Tanggal {hoverDay}</div>
          <div style={{ color: 'var(--color-text-secondary)' }}>
            {currentLabel}: <strong style={{ color: 'var(--color-primary)' }}>{hoverCurrent !== undefined ? formatValue(hoverCurrent) : '—'}</strong>
          </div>
          <div style={{ color: 'var(--color-text-secondary)' }}>
            {previousLabel}: <strong style={{ color: 'var(--color-text-primary)' }}>{hoverPrevious !== undefined ? formatValue(hoverPrevious) : '—'}</strong>
          </div>
        </div>
      )}
    </div>
  )
}
