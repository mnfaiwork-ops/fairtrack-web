import { useState, type MouseEvent } from 'react'
import { MAP_WIDTH, MAP_HEIGHT, PROVINCE_SHAPES } from '../lib/geoProvinces'
import { classOf, metricValue, METRIC_LABEL, quantileBreaks, type GeoMetric, type GeoRow } from '../lib/geoQueries'

/**
 * Choropleth of Indonesia's 34 provinces, drawn as plain SVG.
 *
 * No mapping library and no tiles: the app ships offline, and the outlines are a 32KB generated
 * module (see scripts/build-province-map.mjs). Everything here is the encoding layer — the
 * geometry is already projected.
 */

const CLASS_FILLS = [
  'var(--color-geo-1)',
  'var(--color-geo-2)',
  'var(--color-geo-3)',
  'var(--color-geo-4)',
  'var(--color-geo-5)',
]

/**
 * Below this equal-area radius a province has no room to hold a rank number without it spilling
 * over its neighbours. It excludes exactly the five that are both tiny and tightly packed — DKI
 * Jakarta (2.8), Kepulauan Riau (4.6), DI Yogyakarta (6.0), Bali (7.9) and Banten (10.7) — while
 * the next smallest, Bangka Belitung at 12.0, still fits. Their ranks are one glance away in the
 * table below the map, and hovering still names them.
 */
const LABEL_MIN_RADIUS = 11.5

/** Ranks above this aren't labelled on the map at all; a map peppered with 34 numbers is a list. */
const LABEL_MAX_RANK = 15

function compactNumber(n: number): string {
  if (n >= 1_000_000_000) return (n / 1_000_000_000).toFixed(1).replace('.', ',') + ' M'
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace('.', ',') + ' jt'
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace('.', ',') + ' rb'
  return String(Math.round(n))
}

function formatMetric(value: number, metric: GeoMetric): string {
  return metric === 'gmv' ? 'Rp ' + compactNumber(value) : Math.round(value).toLocaleString('id-ID')
}

interface Props {
  rows: GeoRow[]
  metric: GeoMetric
  total: number
  selected: string | null
  onSelect: (province: string | null) => void
}

