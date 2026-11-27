import { useEffect, useState } from 'react'
import { checkAchievements } from '../lib/achievements'
import { AlertTriangle, Phone, Pencil, Trash2, X, Search, ChevronLeft, ChevronRight } from 'lucide-react'
import {
  getTodayEntries, getEntriesByDate, getTodaySummary, getSummaryByDate,
  addEntry, updateEntry, deleteEntry, searchCustomerForTracker,
  todayStr, type TrackerEntry, type TrackerStatus, type CustomerSuggestion,
} from '../lib/trackerQueries'
import TrackerStatusBadge, { STATUS_META, STATUS_ORDER } from '../components/TrackerStatusBadge'
import Select from '../../components/Select'
import DatePicker from '../../components/DatePicker'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle, infoBoxStyle, labelStyle } from '../../lib/styles'
import {
  searchCustomerForDeadFlag, getDeadCustomerByCustomerId, upsertDeadCustomer, updateDeadCustomerStatus,
  listDeadCustomers, countDeadCustomers, DEAD_CUSTOMERS_PAGE_SIZE,
  type DeadCustomerRow, type DeadCustomerSuggestion, type DeadCustomerCategory, type DeadCustomerStatus,
} from '../lib/deadCustomerQueries'
import { DEAD_STATUS_ORDER, DEAD_STATUS_META } from '../components/DeadCustomerStatusBadge'
import CardTable from '../components/mobile/CardTable'
import { MSegmented } from '../components/mobile/ui'
import { useNarrow } from '../lib/useNarrow'

export const DEAD_CATEGORY_LABELS: Record<DeadCustomerCategory, string> = {
  produk_nggak_cocok: 'Produk Nggak Cocok',
  purging_parah: 'Purging Parah',
  pindah_brand: 'Pindah Brand',
  nggak_ada_respon: 'Nggak Ada Respon',
  pindah_marketplace: 'Pindah ke Marketplace',
  lainnya: 'Alasan Lain',
}

function StatChips({ summary }: { summary: Record<string, number> }) {
  const total = Object.values(summary).reduce((a, b) => a + b, 0)
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      {STATUS_ORDER.filter(s => summary[s]).map(s => (
        <span key={s} style={{
          display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600,
          color: STATUS_META[s].color, background: STATUS_META[s].bg, padding: '5px 10px', borderRadius: 8,
        }}>{STATUS_META[s].label}: {summary[s]}</span>
      ))}
      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-primary)', marginLeft: 'auto' }}>Total: {total} entri</span>
    </div>
  )
}

const SOURCE_LABEL: Record<TrackerEntry['source'], string> = {
  manual: 'Manual',
  onboarding: 'Onboarding',
  follow_up: 'Follow Up',
  todo: 'To Do',
  return_alert: 'Return Alert',
  winback: 'Winback',
  cltv: 'CLTV',
}

