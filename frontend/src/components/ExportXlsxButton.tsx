import { useState, type CSSProperties } from 'react'
import { Download, Loader2 } from 'lucide-react'
import { ghostBtnStyle } from '../lib/styles'

/** "Export .xlsx" with its own busy and error state, so each tab only supplies what to write. */
export default function ExportXlsxButton({ onExport, disabled, progress, label = 'Export .xlsx', style }: {
  onExport: () => Promise<unknown>, disabled?: boolean, progress?: string, label?: string, style?: CSSProperties,
}) {
  const [busy, setBusy] = useState(false)
  const { marginLeft, alignSelf, ...buttonStyle } = style ?? { height: 40, fontSize: 14 }
  const iconSize = style ? 14 : 16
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
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: style ? 'flex-start' : 'flex-end', gap: 4, marginLeft, alignSelf }}>
      <button type="button" onClick={run} disabled={busy || disabled}
        style={{ ...ghostBtnStyle, ...buttonStyle, opacity: disabled ? 0.5 : 1, flexShrink: 0 }}>
        {busy ? <Loader2 size={iconSize} className="spin" /> : <Download size={iconSize} />} {busy && progress ? `Export... ${progress}` : label}
      </button>
      {error && <span role="alert" style={{ fontSize: 12, color: 'var(--color-danger)' }}>Gagal export: {error}</span>}
    </div>
  )
}
