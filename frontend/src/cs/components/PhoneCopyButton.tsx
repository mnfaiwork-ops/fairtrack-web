import { useState } from 'react'
import { Phone, Check } from 'lucide-react'
import { waNumber } from '../lib/phone'

export default function PhoneCopyButton({ phone }: { phone: string }) {
  const [copied, setCopied] = useState(false)

  async function handleCopy() {
    await navigator.clipboard.writeText(`wa.me/${waNumber(phone)}`)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <button
      onClick={handleCopy}
      title="Salin wa.me/nomor"
      className="font-mono"
      style={{
        fontSize: 12, color: copied ? 'var(--color-success)' : 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', gap: 4,
        border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', fontFamily: 'inherit',
      }}
    >
      {copied ? <Check size={11} /> : <Phone size={11} />}{copied ? 'Disalin' : phone}
    </button>
  )
}
