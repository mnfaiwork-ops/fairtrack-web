import {
  Droplet, Droplets, Bubbles, Sun, Sparkles, Eraser,
  Crosshair, Eye, PackageOpen, Amphora, Plus,
} from 'lucide-react'
import type { ProductKind } from '../lib/posIcons'
import { formatRupiah } from '../lib/posPure'

export function kindToIcon(kind: ProductKind, size = 24) {
  switch (kind) {
    case 'bundle': return <PackageOpen size={size} />
    case 'sunscreen': return <Sun size={size} />
    case 'serum': return <Droplet size={size} />
    case 'toner': return <Droplets size={size} />
    case 'wash': return <Bubbles size={size} />
    case 'cream': return <Amphora size={size} />
    case 'moisturizer': return <span style={{ display: 'inline-flex', gap: 2 }}><Droplet size={Math.max(16, size - 4)} /><Sparkles size={Math.max(12, size - 8)} /></span>
    case 'mask': return <Sparkles size={size} />
    case 'peeling': return <Eraser size={size} />
    case 'treatment': return <Crosshair size={size} />
    case 'eye': return <Eye size={size} />
    default: return <PackageOpen size={size} />
  }
}

export function BundleCollage({ images, customImage, kinds, height = 136, accentSubtle }: {
  images: string[]
  customImage?: string | null
  kinds: ProductKind[]
  height?: number
  accentSubtle?: string
}) {
  if (customImage) {
    return (
      <div style={{
        height, borderRadius: 8, overflow: 'hidden', background: 'var(--color-bg)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 8,
      }}>
        <img
          src={customImage}
          alt=""
          loading="lazy"
          style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
        />
      </div>
    )
  }

  const unique = [...new Set(images.filter(Boolean))].slice(0, 3)
  if (unique.length === 0) {
    return (
      <div style={{
        height, borderRadius: 8, background: accentSubtle ?? 'var(--color-bg)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, color: 'var(--color-accent)',
      }}>
        {kinds.slice(0, 3).map((k, i) => <span key={`${k}-${i}`}>{kindToIcon(k, 28)}</span>)}
      </div>
    )
  }

  return (
    <div style={{
      height, borderRadius: 8, background: accentSubtle ?? 'var(--color-bg)',
      padding: 6, display: 'grid',
      gridTemplateColumns: `repeat(${unique.length}, minmax(0, 1fr))`,
      gap: 6,
    }}>
      {unique.map((src, i) => (
        <div key={`${src}-${i}`} style={{
          borderRadius: 6, background: 'var(--color-surface)', border: '1px solid var(--color-border)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 4, overflow: 'hidden',
        }}>
          <img
            src={src}
            alt=""
            loading="lazy"
            style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
          />
        </div>
      ))}
    </div>
  )
}