function EntryTable({ entries, onEdit, onDelete }: {
  entries: TrackerEntry[]
  onEdit: (e: TrackerEntry) => void
  onDelete: (e: TrackerEntry) => void
}) {
  if (entries.length === 0) {
    return <div style={{ padding: 32, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Belum ada aktivitas pada tanggal ini.</div>
  }
  return (
    <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
      <thead>
        <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
          <th style={{ padding: '8px 10px', fontWeight: 600 }}>Customer</th>
          <th style={{ padding: '8px 10px', fontWeight: 600 }}>Sumber</th>
          <th style={{ padding: '8px 10px', fontWeight: 600 }}>Channel</th>
          <th style={{ padding: '8px 10px', fontWeight: 600 }}>Status</th>
          <th style={{ padding: '8px 10px', fontWeight: 600 }}>Catatan</th>
          <th style={{ padding: '8px 10px', fontWeight: 600 }}></th>
        </tr>
      </thead>
      <tbody>
        {entries.map(e => (
          <tr key={e.id} style={{ borderTop: '1px solid var(--color-border)' }}>
            <td style={{ padding: '10px' }}>
              <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{e.customer_name}</div>
              {e.customer_phone && (
                <span className="font-mono" style={{ fontSize: 12, color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Phone size={11} />{e.customer_phone}
                </span>
              )}
            </td>
            <td style={{ padding: '10px' }}>
              <span style={{
                padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700,
                background: e.source === 'manual' ? 'var(--color-surface-alt)' : 'var(--color-primary-subtle)',
                color: e.source === 'manual' ? 'var(--color-text-secondary)' : 'var(--color-primary)',
              }}>{SOURCE_LABEL[e.source]}</span>
            </td>
            <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{e.channel === 'organic_wa' ? 'Organic WA' : e.channel === 'everpro' ? 'Everpro' : '—'}</td>
            <td style={{ padding: '10px' }}><TrackerStatusBadge status={e.status} /></td>
            <td style={{ padding: '10px', color: 'var(--color-text-secondary)', maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.note || '—'}</td>
            <td style={{ padding: '10px' }}>
              {e.source === 'manual' && (
                <div style={{ display: 'flex', gap: 6 }}>
                  <button onClick={() => onEdit(e)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-secondary)', display: 'flex' }}><Pencil size={14} /></button>
                  <button onClick={() => onDelete(e)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-danger)', display: 'flex' }}><Trash2 size={14} /></button>
                </div>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table></CardTable>
  )
}

function EditDialog({ entry, onSave, onCancel }: {
  entry: TrackerEntry
  onSave: (fields: { channel: 'organic_wa' | 'everpro', status: TrackerStatus, note: string }) => void
  onCancel: () => void
}) {
  const [channel, setChannel] = useState(entry.channel ?? 'organic_wa')
  const [status, setStatus] = useState(entry.status)
  const [note, setNote] = useState(entry.note ?? '')

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }} onClick={onCancel}>
      <div style={{ ...cardStyle, width: 'min(400px, calc(100vw - 32px))', padding: 24 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>Edit Aktivitas</h2>
          <button onClick={onCancel} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}><X size={18} /></button>
        </div>
        <label style={labelStyle}>Channel</label>
        <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
          {(['organic_wa', 'everpro'] as const).map(c => (
            <button key={c} onClick={() => setChannel(c)} style={{
              flex: 1, height: 36, borderRadius: 9, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
              border: channel === c ? 'none' : '1px solid var(--color-border)',
              background: channel === c ? 'var(--color-primary)' : 'var(--color-surface)',
              color: channel === c ? '#fff' : 'var(--color-text-primary)',
            }}>{c === 'organic_wa' ? 'Organic WA' : 'Everpro'}</button>
          ))}
        </div>
        <label style={labelStyle}>Status</label>
        <div style={{ marginBottom: 14 }}>
          <Select value={status} onChange={v => setStatus(v as TrackerStatus)}>
            {STATUS_ORDER.map(s => <option key={s} value={s}>{STATUS_META[s].label}</option>)}
          </Select>
        </div>
        <label style={labelStyle}>Catatan</label>
        <input value={note} onChange={e => setNote(e.target.value)} style={{ ...inputStyle, marginBottom: 20 }} placeholder="Opsional" />
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCancel} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center' }}>Batal</button>
          <button onClick={() => onSave({ channel, status, note })} style={{ ...primaryBtnStyle, flex: 1 }}>Simpan</button>
        </div>
      </div>
    </div>
  )
}

export default function DailyTracker() {
  const narrow = useNarrow()
  const [activeTab, setActiveTab] = useState<'aktivitas' | 'dead_customer'>('aktivitas')
  const [customerQuery, setCustomerQuery] = useState('')
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerSuggestion | null>(null)
  const [suggestions, setSuggestions] = useState<CustomerSuggestion[]>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [phone, setPhone] = useState('')
  const [channel, setChannel] = useState<'organic_wa' | 'everpro'>('organic_wa')
  const [status, setStatus] = useState<TrackerStatus>('closing')
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const [todayEntries, setTodayEntries] = useState<TrackerEntry[]>([])
  const [todaySummary, setTodaySummary] = useState<Record<string, number>>({})

  const [historyDate, setHistoryDate] = useState(todayStr())
  const [historyEntries, setHistoryEntries] = useState<TrackerEntry[]>([])
  const [historySummary, setHistorySummary] = useState<Record<string, number>>({})
  const [historyOpen, setHistoryOpen] = useState(false)

  const [editEntry, setEditEntry] = useState<TrackerEntry | null>(null)

  const now = new Date()
  const showLateWarning = now.getHours() >= 12 && todayEntries.length === 0

  async function loadToday() {
    setTodayEntries(await getTodayEntries())
    setTodaySummary(await getTodaySummary())
  }

  async function loadHistory(date: string) {
    setHistoryEntries(await getEntriesByDate(date))
    setHistorySummary(await getSummaryByDate(date))
  }

  useEffect(() => { loadToday() }, [])
  useEffect(() => { if (historyOpen) loadHistory(historyDate) }, [historyOpen, historyDate])

  useEffect(() => {
    if (selectedCustomer || customerQuery.trim().length < 2) { setSuggestions([]); return }
    const t = setTimeout(async () => {
      setSuggestions(await searchCustomerForTracker(customerQuery))
      setShowSuggestions(true)
    }, 200)
    return () => clearTimeout(t)
  }, [customerQuery, selectedCustomer])

  function pickCustomer(c: CustomerSuggestion) {
    setSelectedCustomer(c)
    setCustomerQuery(c.customer_name)
    setPhone(c.customer_phone)
    setShowSuggestions(false)
  }

  function clearCustomerSelection() {
    setSelectedCustomer(null)
    setCustomerQuery('')
    setPhone('')
  }

  async function handleAdd() {
    if (!customerQuery.trim()) return
    setSubmitting(true)
    try {
      await addEntry({
        customer_id: selectedCustomer?.id ?? null,
        customer_name: customerQuery.trim(),
        customer_phone: phone.trim() || null,
        channel, status, note: note.trim() || null,
      })
      clearCustomerSelection()
      setNote('')
      void checkAchievements()
      setStatus('closing')
      setChannel('organic_wa')
      await loadToday()
      if (historyOpen && historyDate === todayStr()) await loadHistory(historyDate)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleEditSave(fields: { channel: 'organic_wa' | 'everpro', status: TrackerStatus, note: string }) {
    if (!editEntry) return
    await updateEntry(editEntry.raw_id, { channel: fields.channel, status: fields.status, note: fields.note || null })
    setEditEntry(null)
    await loadToday()
    if (historyOpen) await loadHistory(historyDate)
  }

  async function handleDelete(entry: TrackerEntry) {
    await deleteEntry(entry.raw_id)
    await loadToday()
    if (historyOpen) await loadHistory(historyDate)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {narrow ? (
        <MSegmented
          label="Tab Daily Tracker"
          value={activeTab}
          onChange={setActiveTab}
          options={[
            { value: 'aktivitas', label: 'Aktivitas Harian' },
            { value: 'dead_customer', label: 'Dead Customer' },
          ]}
        />
      ) : (
        <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--color-border)' }}>
          {([
            { key: 'aktivitas' as const, label: 'Aktivitas Harian' },
            { key: 'dead_customer' as const, label: 'Dead Customer' },
          ]).map(t => (
            <button key={t.key} onClick={() => setActiveTab(t.key)} style={{
              padding: '10px 16px', border: 'none', borderBottom: activeTab === t.key ? '2px solid var(--color-primary)' : '2px solid transparent',
              background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, fontWeight: 700,
              color: activeTab === t.key ? 'var(--color-primary)' : 'var(--color-text-secondary)', marginBottom: -1,
            }}>{t.label}</button>
          ))}
        </div>
      )}

      {activeTab === 'aktivitas' && (
      <>
      <div style={{ ...cardStyle, padding: narrow ? 16 : 20, borderLeft: '4px solid var(--color-primary)' }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 14px' }}>Tambah Aktivitas Hari Ini</h2>
        {narrow ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ position: 'relative' }}>
              <label style={labelStyle}>Customer</label>
              <input
                value={customerQuery}
                onChange={e => { setCustomerQuery(e.target.value); setSelectedCustomer(null) }}
                onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
                placeholder="Nama atau HP..."
                style={{ ...inputStyle, height: 44 }}
              />
              {showSuggestions && suggestions.length > 0 && (
                <div style={{
                  position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 4, background: 'var(--color-surface)',
                  border: '1px solid var(--color-border)', borderRadius: 10, boxShadow: 'var(--shadow)', zIndex: 50, maxHeight: 220, overflowY: 'auto',
                }}>
                  {suggestions.map(s => (
                    <button key={s.id} onClick={() => pickCustomer(s)} style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', textAlign: 'left',
                      padding: '10px 12px', minHeight: 44, border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
                    }}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{s.customer_name}</div>
                        <div className="font-mono" style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{s.customer_phone}</div>
                      </div>
                      {s.rfm_segment && (
                        <span style={{ fontSize: 10, fontWeight: 700, padding: '3px 7px', borderRadius: 6, background: 'var(--color-primary-subtle)', color: 'var(--color-primary)', textTransform: 'capitalize' }}>{s.rfm_segment.replace('_', ' ')}</span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label style={labelStyle}>HP</label>
              <input
                value={phone}
                onChange={e => setPhone(e.target.value)}
                disabled={!!selectedCustomer}
                className="font-mono"
                placeholder="Nomor HP..."
                style={{ ...inputStyle, height: 44, opacity: selectedCustomer ? 0.6 : 1 }}
              />
            </div>

            <div>
              <label style={labelStyle}>Channel</label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                {(['organic_wa', 'everpro'] as const).map(c => (
                  <button key={c} type="button" aria-pressed={channel === c} onClick={() => setChannel(c)} style={{
                    height: 44, padding: '0 12px', borderRadius: 10, fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                    border: channel === c ? 'none' : '1px solid var(--color-border)',
                    background: channel === c ? 'var(--color-primary)' : 'var(--color-surface)',
                    color: channel === c ? '#fff' : 'var(--color-text-primary)',
                  }}>{c === 'organic_wa' ? 'Organic WA' : 'Everpro'}</button>
                ))}
              </div>
            </div>

            <div>
              <label style={labelStyle}>Status</label>
              <div role="group" aria-label="Status aktivitas" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {STATUS_ORDER.map(s => {
                  const on = status === s
                  const meta = STATUS_META[s]
                  return (
                    <button key={s} type="button" aria-pressed={on} onClick={() => setStatus(s)} style={{
                      minHeight: 38, padding: '0 12px', borderRadius: 20, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                      border: on ? `1.5px solid ${meta.color}` : '1px solid var(--color-border)',
                      background: on ? meta.bg : 'var(--color-surface)',
                      color: on ? meta.color : 'var(--color-text-primary)',
                    }}>{meta.label}</button>
                  )
                })}
              </div>
            </div>

            <div>
              <label style={labelStyle}>Catatan</label>
              <input value={note} onChange={e => setNote(e.target.value)} placeholder="Opsional" style={{ ...inputStyle, height: 44 }} />
            </div>

            <button onClick={handleAdd} disabled={submitting || !customerQuery.trim()} style={{
              ...primaryBtnStyle, width: '100%', height: 44, justifyContent: 'center',
              opacity: (!customerQuery.trim() || submitting) ? 0.5 : 1,
            }}>
              Tambah Aktivitas
            </button>
          </div>
        ) : (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 180 }}>
            <label style={labelStyle}>Customer</label>
            <input
              value={customerQuery}
              onChange={e => { setCustomerQuery(e.target.value); setSelectedCustomer(null) }}
              onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
              placeholder="Nama atau HP..."
              style={{ ...inputStyle, height: 44 }}
            />
            {showSuggestions && suggestions.length > 0 && (
              <div style={{
                position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 4, background: 'var(--color-surface)',
                border: '1px solid var(--color-border)', borderRadius: 10, boxShadow: 'var(--shadow)', zIndex: 50, maxHeight: 220, overflowY: 'auto',
              }}>
                {suggestions.map(s => (
                  <button key={s.id} onClick={() => pickCustomer(s)} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', textAlign: 'left',
                    padding: '9px 12px', border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
                  }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{s.customer_name}</div>
                      <div className="font-mono" style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{s.customer_phone}</div>
                    </div>
                    {s.rfm_segment && (
                      <span style={{ fontSize: 10, fontWeight: 700, padding: '3px 7px', borderRadius: 6, background: 'var(--color-primary-subtle)', color: 'var(--color-primary)', textTransform: 'capitalize' }}>{s.rfm_segment.replace('_', ' ')}</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div style={{ flex: '0 1 160px', minWidth: 140 }}>
            <label style={labelStyle}>HP</label>
            <input
              value={phone}
              onChange={e => setPhone(e.target.value)}
              disabled={!!selectedCustomer}
              className="font-mono"
              style={{ ...inputStyle, height: 44, opacity: selectedCustomer ? 0.6 : 1 }}
            />
          </div>

          <div style={{ flex: '0 0 auto' }}>
            <label style={labelStyle}>Channel</label>
            <div style={{ display: 'flex', gap: 6 }}>
              {(['organic_wa', 'everpro'] as const).map(c => (
                <button key={c} onClick={() => setChannel(c)} style={{
                  height: 44, padding: '0 12px', borderRadius: 10, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                  border: channel === c ? 'none' : '1px solid var(--color-border)',
                  background: channel === c ? 'var(--color-primary)' : 'var(--color-surface)',
                  color: channel === c ? '#fff' : 'var(--color-text-primary)',
                }}>{c === 'organic_wa' ? 'Organic WA' : 'Everpro'}</button>
              ))}
            </div>
          </div>

          <div style={{ flex: '0 1 170px', minWidth: 150 }}>
            <label style={labelStyle}>Status</label>
            <Select value={status} onChange={v => setStatus(v as TrackerStatus)} style={{ height: 44 }}>
              {STATUS_ORDER.map(s => <option key={s} value={s}>{STATUS_META[s].label}</option>)}
            </Select>
          </div>

          <div style={{ flex: '1 1 160px', minWidth: 140 }}>
            <label style={labelStyle}>Catatan</label>
            <input value={note} onChange={e => setNote(e.target.value)} placeholder="Opsional" style={{ ...inputStyle, height: 44 }} />
          </div>

          <button onClick={handleAdd} disabled={submitting || !customerQuery.trim()} style={{ ...primaryBtnStyle, opacity: (!customerQuery.trim() || submitting) ? 0.5 : 1 }}>
            Tambah
          </button>
        </div>
        )}
      </div>

      <div style={{ ...cardStyle, padding: 16 }}>
        <StatChips summary={todaySummary} />
      </div>

      {showLateWarning && (
        <div style={{ ...infoBoxStyle, background: 'var(--color-warning-subtle)' }}>
          <AlertTriangle size={16} color="var(--color-warning)" style={{ flexShrink: 0, marginTop: 1 }} />
          <span style={{ fontSize: 13, color: 'var(--color-warning)', fontWeight: 600 }}>
            Kamu belum mengisi Daily Tracker hari ini. CRM Lead dapat memantau ini.
          </span>
        </div>
      )}

      <div style={{ ...cardStyle, padding: 4 }}>
        <EntryTable entries={todayEntries} onEdit={setEditEntry} onDelete={handleDelete} />
      </div>

      <div style={cardStyle}>
        <button onClick={() => setHistoryOpen(o => !o)} style={{
          width: '100%', textAlign: 'left', padding: 16, border: 'none', background: 'transparent', cursor: 'pointer',
          fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', fontFamily: 'inherit',
        }}>Riwayat Aktivitas {historyOpen ? '▲' : '▼'}</button>
        {historyOpen && (
          <div style={{ padding: '0 16px 16px' }}>
            <DatePicker value={historyDate} onChange={setHistoryDate} style={{ height: 40, width: 200, marginBottom: 14 }} />
            <div style={{ marginBottom: 14 }}><StatChips summary={historySummary} /></div>
            <EntryTable entries={historyEntries} onEdit={setEditEntry} onDelete={handleDelete} />
          </div>
        )}
      </div>
      </>
      )}

      {activeTab === 'dead_customer' && (
        <DeadCustomerTab />
      )}

      {editEntry && (
        <EditDialog entry={editEntry} onSave={handleEditSave} onCancel={() => setEditEntry(null)} />
      )}
    </div>
  )
}

function DeadCustomerTab() {
  const narrow = useNarrow()
  const [customerQuery, setCustomerQuery] = useState('')
  const [selectedCustomer, setSelectedCustomer] = useState<DeadCustomerSuggestion | null>(null)
  const [suggestions, setSuggestions] = useState<DeadCustomerSuggestion[]>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [category, setCategory] = useState<DeadCustomerCategory>('produk_nggak_cocok')
  const [customReason, setCustomReason] = useState('')
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<DeadCustomerStatus | ''>('')
  const [categoryFilter, setCategoryFilter] = useState<DeadCustomerCategory | ''>('')
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const [rows, setRows] = useState<DeadCustomerRow[]>([])
  const [loading, setLoading] = useState(true)

  async function load() {
    setLoading(true)
    const filters = { status: statusFilter || undefined, category: categoryFilter || undefined }
    const [rowsResult, countResult] = await Promise.all([
      listDeadCustomers(search, filters, page),
      countDeadCustomers(search, filters),
    ])
    setRows(rowsResult)
    setTotal(countResult)
    setLoading(false)
  }

  useEffect(() => {
    const t = setTimeout(load, 200)
    return () => clearTimeout(t)
  }, [search, statusFilter, categoryFilter, page])

  useEffect(() => {
    if (selectedCustomer || customerQuery.trim().length < 2) { setSuggestions([]); return }
    const t = setTimeout(async () => {
      setSuggestions(await searchCustomerForDeadFlag(customerQuery))
      setShowSuggestions(true)
    }, 200)
    return () => clearTimeout(t)
  }, [customerQuery, selectedCustomer])

  async function pickCustomer(c: DeadCustomerSuggestion) {
    setSelectedCustomer(c)
    setCustomerQuery(c.customer_name)
    setShowSuggestions(false)
    const existing = await getDeadCustomerByCustomerId(c.id)
    if (existing) {
      setCategory(existing.category)
      setCustomReason(existing.custom_reason ?? '')
      setNote(existing.note ?? '')
    }
  }

  function clearForm() {
    setSelectedCustomer(null)
    setCustomerQuery('')
    setCategory('produk_nggak_cocok')
    setCustomReason('')
    setNote('')
    setFormError('')
  }

  async function handleSubmit() {
    if (!selectedCustomer) { setFormError('Pilih customer dari daftar saran.'); return }
    if (category === 'lainnya' && !customReason.trim()) { setFormError('Isi alasan untuk kategori "Alasan Lain".'); return }
    setFormError('')
    setSubmitting(true)
    try {
      await upsertDeadCustomer({
        customer_id: selectedCustomer.id,
        category,
        custom_reason: category === 'lainnya' ? customReason.trim() : null,
        note: note.trim() || null,
        flagged_by: null,
      })
      clearForm()
      setPage(0)
      await load()
    } finally {
      setSubmitting(false)
    }
  }

  async function handleStatusChange(row: DeadCustomerRow, status: DeadCustomerStatus) {
    await updateDeadCustomerStatus(row.id, status)
    await load()
  }

  const pageCount = Math.max(1, Math.ceil(total / DEAD_CUSTOMERS_PAGE_SIZE))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...cardStyle, padding: narrow ? 16 : 20, borderLeft: '4px solid var(--color-primary)' }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 14px' }}>Tandai Dead Customer</h2>
        <div style={narrow ? { display: 'flex', flexDirection: 'column', gap: 12 } : { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div style={narrow ? { position: 'relative' } : { position: 'relative', flex: '1 1 200px', minWidth: 180 }}>
            <label style={labelStyle}>Customer</label>
            <input
              value={customerQuery}
              onChange={e => { setCustomerQuery(e.target.value); setSelectedCustomer(null) }}
              onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
              placeholder="Nama atau HP..."
              style={{ ...inputStyle, height: 44 }}
            />
            {showSuggestions && suggestions.length > 0 && (
              <div style={{
                position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 4, background: 'var(--color-surface)',
                border: '1px solid var(--color-border)', borderRadius: 10, boxShadow: 'var(--shadow)', zIndex: 50, maxHeight: 220, overflowY: 'auto',
              }}>
                {suggestions.map(s => (
                  <button key={s.id} onClick={() => pickCustomer(s)} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', textAlign: 'left',
                    padding: '9px 12px', minHeight: narrow ? 44 : undefined, border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
                  }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{s.customer_name}</div>
                      <div className="font-mono" style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{s.customer_phone}</div>
                    </div>
                    {s.rfm_segment && (
                      <span style={{ fontSize: 10, fontWeight: 700, padding: '3px 7px', borderRadius: 6, background: 'var(--color-primary-subtle)', color: 'var(--color-primary)', textTransform: 'capitalize' }}>{s.rfm_segment.replace('_', ' ')}</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {narrow ? (
            <div>
              <label style={labelStyle}>Kategori</label>
              <div role="group" aria-label="Kategori dead customer" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {(Object.entries(DEAD_CATEGORY_LABELS) as [DeadCustomerCategory, string][]).map(([k, v]) => {
                  const on = category === k
                  return (
                    <button key={k} type="button" aria-pressed={on} onClick={() => setCategory(k)} style={{
                      minHeight: 38, padding: '0 12px', borderRadius: 20, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                      border: on ? '1.5px solid var(--color-primary)' : '1px solid var(--color-border)',
                      background: on ? 'var(--color-primary-subtle)' : 'var(--color-surface)',
                      color: on ? 'var(--color-primary)' : 'var(--color-text-primary)',
                    }}>{v}</button>
                  )
                })}
              </div>
            </div>
          ) : (
            <div style={{ flex: '0 1 200px', minWidth: 180 }}>
              <label style={labelStyle}>Kategori</label>
              <Select value={category} onChange={v => setCategory(v as DeadCustomerCategory)} style={{ height: 44 }}>
                {Object.entries(DEAD_CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </div>
          )}

          {category === 'lainnya' && (
            <div style={narrow ? undefined : { flex: '1 1 160px', minWidth: 140 }}>
              <label style={labelStyle}>Alasan</label>
              <input value={customReason} onChange={e => setCustomReason(e.target.value)} style={{ ...inputStyle, height: 44 }} placeholder="Alasan spesifik..." />
            </div>
          )}

          <div style={narrow ? undefined : { flex: '1 1 160px', minWidth: 140 }}>
            <label style={labelStyle}>Catatan</label>
            <input value={note} onChange={e => setNote(e.target.value)} placeholder="Opsional" style={{ ...inputStyle, height: 44 }} />
          </div>

          <button onClick={handleSubmit} disabled={submitting || !selectedCustomer} style={{
            ...primaryBtnStyle,
            ...(narrow ? { width: '100%', height: 44, justifyContent: 'center' } : {}),
            opacity: (!selectedCustomer || submitting) ? 0.5 : 1,
          }}>
            Tandai
          </button>
        </div>
        {formError && <div style={{ marginTop: 10, fontSize: 12, fontWeight: 600, color: 'var(--color-danger)' }}>{formError}</div>}
      </div>

      {narrow ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ position: 'relative' }}>
            <Search size={16} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
            <input
              value={search}
              onChange={e => { setSearch(e.target.value); setPage(0) }}
              placeholder="Cari nama atau HP..."
              style={{ ...inputStyle, height: 44, paddingLeft: 36 }}
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
            <Select value={statusFilter} onChange={v => { setStatusFilter(v as DeadCustomerStatus | ''); setPage(0) }} style={{ width: '100%', height: 44 }}>
              <option value="">Semua Status</option>
              {DEAD_STATUS_ORDER.map(s => <option key={s} value={s}>{DEAD_STATUS_META[s].label}</option>)}
            </Select>
            <Select value={categoryFilter} onChange={v => { setCategoryFilter(v as DeadCustomerCategory | ''); setPage(0) }} style={{ width: '100%', height: 44 }}>
              <option value="">Semua Kategori</option>
              {Object.entries(DEAD_CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ position: 'relative', flex: '1 1 220px', minWidth: 200 }}>
            <Search size={16} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
            <input
              value={search}
              onChange={e => { setSearch(e.target.value); setPage(0) }}
              placeholder="Cari nama atau HP..."
              style={{ ...inputStyle, height: 40, paddingLeft: 36 }}
            />
          </div>
          <Select value={statusFilter} onChange={v => { setStatusFilter(v as DeadCustomerStatus | ''); setPage(0) }} style={{ width: 190 }}>
            <option value="">Semua Status</option>
            {DEAD_STATUS_ORDER.map(s => <option key={s} value={s}>{DEAD_STATUS_META[s].label}</option>)}
          </Select>
          <Select value={categoryFilter} onChange={v => { setCategoryFilter(v as DeadCustomerCategory | ''); setPage(0) }} style={{ width: 190 }}>
            <option value="">Semua Kategori</option>
            {Object.entries(DEAD_CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </div>
      )}

      <div style={{ ...cardStyle, padding: 4 }}>
        {loading ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-secondary)' }}>Memuat...</div>
        ) : rows.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Belum ada dead customer ditandai.</div>
        ) : (
          <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Customer</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Segmen</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Kategori</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Status</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Catatan</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Ditandai</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '10px' }}>
                    <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.customer_name}</div>
                    {r.customer_phone && <span className="font-mono" style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{r.customer_phone}</span>}
                  </td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)', textTransform: 'capitalize' }}>{r.rfm_segment?.replace('_', ' ') ?? '—'}</td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>
                    {DEAD_CATEGORY_LABELS[r.category]}
                    {r.category === 'lainnya' && r.custom_reason && <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{r.custom_reason}</div>}
                  </td>
                  <td style={{ padding: '10px' }}>
                    <Select value={r.status} onChange={v => handleStatusChange(r, v as DeadCustomerStatus)} style={{ height: 32, minWidth: 170 }}>
                      {DEAD_STATUS_ORDER.map(s => <option key={s} value={s}>{DEAD_STATUS_META[s].label}</option>)}
                    </Select>
                  </td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)', maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.note || '—'}</td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.flagged_at?.slice(0, 10)}</td>
                </tr>
              ))}
            </tbody>
          </table></CardTable>
        )}
      </div>

      {!loading && rows.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--color-text-secondary)' }}>
          <span>{page * DEAD_CUSTOMERS_PAGE_SIZE + 1}–{page * DEAD_CUSTOMERS_PAGE_SIZE + rows.length} dari {total}</span>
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
    </div>
  )
}
