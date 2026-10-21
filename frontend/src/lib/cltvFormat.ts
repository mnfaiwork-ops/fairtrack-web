// Number formatting shared by the CLTV page and its tabs.

export function rupiah(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—'
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

export function pct(n: number | null | undefined, digits = 1): string {
  return n == null ? '—' : (n * 100).toFixed(digits).replace('.', ',') + '%'
}

export function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })
}
