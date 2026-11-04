import {
  Droplet, Droplets, Bubbles, Sun, Sparkles, Eraser,
  Crosshair, Eye, PackageOpen, Amphora,
} from 'lucide-react'
import type { ProductKind } from '../lib/posIcons'
import { formatRupiah } from '../lib/posPure'

/** Satu jenis → satu komponen ikon lucide. Semua ikon ini sudah ada di lucide-react. */
export function kindToIcon(kind: ProductKind) {
  switch (kind) {
    case 'bundle': return <PackageOpen size={26} />
    case 'sunscreen': return <Sun size={26} />
    case 'serum': return <Droplet size={26} />
    case 'toner': return <Droplets size={26} />
    case 'wash': return <Bubbles size={26} />
    case 'cream': return <Amphora size={26} />
    case 'moisturizer': return <span style={{ display: 'inline-flex', gap: 2 }}><Droplet size={22} /><Sparkles size={16} /></span>
    case 'mask': return <Sparkles size={26} />
    case 'peeling': return <Eraser size={26} />
    case 'treatment': return <Crosshair size={26} />
    case 'eye': return <Eye size={26} />
    default: return <PackageOpen size={26} />
  }
}

export default function PosProductCard({ name, kinds, price, onClick }: {
  name: string
  kinds: ProductKind[]
  price: number | null
  onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      title={name}
      style={{
        display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 6,
        padding: 12, border: '1px solid var(--color-border)', borderRadius: 8,
        background: 'var(--color-surface)', cursor: 'pointer', textAlign: 'left',
        fontFamily: 'inherit', minHeight: 108,
      }}
      onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--color-accent)' }}
      onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--color-border)' }}
    >
      <div style={{ display: 'flex', gap: 4, alignItems: 'center', color: 'var(--color-accent)', minHeight: 30 }}>
        {kinds.map((k, i) => <span key={`${k}-${i}`}>{kindToIcon(k)}</span>)}
      </div>
      <div style={{
        fontSize: 12, fontWeight: 600, color: 'var(--color-text-primary)', lineHeight: 1.3,
        display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
      }}>
        {name}
      </div>
      <div style={{ marginTop: 'auto', fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>
        {price != null ? formatRupiah(price) : <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--color-text-muted)' }}>Isi harga manual</span>}
      </div>
    </button>
  )
}
