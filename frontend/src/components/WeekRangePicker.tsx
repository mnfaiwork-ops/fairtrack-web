import { useState } from 'react'
import { DAY_NAMES, weekday, type WeekRange } from '../lib/reportWeekly'

/**
 * The month as a strip of dates, grouped into its weeks. The gap after any date is a button:
 * clicking it ends a week there, or joins the week to the next one.
 */
export default function WeekRangePicker({ month, weeks, dataThrough, onToggle }: {
  month: string
  weeks: WeekRange[]
  /** Dates after this have no data yet and read as muted. */
  dataThrough: number
  onToggle: (day: number) => void
}) {
  const [hovered, setHovered] = useState<number | null>(null)
  const lastDay = weeks[weeks.length - 1]?.end

  function gap(day: number, isBoundary: boolean) {
    const active = hovered === day
    return (
      <button
        key={`gap-${day}`}
        type="button"
        onClick={() => onToggle(day)}
        onMouseEnter={() => setHovered(day)}
        onMouseLeave={() => setHovered(null)}
        aria-label={isBoundary ? `Gabungkan minggu setelah tanggal ${day}` : `Pisahkan minggu setelah tanggal ${day}`}
        title={isBoundary ? 'Klik untuk menggabungkan' : 'Klik untuk memisahkan'}
        style={{
          flex: '0 0 10px', alignSelf: 'stretch', padding: 0, border: 'none', background: 'transparent',
          cursor: 'pointer', display: 'flex', justifyContent: 'center',
        }}
      >
        <span style={{
          width: 2, height: '100%', borderRadius: 1,
          background: isBoundary
            ? (active ? 'var(--color-danger)' : 'var(--color-primary)')
            : (active ? 'var(--color-primary)' : 'transparent'),
        }} />
      </button>
    )
  }

  return (
    <div style={{ display: 'flex', overflowX: 'auto', paddingBottom: 2 }}>
      {weeks.flatMap((w, i) => {
        const days = Array.from({ length: w.end - w.start + 1 }, (_, n) => w.start + n)
        const group = (
          <div key={`week-${w.start}`} style={{ flex: `${days.length} 1 0`, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{
              display: 'flex', borderRadius: 9, border: '1px solid var(--color-border)',
              background: i % 2 === 0 ? 'var(--color-primary-subtle)' : 'var(--color-surface-alt)',
            }}>
              {days.flatMap(d => {
                const dow = weekday(month, d)
                const muted = d > dataThrough || dow === 0
                const cell = (
                  <div key={d} style={{
                    flex: '1 1 0', minWidth: 22, padding: '7px 0', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2,
                    color: muted ? 'var(--color-text-secondary)' : 'var(--color-text-primary)',
                  }}>
                    <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{DAY_NAMES[dow].slice(0, 3)}</span>
                    <span style={{ fontSize: 13, fontWeight: muted ? 400 : 600, fontVariantNumeric: 'tabular-nums' }}>{d}</span>
                  </div>
                )
                return d === w.end ? [cell] : [cell, gap(d, false)]
              })}
            </div>
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
              Minggu {i + 1}, tanggal {w.start === w.end ? w.start : `${w.start}-${w.end}`}
            </div>
          </div>
        )
        return w.end === lastDay ? [group] : [group, gap(w.end, true)]
      })}
    </div>
  )
}
