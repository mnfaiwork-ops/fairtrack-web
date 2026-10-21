import { useState, type PointerEvent } from 'react'
import { Table2, LineChart } from 'lucide-react'
import type { DailyRevenuePoint } from '../lib/laporanQueries'

function rupiah(n: number): string {
  return 'Rp ' + Math.round(n).toLocaleString('id-ID')
}

function compact(n: number): string {
  if (n >= 1_000_000_000) return (n / 1_000_000_000).toFixed(1).replace('.', ',') + ' M'
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace('.', ',') + ' jt'
  if (n >= 1_000) return Math.round(n / 1_000) + ' rb'
  return String(Math.round(n))
}

function formatDate(day: string): string {
  const d = new Date(day)
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
}

const W = 640
const H = 180
const PAD_L = 46
const PAD_R = 12
const PAD_T = 22
const PAD_B = 22

export default function RevenueTrendChart({ points }: { points: DailyRevenuePoint[] }) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const [showTable, setShowTable] = useState(false)

  const n = points.length
  const maxGmv = Math.max(...points.map(p => p.gmv), 1) * 1.15
  const plotW = W - PAD_L - PAD_R
  const plotH = H - PAD_T - PAD_B
  const xStep = n > 1 ? plotW / (n - 1) : 0

  function xAt(i: number): number { return PAD_L + i * xStep }
  function yAt(v: number): number { return PAD_T + plotH * (1 - v / maxGmv) }

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i)},${yAt(p.gmv)}`).join(' ')
  const areaPath = `${linePath} L${xAt(n - 1)},${PAD_T + plotH} L${xAt(0)},${PAD_T + plotH} Z`

  const gridSteps = [0, 0.5, 1]

  function handlePointerMove(e: PointerEvent<SVGRectElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    const relX = ((e.clientX - rect.left) / rect.width) * W
    const idx = Math.round((relX - PAD_L) / xStep)
    setHoverIndex(Math.max(0, Math.min(n - 1, idx)))
  }

  const hovered = hoverIndex != null ? points[hoverIndex] : null
  const last = points[n - 1]

  // Clamp the tooltip's left offset so it never overflows the chart's right edge.
  const tooltipLeftPct = hoverIndex != null ? Math.min(Math.max((xAt(hoverIndex) / W) * 100, 14), 86) : 0

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 4 }}>
        <button
          onClick={() => setShowTable(s => !s)}
          style={{
            display: 'flex', alignItems: 'center', gap: 5, border: 'none', background: 'transparent',
            color: 'var(--color-text-muted)', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit', padding: 4,
          }}
        >
          {showTable ? <LineChart size={12} /> : <Table2 size={12} />}
          {showTable ? 'Lihat grafik' : 'Lihat tabel'}
        </button>
      </div>

      {showTable ? (
        <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--color-border)', borderRadius: 8 }}>
          <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)', position: 'sticky', top: 0, background: 'var(--color-surface)' }}>
                <th style={{ padding: '6px 10px' }}>Tanggal</th>
                <th style={{ padding: '6px 10px', textAlign: 'right' }}>Revenue</th>
              </tr>
            </thead>
            <tbody>
              {[...points].reverse().map(p => (
                <tr key={p.day} style={{ borderTop: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '6px 10px', color: 'var(--color-text-secondary)' }}>{formatDate(p.day)}</td>
                  <td style={{ padding: '6px 10px', textAlign: 'right', fontWeight: 600, color: 'var(--color-text-primary)' }}>{rupiah(p.gmv)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div style={{ position: 'relative' }}>
          <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: H, display: 'block', overflow: 'visible' }}>
            {gridSteps.map(step => {
              const y = yAt(maxGmv * step)
              return (
                <g key={step}>
                  <line x1={PAD_L} x2={W - PAD_R} y1={y} y2={y} stroke="var(--color-border)" strokeWidth={1} />
                  <text x={PAD_L - 8} y={y + 3} textAnchor="end" fontSize={9} fill="var(--color-text-muted)">{compact(maxGmv * step)}</text>
                </g>
              )
            })}

            <path d={areaPath} fill="var(--color-primary)" fillOpacity={0.1} stroke="none" />
            <path d={linePath} fill="none" stroke="var(--color-primary)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />

            {/* Endpoint marker + direct label — the one value this single-series chart labels. */}
            <circle cx={xAt(n - 1)} cy={yAt(last.gmv)} r={4} fill="var(--color-primary)" stroke="var(--color-surface)" strokeWidth={2} />
            <text x={xAt(n - 1)} y={yAt(last.gmv) - 10} textAnchor="end" fontSize={10} fontWeight={700} fill="var(--color-text-primary)">
              {compact(last.gmv)}
            </text>

            {hoverIndex != null && hovered && (
              <g>
                <line x1={xAt(hoverIndex)} x2={xAt(hoverIndex)} y1={PAD_T} y2={PAD_T + plotH} stroke="var(--color-text-muted)" strokeWidth={1} />
                <circle cx={xAt(hoverIndex)} cy={yAt(hovered.gmv)} r={4} fill="var(--color-primary)" stroke="var(--color-surface)" strokeWidth={2} />
              </g>
            )}

            <rect
              x={PAD_L} y={0} width={plotW} height={H}
              fill="transparent"
              onPointerMove={handlePointerMove}
              onPointerLeave={() => setHoverIndex(null)}
            />
          </svg>

          {hoverIndex != null && hovered && (
            <div style={{
              position: 'absolute', top: 0, left: `${tooltipLeftPct}%`, transform: 'translate(-50%, -100%)',
              background: 'var(--color-text-primary)', color: 'var(--color-surface)', borderRadius: 8,
              padding: '6px 10px', fontSize: 11, pointerEvents: 'none', whiteSpace: 'nowrap', boxShadow: 'var(--shadow)',
            }}>
              <div style={{ opacity: 0.7, marginBottom: 2 }}>{formatDate(hovered.day)}</div>
              <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 8, height: 2, background: 'var(--color-primary)', display: 'inline-block' }} />
                {rupiah(hovered.gmv)}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