export default function PosProductCard({
  name,
  sku,
  category,
  subtitle,
  imagePath,
  collageImages,
  kinds,
  price,
  displayPrice,
  inCartQty = 0,
  brandAccent = 'var(--color-primary)',
  brandSubtle = 'var(--color-primary-subtle)',
  isBundle = false,
  compact = false,
  onClick,
}: {
  name: string
  sku?: string | null
  category?: string | null
  subtitle?: string | null
  imagePath?: string | null
  collageImages?: string[]
  kinds: ProductKind[]
  price: number | null
  displayPrice?: number | null
  inCartQty?: number
  brandAccent?: string
  brandSubtle?: string
  isBundle?: boolean
  compact?: boolean
  onClick: () => void
}) {
  const active = inCartQty > 0
  const savings = displayPrice != null && price != null && displayPrice > price ? displayPrice - price : 0

  return (
    <button
      type="button"
      onClick={onClick}
      title={name}
      style={{
        display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: compact ? 6 : 8,
        padding: compact ? 10 : 12,
        border: `${active ? '1.5px' : '1px'} solid ${active ? brandAccent : 'var(--color-border)'}`,
        borderRadius: 12,
        background: 'var(--color-surface)', cursor: 'pointer', textAlign: 'left',
        fontFamily: 'inherit', transition: 'border-color 0.15s, box-shadow 0.15s',
        boxShadow: active ? 'var(--shadow-sm)' : 'none',
      }}
    >
      {isBundle ? (
        <BundleCollage
          images={collageImages ?? []}
          customImage={imagePath}
          kinds={kinds}
          height={compact ? 96 : 126}
          accentSubtle={active ? brandSubtle : 'var(--color-bg)'}
        />
      ) : (
        <div style={{
          height: compact ? 104 : 140, borderRadius: 8, overflow: 'hidden',
          background: 'var(--color-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: 8,
        }}>
          {imagePath ? (
            <img
              src={imagePath}
              alt={name}
              loading="lazy"
              style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
            />
          ) : (
            <div style={{ display: 'flex', gap: 4, alignItems: 'center', color: 'var(--color-accent)' }}>
              {kinds.map((k, i) => <span key={`${k}-${i}`}>{kindToIcon(k, 30)}</span>)}
            </div>
          )}
        </div>
      )}

      {!compact && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, minHeight: 18 }}>
          <span style={{
            fontSize: 10, fontFamily: "'JetBrains Mono', monospace",
            color: isBundle && category ? brandAccent : 'var(--color-text-secondary)',
            background: isBundle && category ? brandSubtle : 'transparent',
            padding: isBundle && category ? '2px 6px' : 0,
            borderRadius: 4, fontWeight: isBundle && category ? 600 : 400,
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }}>
            {isBundle
              ? [category, sku].filter(Boolean).join(' · ') || 'Bundle'
              : (sku || category || '')}
          </span>
          {active ? (
            <span style={{
              fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 4,
              background: brandSubtle, color: brandAccent, whiteSpace: 'nowrap',
            }}>
              {inCartQty} di keranjang
            </span>
          ) : isBundle && savings > 0 ? (
            <span style={{
              fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 4,
              background: 'var(--color-success-subtle)', color: 'var(--color-success-text)', whiteSpace: 'nowrap',
            }}>
              Hemat {formatRupiah(savings)}
            </span>
          ) : !isBundle && category && sku ? (
            <span style={{ fontSize: 10, color: 'var(--color-text-muted)', whiteSpace: 'nowrap' }}>{category}</span>
          ) : null}
        </div>
      )}

      <div style={{
        fontSize: compact ? 12 : 13, fontWeight: 600, color: 'var(--color-text-primary)', lineHeight: 1.3,
        display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
      }}>
        {name}
      </div>

      {subtitle && !compact && (
        <div style={{
          fontSize: 11, color: 'var(--color-text-secondary)', lineHeight: 1.3,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>
          {subtitle}
        </div>
      )}

      <div style={{ marginTop: 'auto', display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 6, paddingTop: 2 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          {!compact && displayPrice != null && price != null && displayPrice > price && (
            <span style={{
              fontSize: 10, fontFamily: "'JetBrains Mono', monospace",
              color: 'var(--color-text-muted)', textDecoration: 'line-through',
            }}>
              {formatRupiah(displayPrice)}
            </span>
          )}
          <span style={{
            fontSize: compact ? 12 : 14, fontWeight: 700,
            fontFamily: "'JetBrains Mono', monospace",
            color: active ? brandAccent : 'var(--color-text-primary)',
          }}>
            {price != null ? formatRupiah(price) : (
              <span style={{ fontSize: 11, fontWeight: 500, fontFamily: 'inherit', color: 'var(--color-text-muted)' }}>
                Isi manual
              </span>
            )}
            {compact && active && ` · ×${inCartQty}`}
          </span>
        </div>
        {!compact && (
          <span style={{
            width: 30, height: 30, borderRadius: 8, flexShrink: 0,
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            background: active ? brandAccent : 'var(--color-primary-subtle)',
            color: active ? '#FFFFFF' : 'var(--color-primary)',
          }}>
            <Plus size={16} />
          </span>
        )}
      </div>
    </button>
  )
}
