import { Trash2 } from 'lucide-react'
import { PRICE_TIERS, formatRupiah, type PriceTier } from '../lib/posPure'
import { kindToIcon } from './PosProductCard'
import type { ProductKind } from '../lib/posIcons'

export interface CartLineModel {
  id: number
  kind: 'product' | 'bundle'
  name: string
  qty: number
  unitPrice: number
  kinds: ProductKind[]
  priceByTier?: Partial<Record<PriceTier, number | null>>
  originalTotal?: number
  /** Tier terpilih (produk). Dipakai untuk menampilkan tier aktif secara eksplisit. */
  tier?: PriceTier
  /** True bila tier terpilih tidak punya harga katalog → tampilkan hint. */
  tierEmpty?: boolean
}

export default function PosCartLine({ line, onQtyChange, onTierChange, onPriceChange, onRemove }: {
  line: CartLineModel
  onQtyChange: (qty: number) => void
  onTierChange: (tier: PriceTier) => void
  onPriceChange: (price: number) => void
  onRemove: () => void
}) {
  return (
    <div style={{
      border: '1px solid var(--color-border)', borderRadius: 8, padding: 10,
      display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--color-surface)',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ color: 'var(--color-accent)', display: 'inline-flex' }}>
          {line.kinds.slice(0, 2).map((k, i) => <span key={`${k}-${i}`}>{kindToIcon(k)}</span>)}
        </span>
        <span style={{ flex: 1, fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{line.name}</span>
        <input
          type="number" min={1} value={line.qty}
          aria-label="Jumlah"
          onChange={e => onQtyChange(Math.max(1, Number(e.target.value) || 1))}
          style={{ width: 54, fontSize: 12, padding: '4px 6px', border: '1px solid var(--color-border)', borderRadius: 6, fontFamily: 'inherit' }}
        />
        <button onClick={onRemove} title="Hapus" style={{ border: 'none', background: 'transparent', color: 'var(--color-danger)', cursor: 'pointer', padding: 4, display: 'flex' }}>
          <Trash2 size={15} />
        </button>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {line.kind === 'product' && (
          <select
            value={line.tier ?? (Object.entries(line.priceByTier ?? {}).find(([, v]) => v === line.unitPrice)?.[0] ?? '')}
            onChange={e => onTierChange(e.target.value as PriceTier)}
            style={{ fontSize: 12, padding: '4px 6px', border: '1px solid var(--color-border)', borderRadius: 6, fontFamily: 'inherit' }}
          >
            <option value="" disabled>Tier…</option>
            {PRICE_TIERS.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        )}
        <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>Harga</span>
        <input
          type="number" value={line.unitPrice || ''}
          aria-label="Harga"
          onChange={e => onPriceChange(Number(e.target.value) || 0)}
          style={{
            width: 110, fontSize: 12, padding: '4px 6px', fontFamily: 'inherit',
            border: `1px solid ${line.unitPrice === 0 ? 'var(--color-warning)' : 'var(--color-border)'}`,
            borderRadius: 6,
          }}
        />
      </div>
      {line.kind === 'product' && line.tierEmpty && (
        <span style={{ fontSize: 11, color: 'var(--color-warning)' }}>Harga tier ini kosong</span>
      )}
      {line.kind === 'bundle' && line.originalTotal != null && line.originalTotal * line.qty > line.unitPrice * line.qty && (
        <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>
          Harga normal (referensi): {formatRupiah(line.originalTotal * line.qty)}
        </div>
      )}
    </div>
  )
}
