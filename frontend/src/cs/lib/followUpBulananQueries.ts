// Padanan followUpBulananQueries.ts FT CS: nama fungsi sama, data lewat /api/follow-up-bulanan.
import { api, qs } from '../../web/api'

export type FollowUpBulananMode = 'berjalan' | 'sebelumnya'

export interface FollowUpBulananRow {
  customer_id: number
  customer_name: string | null
  customer_phone: string | null
  cs: string | null
  tipe: 'lama' | '1x_beli' | null
  tanggal_beli: string | null
  jenis_barang: string | null
  harga_terakhir: number | null
  closing_date: string | null
}

export interface FollowUpBulananResult {
  rows: FollowUpBulananRow[]
  total: number
}

export const FOLLOW_UP_BULANAN_PAGE_SIZE = 50

export async function getFollowUpBulanan(
  mode: FollowUpBulananMode, month: string,
  brand?: 'amura' | 'reglow', page = 0, pageSize = FOLLOW_UP_BULANAN_PAGE_SIZE,
): Promise<FollowUpBulananResult> {
  return api.get<FollowUpBulananResult>(`/follow-up-bulanan${qs({ mode, month, brand, page, page_size: pageSize === -1 ? 50000 : pageSize })}`)
}
