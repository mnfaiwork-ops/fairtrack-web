import { useEffect, useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { Download, ListTodo, Loader2, Trash2, FolderOpen, X, Search, ChevronLeft, ChevronRight, Upload, XCircle } from 'lucide-react'
import {
  getSegmentCounts, getCustomersBySegment, executeSegmentBuilder,
  getSavedSegments, saveSegment, deleteSegment, touchSegment, getSegmentCriteriaLabel, getTotalCustomers,
  type SegmentCount, type CustomerRow, type SavedSegment,
} from '../lib/segmentasiQueries'
import { exportSegmentTemplate, pickAndImportSegmentTemplate } from '../lib/segmentTemplates'
import type { SegmentCondition } from '../lib/segmentEngine'
import { createTodo, type TodoPriority } from '../lib/todosQueries'
import SegmentConditionRow from '../components/SegmentConditionRow'
import PhoneCopyButton from '../components/PhoneCopyButton'
import Select from '../../components/Select'
import DatePicker from '../../components/DatePicker'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle, textareaStyle, labelStyle, infoBoxStyle } from '../../lib/styles'
import CardTable from '../components/mobile/CardTable'

const SEGMENT_META: Record<string, { label: string, color: string }> = {
  new_customer: { label: 'New Customer', color: '#8B5CF6' },
  developing: { label: 'Developing', color: '#3B82F6' },
  active: { label: 'Active', color: '#06B6D4' },
  loyal: { label: 'Loyal', color: '#10B981' },
  at_risk: { label: 'At-Risk', color: '#F97316' },
  lost: { label: 'Lost', color: '#EF4444' },
  unsegmented: { label: 'Belum Tersegmentasi', color: '#94A3B8' },
}
const SEGMENT_ORDER = ['new_customer', 'developing', 'active', 'loyal', 'at_risk', 'lost', 'unsegmented']

function daysSince(dateStr: string | null): string {
  if (!dateStr) return '—'
  const days = Math.floor((Date.now() - new Date(dateStr).getTime()) / 86400000)
  return `${days} hari`
}

function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

