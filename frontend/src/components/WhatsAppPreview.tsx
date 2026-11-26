import { useState, type ReactNode } from 'react'
import { ExternalLink, Image as ImageIcon, Phone, Reply } from 'lucide-react'
import type { TemplateButton, HeaderType } from '../lib/kirimdevTemplateForm'

export interface WhatsAppPreviewData {
  headerType: HeaderType
  headerText: string
  headerUrl: string
  body: string
  footer: string
  buttons: TemplateButton[]
  /** Sample value per {{n}}; a variable with no sample shows as the bare token. */
  examples?: Record<string, string>
}

// WhatsApp formatting the preview honours: *bold*, _italic_, ~strike~. Anything else shows as typed.
const FORMAT = /(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~|\{\{\d+\}\})/g

function renderBody(text: string, examples: Record<string, string>): ReactNode[] {
  return text.split(FORMAT).map((part, i) => {
    const v = /^\{\{(\d+)\}\}$/.exec(part)
    if (v) {
      const sample = (examples[v[1]] ?? '').trim()
      return (
        <span key={i} title={`Variabel {{${v[1]}}}`} style={{
          background: 'var(--color-primary-subtle)', color: 'var(--color-text-primary)', borderRadius: 4, padding: '0 3px',
          borderBottom: '1.5px dashed var(--color-primary-hover)',
          fontFamily: sample ? 'inherit' : "'JetBrains Mono', monospace", fontSize: sample ? 'inherit' : 12,
        }}>{sample || part}</span>
      )
    }
    if (/^\*.+\*$/.test(part)) return <strong key={i}>{part.slice(1, -1)}</strong>
    if (/^_.+_$/.test(part)) return <em key={i}>{part.slice(1, -1)}</em>
    if (/^~.+~$/.test(part)) return <s key={i}>{part.slice(1, -1)}</s>
    return <span key={i}>{part}</span>
  })
}

function HeaderImage({ url }: { url: string }) {
  const [failed, setFailed] = useState<string | null>(null)
  const ok = /^https:\/\//i.test(url) && failed !== url
  return ok ? (
    <img src={url} alt="" onError={() => setFailed(url)} style={{ display: 'block', width: '100%', aspectRatio: '1.91 / 1', objectFit: 'cover', borderRadius: 8, background: 'var(--color-surface-alt)' }} />
  ) : (
    <div style={{ width: '100%', aspectRatio: '1.91 / 1', borderRadius: 8, background: 'var(--color-surface-alt)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, color: 'var(--color-text-primary)', fontSize: 12 }}>
      <ImageIcon size={22} aria-hidden />
      {url ? 'Gambar tidak bisa dimuat' : 'Gambar header'}
    </div>
  )
}

const BUTTON_ICON = { QUICK_REPLY: Reply, URL: ExternalLink, PHONE_NUMBER: Phone } as const

/**
 * A template as the customer sees it in WhatsApp: header, body, footer with a timestamp, buttons
 * under the bubble. Built from app tokens only, so it follows light and dark mode.
 */
export default function WhatsAppPreview({ data, label }: { data: WhatsAppPreviewData, label?: string }) {
  const examples = data.examples ?? {}
  const empty = !data.body.trim() && !data.headerText.trim() && data.headerType !== 'image'
  return (
    <div aria-label={label ?? 'Preview pesan WhatsApp'} style={{
      borderRadius: 12, border: '1px solid var(--color-border)', padding: '18px 14px',
      backgroundColor: 'var(--color-surface-alt)',
      backgroundImage: 'radial-gradient(var(--color-border) 1px, transparent 1.2px)', backgroundSize: '14px 14px',
    }}>
      <div style={{ maxWidth: 340 }}>
        <div style={{
          background: 'var(--color-surface)', border: '1px solid var(--color-border)', boxShadow: 'var(--shadow-sm)',
          borderRadius: data.buttons.length ? '4px 12px 0 0' : '4px 12px 12px 12px', padding: 6,
        }}>
          {data.headerType === 'image' && <HeaderImage url={data.headerUrl.trim()} />}
          <div style={{ padding: '4px 6px 2px' }}>
            {data.headerType === 'text' && data.headerText.trim() && (
              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', marginBottom: 4 }}>{data.headerText}</div>
            )}
            <div style={{ fontSize: 13.5, lineHeight: 1.45, color: 'var(--color-text-primary)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {empty ? <span style={{ color: 'var(--color-text-secondary)' }}>Isi pesan akan tampil di sini.</span> : renderBody(data.body, examples)}
            </div>
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, marginTop: 4 }}>
              <div style={{ flex: 1, fontSize: 12, color: 'var(--color-text-secondary)', overflowWrap: 'anywhere' }}>{data.footer.trim()}</div>
              <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', flexShrink: 0 }}>10.24</div>
            </div>
          </div>
        </div>
        {data.buttons.map((b, i) => {
          const Icon = BUTTON_ICON[b.type]
          const last = i === data.buttons.length - 1
          return (
            <div key={i} style={{
              background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderTop: 'none',
              borderRadius: last ? '0 0 12px 12px' : 0, padding: '9px 10px',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)',
            }}>
              <Icon size={14} color="var(--color-primary-hover)" aria-hidden />
              {b.text.trim() || <span style={{ color: 'var(--color-text-secondary)', fontWeight: 400 }}>Label tombol</span>}
            </div>
          )
        })}
      </div>
    </div>
  )
}
