import { CheckCircle2, Clock, XCircle, Minus } from 'lucide-react'
import type { CellStatus } from '../lib/kirimdevTemplateForm'

// Status colours reuse the stock-cover tokens: their text shades already pass 4.5:1 on their own
// tint in light and dark mode (index.css).
export const STATUS_META: Record<CellStatus, { label: string, fg: string, bg: string, Icon: typeof CheckCircle2 }> = {
  approved: { label: 'Approved', fg: 'var(--color-stock-ok)', bg: 'var(--color-stock-ok-subtle)', Icon: CheckCircle2 },
  pending: { label: 'Menunggu review', fg: 'var(--color-stock-low)', bg: 'var(--color-stock-low-subtle)', Icon: Clock },
  rejected: { label: 'Ditolak / nonaktif', fg: 'var(--color-stock-critical)', bg: 'var(--color-stock-critical-subtle)', Icon: XCircle },
  missing: { label: 'Belum ada', fg: 'var(--color-stock-none)', bg: 'transparent', Icon: Minus },
}

/** Square icon badge for one matrix cell. `title` carries the full template name and raw status. */
export function StatusCell({ status, title }: { status: CellStatus, title: string }) {
  const m = STATUS_META[status]
  if (status === 'missing') {
    return <span title={title} aria-label={title} style={{ color: 'var(--color-text-secondary)', fontSize: 14 }}>—</span>
  }
  return (
    <span title={title} aria-label={title} style={{
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, borderRadius: 8,
      background: m.bg, color: m.fg,
    }}>
      <m.Icon size={16} strokeWidth={2.25} aria-hidden />
    </span>
  )
}

export function StatusPill({ status, text }: { status: CellStatus, text?: string }) {
  const m = STATUS_META[status]
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700,
      background: status === 'missing' ? 'var(--color-stock-none-subtle)' : m.bg, color: m.fg, whiteSpace: 'nowrap',
    }}>
      <m.Icon size={12} strokeWidth={2.5} aria-hidden />{text ?? m.label}
    </span>
  )
}

export function CategoryPill({ category }: { category: string | null }) {
  if (!category) return <span style={{ color: 'var(--color-text-secondary)' }}>—</span>
  const marketing = category === 'MARKETING'
  return (
    <span style={{
      padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, letterSpacing: '0.02em',
      background: marketing ? 'var(--color-stock-over-subtle)' : 'var(--color-stock-none-subtle)',
      color: marketing ? 'var(--color-stock-over)' : 'var(--color-stock-none)',
    }}>{category}</span>
  )
}

export function LanguageBadge({ language }: { language: string }) {
  return (
    <span className="font-mono" style={{
      padding: '2px 7px', borderRadius: 6, fontSize: 11, fontWeight: 500,
      border: '1px solid var(--color-border-strong)', color: 'var(--color-text-secondary)',
    }}>{language}</span>
  )
}
