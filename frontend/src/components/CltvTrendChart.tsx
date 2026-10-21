import { useState } from 'react'
import { Table2, LineChart } from 'lucide-react'
import type { CohortTrendRow } from '../lib/cltvMath'

const W = 640, H = 200, PAD_L = 52, PAD_R = 12, PAD_T = 16, PAD_B = 26

const SERIES: { key: 'cltv_3m' | 'cltv_6m' | 'cltv_12m', label: string, color: string }[] = [
  { key: 'cltv_3m', label: '3 bulan', color: 'var(--color-text-muted)' },
  { key: 'cltv_6m', label: '6 bulan', color: 'var(--color-info, #3b82f6)' },
  { key: 'cltv_12m', label: '12 bulan', color: 'var(--color-primary)' },
]

function compact(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace('.', ',') + ' jt'
  if (n >= 1_000) return Math.round(n / 1_000) + ' rb'
  return String(Math.round(n))
}

function rupiah(n: number | null): string {
  return n == null ? 'belum matang' : 'Rp ' + Math.round(n).toLocaleString('id-ID')
}

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('id-ID', { month: 'short', year: '2-digit' })
}

// A month with a NULL window is not drawn: the line breaks there instead of dropping to 0 (spec A6).
export default function CltvTrendChart({ rows }: { rows: CohortTrendRow[] }) {
  const [showTable, setShowTable] = useState(false)
  const n = rows.length
  const max = Math.max(1, ...rows.flatMap(r => SERIES.map(s => r[s.key] ?? 0))) * 1.1
  const plotW = W - PAD_L - PAD_R, plotH = H - PAD_T - PAD_B
  const x = (i: number) => PAD_L + (n > 1 ? (i * plotW) / (n - 1) : plotW / 2)
  const y = (v: number) => PAD_T + plotH * (1 - v / max)

  function path(key: typeof SERIES[number]['key']): string {
    let d = '', pen = false
    rows.forEach((r, i) => {
      const v = r[key]
      if (v == null) { pen = false; return }
      d += `${pen ? 'L' : 'M'}${x(i)},${y(v)} `
      pen = true
    })
    return d
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
        <div style={{ display: 'flex', gap: 12, fontSize: 11, color: 'var(--color-text-secondary)' }}>
          {SERIES.map(s => (
            <span key={s.key} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span style={{ width: 10, height: 2, background: s.color, display: 'inline-block' }} /> CLTV {s.label}
            </span>
          ))}
        </div>
        <button onClick={() => setShowTable(s => !s)} style={{ display: 'flex', alignItems: 'center', gap: 5, border: 'none', background: 'transparent', color: 'var(--color-text-muted)', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit', padding: 4 }}>
          {showTable ? <LineChart size={12} /> : <Table2 size={12} />}
          {showTable ? 'Lihat grafik' : 'Lihat tabel'}
        </button>
      </div>
      {showTable ? (
        <div style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid var(--color-border)', borderRadius: 8 }}>
          <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)', position: 'sticky', top: 0, background: 'var(--color-surface)' }}>
                <th style={{ padding: '6px 10px' }}>Bulan order pertama</th>
                <th style={{ padding: '6px 10px', textAlign: 'right' }}>Customer</th>
                {SERIES.map(s => <th key={s.key} style={{ padding: '6px 10px', textAlign: 'right' }}>CLTV {s.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {[...rows].reverse().map(r => (
                <tr key={r.month} style={{ borderTop: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '6px 10px' }}>{monthLabel(r.month)}</td>
                  <td style={{ padding: '6px 10px', textAlign: 'right' }}>{r.customers.toLocaleString('id-ID')}</td>
                  {SERIES.map(s => (
                    <td key={s.key} style={{ padding: '6px 10px', textAlign: 'right', color: r[s.key] == null ? 'var(--color-text-muted)' : 'var(--color-text-primary)' }}>{rupiah(r[s.key])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: H, display: 'block' }}>
          {[0, 0.5, 1].map(step => (
            <g key={step}>
              <line x1={PAD_L} x2={W - PAD_R} y1={y(max * step)} y2={y(max * step)} stroke="var(--color-border)" />
              <text x={PAD_L - 8} y={y(max * step) + 3} textAnchor="end" fontSize={9} fill="var(--color-text-muted)">{compact(max * step)}</text>
            </g>
          ))}
          {rows.map((r, i) => (i % Math.max(1, Math.ceil(n / 8)) === 0) && (
            <text key={r.month} x={x(i)} y={H - 8} textAnchor="middle" fontSize={9} fill="var(--color-text-muted)">{monthLabel(r.month)}</text>
          ))}
          {SERIES.map(s => <path key={s.key} d={path(s.key)} fill="none" stroke={s.color} strokeWidth={s.key === 'cltv_12m' ? 2.5 : 1.5} strokeLinejoin="round" />)}
          {SERIES.map(s => (
            <g key={`circles-${s.key}`}>
              {rows.map((r, i) => {
                const v = r[s.key]
                return v != null && <circle key={`${s.key}-${i}`} cx={x(i)} cy={y(v)} r={3} fill={s.color} />
              })}
            </g>
          ))}
        </svg>
      )}
    </div>
  )
}
