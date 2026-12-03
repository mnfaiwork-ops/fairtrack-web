import { createModuleStore } from './moduleStore'
import type { CartLineModel } from '../components/PosCartLine'
import type { ProductKind } from './posIcons'
import type { PriceTier } from './posPure'

export type PosTab = 'pesanan' | 'produk' | 'bundle'

export interface PosDraftState {
  tab: PosTab
  lines: CartLineModel[]
  priceLevel: PriceTier
  diskon: string
  ongkir: string
  diskonOngkir: string
  biaya: string
  codFeeManual: boolean
  paymentMethod: 'Transfer' | 'COD'
  search: string
  viewMode: 'produk' | 'bundle'
  categoryFilter: string
}

export const INITIAL_POS_DRAFT: PosDraftState = {
  tab: 'pesanan',
  lines: [],
  priceLevel: 'end_user_price',
  diskon: '0',
  ongkir: '0',
  diskonOngkir: '0',
  biaya: '0',
  codFeeManual: false,
  paymentMethod: 'Transfer',
  search: '',
  viewMode: 'produk',
  categoryFilter: 'Semua',
}

export const posDraftStore = createModuleStore<PosDraftState>(INITIAL_POS_DRAFT)

export function nextCartLineId(): number {
  return cartLineSeq++
}
let cartLineSeq = 1

export type { CartLineModel, ProductKind }
