import type { BadgeMeta } from '../lib/achievementMessages'

/**
 * A round medal with a ribbon. `text` sits in the middle (a target number, a check, a "?"). `locked`
 * draws it grey, for badges not reached yet.
 */
export default function AchievementMedal({ meta, text, size = 48, locked = false, label }: {
  meta: BadgeMeta, text: string, size?: number, locked?: boolean, label?: string
}) {
  const fill = locked ? 'var(--color-surface-alt)' : meta.fill
  const ring = locked ? 'var(--color-border-strong)' : meta.ring
  const ink = locked ? 'var(--color-text-muted)' : meta.ink
  const fontSize = text.length >= 3 ? 11 : 14
  return (
    <svg width={size} height={size * 1.25} viewBox="0 0 48 60" role="img" aria-label={label ?? `Badge ${meta.badge}${locked ? ', belum didapat' : ''}`}>
      <path d="M14 2h8l4 16h-8z" fill={locked ? 'var(--color-border)' : ring} opacity={locked ? 1 : 0.75} />
      <path d="M34 2h-8l-4 16h8z" fill={locked ? 'var(--color-border)' : ring} />
      <circle cx="24" cy="36" r="20" fill={fill} stroke={ring} strokeWidth="3" />
      <circle cx="24" cy="36" r="14.5" fill="none" stroke={ring} strokeWidth="1" strokeDasharray="2 2" opacity="0.7" />
      <text x="24" y={36 + fontSize * 0.36} textAnchor="middle" fontSize={fontSize} fontWeight="800" fill={ink} fontFamily="inherit">{text}</text>
    </svg>
  )
}
