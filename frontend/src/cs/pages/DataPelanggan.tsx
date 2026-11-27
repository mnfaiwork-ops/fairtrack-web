import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Search, Phone, Copy, X, AlertTriangle, ChevronLeft, ChevronRight, Plus, Pencil } from 'lucide-react'
import { message } from '../../web/tauri/plugin-dialog'
import {
  searchCustomers, countCustomers, getCustomerDetail, findCustomerByPhone, addCustomer, updateCustomer,
  CUSTOMERS_PAGE_SIZE,
  type CustomerListRow, type CustomerDetail, type CustomerSearchFilters, type CustomerInput,
} from '../lib/customersQueries'
import Select from '../../components/Select'
import { cardStyle, inputStyle, primaryBtnStyle, ghostBtnStyle, labelStyle } from '../../lib/styles'
import CardTable from '../components/mobile/CardTable'

const SEGMENT_LABELS: Record<string, string> = {
  new_customer: 'New Customer', developing: 'Developing', active: 'Active',
  loyal: 'Loyal', at_risk: 'At-Risk', lost: 'Lost',
}

function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

function CustomerDrawer({ id, onClose, onEdit }: { id: number, onClose: () => void, onEdit: (detail: CustomerDetail) => void }) {
  const [detail, setDetail] = useState<CustomerDetail | null>(null)

  useEffect(() => { getCustomerDetail(id).then(setDetail) }, [id])

  if (!detail) return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.3)', zIndex: 1000 }} onClick={onClose} />
  )

  const c = detail.customer

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000 }}>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(15,23,42,0.3)' }} onClick={onClose} />
      <div style={{
        position: 'absolute', top: 0, right: 0, height: '100%', width: 'min(480px, 100vw)', background: 'var(--color-surface)',
        boxShadow: 'var(--shadow)', overflowY: 'auto', padding: 24,
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 18 }}>
          <div>
            <h2 style={{ fontSize: 18, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 4px' }}>{c.customer_name}</h2>
            <div className="font-mono" style={{ fontSize: 13, color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Phone size={12} />{c.customer_phone}
              <button onClick={() => navigator.clipboard.writeText(c.customer_phone ?? '')} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}><Copy size={12} /></button>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button onClick={() => onEdit(detail)} title="Edit customer" style={{ border: '1px solid var(--color-border)', background: 'var(--color-surface)', borderRadius: 9, width: 34, height: 34, cursor: 'pointer', color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Pencil size={15} /></button>
            <button onClick={onClose} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}><X size={20} /></button>
          </div>
        </div>

        <Section title="Alamat">
          <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'flex-start', gap: 6 }}>
            <span style={{ flex: 1 }}>{c.customer_address || '—'}</span>
            {c.customer_address && <button onClick={() => navigator.clipboard.writeText(c.customer_address ?? '')} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex', flexShrink: 0 }}><Copy size={12} /></button>}
          </div>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 4 }}>{c.customer_district}</div>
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

        <Section title="Riwayat Kontak">
          {detail.contactHistory.length === 0 ? <Empty /> : (
            <CardTable><table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
              <tbody>
                {detail.contactHistory.map((h, i) => (
                  <tr key={i} style={{ borderTop: i > 0 ? '1px solid var(--color-border)' : 'none' }}>
                    <td style={{ padding: '6px 4px', color: 'var(--color-text-secondary)' }}>{h.date.slice(0, 10)}</td>
                    <td style={{ padding: '6px 4px' }}>{h.channel === 'everpro' ? 'Everpro' : h.channel === 'organic_wa' ? 'Organic WA' : '—'}</td>
                    <td style={{ padding: '6px 4px', color: 'var(--color-text-secondary)' }}>{h.stage}</td>
                  </tr>
                ))}
              </tbody>
            </table></CardTable>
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
            <CardTable><table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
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
            </table></CardTable>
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

        {detail.todos.length > 0 && (
          <Section title="To Do Aktif">
            {detail.todos.map(t => (
              <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                <span>{t.title}</span><span style={{ color: 'var(--color-text-secondary)' }}>{t.deadline ?? '—'}</span>
              </div>
            ))}
          </Section>
        )}
      </div>
    </div>
  )
}

interface CustomerFormValues extends CustomerInput {}

function CustomerFormDialog({ initial, excludeId, onSaved, onCancel }: {
  initial?: Partial<CustomerFormValues>
  excludeId?: number
  onSaved: () => void
  onCancel: () => void
}) {
  const [name, setName] = useState(initial?.customer_name ?? '')
  const [phone, setPhone] = useState(initial?.customer_phone ?? '')
  const [address, setAddress] = useState(initial?.customer_address ?? '')
  const [district, setDistrict] = useState(initial?.customer_district ?? '')
  const [brand, setBrand] = useState<'amura' | 'reglow' | ''>(initial?.brand ?? '')
  const [saving, setSaving] = useState(false)
  const canSave = name.trim() !== '' && phone.trim() !== '' && brand !== '' && !saving

  async function handleSave() {
    if (!canSave) return
    const selectedBrand = brand as 'amura' | 'reglow'
    setSaving(true)
    try {
      const existing = await findCustomerByPhone(phone)
      if (existing && existing.id !== excludeId) {
        await message(`Nomor HP ini sudah terdaftar atas nama "${existing.customer_name ?? '—'}". Gunakan Edit di customer tersebut kalau mau update data.`, { title: 'Nomor HP sudah ada', kind: 'warning' })
        return
      }
      const input: CustomerInput = { customer_name: name, customer_phone: phone, customer_address: address, customer_district: district, brand: selectedBrand }
      if (excludeId) await updateCustomer(excludeId, input)
      else await addCustomer(input)
      onSaved()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }} onClick={onCancel}>
      <div style={{ ...cardStyle, width: 'min(420px, calc(100vw - 32px))', padding: 24 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 18 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>{excludeId ? 'Edit Customer' : 'Tambah Customer'}</h2>
          <button onClick={onCancel} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}><X size={18} /></button>
        </div>

        <label style={labelStyle}>Nama</label>
        <input value={name} onChange={e => setName(e.target.value)} style={{ ...inputStyle, height: 44, marginBottom: 14 }} placeholder="Nama customer" />

        <label style={labelStyle}>No. HP</label>
        <input value={phone} onChange={e => setPhone(e.target.value)} style={{ ...inputStyle, height: 44, marginBottom: 14 }} placeholder="08xxxxxxxxxx" />

        <label style={labelStyle}>Brand</label>
        <Select value={brand} onChange={v => setBrand(v as 'amura' | 'reglow' | '')} style={{ marginBottom: 14 }} placeholder="Pilih brand...">
          <option value="">Pilih brand...</option>
          <option value="amura">Amura</option>
          <option value="reglow">Reglow</option>
        </Select>

        <label style={labelStyle}>Alamat</label>
        <input value={address} onChange={e => setAddress(e.target.value)} style={{ ...inputStyle, height: 44, marginBottom: 14 }} placeholder="Opsional" />

        <label style={labelStyle}>District</label>
        <input value={district} onChange={e => setDistrict(e.target.value)} style={{ ...inputStyle, height: 44, marginBottom: 20 }} placeholder="Opsional" />

        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCancel} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center' }}>Batal</button>
          <button onClick={handleSave} disabled={!canSave} style={{ ...primaryBtnStyle, flex: 1, opacity: canSave ? 1 : 0.5, cursor: canSave ? 'pointer' : 'not-allowed' }}>
            {saving ? 'Menyimpan...' : 'Simpan'}
          </button>
        </div>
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

export default function DataPelanggan() {
  const [searchParams] = useSearchParams()
  const [query, setQuery] = useState(searchParams.get('phone') ?? '')
  const [brand, setBrand] = useState<'amura' | 'reglow' | ''>('')
  const [segment, setSegment] = useState('')
  const [hasReturnAlert, setHasReturnAlert] = useState(false)
  const [hasOpenOnboarding, setHasOpenOnboarding] = useState(false)
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const [rows, setRows] = useState<CustomerListRow[]>([])
  const [loading, setLoading] = useState(true)
  const [detailId, setDetailId] = useState<number | null>(null)
  const [detailRefreshKey, setDetailRefreshKey] = useState(0)
  const [showAdd, setShowAdd] = useState(false)
  const [editingCustomer, setEditingCustomer] = useState<CustomerDetail | null>(null)

  async function load() {
    setLoading(true)
    const filters: CustomerSearchFilters = {
      brand: brand || undefined,
      rfmSegment: segment || undefined,
      hasReturnAlert: hasReturnAlert || undefined,
      hasOpenOnboarding: hasOpenOnboarding || undefined,
    }
    const [rowsResult, countResult] = await Promise.all([
      searchCustomers(query, filters, page),
      countCustomers(query, filters),
    ])
    setRows(rowsResult)
    setTotal(countResult)
    setLoading(false)
  }

  useEffect(() => {
    const t = setTimeout(load, 200)
    return () => clearTimeout(t)
  }, [query, brand, segment, hasReturnAlert, hasOpenOnboarding, page])

  const pageCount = Math.max(1, Math.ceil(total / CUSTOMERS_PAGE_SIZE))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: 1 }}>
          <Search size={16} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
          <input
            value={query}
            onChange={e => { setQuery(e.target.value); setPage(0) }}
            placeholder="Cari nama, HP, atau alamat..."
            style={{ ...inputStyle, height: 50, paddingLeft: 40, fontSize: 15 }}
          />
        </div>
        <button onClick={() => setShowAdd(true)} style={{ ...primaryBtnStyle, height: 50 }}>
          <Plus size={16} /> Tambah Customer
        </button>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <Select value={brand} onChange={v => { setBrand(v as 'amura' | 'reglow' | ''); setPage(0) }} style={{ width: 140 }}>
          <option value="">Semua Brand</option>
          <option value="amura">Amura</option>
          <option value="reglow">Reglow</option>
        </Select>
        <Select value={segment} onChange={v => { setSegment(v); setPage(0) }} style={{ width: 170 }}>
          <option value="">Semua Segmen</option>
          {Object.entries(SEGMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <button onClick={() => { setHasReturnAlert(v => !v); setPage(0) }} style={{
          height: 40, padding: '0 12px', borderRadius: 10, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
          border: hasReturnAlert ? 'none' : '1px solid var(--color-border)',
          background: hasReturnAlert ? 'var(--color-danger)' : 'var(--color-surface)',
          color: hasReturnAlert ? '#fff' : 'var(--color-text-primary)',
        }}>Ada Return Alert</button>
        <button onClick={() => { setHasOpenOnboarding(v => !v); setPage(0) }} style={{
          height: 40, padding: '0 12px', borderRadius: 10, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
          border: hasOpenOnboarding ? 'none' : '1px solid var(--color-border)',
          background: hasOpenOnboarding ? 'var(--color-primary)' : 'var(--color-surface)',
          color: hasOpenOnboarding ? '#fff' : 'var(--color-text-primary)',
        }}>Ada Onboarding Aktif</button>
      </div>

      <div style={{ ...cardStyle, padding: 4 }}>
        {loading ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-secondary)' }}>Memuat...</div>
        ) : rows.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Tidak ada customer ditemukan.</div>
        ) : (
          <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Nama</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>HP</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>District</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>R · F · M</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Order / Spend</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Last Order</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}></th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '10px' }}>
                    <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.customer_name}</div>
                    {r.rfm_segment && <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--color-primary)' }}>{SEGMENT_LABELS[r.rfm_segment]}</span>}
                  </td>
                  <td className="font-mono" style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.customer_phone}</td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.customer_district}</td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.rfm_r ?? '–'} · {r.rfm_f ?? '–'} · {r.rfm_m ?? '–'}</td>
                  <td style={{ padding: '10px' }}>{r.total_orders} · {rupiah(r.total_spend)}</td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.last_order_at?.slice(0, 10) ?? '—'}</td>
                  <td style={{ padding: '10px' }}>
                    <button onClick={() => setDetailId(r.id)} style={{
                      border: '1px solid var(--color-border)', background: 'var(--color-surface)', borderRadius: 8, padding: '5px 10px',
                      fontSize: 12, fontWeight: 600, color: 'var(--color-text-primary)', cursor: 'pointer', fontFamily: 'inherit',
                    }}>Detail</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></CardTable>
        )}
      </div>

      {!loading && rows.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--color-text-secondary)' }}>
          <span>
            {page * CUSTOMERS_PAGE_SIZE + 1}–{page * CUSTOMERS_PAGE_SIZE + rows.length} dari {total}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0} style={{
              display: 'flex', alignItems: 'center', gap: 4, height: 32, padding: '0 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
              cursor: page === 0 ? 'default' : 'pointer', fontFamily: 'inherit',
              border: '1px solid var(--color-border)', background: 'var(--color-surface)',
              color: page === 0 ? 'var(--color-text-muted)' : 'var(--color-text-primary)', opacity: page === 0 ? 0.5 : 1,
            }}><ChevronLeft size={14} />Prev</button>
            <span>Hal</span>
            <input
              type="number" min={1} max={pageCount} value={page + 1}
              onChange={e => {
                const n = Number(e.target.value)
                if (n >= 1 && n <= pageCount) setPage(n - 1)
              }}
              style={{
                width: 48, height: 32, textAlign: 'center', borderRadius: 8, fontSize: 12, fontFamily: 'inherit',
                border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text-primary)',
              }}
            />
            <span>/ {pageCount}</span>
            <button onClick={() => setPage(p => Math.min(pageCount - 1, p + 1))} disabled={page >= pageCount - 1} style={{
              display: 'flex', alignItems: 'center', gap: 4, height: 32, padding: '0 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
              cursor: page >= pageCount - 1 ? 'default' : 'pointer', fontFamily: 'inherit',
              border: '1px solid var(--color-border)', background: 'var(--color-surface)',
              color: page >= pageCount - 1 ? 'var(--color-text-muted)' : 'var(--color-text-primary)', opacity: page >= pageCount - 1 ? 0.5 : 1,
            }}>Next<ChevronRight size={14} /></button>
          </div>
        </div>
      )}

      {detailId && (
        <CustomerDrawer
          key={`${detailId}:${detailRefreshKey}`}
          id={detailId}
          onClose={() => setDetailId(null)}
          onEdit={detail => setEditingCustomer(detail)}
        />
      )}

      {showAdd && (
        <CustomerFormDialog
          onSaved={() => { setShowAdd(false); load() }}
          onCancel={() => setShowAdd(false)}
        />
      )}

      {editingCustomer && (
        <CustomerFormDialog
          excludeId={editingCustomer.customer.id}
          initial={{
            customer_name: editingCustomer.customer.customer_name ?? '',
            customer_phone: editingCustomer.customer.customer_phone ?? '',
            customer_address: editingCustomer.customer.customer_address ?? '',
            customer_district: editingCustomer.customer.customer_district ?? '',
            brand: (editingCustomer.customer.brand as 'amura' | 'reglow' | null) ?? 'amura',
          }}
          onSaved={() => { setEditingCustomer(null); setDetailRefreshKey(k => k + 1); load() }}
          onCancel={() => setEditingCustomer(null)}
        />
      )}
    </div>
  )
}
