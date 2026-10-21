import { useState } from 'react'
import { Table2, BarChart3 } from 'lucide-react'

export interface ChurnByPurchasePoint { purchaseNumber: string, churnedCount: number }

const LABELS: Record<string, string> = { '1': '1st', '2': '2nd', '3': '3rd', '4': '4th', '5+': '5th+' }

const W = 640
const H = 200
const PAD_L = 46
const PAD_R = 12
const PAD_T = 22
const PAD_B = 30

export default function ChurnByPurchaseChart({ points, activePurchaseNumber, onBarClick }: {
  points: ChurnByPurchasePoint[]
  activePurchaseNumber: string | null
  onBarClick: (purchaseNumber: string) => void
}) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const [showTable, setShowTable] = useState(false)

  const n = points.length
  const maxCount = Math.max(...points.map(p => p.churnedCount), 1) * 1.15
  const plotW = W - PAD_L - PAD_R
  const plotH = H - PAD_T - PAD_B
  const slot = n > 0 ? plotW / n : 0
  const barWidth = slot * 0.55

  function xAt(i: number): number { return PAD_L + i * slot + slot / 2 }
  function yAt(v: number): number { return PAD_T + plotH * (1 - v / maxCount) }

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
          {showTable ? <BarChart3 size={12} /> : <Table2 size={12} />}
          {showTable ? 'Lihat grafik' : 'Lihat tabel'}
        </button>
      </div>

      {showTable ? (
        <div style={{ border: '1px solid var(--color-border)', borderRadius: 8 }}>
          <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                <th style={{ padding: '6px 10px' }}>Pembelian ke-</th>
                <th style={{ padding: '6px 10px', textAlign: 'right' }}>Churn</th>
              </tr>
            </thead>
            <tbody>
              {points.map(p => (
                <tr key={p.purchaseNumber} style={{ borderTop: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '6px 10px' }}>{LABELS[p.purchaseNumber] ?? p.purchaseNumber}</td>
                  <td style={{ padding: '6px 10px', textAlign: 'right', fontWeight: 600 }}>{p.churnedCount.toLocaleString('id-ID')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div style={{ position: 'relative' }}>
          <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: H, display: 'block', overflow: 'visible' }}>
            {[0, 0.5, 1].map(step => {
              const y = yAt(maxCount * step)
              return (
                <g key={step}>
                  <line x1={PAD_L} x2={W - PAD_R} y1={y} y2={y} stroke="var(--color-border)" strokeWidth={1} />
                  <text x={PAD_L - 8} y={y + 3} textAnchor="end" fontSize={9} fill="var(--color-text-muted)">
                    {Math.round(maxCount * step).toLocaleString('id-ID')}
                  </text>
                </g>
              )
            })}

            {points.map((p, i) => {
              const isActive = activePurchaseNumber === p.purchaseNumber
              const isHovered = hoverIndex === i
              const barTop = yAt(p.churnedCount)
              const barH = Math.max(plotH - (barTop - PAD_T), 0)
              return (
                <g key={p.purchaseNumber}>
                  <rect
                    x={xAt(i) - barWidth / 2}
                    y={barTop}
                    width={barWidth}
                    height={barH}
                    rx={4}
                    fill="var(--color-primary)"
                    fillOpacity={isActive ? 1 : isHovered ? 0.85 : 0.55}
                    style={{ cursor: 'pointer' }}
                    onPointerEnter={() => setHoverIndex(i)}
                    onPointerLeave={() => setHoverIndex(null)}
                    onClick={() => onBarClick(p.purchaseNumber)}
                  />
                  <text x={xAt(i)} y={PAD_T + plotH + 16} textAnchor="middle" fontSize={10} fill="var(--color-text-secondary)">
                    {LABELS[p.purchaseNumber] ?? p.purchaseNumber}
                  </text>
                </g>
              )
            })}
          </svg>

          {hoverIndex != null && (
            <div style={{
              position: 'absolute', top: 0, left: `${Math.min(Math.max((xAt(hoverIndex) / W) * 100, 10), 90)}%`,
              transform: 'translate(-50%, -100%)', background: 'var(--color-text-primary)', color: 'var(--color-surface)',
              borderRadius: 8, padding: '6px 10px', fontSize: 11, pointerEvents: 'none', whiteSpace: 'nowrap', boxShadow: 'var(--shadow)',
            }}>
              <div style={{ opacity: 0.7, marginBottom: 2 }}>{LABELS[points[hoverIndex].purchaseNumber] ?? points[hoverIndex].purchaseNumber}</div>
              <div style={{ fontWeight: 700 }}>{points[hoverIndex].churnedCount.toLocaleString('id-ID')} customer</div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
