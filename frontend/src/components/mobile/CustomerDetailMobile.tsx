import { useState, type ReactNode } from 'react'
import { AlertTriangle, Check, ChevronLeft, Copy } from 'lucide-react'
import { LABEL_TEXT } from '../../lib/btyd/btydQueries'
import type { CustomerDetail } from '../../lib/customersQueries'
import { MBadge, MGrid, MList, MRow, mBtn, mCard } from './ui'

const SEGMENT: Record<string, { label: string, bg: string, fg: string }> = {
  new_customer: { label: 'New Customer', bg: 'var(--color-seg-new-bg)', fg: 'var(--color-seg-new-fg)' },
  developing: { label: 'Developing', bg: 'var(--color-seg-developing-bg)', fg: 'var(--color-seg-developing-fg)' },
  active: { label: 'Active', bg: 'var(--color-seg-active-bg)', fg: 'var(--color-seg-active-fg)' },
  loyal: { label: 'Loyal', bg: 'var(--color-seg-loyal-bg)', fg: 'var(--color-seg-loyal-fg)' },
  at_risk: { label: 'At-Risk', bg: 'var(--color-seg-at-risk-bg)', fg: 'var(--color-seg-at-risk-fg)' },
  lost: { label: 'Lost', bg: 'var(--color-seg-lost-bg)', fg: 'var(--color-seg-lost-fg)' },
}

function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

function initials(name: string | null): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase()
}

function channelLabel(ch: string | null): string {
  return ch === 'everpro' ? 'Everpro' : ch === 'kirimdev' ? 'Kirimdev' : ch === 'organic_wa' ? 'Organic WA' : '—'
}

function CopyButton({ text, label, children }: { text: string, label: string, children?: ReactNode }) {
  const [copied, setCopied] = useState(false)
  return (
    <button type="button" aria-label={label} onClick={async () => {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    }} style={{ ...mBtn, flexShrink: 0, padding: children ? '0 14px' : 0, width: children ? undefined : 44, color: copied ? 'var(--color-success)' : 'var(--color-text-secondary)' }}>
      {copied ? <Check size={16} /> : <Copy size={16} />}{children && (copied ? 'Disalin' : children)}
    </button>
  )
}

function Group({ title, children }: { title: string, children: ReactNode }) {
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <h2 style={{ margin: 0, padding: '0 4px', fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)' }}>{title}</h2>
      {children}
    </section>
  )
}

function Empty() {
  return <div style={{ ...mCard, padding: 14, fontSize: 13, color: 'var(--color-text-secondary)' }}>Tidak ada data.</div>
}

function statusTone(status: string) {
  return /sudah|done|selesai/i.test(status)
    ? { bg: 'var(--color-success-subtle)', fg: 'var(--color-success)' }
    : /skip/i.test(status)
      ? { bg: 'var(--color-warning-subtle)', fg: 'var(--color-text-primary)' }
      : { bg: 'var(--color-surface-alt)', fg: 'var(--color-text-secondary)' }
}

