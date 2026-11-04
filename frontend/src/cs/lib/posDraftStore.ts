import { createModuleStore } from './moduleStore'
import type { CartLineModel } from '../components/PosCartLine'
import type { ProductKind } from './posIcons'

export type PosTab = 'pesanan' | 'produk' | 'bundle'

/**
 * Work-in-progress drafts for the POS page. POS renders only its active tab
 * (`POS.tsx`), so anything held in a tab's own `useState` is destroyed the moment the CS
 * clicks another tab — a half-built cart or bundle simply vanished. Holding the drafts here
 * keeps them alive while the user moves between tabs and sidebar pages.
 *
 * Fetched reference data (the product/bundle catalogs, bundle item names) is NOT stored here:
 * it is re-read from the database on mount, and caching it risks showing another brand's rows.
 */
export interface PosDraftState {
  /** Active POS tab, so returning to POS reopens where the user left off. */
  tab: PosTab
  /** Pesanan tab: the cart itself plus the fee/payment inputs that feed the recap. */
  lines: CartLineModel[]
  diskon: string
  ongkir: string
  diskonOngkir: string
  biaya: string
  paymentMethod: 'Transfer' | 'COD'
  /** Pesanan tab: search text + kind filter for the catalog box. */
  search: string
  filter: 'semua' | 'produk' | 'bundle'
  /** Produk tab: the "Tambah Produk" form draft. */
  produkForm: {
    name: string
    display_price: number | null
    end_user_price: number | null
    level_1: number | null
    level_2: number | null
    level_3: number | null
    level_4: number | null
    level_5: number | null
  }
  /** Bundle tab: the "Tambah Bundle" form draft. */
  bundleName: string
  bundleTotalPrice: string
  bundleDraftItems: { productId: number, qty: number }[]
  /** Bundle tab: which bundle's item detail is expanded (null = none). */
  bundleExpandedId: number | null
}

const EMPTY_PRODUK_FORM: PosDraftState['produkForm'] = {
  name: '', display_price: null, end_user_price: null,
  level_1: null, level_2: null, level_3: null, level_4: null, level_5: null,
}

export const INITIAL_POS_DRAFT: PosDraftState = {
  tab: 'pesanan',
  lines: [],
  diskon: '0', ongkir: '0', diskonOngkir: '0', biaya: '0',
  paymentMethod: 'Transfer',
  search: '', filter: 'semua',
  produkForm: EMPTY_PRODUK_FORM,
  bundleName: '', bundleTotalPrice: '', bundleDraftItems: [], bundleExpandedId: null,
}

export const posDraftStore = createModuleStore<PosDraftState>(INITIAL_POS_DRAFT)

/** Produce a fresh id for a cart line. Module-level so ids stay unique across remounts. */
export function nextCartLineId(): number {
  return cartLineSeq++
}
let cartLineSeq = 1

export type { CartLineModel, ProductKind }
