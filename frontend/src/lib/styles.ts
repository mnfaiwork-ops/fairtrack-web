import type { CSSProperties } from 'react'

export const cardStyle: CSSProperties = {
  background: 'var(--color-surface)',
  border: '1px solid var(--color-border)',
  borderRadius: 16,
  boxShadow: 'var(--shadow)',
}

export const primaryBtnStyle: CSSProperties = {
  height: 46,
  padding: '0 20px',
  border: 'none',
  borderRadius: 11,
  background: 'var(--color-primary)',
  color: '#fff',
  fontSize: 15,
  fontWeight: 600,
  cursor: 'pointer',
  fontFamily: 'inherit',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 8,
}

export const ghostBtnStyle: CSSProperties = {
  padding: '0 18px',
  height: 46,
  borderRadius: 11,
  border: '1px solid var(--color-border)',
  background: 'var(--color-surface)',
  color: 'var(--color-text-primary)',
  fontSize: 14,
  fontWeight: 600,
  cursor: 'pointer',
  fontFamily: 'inherit',
  display: 'flex',
  alignItems: 'center',
  gap: 7,
}

export const inputStyle: CSSProperties = {
  width: '100%',
  height: 48,
  padding: '0 14px',
  border: '1px solid var(--color-border)',
  borderRadius: 11,
  fontSize: 16,
  color: 'var(--color-text-primary)',
  background: 'var(--color-surface)',
  outline: 'none',
  boxSizing: 'border-box',
  fontFamily: 'inherit',
}

export const selectStyle: CSSProperties = {
  width: '100%',
  height: 48,
  padding: '0 36px 0 14px',
  border: '1px solid var(--color-border)',
  borderRadius: 11,
  fontSize: 14,
  color: 'var(--color-text-primary)',
  background: 'var(--color-surface)',
  outline: 'none',
  boxSizing: 'border-box',
  fontFamily: 'inherit',
  cursor: 'pointer',
  appearance: 'none',
  WebkitAppearance: 'none',
}

export const infoBoxStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: 9,
  padding: '11px 13px',
  background: 'var(--color-info-subtle)',
  borderRadius: 10,
}

export const textareaStyle: CSSProperties = {
  width: '100%',
  minHeight: 80,
  padding: '12px 14px',
  border: '1px solid var(--color-border)',
  borderRadius: 11,
  fontSize: 14,
  color: 'var(--color-text-primary)',
  background: 'var(--color-surface)',
  outline: 'none',
  boxSizing: 'border-box',
  fontFamily: 'inherit',
  resize: 'vertical',
}

export const labelStyle: CSSProperties = {
  display: 'block',
  fontSize: 13,
  fontWeight: 600,
  color: 'var(--color-text-primary)',
  marginBottom: 8,
}
