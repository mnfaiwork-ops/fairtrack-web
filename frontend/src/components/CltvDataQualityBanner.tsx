import { useEffect, useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle } from 'lucide-react'
import type { Brand } from '../lib/brandStore'
import { getDataQuality, getUnpricedSkus, type DataQuality } from '../lib/cltvQueries'
import { subscribeCltvStatus, getCltvStatus } from '../lib/cltvEngine'

export function CltvRunningNote() {
  const { running } = useSyncExternalStore(subscribeCltvStatus, getCltvStatus)
  if (!running) return null
  return <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>CLTV sedang dihitung… (±20 detik)</div>
}

/**
 * One quiet line above the tabs (redesign "CLTV sederhana"): the value basis, then anything that
 * makes the figures less complete. The unpriced SKUs are in the tooltip and one click from their fix.
 */
export default function CltvDataQualityBanner({ brand, no12mSince, refreshedAt }: { brand: Brand, no12mSince: string | null, refreshedAt?: string | null }) {
  const navigate = useNavigate()
  const { version } = useSyncExternalStore(subscribeCltvStatus, getCltvStatus)
  const [q, setQ] = useState<DataQuality | null>(null)
  const [skus, setSkus] = useState<{ sku: string, lines: number }[]>([])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const [qq, ss] = await Promise.all([getDataQuality(brand), getUnpricedSkus(brand)])
        if (cancelled) return
        setQ(qq)
        setSkus(ss)
      } catch (err) {
        if (!cancelled) console.error('Failed to load data quality:', err)
      }
    })()
    return () => { cancelled = true }
  }, [brand, version])

  const share = q && q.valid_orders > 0 ? (q.fallback_orders / q.valid_orders) * 100 : 0
  // Above this many fallback orders the figures lean on the estimate; the line turns amber.
  const heavy = share > 20
  const parts: string[] = ['Nilai versi Finance']
  if (q && q.fallback_orders > 0) parts.push(`${share.toFixed(1).replace('.', ',')}% order belum punya harga SKU`)
  if (q && q.future_orders > 0) parts.push(`${q.future_orders} order bertanggal setelah hari ini tidak dihitung`)
  if (no12mSince) parts.push(`belanja 12 bulan muncul setelah pelanggan ${no12mSince} genap 12 bulan`)
  if (refreshedAt) parts.push(`dihitung ${new Date(refreshedAt).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`)

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, fontSize: 12, color: heavy ? 'var(--color-warning)' : 'var(--color-text-secondary)' }}
      title={skus.length > 0 ? `SKU tanpa harga: ${skus.map(s => s.sku).join(', ')}` : undefined}>
      {heavy && <AlertTriangle size={13} />}
      <span>{parts.join(' · ')}</span>
      {q && q.fallback_orders > 0 && (
        <button type="button" onClick={() => navigate('/pengaturan', { state: { tab: 'harga_sku' } })} style={{
          border: 'none', background: 'transparent', padding: 0, color: 'var(--color-primary)', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
        }}>Lengkapi harga</button>
      )}
    </div>
  )
}