export default function IndonesiaChoropleth({ rows, metric, total, selected, onSelect }: Props) {
  const [hover, setHover] = useState<{ name: string, x: number, y: number } | null>(null)

  const byName = new Map(rows.map(r => [r.name, r]))
  const values = rows.map(r => metricValue(r, metric))
  const breaks = quantileBreaks(values)

  // Rank is over provinces that actually have orders in the current filter — a province with none
  // has no rank, rather than a joint-last one.
  const ranked = [...rows]
    .filter(r => metricValue(r, metric) > 0)
    .sort((a, b) => metricValue(b, metric) - metricValue(a, metric))
  const rankByName = new Map(ranked.map((r, i) => [r.name, i + 1]))

  function fillFor(name: string): string {
    const row = byName.get(name)
    const cls = row ? classOf(metricValue(row, metric), breaks) : -1
    return cls < 0 ? 'var(--color-geo-empty)' : CLASS_FILLS[Math.min(cls, CLASS_FILLS.length - 1)]
  }

  function handleMove(e: MouseEvent<SVGPathElement>, name: string) {
    const box = e.currentTarget.ownerSVGElement?.parentElement?.getBoundingClientRect()
    if (!box) return
    setHover({ name, x: e.clientX - box.left, y: e.clientY - box.top })
  }

  const hovered = hover ? byName.get(hover.name) : null
  const hoveredValue = hovered ? metricValue(hovered, metric) : 0

  // Legend bands, printed as the real value range of each class so the uneven quantile widths stay
  // legible rather than reading as an even scale.
  const legend = breaks.map((upper, i) => ({
    fill: CLASS_FILLS[Math.min(i, CLASS_FILLS.length - 1)],
    label: `${formatMetric(i === 0 ? 1 : breaks[i - 1] + 1, metric)} – ${formatMetric(upper, metric)}`,
  }))

  return (
    <div style={{ position: 'relative' }}>
      <svg
        viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
        style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
        role="img"
        aria-label={`Peta sebaran ${METRIC_LABEL[metric]} per provinsi`}
      >
        {PROVINCE_SHAPES.map(shape => {
          const isSelected = selected === shape.name
          return (
            <path
              key={shape.name}
              d={shape.d}
              fill={fillFor(shape.name)}
              // A 1px surface-coloured stroke is the gap between adjacent fills; the selected
              // province gets a heavier ink outline instead of a different fill, so selection
              // never disturbs the magnitude encoding.
              stroke={isSelected ? 'var(--color-text-primary)' : 'var(--color-surface)'}
              strokeWidth={isSelected ? 1.8 : 0.8}
              strokeLinejoin="round"
              style={{ cursor: 'pointer', transition: 'stroke-width 120ms' }}
              onMouseMove={e => handleMove(e, shape.name)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelect(isSelected ? null : shape.name)}
            />
          )
        })}

        {PROVINCE_SHAPES.map(shape => {
          const rank = rankByName.get(shape.name)
          if (!rank || rank > LABEL_MAX_RANK || shape.labelR < LABEL_MIN_RADIUS) return null
          return (
            <text
              key={`label-${shape.name}`}
              x={shape.labelX}
              y={shape.labelY}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={11}
              fontWeight={700}
              fill="var(--color-text-primary)"
              // Halo in the surface colour: the number stays readable over the darkest class in
              // light mode and the lightest in dark mode, without needing a per-class ink colour.
              stroke="var(--color-surface)"
              strokeWidth={2.6}
              paintOrder="stroke"
              style={{ pointerEvents: 'none' }}
            >{rank}</text>
          )
        })}
      </svg>

      {hover && (
        <div style={{
          position: 'absolute', left: hover.x + 14, top: hover.y + 14, zIndex: 5,
          pointerEvents: 'none', background: 'var(--color-surface)',
          border: '1px solid var(--color-border)', borderRadius: 10,
          boxShadow: 'var(--shadow)', padding: '9px 12px', minWidth: 168,
        }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{hover.name}</div>
          {hovered ? (
            <>
              <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 2 }}>
                Peringkat {rankByName.get(hover.name)} · {total > 0 ? ((hoveredValue / total) * 100).toFixed(1).replace('.', ',') : '0'}% kontribusi
              </div>
              <div style={{ marginTop: 7, display: 'grid', gridTemplateColumns: 'auto auto', gap: '3px 14px', fontSize: 12 }}>
                <span style={{ color: 'var(--color-text-secondary)' }}>Order</span>
                <span style={{ textAlign: 'right', color: 'var(--color-text-primary)', fontWeight: 600 }}>{hovered.orders.toLocaleString('id-ID')}</span>
                <span style={{ color: 'var(--color-text-secondary)' }}>GMV</span>
                <span style={{ textAlign: 'right', color: 'var(--color-text-primary)', fontWeight: 600 }}>Rp {compactNumber(hovered.gmv)}</span>
                <span style={{ color: 'var(--color-text-secondary)' }}>Kuantiti</span>
                <span style={{ textAlign: 'right', color: 'var(--color-text-primary)', fontWeight: 600 }}>{hovered.qty.toLocaleString('id-ID')}</span>
              </div>
            </>
          ) : (
            <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 2 }}>Belum ada order di periode ini</div>
          )}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', marginTop: 10 }}>
        <span style={{ fontSize: 11, color: 'var(--color-text-secondary)', fontWeight: 600 }}>{METRIC_LABEL[metric]}</span>
        {legend.map(band => (
          <span key={band.label} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 13, height: 13, borderRadius: 3, background: band.fill, border: '1px solid var(--color-border)' }} />
            <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{band.label}</span>
          </span>
        ))}
        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <span style={{ width: 13, height: 13, borderRadius: 3, background: 'var(--color-geo-empty)', border: '1px solid var(--color-border)' }} />
          <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>Tidak ada order</span>
        </span>
      </div>
      <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 6 }}>
        Warna dikelompokkan per kuantil (5 kelas berisi jumlah provinsi yang sama), bukan skala rata —
        sebaran Indonesia terlalu timpang untuk skala rata. Angka pada peta = peringkat. Klik provinsi untuk melihat kotanya.
      </div>
    </div>
  )
}
