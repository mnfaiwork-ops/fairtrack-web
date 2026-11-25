import { getCurrentUser } from '../lib/db'
import { useState } from 'react'
import { Sparkles, Flower2 } from 'lucide-react'
import { setActiveBrand, type Brand } from '../lib/brandStore'
import { FairTrackLogo } from '../components/FairTrackLogo'

const WORKSPACES: { brand: Brand, label: string, icon: typeof Sparkles, color: string }[] = [
  { brand: 'amura', label: 'Amura', icon: Sparkles, color: '#4F46E5' },
  { brand: 'reglow', label: 'Reglow', icon: Flower2, color: '#DB2777' },
]

export default function SelectWorkspace({ onSelected }: { onSelected: () => void }) {
  const [submitting, setSubmitting] = useState<Brand | null>(null)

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
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', width: '100%', background: 'var(--color-bg)', padding: 'clamp(16px, 5vw, 32px)' }}>
      <div style={{ marginBottom: 12 }}>
        <FairTrackLogo size={48} showText={true} appLabel={getCurrentUser()?.role === 'cs' ? 'CS' : 'Lead'} />
      </div>
      <h1 style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-text-primary)', margin: '8px 0 4px' }}>Pilih Workspace</h1>
      <p style={{ fontSize: 14, color: 'var(--color-text-secondary)', margin: '0 0 32px', textAlign: 'center', maxWidth: 380 }}>
        Amura dan Reglow adalah brand terpisah. Data, dashboard, dan laporan akan mengikuti workspace yang dipilih. Workspace bisa diganti kapan saja lewat tombol Ganti di menu.
      </p>
      {/* Web: kartu menyusut di HP (dua kartu 200 px tidak muat di 375 px) dan turun baris kalau tetap sempit. */}
      <div style={{ display: 'flex', gap: 'clamp(12px, 4vw, 20px)', flexWrap: 'wrap', justifyContent: 'center', width: '100%', maxWidth: 420 }}>
        {WORKSPACES.map(w => {
          const Icon = w.icon
          return (
            <button
              key={w.brand}
              onClick={() => handlePick(w.brand)}
              disabled={submitting !== null}
              style={{
                flex: '1 1 130px', maxWidth: 200, height: 'clamp(140px, 40vw, 180px)', borderRadius: 18, border: '1px solid var(--color-border)',
                background: 'var(--color-surface)', cursor: submitting ? 'wait' : 'pointer',
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14,
                fontFamily: 'inherit', boxShadow: 'var(--shadow)', opacity: submitting && submitting !== w.brand ? 0.5 : 1,
                transition: 'transform 0.15s, box-shadow 0.15s',
              }}
            >
              <div style={{ width: 56, height: 56, borderRadius: 16, background: `${w.color}1A`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Icon size={28} color={w.color} />
              </div>
              <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                {submitting === w.brand ? 'Membuka...' : w.label}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
