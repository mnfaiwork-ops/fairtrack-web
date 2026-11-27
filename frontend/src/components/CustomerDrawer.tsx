import { useEffect, useState } from 'react'
import { Phone, Copy, X, AlertTriangle } from 'lucide-react'
import { LABEL_TEXT } from '../lib/btyd/btydQueries'
import { getCustomerDetail, type CustomerDetail } from '../lib/customersQueries'
import { useNarrow } from '../lib/useNarrow'
import CustomerDetailMobile from './mobile/CustomerDetailMobile'

const SEGMENT_LABELS: Record<string, string> = {
  new_customer: 'New Customer', developing: 'Developing', active: 'Active',
  loyal: 'Loyal', at_risk: 'At-Risk', lost: 'Lost',
}

function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

export default function CustomerDrawer({ id, onClose }: { id: number, onClose: () => void }) {
  const [detail, setDetail] = useState<CustomerDetail | null>(null)
  const narrow = useNarrow()

  useEffect(() => { getCustomerDetail(id).then(setDetail) }, [id])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!detail) return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.3)', zIndex: 1000 }} onClick={onClose} />
  )

  // Layar sempit (desain HP v2): layar penuh, bukan drawer.
  if (narrow) return <CustomerDetailMobile detail={detail} onClose={onClose} />

  const c = detail.customer

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000 }}>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(15,23,42,0.3)' }} onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label={`Detail ${c.customer_name}`} style={{
        position: 'absolute', top: 0, right: 0, height: '100%', width: 'min(480px, 100vw)', boxSizing: 'border-box', background: 'var(--color-surface)',
        boxShadow: 'var(--shadow)', overflowY: 'auto', padding: 'clamp(16px, 5vw, 24px)',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 18 }}>
          <div style={{ minWidth: 0 }}>
            <h2 style={{ fontSize: 18, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 4px', overflowWrap: 'anywhere' }}>{c.customer_name}</h2>
            <div className="font-mono" style={{ fontSize: 13, color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Phone size={12} />{c.customer_phone}
              <button onClick={() => navigator.clipboard.writeText(c.customer_phone ?? '')} aria-label="Salin nomor HP" style={{ width: 36, height: 36, border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Copy size={14} /></button>
            </div>
          </div>
          <button onClick={onClose} aria-label="Tutup detail" autoFocus style={{ width: 44, height: 44, flexShrink: 0, margin: '-10px -10px 0 0', border: 'none', borderRadius: 10, background: 'transparent', cursor: 'pointer', color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><X size={20} /></button>
        </div>

        <Section title="Alamat">
          <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'flex-start', gap: 6 }}>
            <span style={{ flex: 1 }}>{c.customer_address || '—'}</span>
            {c.customer_address && <button onClick={() => navigator.clipboard.writeText(c.customer_address ?? '')} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex', flexShrink: 0 }}><Copy size={12} /></button>}
          </div>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 4 }}>{c.customer_district}</div>
        </Section>

        <Section title="CS Saat Ini">
          <div style={{ fontSize: 13, color: 'var(--color-text-primary)', fontWeight: 600 }}>{c.current_cs ?? '—'}</div>
        </Section>

        <Section title="Segmentasi RFM">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            {c.rfm_segment ? (
              <span style={{ padding: '4px 10px', borderRadius: 8, fontSize: 12, fontWeight: 700, background: 'var(--color-primary-subtle)', color: 'var(--color-primary)' }}>{SEGMENT_LABELS[c.rfm_segment] ?? c.rfm_segment}</span>
            ) : <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Belum tersegmentasi</span>}
          </div>
          <div style={{ display: 'flex', gap: 16, fontSize: 12, color: 'var(--color-text-secondary)' }}>
            <span>R: <strong>{c.rfm_r ?? '–'}</strong></span>
            <span>F: <strong>{c.rfm_f ?? '–'}</strong></span>
            <span>M: <strong>{c.rfm_m ?? '–'}</strong></span>
            <span>Total: <strong>{c.total_orders} order, {rupiah(c.total_spend)}</strong></span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 4 }}>Last order: {c.last_order_at?.slice(0, 10) ?? '—'}</div>
        </Section>

        <Section title="Peluang Beli Lagi">
          {c.btyd_label ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>
              <span style={{ padding: '4px 10px', borderRadius: 8, fontSize: 12, fontWeight: 700, background: 'var(--color-primary-subtle)', color: 'var(--color-primary)' }}>{LABEL_TEXT[c.btyd_label]}</span>
              {c.btyd_p_alive !== null && <span>Peluang masih aktif: <strong>{Math.round(c.btyd_p_alive * 100)}%</strong></span>}
            </div>
          ) : <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Belum dihitung</span>}
        </Section>

        <Section title="Riwayat Kontak">
          {detail.contactHistory.length === 0 ? <Empty /> : (
            <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
              <tbody>
                {detail.contactHistory.map((h, i) => (
                  <tr key={i} style={{ borderTop: i > 0 ? '1px solid var(--color-border)' : 'none' }}>
                    <td style={{ padding: '6px 4px', color: 'var(--color-text-secondary)' }}>{h.date.slice(0, 10)}</td>
                    <td style={{ padding: '6px 4px' }}>{h.channel === 'everpro' ? 'Everpro' : h.channel === 'kirimdev' ? 'Kirimdev' : h.channel === 'organic_wa' ? 'Organic WA' : '—'}</td>
                    <td style={{ padding: '6px 4px', color: 'var(--color-text-secondary)' }}>{h.stage}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>

        <Section title="Onboarding & Follow Up">
          {detail.onboarding.length === 0 && detail.followUps.length === 0 ? <Empty /> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {detail.onboarding.map((o, i) => (
                <div key={`ob${i}`} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                  <span>Onboarding Day {o.stage}</span><span style={{ color: 'var(--color-text-secondary)' }}>{o.status}</span>
                </div>
              ))}
              {detail.followUps.map((f, i) => (
                <div key={`fu${i}`} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                  <span>Follow Up Day {f.stage}</span><span style={{ color: 'var(--color-text-secondary)' }}>{f.status}</span>
                </div>
              ))}
            </div>
          )}
        </Section>

        <Section title="Riwayat Order">
          {detail.orders.length === 0 ? <Empty /> : (
            <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
              <tbody>
                {detail.orders.map((o, i) => (
                  <tr key={i} style={{ borderTop: i > 0 ? '1px solid var(--color-border)' : 'none' }}>
                    <td className="font-mono" style={{ padding: '6px 4px', color: 'var(--color-text-secondary)' }}>{o.order_id}</td>
                    <td style={{ padding: '6px 4px', color: 'var(--color-text-secondary)' }}>{o.order_at?.slice(0, 10)}</td>
                    <td style={{ padding: '6px 4px', maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={o.product_summary ?? ''}>{o.product_summary}</td>
                    <td style={{ padding: '6px 4px' }}>{o.total != null ? rupiah(o.total) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>

        {detail.returnAlerts.length > 0 && (
          <Section title="Return Alert Aktif">
            {detail.returnAlerts.map(ra => (
              <div key={ra.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '9px 12px', background: 'var(--color-danger-subtle)', borderRadius: 9, marginBottom: 6 }}>
                <AlertTriangle size={13} color="var(--color-danger)" style={{ flexShrink: 0, marginTop: 1 }} />
                <span style={{ fontSize: 12, color: 'var(--color-danger)' }}>{ra.category}{ra.reason_return ? ` — ${ra.reason_return}` : ''}</span>
              </div>
            ))}
          </Section>
        )}
      </div>
    </div>
  )
}

function Section({ title, children }: { title: string, children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 20 }}>
      <h3 style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--color-text-muted)', margin: '0 0 8px' }}>{title}</h3>
      {children}
    </div>
  )
}

function Empty() {
  return <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Tidak ada data.</div>
}