/** Detail customer di HP: satu layar penuh (bukan drawer), return alert paling atas. */
export default function CustomerDetailMobile({ detail, onClose }: { detail: CustomerDetail, onClose: () => void }) {
  const c = detail.customer
  const seg = c.rfm_segment ? SEGMENT[c.rfm_segment] : null
  const steps = [
    ...detail.onboarding.map(o => ({ label: `Onboarding Day ${o.stage}`, status: String(o.status) })),
    ...detail.followUps.map(f => ({ label: `Follow Up Day ${f.stage}`, status: String(f.status) })),
  ]

  return (
    <div role="dialog" aria-modal="true" aria-label={`Detail ${c.customer_name}`} style={{
      position: 'fixed', inset: 0, zIndex: 1000, background: 'var(--color-bg)', overflowY: 'auto',
      paddingBottom: 'env(safe-area-inset-bottom)',
    }}>
      <div style={{ position: 'sticky', top: 0, zIndex: 1, display: 'flex', alignItems: 'center', height: 52, padding: '0 8px', paddingTop: 'env(safe-area-inset-top)', background: 'var(--color-bg)' }}>
        <button type="button" onClick={onClose} autoFocus style={{ display: 'flex', alignItems: 'center', gap: 2, minHeight: 44, padding: '0 10px', border: 'none', borderRadius: 12, background: 'transparent', color: 'var(--color-primary)', fontFamily: 'inherit', fontSize: 15, fontWeight: 600, cursor: 'pointer' }}>
          <ChevronLeft size={20} /> Kembali
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 20, padding: '4px 16px 40px', maxWidth: 560, margin: '0 auto' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '0 4px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <span aria-hidden="true" style={{ width: 56, height: 56, flexShrink: 0, borderRadius: 28, background: seg?.bg ?? 'var(--color-surface-alt)', color: seg?.fg ?? 'var(--color-text-secondary)', fontSize: 20, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{initials(c.customer_name)}</span>
            <div style={{ minWidth: 0 }}>
              <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>{c.customer_name}</h1>
              {seg
                ? <span style={{ display: 'inline-block', marginTop: 4 }}><MBadge bg={seg.bg} fg={seg.fg}>{seg.label}</MBadge></span>
                : <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Belum tersegmentasi</span>}
            </div>
          </div>
          {c.customer_phone && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="font-mono" style={{ flex: 1, fontSize: 14, color: 'var(--color-text-secondary)' }}>{c.customer_phone}</span>
              <CopyButton text={c.customer_phone} label="Salin nomor HP">Salin</CopyButton>
            </div>
          )}
        </div>

        {detail.returnAlerts.length > 0 && (
          <section style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '14px 16px', borderRadius: 16, background: 'var(--color-danger-subtle)', border: '1px solid var(--color-danger)' }}>
            <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 700, color: 'var(--color-danger)' }}>
              <AlertTriangle size={16} /> Return alert aktif
            </h2>
            {detail.returnAlerts.map(ra => (
              <p key={ra.id} style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--color-text-primary)' }}>{ra.category}{ra.reason_return ? ` · ${ra.reason_return}` : ''}</p>
            ))}
          </section>
        )}

        <MGrid cols={3}>
          <div style={{ ...mCard, padding: 12 }}>
            <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>Order</div>
            <div style={{ marginTop: 4, fontSize: 18, fontWeight: 700, color: 'var(--color-text-primary)' }}>{c.total_orders}</div>
          </div>
          <div style={{ ...mCard, padding: 12 }}>
            <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>Total spend</div>
            <div style={{ marginTop: 4, fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>{rupiah(c.total_spend)}</div>
          </div>
          <div style={{ ...mCard, padding: 12 }}>
            <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>Beli lagi</div>
            <div style={{ marginTop: 4, fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>{c.btyd_label ? LABEL_TEXT[c.btyd_label] : '—'}</div>
            {c.btyd_p_alive !== null && <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>aktif {Math.round(c.btyd_p_alive * 100)}%</div>}
          </div>
        </MGrid>

        <Group title="Info">
          <MList>
            <MRow first>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Alamat</div>
                <div style={{ marginTop: 2, fontSize: 14, lineHeight: 1.5, color: 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>{c.customer_address || '—'}</div>
                {c.customer_district && <div style={{ marginTop: 2, fontSize: 13, color: 'var(--color-text-secondary)' }}>{c.customer_district}</div>}
              </div>
              {c.customer_address && <CopyButton text={c.customer_address} label="Salin alamat" />}
            </MRow>
            <MRow>
              <span style={{ flex: 1, fontSize: 14, color: 'var(--color-text-secondary)' }}>CS saat ini</span>
              <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--color-text-primary)' }}>{c.current_cs ?? '—'}</span>
            </MRow>
            <MRow>
              <span style={{ flex: 1, fontSize: 14, color: 'var(--color-text-secondary)' }}>Order terakhir</span>
              <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--color-text-primary)' }}>{c.last_order_at?.slice(0, 10) ?? '—'}</span>
            </MRow>
          </MList>
        </Group>

        <Group title="Segmentasi RFM">
          <MGrid cols={3}>
            {([['Recency', c.rfm_r], ['Frequency', c.rfm_f], ['Monetary', c.rfm_m]] as const).map(([label, v]) => (
              <div key={label} style={{ ...mCard, padding: 10, textAlign: 'center' }}>
                <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-text-primary)' }}>{v ?? '–'}</div>
                <div style={{ marginTop: 2, fontSize: 11, color: 'var(--color-text-secondary)' }}>{label}</div>
              </div>
            ))}
          </MGrid>
        </Group>

        <Group title="Onboarding dan Follow Up">
          {steps.length === 0 ? <Empty /> : (
            <MList>
              {steps.map((s, i) => {
                const tone = statusTone(s.status)
                return (
                  <MRow key={i} first={i === 0}>
                    <span style={{ flex: 1, fontSize: 14, color: 'var(--color-text-primary)' }}>{s.label}</span>
                    <MBadge bg={tone.bg} fg={tone.fg}>{s.status}</MBadge>
                  </MRow>
                )
              })}
            </MList>
          )}
        </Group>

        <Group title="Riwayat order">
          {detail.orders.length === 0 ? <Empty /> : (
            <MList>
              {detail.orders.map((o, i) => (
                <MRow key={i} first={i === 0} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--color-text-primary)' }}>{o.order_at?.slice(0, 10) ?? '—'}</span>
                    <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>{o.total != null ? rupiah(o.total) : '—'}</span>
                  </div>
                  {o.product_summary && <div style={{ fontSize: 13, lineHeight: 1.45, color: 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>{o.product_summary}</div>}
                  <div className="font-mono" style={{ fontSize: 12, color: 'var(--color-text-secondary)', overflowWrap: 'anywhere' }}>{o.order_id}</div>
                </MRow>
              ))}
            </MList>
          )}
        </Group>

        <Group title="Riwayat kontak">
          {detail.contactHistory.length === 0 ? <Empty /> : (
            <MList>
              {detail.contactHistory.map((h, i) => (
                <MRow key={i} first={i === 0}>
                  <span style={{ width: 84, flexShrink: 0, fontSize: 13, color: 'var(--color-text-secondary)' }}>{h.date.slice(0, 10)}</span>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600, color: 'var(--color-text-primary)' }}>{channelLabel(h.channel)}</span>
                  <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>{h.stage}</span>
                </MRow>
              ))}
            </MList>
          )}
        </Group>
      </div>
    </div>
  )
}
