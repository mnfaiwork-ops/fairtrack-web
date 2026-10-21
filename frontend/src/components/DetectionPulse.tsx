import { ShieldAlert } from 'lucide-react'

export default function DetectionPulse({ count }: { count: number }) {
  if (count <= 0) return null
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 6, width: 32, height: 32, borderRadius: '50%',
      background: 'var(--color-danger-subtle)', color: 'var(--color-danger)', justifyContent: 'center',
      animation: 'detection-pulse 2s ease-in-out infinite',
    }}>
      <ShieldAlert size={16} />
    </div>
  )
}
