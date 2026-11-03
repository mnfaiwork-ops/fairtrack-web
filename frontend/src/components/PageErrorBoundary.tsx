import { Component, type ReactNode } from 'react'
import { cardStyle } from '../lib/styles'

// Catches a render error inside one page so the sidebar stays usable. Without it React unmounts
// the whole tree and the window goes blank with nothing left to click. AppShell keys it on the
// route, so moving to another page clears the error.
export default class PageErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error) {
    console.error('Page render error:', error)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div style={{ ...cardStyle, padding: 24, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--color-danger)' }}>Halaman ini gagal ditampilkan.</div>
        <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
          Pindah ke halaman lain lewat menu di kiri, atau coba lagi. Kalau terus terjadi, kirim pesan di bawah ini ke Fai.
        </div>
        <pre style={{ margin: 0, padding: 10, borderRadius: 8, background: 'var(--color-surface-alt)', fontSize: 12, whiteSpace: 'pre-wrap', color: 'var(--color-text-primary)' }}>
          {String(this.state.error.message || this.state.error)}
        </pre>
        <div>
          <button
            onClick={() => this.setState({ error: null })}
            style={{ padding: '8px 14px', borderRadius: 9, cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, fontWeight: 600, border: 'none', background: 'var(--color-primary)', color: '#fff' }}
          >Coba lagi</button>
        </div>
      </div>
    )
  }
}
