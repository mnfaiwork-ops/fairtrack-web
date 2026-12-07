import { HEALTHY_REPEAT_THRESHOLD, type ProductRepeatHealthRow } from '../lib/analisisProdukQueries'

const ROW_H = 30
const PAD_L = 170
const PAD_R = 96
const PAD_T = 26
const PAD_B = 26

export default function ProductRepeatHealthChart({
  rows,
  max = 15,
  labelOf = (sku: string) => sku,
}: {
  rows: ProductRepeatHealthRow[]
  max?: number
  /** Nama tampilan per kode SKU (nama produk kalau ada). */
  labelOf?: (sku: string) => string
}) {
  const top = rows.slice(0, max)
  if (top.length === 0) {
    return (
      <div style={{ padding: 28, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>
        Belum ada produk yang memenuhi jumlah pembeli minimum.
      </div>
    )
  }

  const width = 820
  const plotW = width - PAD_L - PAD_R
  const height = PAD_T + top.length * ROW_H + PAD_B
  const maxRate = Math.max(50, Math.ceil(Math.max(...top.map(r => r.repeat_rate), HEALTHY_REPEAT_THRESHOLD) / 10) * 10)
  const scaleX = (pct: number) => PAD_L + (Math.min(pct, maxRate) / maxRate) * plotW
  const thresholdX = scaleX(HEALTHY_REPEAT_THRESHOLD)
  const ticks = [0, 25, 50, 75, 100].filter(t => t <= maxRate)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 11, color: 'var(--color-text-secondary)', alignItems: 'center' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 12, height: 10, borderRadius: 2, background: '#10B981', display: 'inline-block' }} />
          Healthy (≥ {HEALTHY_REPEAT_THRESHOLD}% repeat)
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 12, height: 10, borderRadius: 2, background: '#F59E0B', display: 'inline-block' }} />
          Perlu Perhatian (&lt; {HEALTHY_REPEAT_THRESHOLD}%)
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 12, height: 10, borderRadius: 2, background: 'rgba(15, 23, 42, 0.28)', display: 'inline-block' }} />
          Bagian gelap = repeat SKU yang sama
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 14, height: 0, borderTop: '2px dashed #059669', display: 'inline-block' }} />
          Batas Healthy {HEALTHY_REPEAT_THRESHOLD}%
        </span>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', minWidth: 560, height, display: 'block' }}>
          {/* Grid & x-axis ticks */}
          {ticks.map(t => {
            const x = scaleX(t)
            const isThreshold = t === HEALTHY_REPEAT_THRESHOLD
            return (
              <g key={t}>
                <line
                  x1={x}
                  y1={PAD_T - 4}
                  x2={x}
                  y2={height - PAD_B}
                  stroke={isThreshold ? '#059669' : 'var(--color-border)'}
                  strokeWidth={isThreshold ? 1.5 : 1}
                  strokeDasharray={isThreshold ? '4 3' : undefined}
                />
                <text
                  x={x}
                  y={height - 8}
                  textAnchor="middle"
                  fontSize={10}
                  fontWeight={isThreshold ? 700 : 500}
                  fill={isThreshold ? '#059669' : 'var(--color-text-muted)'}
                >
                  {t}%
                </text>
              </g>
            )
          })}

          {/* Threshold header label */}
          <text
            x={thresholdX}
            y={14}
            textAnchor="middle"
            fontSize={10}
            fontWeight={700}
            fill="#059669"
          >
            Target Healthy ({HEALTHY_REPEAT_THRESHOLD}%)
          </text>

          {/* Product bars */}
          {top.map((r, i) => {
            const y = PAD_T + i * ROW_H
            const totalW = Math.max((Math.min(r.repeat_rate, maxRate) / maxRate) * plotW, r.repeat_rate > 0 ? 2 : 0)
            const sameW = Math.max((Math.min(r.same_sku_rate, maxRate) / maxRate) * plotW, r.same_sku_rate > 0 ? 2 : 0)
            const barColor = r.is_healthy ? '#10B981' : '#F59E0B'
            const sameColor = r.is_healthy ? '#047857' : '#B45309'
            const full = labelOf(r.sku)
            const label = full.length > 24 ? `${full.slice(0, 23)}…` : full
            const tooltip = `${full === r.sku ? r.sku : `${full} (${r.sku})`}: ${r.repeat_rate}% repeat (${r.repeat_buyers}/${r.unique_buyers} pembeli) | Beli SKU sama: ${r.same_sku_rate}%${r.avg_days_to_repeat != null ? ` | Jeda: ${r.avg_days_to_repeat} hari` : ''}${r.top_next_sku ? ` | Next terbanyak: ${labelOf(r.top_next_sku)}` : ''}`

            return (
              <g key={r.sku}>
                <title>{tooltip}</title>
                <text
                  x={PAD_L - 10}
                  y={y + ROW_H / 2 + 4}
                  textAnchor="end"
                  fontSize={11}
                  fontFamily="var(--font-mono, monospace)"
                  fill="var(--color-text-primary)"
                >
                  {label}
                </text>
                {/* Track background */}
                <rect
                  x={PAD_L}
                  y={y + 6}
                  width={plotW}
                  height={ROW_H - 12}
                  rx={4}
                  fill="var(--color-bg-subtle, rgba(148,163,184,0.12))"
                />
                {/* Total repeat rate bar */}
                {totalW > 0 && (
                  <rect
                    x={PAD_L}
                    y={y + 6}
                    width={totalW}
                    height={ROW_H - 12}
                    rx={4}
                    fill={barColor}
                    opacity={0.88}
                  />
                )}
                {/* Same-SKU repurchase overlay */}
                {sameW > 0 && (
                  <rect
                    x={PAD_L}
                    y={y + 6}
                    width={Math.min(sameW, totalW)}
                    height={ROW_H - 12}
                    rx={4}
                    fill={sameColor}
                    opacity={0.85}
                  />
                )}
                <text
                  x={PAD_L + totalW + 8}
                  y={y + ROW_H / 2 + 4}
                  fontSize={11}
                  fontWeight={700}
                  fill={r.is_healthy ? '#059669' : 'var(--color-text-secondary)'}
                >
                  {r.repeat_rate}% ({r.repeat_buyers}/{r.unique_buyers})
                </text>
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}
