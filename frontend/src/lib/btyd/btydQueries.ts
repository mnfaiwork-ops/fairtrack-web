// UI reads for "Peluang beli lagi". Pure helpers stay free of the DB import so tests can load them.
export interface BtydModelRow {
  id: number
  brand: string
  trained_at: string
  reference_date: string
  value_basis: string
  n_customers: number
  n_repeaters: number
  params_json: string | null
  backtest_json: string | null
  status: string
  ranking_mode: string
  message: string | null
}

export const LABEL_TEXT: Record<string, string> = { tinggi: 'Tinggi', sedang: 'Sedang', rendah: 'Rendah' }

export const MODEL_HISTORY_SQL = `SELECT id, brand, trained_at, reference_date, value_basis, n_customers, n_repeaters,
    params_json, backtest_json, status, ranking_mode, message
  FROM btyd_models WHERE brand = ? ORDER BY id DESC LIMIT ?`

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
export function shortDay(timestamp: string): string {
  return `${Number(timestamp.slice(8, 10))} ${MONTHS[Number(timestamp.slice(5, 7)) - 1]}`
}

const MODE_TEXT: Record<string, string> = { model: 'model', gabungan: 'gabungan', last_order: 'order terakhir' }

export function modeBadgeText(row: BtydModelRow | null): string {
  if (!row) return 'Urutan: order terakhir (model belum pernah dilatih)'
  const mode = MODE_TEXT[row.ranking_mode] ?? row.ranking_mode
  if (row.status === 'fit_error' && row.ranking_mode === 'last_order') return 'Urutan: order terakhir (model gagal dilatih)'
  if (row.status === 'fit_error') return `Urutan: ${mode} (skor lama, latihan terakhir gagal)`
  if (row.status === 'passed') return `Urutan: model (lolos uji ${shortDay(row.trained_at)})`
  if (row.status === 'failed') return 'Urutan: gabungan, model belum lolos uji'
  return row.ranking_mode === 'gabungan' ? 'Urutan: gabungan, data belum cukup untuk uji' : 'Urutan: order terakhir, data belum cukup'
}

export async function getBtydModelHistory(brand: string, limit = 10): Promise<BtydModelRow[]> {
  const { getDB } = await import('../db')
  return getDB().select<BtydModelRow[]>(MODEL_HISTORY_SQL, [brand, limit])
}
