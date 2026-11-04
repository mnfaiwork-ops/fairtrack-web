import { useState } from 'react'
import { Download, Loader2 } from 'lucide-react'
import { ghostBtnStyle } from '../lib/styles'

/** "Export .xlsx" with its own busy and error state, so each tab only supplies what to write. */
export default function ExportXlsxButton({ onExport, disabled, progress }: { onExport: () => Promise<unknown>, disabled?: boolean, progress?: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run() {
    setBusy(true)
    setError(null)
    try {
      await onExport()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
      <button type="button" onClick={run} disabled={busy || disabled}
        style={{ ...ghostBtnStyle, height: 40, fontSize: 14, opacity: disabled ? 0.5 : 1, flexShrink: 0 }}>
        {busy ? <Loader2 size={16} className="spin" /> : <Download size={16} />} {busy && progress ? `Export... ${progress}` : 'Export .xlsx'}
      </button>
      {error && <span role="alert" style={{ fontSize: 12, color: 'var(--color-danger)' }}>Gagal export: {error}</span>}
    </div>
  )
}
