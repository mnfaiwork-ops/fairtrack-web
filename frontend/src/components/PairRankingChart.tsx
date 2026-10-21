import type { PairRow } from '../lib/kombinasiQueries'

// Horizontal bar chart of the top N pairs by support, drawn as inline SVG (spec C8 — no
// matplotlib, consistent with the rest of the migration). No hover picker.
const ROW_H = 26
const PAD_L = 190
const PAD_R = 70
const PAD_T = 8
const PAD_B = 8

export default function PairRankingChart({ pairs, max = 12 }: { pairs: PairRow[], max?: number }) {
  const top = pairs.slice(0, max)
  if (top.length === 0) {
    return <div style={{ padding: 24, color: 'var(--color-text-secondary)', fontSize: 13 }}>Belum ada pasangan yang memenuhi ambang.</div>
  }

  const width = 760
  const plotW = width - PAD_L - PAD_R
  const height = PAD_T + top.length * ROW_H + PAD_B
  const maxSupport = Math.max(...top.map(p => p.support), 1)

  return (
    <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height, display: 'block' }}>
      {top.map((p, i) => {
        const y = PAD_T + i * ROW_H
        const barW = (p.support / maxSupport) * plotW
        const label = `${p.a} + ${p.b}`
        return (
          <g key={`${p.a}-${p.b}`}>
            <text x={PAD_L - 8} y={y + ROW_H / 2 + 3} textAnchor="end" fontSize={11} fill="var(--color-text-secondary)">
              {label.length > 30 ? label.slice(0, 29) + '…' : label}
            </text>
            <rect x={PAD_L} y={y + 4} width={Math.max(barW, 1)} height={ROW_H - 10} rx={3} fill="var(--color-primary)" />
            <text x={PAD_L + barW + 6} y={y + ROW_H / 2 + 3} fontSize={10} fill="var(--color-text-muted)">
              {p.support}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
