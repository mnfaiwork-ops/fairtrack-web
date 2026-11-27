import { getCurrentUser } from '../lib/db'
import { useState } from 'react'
import { Sparkles, Flower2, ChevronRight } from 'lucide-react'
import { useNarrow } from '../lib/useNarrow'
import { setActiveBrand, type Brand } from '../lib/brandStore'
import { FairTrackLogo } from '../components/FairTrackLogo'

const WORKSPACES: { brand: Brand, label: string, icon: typeof Sparkles, color: string }[] = [
  { brand: 'amura', label: 'Amura', icon: Sparkles, color: '#4F46E5' },
  { brand: 'reglow', label: 'Reglow', icon: Flower2, color: '#DB2777' },
]

export default function SelectWorkspace({ onSelected }: { onSelected: () => void }) {
  const [submitting, setSubmitting] = useState<Brand | null>(null)
  const narrow = useNarrow()

  async function handlePick(brand: Brand) {
    setSubmitting(brand)
    try {
      await setActiveBrand(brand)
      onSelected()
    } finally {
      setSubmitting(null)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: narrow ? 'flex-start' : 'center', height: '100%', width: '100%', boxSizing: 'border-box', overflowY: 'auto', background: 'var(--color-bg)', padding: narrow ? '72px 20px 24px' : 'clamp(16px, 5vw, 32px)' }}>
      <div style={{ marginBottom: 12 }}>
        <FairTrackLogo size={narrow ? 40 : 48} showText={true} appLabel={getCurrentUser()?.role === 'cs' ? 'CS' : 'Lead'} />
      </div>
      <h1 style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-text-primary)', margin: '8px 0 4px' }}>Pilih Workspace</h1>
      <p style={{ fontSize: 14, color: 'var(--color-text-secondary)', margin: narrow ? '0 0 28px' : '0 0 32px', lineHeight: 1.5, textAlign: 'center', maxWidth: 380 }}>
        Amura dan Reglow adalah brand terpisah. Data, dashboard, dan laporan akan mengikuti workspace yang dipilih. Workspace bisa diganti kapan saja lewat tombol Ganti di menu.
      </p>
      {/* Web: di HP kartu jadi baris selebar layar (ikon, nama, panah), sesuai desain kanvas FTWeb Mobile. */}
      <div style={narrow
        ? { display: 'flex', flexDirection: 'column', gap: 12, width: '100%' }
        : { display: 'flex', gap: 'clamp(12px, 4vw, 20px)', flexWrap: 'wrap', justifyContent: 'center', width: '100%', maxWidth: 420 }}>
        {WORKSPACES.map(w => {
          const Icon = w.icon
          return (
            <button
              key={w.brand}
              onClick={() => handlePick(w.brand)}
              disabled={submitting !== null}
              style={{
                ...(narrow
                  ? { minHeight: 76, padding: '0 16px', borderRadius: 16, flexDirection: 'row' as const, justifyContent: 'flex-start' }
                  : { flex: '1 1 130px', maxWidth: 200, height: 'clamp(140px, 40vw, 180px)', borderRadius: 18, flexDirection: 'column' as const, justifyContent: 'center' }),
                border: '1px solid var(--color-border)',
                background: 'var(--color-surface)', cursor: submitting ? 'wait' : 'pointer',
                display: 'flex', alignItems: 'center', gap: 14,
                fontFamily: 'inherit', boxShadow: 'var(--shadow)', opacity: submitting && submitting !== w.brand ? 0.5 : 1,
                transition: 'transform 0.15s, box-shadow 0.15s',
              }}
            >
              <div style={{ width: narrow ? 48 : 56, height: narrow ? 48 : 56, flexShrink: 0, borderRadius: narrow ? 14 : 16, background: `${w.color}1A`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Icon size={28} color={w.color} />
              </div>
              <span style={{ flex: narrow ? 1 : undefined, textAlign: 'left', fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                {submitting === w.brand ? 'Membuka...' : w.label}
              </span>
              {narrow && <ChevronRight size={18} color="var(--color-text-secondary)" aria-hidden="true" />}
            </button>
          )
        })}
      </div>
    </div>
  )
}
