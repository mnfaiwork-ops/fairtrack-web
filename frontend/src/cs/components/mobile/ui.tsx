import type { CSSProperties, ReactNode } from 'react'

// Bahan dasar tata letak HP (di bawah 768 px). Dipakai halaman lewat cabang `narrow`, jadi tampilan
// lebar tidak berubah. Warna hanya lewat token CSS supaya mode gelap ikut.

export const mCard: CSSProperties = {
  background: 'var(--color-surface)',
  border: '1px solid var(--color-border)',
  borderRadius: 16,
}

export const mHeroCard: CSSProperties = { ...mCard, borderRadius: 20, padding: 18 }

export const mRowLine = '1px solid var(--color-border)'

export const mBtn: CSSProperties = {
  minHeight: 44, padding: '0 14px', borderRadius: 12, border: '1px solid var(--color-border)',
  background: 'var(--color-surface)', color: 'var(--color-text-primary)', fontFamily: 'inherit',
  fontSize: 14, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center',
  justifyContent: 'center', gap: 6,
}

export const mBtnPrimary: CSSProperties = {
  ...mBtn, border: 'none', background: 'var(--color-primary)', color: '#FFFFFF',
}

export function MPage({ children }: { children: ReactNode }) {
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>{children}</div>
}

export function MTitle({ title, sub }: { title: string, sub?: ReactNode }) {
  return (
    <div style={{ padding: '0 4px' }}>
      <h1 style={{ margin: 0, fontSize: 26, fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--color-text-primary)' }}>{title}</h1>
      {sub && <p style={{ margin: '4px 0 0', fontSize: 14, color: 'var(--color-text-secondary)' }}>{sub}</p>}
    </div>
  )
}

export function MSection({ title, sub, action, children, gap = 10 }: {
  title: ReactNode, sub?: ReactNode, action?: ReactNode, children: ReactNode, gap?: number,
}) {
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 10, padding: '0 4px' }}>
        <div style={{ minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: 'var(--color-text-primary)' }}>{title}</h2>
          {sub && <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--color-text-secondary)' }}>{sub}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

/** Kartu putih berisi baris-baris yang dipisah garis. */
export function MList({ children }: { children: ReactNode }) {
  return <div style={{ ...mCard, overflow: 'hidden' }}>{children}</div>
}

export function MRow({ first, children, style }: { first?: boolean, children: ReactNode, style?: CSSProperties }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 52, padding: '10px 16px', borderTop: first ? 'none' : mRowLine, ...style }}>
      {children}
    </div>
  )
}

/** Pilihan satu dari beberapa, lebar penuh (2–4 opsi). */
export function MSegmented<T extends string>({ options, value, onChange, label }: {
  options: { value: T, label: string }[], value: T, onChange: (v: T) => void, label: string,
}) {
  return (
    <div role="group" aria-label={label} style={{
      display: 'grid', gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`, gap: 4, padding: 4,
      borderRadius: 12, background: 'var(--color-surface-alt)',
    }}>
      {options.map(o => {
        const on = o.value === value
        return (
          <button key={o.value} type="button" aria-pressed={on} onClick={() => onChange(o.value)} style={{
            minHeight: 40, border: 'none', borderRadius: 9, fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer',
            background: on ? 'var(--color-surface)' : 'transparent',
            color: on ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
            boxShadow: on ? '0 1px 2px rgba(15,23,42,0.12)' : 'none',
          }}>{o.label}</button>
        )
      })}
    </div>
  )
}

/** Chip yang bisa digeser ke samping. */
export function MChips<T extends string>({ options, value, onChange, label }: {
  options: { value: T, label: ReactNode }[], value: T, onChange: (v: T) => void, label: string,
}) {
  return (
    <div role="group" aria-label={label} style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 2 }}>
      {options.map(o => {
        const on = o.value === value
        return (
          <button key={o.value} type="button" aria-pressed={on} onClick={() => onChange(o.value)} style={{
            flexShrink: 0, minHeight: 40, padding: '0 14px', borderRadius: 20, fontFamily: 'inherit', fontSize: 13,
            fontWeight: 600, whiteSpace: 'nowrap', cursor: 'pointer',
            border: `1px solid ${on ? 'var(--color-text-primary)' : 'var(--color-border)'}`,
            background: on ? 'var(--color-text-primary)' : 'var(--color-surface)',
            color: on ? 'var(--color-surface)' : 'var(--color-text-primary)',
          }}>{o.label}</button>
        )
      })}
    </div>
  )
}

export function MStat({ label, value, hint, color, onClick }: {
  label: ReactNode, value: ReactNode, hint?: ReactNode, color?: string, onClick?: () => void,
}) {
  const body = (
    <>
      <span style={{ display: 'block', fontSize: 12, color: 'var(--color-text-secondary)' }}>{label}</span>
      <span style={{ display: 'block', marginTop: 4, fontSize: 20, fontWeight: 700, color: color ?? 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>{value}</span>
      {hint && <span style={{ display: 'block', marginTop: 4, fontSize: 11, color: 'var(--color-text-secondary)' }}>{hint}</span>}
    </>
  )
  const style: CSSProperties = { ...mCard, padding: 14, textAlign: 'left', fontFamily: 'inherit' }
  return onClick
    ? <button type="button" onClick={onClick} style={{ ...style, cursor: 'pointer', width: '100%' }}>{body}</button>
    : <div style={style}>{body}</div>
}

export function MGrid({ cols = 2, children }: { cols?: number, children: ReactNode }) {
  return <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: 10 }}>{children}</div>
}

export function MBar({ pct, color = 'var(--color-primary)', height = 8 }: { pct: number, color?: string, height?: number }) {
  return (
    <div aria-hidden="true" style={{ height, borderRadius: height / 2, background: 'var(--color-surface-alt)', overflow: 'hidden' }}>
      <div style={{ width: `${Math.max(0, Math.min(100, pct))}%`, height: '100%', borderRadius: height / 2, background: color }} />
    </div>
  )
}

export function MBadge({ children, bg, fg }: { children: ReactNode, bg: string, fg: string }) {
  return (
    <span style={{ flexShrink: 0, padding: '3px 8px', borderRadius: 7, background: bg, color: fg, fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' }}>{children}</span>
  )
}

export function MEmpty({ children }: { children: ReactNode }) {
  return <div style={{ ...mCard, padding: 16, fontSize: 13, color: 'var(--color-text-secondary)' }}>{children}</div>
}