async function exportRows(rows: CustomerRow[], filename: string) {
  const data = rows.map(r => ({
    Nama: r.customer_name, HP: r.customer_phone, Brand: r.brand, Segmen: r.rfm_segment,
    'R Score': r.rfm_r, 'F Score': r.rfm_f, 'M Score': r.rfm_m,
    'Total Order': r.total_orders, 'Total Spend': r.total_spend,
    'Last Order': r.last_order_at, Kota: r.customer_district,
  }))
  const ws = XLSX.utils.json_to_sheet(data)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Customers')
  const dest = await save({ defaultPath: filename, filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
  if (!dest) return
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
  await writeFile(dest, new Uint8Array(out))
}

const DRILLDOWN_PAGE_SIZE = 50

function CustomerDrilldownTable({ rows }: { rows: CustomerRow[] }) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return rows
    return rows.filter(r =>
      r.customer_name?.toLowerCase().includes(q) || r.customer_phone?.toLowerCase().includes(q)
    )
  }, [rows, query])

  const pageCount = Math.max(1, Math.ceil(filtered.length / DRILLDOWN_PAGE_SIZE))
  const clampedPage = Math.min(page, pageCount - 1)
  const pageRows = filtered.slice(clampedPage * DRILLDOWN_PAGE_SIZE, (clampedPage + 1) * DRILLDOWN_PAGE_SIZE)

  if (rows.length === 0) return <div style={{ padding: 32, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Tidak ada customer yang cocok dengan kondisi ini.</div>
  return (
    <div>
      <div style={{ position: 'relative', marginBottom: 12, maxWidth: 320 }}>
        <Search size={14} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
        <input
          value={query}
          onChange={e => { setQuery(e.target.value); setPage(0) }}
          placeholder="Cari nama atau HP..."
          style={{ ...inputStyle, height: 36, paddingLeft: 32, fontSize: 13 }}
        />
      </div>
      <div style={{ overflowX: 'auto' }}>
        <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>Nama</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>HP</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>R · F · M</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>Total Order</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>Total Spend</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>Last Order</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>Hari sejak FU</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>Hari sejak Closing</th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map(r => (
              <tr key={r.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                <td style={{ padding: '10px', fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.customer_name}</td>
                <td style={{ padding: '10px' }}>
                  {r.customer_phone && <PhoneCopyButton phone={r.customer_phone} />}
                </td>
                <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.rfm_r ?? '–'} · {r.rfm_f ?? '–'} · {r.rfm_m ?? '–'}</td>
                <td style={{ padding: '10px' }}>{r.total_orders}</td>
                <td style={{ padding: '10px' }}>{rupiah(r.total_spend)}</td>
                <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.last_order_at?.slice(0, 10) ?? '—'}</td>
                <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{daysSince(r.last_followup_at)}</td>
                <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{daysSince(r.last_closing_at)}</td>
              </tr>
            ))}
          </tbody>
        </table></CardTable>
      </div>
      {filtered.length === 0 ? (
        <div style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Tidak ada customer yang cocok dengan pencarian.</div>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, fontSize: 12, color: 'var(--color-text-secondary)' }}>
          <span>{clampedPage * DRILLDOWN_PAGE_SIZE + 1}–{Math.min((clampedPage + 1) * DRILLDOWN_PAGE_SIZE, filtered.length)} dari {filtered.length}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button onClick={() => setPage(p => Math.max(0, p - 1))} disabled={clampedPage === 0} style={{ ...ghostBtnStyle, height: 30, width: 30, padding: 0, justifyContent: 'center', opacity: clampedPage === 0 ? 0.4 : 1 }}>
              <ChevronLeft size={14} />
            </button>
            <span>Halaman {clampedPage + 1} / {pageCount}</span>
            <button onClick={() => setPage(p => Math.min(pageCount - 1, p + 1))} disabled={clampedPage >= pageCount - 1} style={{ ...ghostBtnStyle, height: 30, width: 30, padding: 0, justifyContent: 'center', opacity: clampedPage >= pageCount - 1 ? 0.4 : 1 }}>
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function CreateTodoDialog({ defaultTitle, onConfirm, onCancel }: {
  defaultTitle: string
  onConfirm: (fields: { title: string, deadline: string, priority: string }) => Promise<void>
  onCancel: () => void
}) {
  const [title, setTitle] = useState(defaultTitle)
  const [deadline, setDeadline] = useState('')
  const [priority, setPriority] = useState('sedang')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleConfirm() {
    setError(null)
    setSubmitting(true)
    try {
      await onConfirm({ title, deadline, priority })
    } catch (e) {
      setError(`Gagal membuat To Do: ${String(e)}`)
      setSubmitting(false)
    }
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }} onClick={submitting ? undefined : onCancel}>
      <div style={{ ...cardStyle, width: 'min(400px, calc(100vw - 32px))', padding: 24 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 18 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>Buat To Do</h2>
          <button onClick={onCancel} disabled={submitting} style={{ border: 'none', background: 'transparent', cursor: submitting ? 'default' : 'pointer', color: 'var(--color-text-muted)', display: 'flex', opacity: submitting ? 0.5 : 1 }}><X size={18} /></button>
        </div>
        {error && (
          <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--color-danger)', marginBottom: 14 }}>{error}</div>
        )}
        <label style={labelStyle}>Judul</label>
        <input value={title} onChange={e => setTitle(e.target.value)} disabled={submitting} style={{ ...inputStyle, marginBottom: 14 }} />
        <label style={labelStyle}>Deadline (opsional)</label>
        <DatePicker value={deadline} onChange={setDeadline} style={{ marginBottom: 14 }} />
        <label style={labelStyle}>Prioritas</label>
        <div style={{ marginBottom: 20 }}>
          <Select value={priority} onChange={setPriority}>
            <option value="rendah">Rendah</option>
            <option value="sedang">Sedang</option>
            <option value="tinggi">Tinggi</option>
          </Select>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCancel} disabled={submitting} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center', opacity: submitting ? 0.5 : 1 }}>Batal</button>
          <button onClick={handleConfirm} disabled={submitting || !title.trim()} style={{ ...primaryBtnStyle, flex: 1, justifyContent: 'center', opacity: (submitting || !title.trim()) ? 0.5 : 1 }}>
            {submitting ? <><Loader2 size={16} className="spin" /> Membuat...</> : 'Buat'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function Segmentasi() {
  const [segmentCounts, setSegmentCounts] = useState<SegmentCount[]>([])
  const [selectedSegment, setSelectedSegment] = useState<string | null>(null)
  const [drilldownBrand, setDrilldownBrand] = useState<'' | 'amura' | 'reglow'>('')
  const [drilldownRows, setDrilldownRows] = useState<CustomerRow[]>([])

  const [builderOpen, setBuilderOpen] = useState(false)
  const [builderName, setBuilderName] = useState('')
  const [builderDescription, setBuilderDescription] = useState('')
  const [builderLogic, setBuilderLogic] = useState<'AND' | 'OR'>('AND')
  const [builderConditions, setBuilderConditions] = useState<SegmentCondition[]>([])
  const [builderBrand, setBuilderBrand] = useState<'' | 'amura' | 'reglow'>('')

  const [previewRows, setPreviewRows] = useState<CustomerRow[]>([])
  const [previewLoading, setPreviewLoading] = useState(false)
  const [totalCustomers, setTotalCustomers] = useState(0)

  const [savedSegments, setSavedSegments] = useState<SavedSegment[]>([])
  const [savedCounts, setSavedCounts] = useState<Record<number, number>>({})
  const [saving, setSaving] = useState(false)
  const [templateError, setTemplateError] = useState<string | null>(null)

  const [todoSource, setTodoSource] = useState<{ title: string, rows: CustomerRow[] } | null>(null)

  async function loadSegmentCounts() {
    setSegmentCounts(await getSegmentCounts())
  }

  async function loadSavedSegments() {
    const segs = await getSavedSegments()
    setSavedSegments(segs)
    const counts: Record<number, number> = {}
    for (const s of segs) {
      try {
        const parsed = JSON.parse(s.conditions_json)
        const rows = await executeSegmentBuilder(parsed.conditions, parsed.logic, s.brand ?? undefined)
        counts[s.id] = rows.length
      } catch { counts[s.id] = 0 }
    }
    setSavedCounts(counts)
  }

  useEffect(() => {
    loadSegmentCounts()
    loadSavedSegments()
    ;(async () => {
      setTotalCustomers(await getTotalCustomers())
    })()
  }, [])

  async function handleCardClick(segment: string) {
    setSelectedSegment(segment)
    setDrilldownRows(await getCustomersBySegment(segment, drilldownBrand || undefined))
  }

  useEffect(() => {
    if (selectedSegment) handleCardClick(selectedSegment)
  }, [drilldownBrand])

  useEffect(() => {
    if (!builderOpen) return
    setPreviewLoading(true)
    const t = setTimeout(async () => {
      try {
        const rows = await executeSegmentBuilder(builderConditions, builderLogic, builderBrand || undefined)
        setPreviewRows(rows)
      } finally {
        setPreviewLoading(false)
      }
    }, 500)
    return () => clearTimeout(t)
  }, [builderConditions, builderLogic, builderBrand, builderOpen])

  function addCondition() {
    setBuilderConditions(prev => [...prev, { id: crypto.randomUUID(), field: 'rfm_segment', operator: 'eq', value: [] }])
  }
  function updateCondition(id: string, next: SegmentCondition) {
    setBuilderConditions(prev => prev.map(c => c.id === id ? next : c))
  }
  function removeCondition(id: string) {
    setBuilderConditions(prev => prev.filter(c => c.id !== id))
  }

  async function handleSaveSegment() {
    if (!builderName.trim() || builderConditions.length === 0) return
    setSaving(true)
    try {
      const json = JSON.stringify({ logic: builderLogic, conditions: builderConditions })
      await saveSegment(builderName.trim(), builderDescription, json, builderBrand || null)
      setBuilderName(''); setBuilderDescription('')
      await loadSavedSegments()
    } finally {
      setSaving(false)
    }
  }

  async function handleLoadSegment(seg: SavedSegment) {
    try {
      const parsed = JSON.parse(seg.conditions_json)
      setBuilderName(seg.name)
      setBuilderDescription(seg.description ?? '')
      setBuilderLogic(parsed.logic)
      setBuilderConditions(parsed.conditions)
      setBuilderBrand((seg.brand as 'amura' | 'reglow' | null) ?? '')
      setBuilderOpen(true)
      await touchSegment(seg.id)
    } catch { /* ignore malformed saved segment */ }
  }

  async function handleDeleteSegment(id: number) {
    await deleteSegment(id)
    await loadSavedSegments()
  }

  async function handleExportTemplate(seg: SavedSegment) {
    setTemplateError(null)
    try {
      await exportSegmentTemplate(seg)
    } catch (e) {
      setTemplateError(`Gagal export template: ${String(e)}`)
    }
  }

  async function handleImportTemplate() {
    setTemplateError(null)
    try {
      await pickAndImportSegmentTemplate(savedSegments.map(s => s.name))
      await loadSavedSegments()
    } catch (e) {
      setTemplateError(`Gagal impor template: ${String(e)}`)
    }
  }

  async function handleCreateTodoConfirm(fields: { title: string, deadline: string, priority: string }) {
    if (!todoSource) return
    await createTodo(
      {
        title: fields.title, description: null, sourceSegment: todoSource.title,
        deadline: fields.deadline || null, priority: fields.priority as TodoPriority,
        brand: drilldownBrand || builderBrand || null,
      },
      todoSource.rows.map(c => c.id)
    )
    setTodoSource(null)
  }

  const selectedMeta = selectedSegment ? SEGMENT_META[selectedSegment] : null
  const totalSegmentedCount = segmentCounts.reduce((s, r) => s + r.count, 0)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Unified Minimalist Segment Strip */}
      <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
        <div style={{
          padding: '12px 16px',
          borderBottom: '1px solid var(--color-border)',
          display: 'flex', flexDirection: 'column', gap: 8,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>
              Komposisi Segmen RFM · {totalSegmentedCount.toLocaleString('id-ID')} Pelanggan
            </span>
            {selectedSegment && selectedMeta ? (
              <button
                type="button"
                onClick={() => { setSelectedSegment(null); setDrilldownRows([]) }}
                style={{
                  border: 'none', background: 'transparent', cursor: 'pointer', padding: 0,
                  fontSize: 11, fontWeight: 600, color: 'var(--color-primary)', fontFamily: 'inherit',
                }}
              >
                Filter aktif: {selectedMeta.label} · Reset filter
              </button>
            ) : (
              <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                Klik segmen di bawah untuk melihat daftar pelanggan
              </span>
            )}
          </div>
          <div style={{
            height: 7, borderRadius: 99, background: 'var(--color-surface-alt)',
            overflow: 'hidden', display: 'flex', gap: 2,
          }}>
            {SEGMENT_ORDER.map(seg => {
              const pct = segmentCounts.find(s => s.segment === seg)?.percentage ?? 0
              if (pct <= 0) return null
              return (
                <div
                  key={seg}
                  title={`${SEGMENT_META[seg].label}: ${pct}%`}
                  style={{
                    width: `${pct}%`, minWidth: 4, height: '100%',
                    borderRadius: 99, background: SEGMENT_META[seg].color,
                    opacity: selectedSegment && selectedSegment !== seg ? 0.35 : 1,
                    transition: 'opacity 0.15s',
                  }}
                />
              )
            })}
          </div>
        </div>

        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(148px, 1fr))',
          gap: 1,
          background: 'var(--color-border)',
        }}>
          {SEGMENT_ORDER.map(seg => {
            const data = segmentCounts.find(s => s.segment === seg)
            const meta = SEGMENT_META[seg]
            const count = data?.count ?? 0
            const pct = data?.percentage ?? 0
            const isActive = selectedSegment === seg
            const isEmpty = count === 0
            return (
              <button
                key={seg}
                type="button"
                onClick={() => handleCardClick(seg)}
                style={{
                  border: 'none', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit',
                  padding: '15px 14px', display: 'flex', flexDirection: 'column', gap: 6,
                  background: isActive ? `${meta.color}12` : 'var(--color-surface)',
                  boxShadow: isActive ? `inset 0 0 0 1.5px ${meta.color}66` : 'none',
                  transition: 'background 0.15s',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{
                    width: 7, height: 7, borderRadius: 99, flexShrink: 0,
                    background: meta.color, opacity: isEmpty ? 0.5 : 1,
                  }} />
                  <span style={{
                    fontSize: 11, fontWeight: 600,
                    color: isActive ? meta.color : isEmpty ? 'var(--color-text-muted)' : 'var(--color-text-secondary)',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>
                    {meta.label}
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{
                    fontSize: 22, fontWeight: 700, lineHeight: 1.1,
                    fontFamily: "'JetBrains Mono', monospace",
                    color: isEmpty ? 'var(--color-text-muted)' : 'var(--color-text-primary)',
                    opacity: isEmpty ? 0.55 : 1,
                  }}>
                    {count.toLocaleString('id-ID')}
                  </span>
                  {!isEmpty && (
                    <span style={{
                      fontSize: 10, fontWeight: 700, padding: '2px 5px', borderRadius: 4,
                      fontFamily: "'JetBrains Mono', monospace",
                      background: `${meta.color}18`, color: meta.color,
                    }}>
                      {pct}%
                    </span>
                  )}
                </div>

                <div style={{ fontSize: 10, color: 'var(--color-text-muted)', lineHeight: 1.3 }}>
                  {getSegmentCriteriaLabel(seg)}
                </div>

                <div style={{
                  fontSize: 10, fontFamily: "'JetBrains Mono', monospace",
                  color: isEmpty ? 'var(--color-text-muted)' : 'var(--color-text-secondary)',
                  opacity: isEmpty ? 0.65 : 1,
                }}>
                  {isEmpty ? 'Belum ada data' : `Avg ${rupiah(data?.avg_spend ?? 0)}`}
                </div>
              </button>
            )
          })}
        </div>
      </div>

      {selectedSegment && selectedMeta && (
        <div style={{ ...cardStyle, padding: 18 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>{selectedMeta.label} — {drilldownRows.length} Pelanggan</h2>
              <span style={{ padding: '4px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700, background: `${selectedMeta.color}1A`, color: selectedMeta.color }}>{selectedMeta.label}</span>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Select value={drilldownBrand} onChange={v => setDrilldownBrand(v as '' | 'amura' | 'reglow')} style={{ height: 38, width: 130 }}>
                <option value="">Semua Brand</option>
                <option value="amura">Amura</option>
                <option value="reglow">Reglow</option>
              </Select>
              <button onClick={() => setTodoSource({ title: selectedMeta.label, rows: drilldownRows })} style={{ ...primaryBtnStyle, height: 38, padding: '0 14px', fontSize: 13 }}>
                <ListTodo size={14} /> Buat To Do
              </button>
              <button onClick={() => exportRows(drilldownRows, `segmen_${selectedSegment}.xlsx`)} style={{ ...ghostBtnStyle, height: 38, fontSize: 13 }}>
                <Download size={14} /> Export
              </button>
            </div>
          </div>
          <CustomerDrilldownTable rows={drilldownRows} />
        </div>
      )}

      <div style={cardStyle}>
        <button onClick={() => setBuilderOpen(o => !o)} style={{
          width: '100%', textAlign: 'left', padding: 18, border: 'none', background: 'transparent', cursor: 'pointer',
          fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)', fontFamily: 'inherit',
        }}>Buat Filter Kustom {builderOpen ? '▲' : '▼'}</button>

        {builderOpen && (
          <div style={{ padding: '0 18px 18px', display: 'flex', flexWrap: 'wrap', gap: 20 }}>
            <div style={{ flex: '62 1 360px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={labelStyle}>Nama Segmen</label>
                <input value={builderName} onChange={e => setBuilderName(e.target.value)} style={{ ...inputStyle, marginBottom: 10 }} placeholder="cth. Aktif Belum Closing" />
                <label style={labelStyle}>Deskripsi (opsional)</label>
                <textarea value={builderDescription} onChange={e => setBuilderDescription(e.target.value)} style={textareaStyle} />
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                {(['AND', 'OR'] as const).map(l => (
                  <button key={l} onClick={() => setBuilderLogic(l)} style={{
                    flex: 1, height: 40, borderRadius: 10, fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                    border: builderLogic === l ? 'none' : '1px solid var(--color-border)',
                    background: builderLogic === l ? 'var(--color-primary)' : 'var(--color-surface)',
                    color: builderLogic === l ? '#fff' : 'var(--color-text-primary)',
                  }}>{l === 'AND' ? 'SEMUA kondisi (AND)' : 'SALAH SATU (OR)'}</button>
                ))}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {builderConditions.map((c, i) => (
                  <div key={c.id}>
                    {i > 0 && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0' }}>
                        <div style={{ flex: 1, height: 1, background: 'var(--color-border)' }} />
                        <span style={{ fontSize: 11, color: 'var(--color-text-muted)', fontWeight: 600 }}>{builderLogic === 'AND' ? 'DAN' : 'ATAU'}</span>
                        <div style={{ flex: 1, height: 1, background: 'var(--color-border)' }} />
                      </div>
                    )}
                    <SegmentConditionRow condition={c} onChange={next => updateCondition(c.id, next)} onRemove={() => removeCondition(c.id)} />
                  </div>
                ))}
              </div>

              <button onClick={addCondition} style={{
                width: '100%', height: 42, borderRadius: 10, border: '1.5px dashed var(--color-border-strong)',
                background: 'transparent', color: 'var(--color-text-secondary)', fontSize: 13, fontWeight: 600,
                cursor: 'pointer', fontFamily: 'inherit',
              }}>+ Tambah Kondisi</button>

              <div style={{ display: 'flex', gap: 8 }}>
                <Select value={builderBrand} onChange={v => setBuilderBrand(v as '' | 'amura' | 'reglow')} style={{ height: 42 }}>
                  <option value="">Semua Brand</option>
                  <option value="amura">Amura</option>
                  <option value="reglow">Reglow</option>
                </Select>
              </div>

              <div style={{ display: 'flex', gap: 10 }}>
                <button onClick={handleSaveSegment} disabled={saving || !builderName.trim() || builderConditions.length === 0} style={{ ...primaryBtnStyle, flex: 1, opacity: (!builderName.trim() || builderConditions.length === 0) ? 0.5 : 1 }}>
                  {saving ? <Loader2 size={16} className="spin" /> : 'Simpan Segmen'}
                </button>
                <button onClick={() => setTodoSource({ title: builderName || 'Segmen Kustom', rows: previewRows })} disabled={previewRows.length === 0} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center', opacity: previewRows.length === 0 ? 0.5 : 1 }}>
                  <ListTodo size={14} /> Buat To Do
                </button>
                <button onClick={() => exportRows(previewRows, `${builderName || 'segmen'}.xlsx`)} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center' }}>Export Hasil</button>
              </div>
            </div>

            <div style={{ flex: '38 1 240px', minWidth: 0, borderLeft: '1px solid var(--color-border)', paddingLeft: 20 }}>
              {previewLoading ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--color-text-secondary)' }}><Loader2 size={16} className="spin" /> Memuat...</div>
              ) : (
                <>
                  <div style={{ fontSize: 32, fontWeight: 700, color: 'var(--color-primary)', lineHeight: 1 }}>{previewRows.length}</div>
                  <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginBottom: 16 }}>pelanggan cocok dari total {totalCustomers} customer</div>
                  {previewRows.length === 0 ? (
                    <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Tidak ada customer yang cocok dengan kondisi ini.</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {previewRows.slice(0, 5).map(r => (
                        <div key={r.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 10px', borderRadius: 8, background: 'var(--color-surface-alt)' }}>
                          <div>
                            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.customer_name}</div>
                            <div className="font-mono" style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{r.customer_phone}</div>
                          </div>
                          {r.rfm_segment && (
                            <span style={{ fontSize: 10, fontWeight: 700, padding: '3px 7px', borderRadius: 6, background: 'var(--color-primary-subtle)', color: 'var(--color-primary)' }}>{SEGMENT_META[r.rfm_segment]?.label ?? r.rfm_segment}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {savedSegments.length > 0 && (
        <div style={{ ...cardStyle, padding: 18 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <h2 style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>Saved Segments</h2>
            <button onClick={handleImportTemplate} style={{ ...ghostBtnStyle, height: 34, padding: '0 12px', fontSize: 12 }}>
              <Upload size={13} /> Import Template
            </button>
          </div>
          {templateError && (
            <div style={{ ...infoBoxStyle, background: 'var(--color-danger-subtle)', marginBottom: 10 }}>
              <XCircle size={16} color="var(--color-danger)" style={{ flexShrink: 0, marginTop: 1 }} />
              <span style={{ fontSize: 13, color: 'var(--color-danger)' }}>{templateError}</span>
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {savedSegments.map(s => (
              <div key={s.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', borderRadius: 10, border: '1px solid var(--color-border)' }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{s.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>
                    {savedCounts[s.id] ?? 0} customer · diperbarui {(s.updated_at ?? s.created_at).slice(0, 10)}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button onClick={() => handleLoadSegment(s)} style={{ ...ghostBtnStyle, height: 34, padding: '0 12px', fontSize: 12 }}><FolderOpen size={13} /> Load</button>
                  <button onClick={() => handleExportTemplate(s)} style={{ ...ghostBtnStyle, height: 34, padding: '0 12px', fontSize: 12 }}><Download size={13} /> Export</button>
                  <button onClick={() => handleDeleteSegment(s.id)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-danger)', display: 'flex', padding: 8 }}><Trash2 size={14} /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {todoSource && (
        <CreateTodoDialog
          defaultTitle={`Follow up segmen ${todoSource.title}`}
          onConfirm={handleCreateTodoConfirm}
          onCancel={() => setTodoSource(null)}
        />
      )}
    </div>
  )
}
