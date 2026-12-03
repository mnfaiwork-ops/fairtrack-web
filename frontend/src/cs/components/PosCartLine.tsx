import { Trash2, Minus, Plus } from 'lucide-react'
import { formatRupiah, type PriceTier } from '../lib/posPure'
import { kindToIcon } from './PosProductCard'
import type { ProductKind } from '../lib/posIcons'

export interface CartLineModel {
  id: number
  sourceId?: number
  kind: 'product' | 'bundle'
  name: string
  sku?: string | null
  imagePath?: string | null
  qty: number
  unitPrice: number
  kinds: ProductKind[]
  priceByTier?: Partial<Record<PriceTier, number | null>>
  originalTotal?: number
  tier?: PriceTier
  tierEmpty?: boolean
}

export default function PosCartLine({
  line,
  brandAccent = 'var(--color-primary)',
  onQtyChange,
  onPriceChange,
  onRemove,
}: {
  line: CartLineModel
  brandAccent?: string
  onQtyChange: (qty: number) => void
  onPriceChange: (price: number) => void
  onRemove: () => void
}) {
  return (
    <div style={{
      border: '1px solid var(--color-border)', borderRadius: 10, padding: 10,
      display: 'flex', gap: 10, background: 'var(--color-surface)', alignItems: 'flex-start',
    }}>
      <div style={{
        width: 48, height: 48, borderRadius: 8, flexShrink: 0, overflow: 'hidden',
        background: 'var(--color-bg)', border: '1px solid var(--color-border)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 3,
      }}>
        {line.imagePath ? (
          <img src={line.imagePath} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
        ) : (
          <span style={{ color: 'var(--color-accent)', display: 'inline-flex' }}>
            {line.kinds.slice(0, 1).map((k, i) => <span key={`${k}-${i}`}>{kindToIcon(k, 22)}</span>)}
          </span>
        )}
      </div>

      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 6 }}>
          <span style={{
            fontSize: 12, fontWeight: 600, color: 'var(--color-text-primary)', lineHeight: 1.3,
            overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
          }}>
            {line.name}
          </span>
          <button
            type="button"
            onClick={onRemove}
            title="Hapus dari keranjang"
            style={{ border: 'none', background: 'transparent', color: 'var(--color-text-muted)', cursor: 'pointer', padding: 2, display: 'flex', flexShrink: 0 }}
          >
            <Trash2 size={14} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {line.sku && (
            <span style={{ fontSize: 10, fontFamily: "'JetBrains Mono', monospace", color: 'var(--color-text-secondary)' }}>
              {line.sku}
            </span>
          )}
          <input
            type="number"
            min={0}
            value={line.unitPrice || ''}
            aria-label="Harga satuan"
            onChange={e => onPriceChange(Math.max(0, Number(e.target.value) || 0))}
            style={{
              width: 92, fontSize: 11, padding: '2px 6px',
              fontFamily: "'JetBrains Mono', monospace",
              border: `1px solid ${line.unitPrice === 0 ? 'var(--color-warning)' : 'var(--color-border)'}`,
              borderRadius: 5, background: 'var(--color-bg)', color: 'var(--color-text-primary)',
            }}
          />
          {line.tierEmpty && (
            <span style={{ fontSize: 10, color: 'var(--color-warning-text)' }}>Tier kosong</span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 }}>
          <span style={{
            fontSize: 12, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace",
            color: brandAccent,
          }}>
            {formatRupiah(line.unitPrice * line.qty)}
          </span>
          <div style={{
            display: 'inline-flex', alignItems: 'center', gap: 2,
            background: 'var(--color-surface-alt)', borderRadius: 6, padding: 2,
          }}>
            <button
              type="button"
              onClick={() => line.qty <= 1 ? onRemove() : onQtyChange(line.qty - 1)}
              aria-label="Kurangi"
              style={{
                width: 24, height: 22, border: 'none', background: 'transparent', cursor: 'pointer',
                color: 'var(--color-text-secondary)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              <Minus size={12} />
            </button>
            <span style={{
              minWidth: 20, textAlign: 'center', fontSize: 12, fontWeight: 700,
              fontFamily: "'JetBrains Mono', monospace", color: 'var(--color-text-primary)',
            }}>
              {line.qty}
            </span>
            <button
              type="button"
              onClick={() => onQtyChange(line.qty + 1)}
              aria-label="Tambah"
              style={{
                width: 24, height: 22, border: 'none', background: 'transparent', cursor: 'pointer',
                color: 'var(--color-text-secondary)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              <Plus size={12} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
