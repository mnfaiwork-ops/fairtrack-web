import { useEffect, useState } from 'react'
import { ChevronDown, ChevronUp, ChevronLeft, ChevronRight, Plus, Upload, Download, X } from 'lucide-react'
import {
  getTodos, countTodos, getCustomersInTodo, createTodo, updateTodoStatus, addCustomerContact, TODOS_PAGE_SIZE,
  type TodoRow, type TodoCustomer, type TodoStatus, type TodoPriority,
} from '../lib/todosQueries'
import type { TrackerStatus } from '../lib/trackerQueries'
import TrackerStatusBadge, { STATUS_META as TRACKER_STATUS_META, STATUS_ORDER } from '../components/TrackerStatusBadge'
import PhoneCopyButton from '../components/PhoneCopyButton'
import { message } from '../../web/tauri/plugin-dialog'
import { pickAndImportTodoFile } from '../lib/todoImport'
import { searchCustomerForTracker as searchCustomers, todayStr, type CustomerSuggestion as CustomerListRow } from '../lib/trackerQueries'
import Select from '../../components/Select'
import DatePicker from '../../components/DatePicker'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle, labelStyle } from '../../lib/styles'
import { exportToXLSX } from '../../lib/laporanQueries'
import { getCurrentUser } from '../../lib/db'

const PRIORITY_META: Record<TodoPriority, { label: string, color: string }> = {
  rendah: { label: 'Rendah', color: 'var(--color-text-secondary)' },
  sedang: { label: 'Sedang', color: 'var(--color-warning)' },
  tinggi: { label: 'Tinggi', color: 'var(--color-danger)' },
}
const STATUS_META: Record<TodoStatus, { label: string, bg: string, color: string }> = {
  belum: { label: 'Belum', bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' },
  dalam_proses: { label: 'Dalam Proses', bg: 'var(--color-primary-subtle)', color: 'var(--color-primary)' },
  selesai: { label: 'Selesai', bg: 'var(--color-success-subtle)', color: 'var(--color-success)' },
}

const TABS: { key: TodoStatus | 'semua', label: string }[] = [
  { key: 'semua', label: 'Semua' }, { key: 'belum', label: 'Belum' },
  { key: 'dalam_proses', label: 'Dalam Proses' }, { key: 'selesai', label: 'Selesai' },
]

function CreateTodoModal({ onCreated, onCancel }: { onCreated: () => void, onCancel: () => void }) {
  const [title, setTitle] = useState('')
  const [deadline, setDeadline] = useState('')
  const [priority, setPriority] = useState<TodoPriority>('sedang')
  const [brand, setBrand] = useState<'amura' | 'reglow' | ''>('')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<CustomerListRow[]>([])
  const [selected, setSelected] = useState<CustomerListRow[]>([])
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (query.trim().length < 2) { setResults([]); return }
    const t = setTimeout(async () => setResults(await searchCustomers(query)), 200)
    return () => clearTimeout(t)
  }, [query])

  function toggle(c: CustomerListRow) {
    setSelected(prev => prev.some(p => p.id === c.id) ? prev.filter(p => p.id !== c.id) : [...prev, c])
  }

  async function handleSubmit() {
    if (!title.trim() || selected.length === 0) return
    setSubmitting(true)
    try {
      await createTodo(
        { title: title.trim(), description: null, deadline: deadline || null, priority, brand: brand || null, sourceSegment: null },
        selected.map(c => c.id)
      )
      onCreated()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }} onClick={onCancel}>
      <div style={{ ...cardStyle, width: 480, padding: 24, maxHeight: '85vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 18 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>Tambah To Do</h2>
          <button onClick={onCancel} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}><X size={18} /></button>
        </div>

        <label style={labelStyle}>Judul</label>
        <input value={title} onChange={e => setTitle(e.target.value)} style={{ ...inputStyle, marginBottom: 14 }} />

        <div style={{ display: 'flex', gap: 10, marginBottom: 14 }}>
          <div style={{ flex: 1 }}>
            <label style={labelStyle}>Deadline</label>
            <DatePicker value={deadline} onChange={setDeadline} />
          </div>
          <div style={{ flex: 1 }}>
            <label style={labelStyle}>Prioritas</label>
            <Select value={priority} onChange={v => setPriority(v as TodoPriority)}>
              <option value="rendah">Rendah</option>
              <option value="sedang">Sedang</option>
              <option value="tinggi">Tinggi</option>
            </Select>
          </div>
        </div>

        <label style={labelStyle}>Brand</label>
        <div style={{ marginBottom: 14 }}>
          <Select value={brand} onChange={v => setBrand(v as 'amura' | 'reglow' | '')}>
            <option value="">Semua Brand</option>
            <option value="amura">Amura</option>
            <option value="reglow">Reglow</option>
          </Select>
        </div>

        <label style={labelStyle}>Customer</label>
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Cari nama atau HP..." style={{ ...inputStyle, marginBottom: 8 }} />
        {results.length > 0 && (
          <div style={{ border: '1px solid var(--color-border)', borderRadius: 10, marginBottom: 10, maxHeight: 160, overflowY: 'auto' }}>
            {results.map(c => (
              <button key={c.id} onClick={() => toggle(c)} style={{
                display: 'flex', justifyContent: 'space-between', width: '100%', textAlign: 'left', padding: '8px 10px',
                border: 'none', background: selected.some(p => p.id === c.id) ? 'var(--color-primary-subtle)' : 'transparent',
                cursor: 'pointer', fontFamily: 'inherit', fontSize: 13,
              }}>
                <span>{c.customer_name}</span>
                <span className="font-mono" style={{ color: 'var(--color-text-secondary)' }}>{c.customer_phone}</span>
              </button>
            ))}
          </div>
        )}
        {selected.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 16 }}>
            {selected.map(c => (
              <span key={c.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 8px', borderRadius: 7, background: 'var(--color-primary-subtle)', color: 'var(--color-primary)', fontSize: 12, fontWeight: 600 }}>
                {c.customer_name}
                <button onClick={() => toggle(c)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-primary)', display: 'flex' }}><X size={11} /></button>
              </span>
            ))}
          </div>
        )}

        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCancel} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center' }}>Batal</button>
          <button onClick={handleSubmit} disabled={submitting || !title.trim() || selected.length === 0} style={{ ...primaryBtnStyle, flex: 1, opacity: (!title.trim() || selected.length === 0) ? 0.5 : 1 }}>Buat</button>
        </div>
      </div>
    </div>
  )
}

