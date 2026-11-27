import type { CSSProperties } from 'react'
import { cardStyle } from '../lib/styles'

export function Skeleton({ style }: { style?: CSSProperties }) {
  return <div className="skeleton" style={{ borderRadius: 6, height: 14, ...style }} />
}

export function SkeletonPreview({ rows = 5 }: { rows?: number }) {
  return (
    <div>
      <Skeleton style={{ width: 64, height: 32, borderRadius: 7, marginBottom: 10 }} />
      <Skeleton style={{ width: 180, height: 13, marginBottom: 16 }} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {Array.from({ length: rows }).map((_, i) => (
          <Skeleton key={i} style={{ height: 40, borderRadius: 8 }} />
        ))}
      </div>
    </div>
  )
}

export function SkeletonCards({ count = 4 }: { count?: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} style={{ ...cardStyle, padding: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Skeleton style={{ width: 160, height: 17 }} />
              <Skeleton style={{ width: 130, height: 19, borderRadius: 7 }} />
            </div>
            <Skeleton style={{ width: 120, height: 36, borderRadius: 9 }} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
            <Skeleton style={{ height: 44, borderRadius: 9 }} />
            <Skeleton style={{ height: 44, borderRadius: 9 }} />
            <Skeleton style={{ height: 44, borderRadius: 9 }} />
          </div>
        </div>
      ))}
    </div>
  )
}

export function SkeletonTableRows({ cols, rows = 8 }: { cols: number, rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, i) => (
        <tr key={i} style={{ borderTop: '1px solid var(--color-border)' }}>
          {Array.from({ length: cols }).map((_, j) => (
            <td key={j} style={{ padding: '10px' }}>
              <Skeleton style={{ width: `${45 + ((i * 7 + j * 13) % 45)}%` }} />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}
