import { ChevronLeft, ChevronRight } from 'lucide-react'

export const PAGE_SIZE = 50

export function pageSlice<T>(rows: T[], page: number): T[] {
  return rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
}

export default function Pager({ page, total, onPage }: { page: number, total: number, onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const btn = (disabled: boolean) => ({
    display: 'flex', width: 30, height: 30, alignItems: 'center', justifyContent: 'center',
    border: '1px solid var(--color-border)', borderRadius: 8, background: 'var(--color-surface)',
    cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1,
  } as const)
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', borderTop: '1px solid var(--color-border)' }}>
      <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
        Menampilkan {total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1} sampai {Math.min(page * PAGE_SIZE, total)} dari {total}
      </span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button aria-label="Halaman sebelumnya" onClick={() => onPage(Math.max(1, page - 1))} disabled={page === 1} style={btn(page === 1)}><ChevronLeft size={14} /></button>
        <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Hal {page} / {pages}</span>
        <button aria-label="Halaman berikutnya" onClick={() => onPage(Math.min(pages, page + 1))} disabled={page === pages} style={btn(page === pages)}><ChevronRight size={14} /></button>
      </div>
    </div>
  )
}