function TodoCard({ todo, onStatusChange }: { todo: TodoRow, onStatusChange: () => void }) {
  const [expanded, setExpanded] = useState(false)
  const [customers, setCustomers] = useState<TodoCustomer[]>([])
  const [contactingId, setContactingId] = useState<number | null>(null)
  const [contactChannel, setContactChannel] = useState<'organic_wa' | 'everpro'>('organic_wa')
  const [contactStatus, setContactStatus] = useState<TrackerStatus>('konsultasi')
  const [note, setNote] = useState('')

  async function toggleExpand() {
    if (!expanded) setCustomers(await getCustomersInTodo(todo.id))
    setExpanded(o => !o)
  }

  async function handleStatusChange(status: TodoStatus) {
    await updateTodoStatus(todo.id, status)
    onStatusChange()
  }

  async function handleSaveContact() {
    if (contactingId == null) return
    const c = customers.find(x => x.id === contactingId)
    if (!c) return
    await addCustomerContact(contactingId, contactChannel, contactStatus, note, c.customer_id)
    setCustomers(await getCustomersInTodo(todo.id))
    setContactingId(null)
    setNote('')
  }

  return (
    <div style={{ ...cardStyle, padding: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)' }}>{todo.title}</span>
            <span style={{ fontSize: 11, fontWeight: 700, color: PRIORITY_META[todo.priority].color }}>{PRIORITY_META[todo.priority].label}</span>
            <span style={{ padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: STATUS_META[todo.status].bg, color: STATUS_META[todo.status].color }}>{STATUS_META[todo.status].label}</span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', display: 'flex', gap: 10 }}>
            {todo.deadline && <span>Deadline: {todo.deadline}</span>}
            {todo.brand && <span style={{ textTransform: 'capitalize' }}>{todo.brand}</span>}
            {todo.source_segment && <span style={{ padding: '2px 7px', borderRadius: 6, background: 'var(--color-surface-alt)' }}>{todo.source_segment}</span>}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Select value={todo.status} onChange={v => handleStatusChange(v as TodoStatus)} style={{ height: 34, width: 140 }}>
            <option value="belum">Belum</option>
            <option value="dalam_proses">Dalam Proses</option>
            <option value="selesai">Selesai</option>
          </Select>
        </div>
      </div>

      <button onClick={toggleExpand} style={{
        display: 'flex', alignItems: 'center', gap: 6, marginTop: 12, border: 'none', background: 'transparent',
        cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--color-primary)', fontFamily: 'inherit', padding: 0,
      }}>{todo.customer_count} Pelanggan {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}</button>

      {expanded && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {customers.map(c => (
            <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', borderRadius: 8, background: 'var(--color-surface-alt)' }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{c.customer_name}</div>
                {c.customer_phone && <PhoneCopyButton phone={c.customer_phone} />}
                {c.status && (
                  <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <TrackerStatusBadge status={c.status} />
                    {c.channel && <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{c.channel === 'organic_wa' ? 'Organic WA' : 'Everpro'}</span>}
                    {c.contacted_at && <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{c.contacted_at.slice(0, 10)}</span>}
                  </div>
                )}
                {c.note && <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 2 }}>{c.note}</div>}
                {c.total_orders > 0 ? (
                  <div
                    style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 2, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                    title={c.product_history ?? undefined}
                  >
                    {c.total_orders} kali beli{c.product_history ? ` · ${c.product_history}` : ''}
                  </div>
                ) : (
                  <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 2 }}>-</div>
                )}
                {!c.status && c.global_last_followup_at && (
                  <div style={{ fontSize: 10.5, color: 'var(--color-text-muted)', marginTop: 2 }}>
                    Pernah dikontak {c.global_last_followup_at.slice(0, 10)}
                    {c.global_last_followup_channel ? ` · ${c.global_last_followup_channel === 'everpro' ? 'Everpro' : 'Organic WA'}` : ''} (fitur lain)
                  </div>
                )}
              </div>
              {contactingId === c.id ? (
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {(['organic_wa', 'everpro'] as const).map(ch => (
                      <button key={ch} onClick={() => setContactChannel(ch)} style={{
                        height: 32, padding: '0 8px', borderRadius: 7, fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                        border: contactChannel === ch ? 'none' : '1px solid var(--color-border)',
                        background: contactChannel === ch ? 'var(--color-primary)' : 'var(--color-surface)',
                        color: contactChannel === ch ? '#fff' : 'var(--color-text-primary)',
                      }}>{ch === 'organic_wa' ? 'Organic WA' : 'Everpro'}</button>
                    ))}
                  </div>
                  <Select value={contactStatus} onChange={v => setContactStatus(v as TrackerStatus)} style={{ height: 32, width: 150, fontSize: 12 }}>
                    {STATUS_ORDER.map(s => <option key={s} value={s}>{TRACKER_STATUS_META[s].label}</option>)}
                  </Select>
                  <input value={note} onChange={e => setNote(e.target.value)} placeholder="Catatan (opsional)..." style={{ ...inputStyle, height: 32, width: 150, fontSize: 12 }} />
                  <button onClick={handleSaveContact} style={{ ...primaryBtnStyle, height: 32, padding: '0 10px', fontSize: 11 }}>Simpan</button>
                </div>
              ) : (
                <button onClick={() => { setContactingId(c.id); setContactChannel(c.channel ?? 'organic_wa'); setContactStatus(c.status ?? 'konsultasi'); setNote(c.note ?? '') }} style={{
                  border: '1px solid var(--color-border)', background: 'var(--color-surface)', borderRadius: 8, padding: '5px 10px',
                  fontSize: 12, fontWeight: 600, color: 'var(--color-text-primary)', cursor: 'pointer', fontFamily: 'inherit',
                }}>Catat Hasil</button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default function ToDo() {
  const [tab, setTab] = useState<TodoStatus | 'semua'>('semua')
  const [priority, setPriority] = useState<TodoPriority | ''>('')
  const [brand, setBrand] = useState<'amura' | 'reglow' | ''>('')
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const [todos, setTodos] = useState<TodoRow[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [exporting, setExporting] = useState(false)

  async function load() {
    setLoading(true)
    const filters = {
      status: tab === 'semua' ? undefined : tab,
      priority: priority || undefined,
      brand: brand || undefined,
    }
    const [rows, count] = await Promise.all([
      getTodos(filters, page),
      countTodos(filters),
    ])
    setTodos(rows)
    setTotal(count)
    setLoading(false)
  }

  const pageCount = Math.max(1, Math.ceil(total / TODOS_PAGE_SIZE))

  async function handleImportTodo() {
    setImportError(null)
    setImporting(true)
    try {
      const result = await pickAndImportTodoFile()
      if (!result) return
      const extras = [
        result.pricesApplied ? `${result.pricesApplied} harga SKU` : '',
        result.targetsApplied ? `${result.targetsApplied} target omzet` : '',
        result.kirimdevApplied ? `${result.kirimdevApplied} data broadcast Kirimdev` : '',
      ].filter(Boolean)
      const extraLine = extras.length > 0 ? `\n\nIkut diperbarui dari Lead: ${extras.join(', ')}.` : ''
      if (result.unrecognizedFields.length > 0) {
        await message(
          `To Do berhasil diimport, ${result.matchedCount} pelanggan cocok.${extraLine}\n\nField tidak dikenali (diabaikan): ${result.unrecognizedFields.join(', ')}`,
          { title: 'Import To Do', kind: 'warning' }
        )
      } else {
        await message(`To Do berhasil diimport, ${result.matchedCount} pelanggan cocok.${extraLine}`, { title: 'Import To Do' })
      }
      await load()
    } catch (e) {
      setImportError(`Gagal impor: ${String(e instanceof Error ? e.message : e)}`)
    } finally {
      setImporting(false)
    }
  }

  async function handleExportTodos() {
    setExporting(true)
    try {
      const filters = {
        status: tab === 'semua' ? undefined : tab,
        priority: priority || undefined,
        brand: brand || undefined,
      }
      const rows = await getTodos(filters, 0, -1)
      if (rows.length === 0) {
        await message('Tidak ada To Do yang cocok dengan filter saat ini.', { title: 'Export To Do', kind: 'warning' })
        return
      }
      const sheetRows = rows.map(r => ({
        Judul: r.title,
        Deskripsi: r.description ?? '',
        Segmen: r.source_segment ?? '',
        Deadline: r.deadline ?? '',
        Prioritas: PRIORITY_META[r.priority].label,
        Status: STATUS_META[r.status].label,
        Brand: r.brand ?? '',
        'Jumlah Customer': r.customer_count,
        'Dibuat Tanggal': r.created_at,
      }))
      const user = getCurrentUser()
      const slug = (user?.display_name || user?.username || 'cs').trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '')
      const filename = `CS_${slug}_Todo_${todayStr().replace(/-/g, '')}.xlsx`
      await exportToXLSX(sheetRows, filename, 'To Do')
    } finally {
      setExporting(false)
    }
  }

  useEffect(() => { load() }, [tab, priority, brand, page])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--color-border)' }}>
          {TABS.map(t => (
            <button key={t.key} onClick={() => { setTab(t.key); setPage(0) }} style={{
              border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
              padding: '10px 16px', fontSize: 13, fontWeight: 600,
              color: tab === t.key ? 'var(--color-primary)' : 'var(--color-text-secondary)',
              borderBottom: tab === t.key ? '2px solid var(--color-primary)' : '2px solid transparent',
            }}>{t.label}</button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={handleExportTodos} disabled={exporting} style={{ ...ghostBtnStyle, opacity: exporting ? 0.6 : 1 }}>
            <Download size={16} /> {exporting ? 'Mengekspor...' : 'Export .xlsx'}
          </button>
          <button onClick={handleImportTodo} disabled={importing} style={{ ...ghostBtnStyle, opacity: importing ? 0.6 : 1 }}>
            <Upload size={16} /> Import To Do
          </button>
          <button onClick={() => setShowCreate(true)} style={primaryBtnStyle}><Plus size={16} /> Tambah To Do</button>
        </div>
      </div>

      {importError && (
        <div style={{ ...cardStyle, padding: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 13, color: 'var(--color-danger)' }}>{importError}</span>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8 }}>
        <Select value={priority} onChange={v => { setPriority(v as TodoPriority | ''); setPage(0) }} style={{ width: 150 }}>
          <option value="">Semua Prioritas</option>
          <option value="rendah">Rendah</option>
          <option value="sedang">Sedang</option>
          <option value="tinggi">Tinggi</option>
        </Select>
        <Select value={brand} onChange={v => { setBrand(v as 'amura' | 'reglow' | ''); setPage(0) }} style={{ width: 140 }}>
          <option value="">Semua Brand</option>
          <option value="amura">Amura</option>
          <option value="reglow">Reglow</option>
        </Select>
      </div>

      {loading ? (
        <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-secondary)' }}>Memuat...</div>
      ) : todos.length === 0 ? (
        <div style={{ ...cardStyle, padding: 48, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Belum ada To Do.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {todos.map(t => <TodoCard key={t.id} todo={t} onStatusChange={load} />)}
        </div>
      )}

      {!loading && todos.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--color-text-secondary)' }}>
          <span>{page * TODOS_PAGE_SIZE + 1}–{page * TODOS_PAGE_SIZE + todos.length} dari {total}</span>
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

      {showCreate && <CreateTodoModal onCreated={() => { setShowCreate(false); load() }} onCancel={() => setShowCreate(false)} />}
    </div>
  )
}
