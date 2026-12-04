import { everproWibSql } from '../lib/everproDate'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import * as XLSX from 'xlsx'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { Phone, Download, ListTodo, Loader2, Trash2, FolderOpen, X, FileJson, Plus, Info, ArrowRight, ArrowDown } from 'lucide-react'
import {
  getSegmentCounts, getCustomersBySegment, executeSegmentBuilder,
  getSavedSegments, saveSegment, deleteSegment, touchSegment, getSegmentCriteriaLabel, getSegmentLtv,
  type SegmentCount, type CustomerRow, type SavedSegment,
} from '../lib/segmentasiQueries'
import { summarizeSegmentLtv, type SegmentLtvRow } from '../lib/segmentLtv'
import { saveXlsx, fileDateStamp } from '../lib/xlsxSave'
import { groupConditions, resolveJoiner, type SegmentCondition } from '../lib/segmentEngine'
import { createTodo, type TodoPriority } from '../lib/todosQueries'
import { buildCsTodoExportPayload, buildCsTodoExportFilename, loadCsTodoReferenceData, type CsTodoPriority } from '../lib/csTodoExport'
import { saveCsTodoFile } from '../lib/csTodoFile'
import CreateCsTodoDialog from '../components/CreateCsTodoDialog'
import { getDB } from '../lib/db'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import SegmentConditionRow, { describeCondition } from '../components/SegmentConditionRow'
import Select from '../components/Select'
import DatePicker from '../components/DatePicker'
import { Skeleton, SkeletonPreview } from '../components/Skeleton'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle, textareaStyle, labelStyle } from '../lib/styles'
import { useNarrow } from '../lib/useNarrow'
import CardTable from '../components/mobile/CardTable'

const SEGMENT_META: Record<string, { label: string, shortLabel: string, color: string, tintBg: string, tintText: string }> = {
  loyal: { label: 'Loyal', shortLabel: 'Loyal', color: '#10B981', tintBg: 'var(--color-seg-loyal-bg)', tintText: 'var(--color-seg-loyal-fg)' },
  active: { label: 'Active', shortLabel: 'Active', color: '#06B6D4', tintBg: 'var(--color-seg-active-bg)', tintText: 'var(--color-seg-active-fg)' },
  developing: { label: 'Developing', shortLabel: 'Developing', color: '#3B82F6', tintBg: 'var(--color-seg-developing-bg)', tintText: 'var(--color-seg-developing-fg)' },
  new_customer: { label: 'New Customer', shortLabel: 'New', color: '#8B5CF6', tintBg: 'var(--color-seg-new-bg)', tintText: 'var(--color-seg-new-fg)' },
  at_risk: { label: 'At-Risk', shortLabel: 'At-Risk', color: '#F97316', tintBg: 'var(--color-seg-at-risk-bg)', tintText: 'var(--color-seg-at-risk-fg)' },
  lost: { label: 'Lost', shortLabel: 'Lost', color: '#EF4444', tintBg: 'var(--color-seg-lost-bg)', tintText: 'var(--color-seg-lost-fg)' },
  unsegmented: { label: 'Belum Tersegmentasi', shortLabel: 'Belum Order', color: '#94A3B8', tintBg: 'var(--color-surface-alt)', tintText: 'var(--color-text-secondary)' },
}
const SEGMENT_ORDER = ['loyal', 'active', 'developing', 'new_customer', 'at_risk', 'lost', 'unsegmented']
const ACTIVE_SEGMENTS = new Set(['loyal', 'active', 'developing', 'new_customer'])
const CHURN_SEGMENTS = new Set(['at_risk', 'lost'])

const FREQ_BANDS: { key: 'f1' | 'f2' | 'f3' | 'f4_5' | 'f6_plus', label: string }[] = [
  { key: 'f1', label: '1x' },
  { key: 'f2', label: '2x' },
  { key: 'f3', label: '3x' },
  { key: 'f4_5', label: '4-5x' },
  { key: 'f6_plus', label: '6x+' },
]

const num = (n: number) => new Intl.NumberFormat('id-ID').format(Math.round(n))
const pct1 = (r: number) => `${(Math.round(r * 1000) / 10).toLocaleString('id-ID')}%`
const dec2 = (n: number) => n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const spanLabel = (d: number | null) => d == null ? '–'
  : d < 60 ? `${Math.round(d)} hari`
  : `${(d / 30.4).toLocaleString('id-ID', { maximumFractionDigits: 1 })} bln`

function daysSince(dateStr: string | null): string {
  if (!dateStr) return '—'
  const days = Math.floor((Date.now() - new Date(dateStr).getTime()) / 86400000)
  return `${days} hari`
}

function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

function exportedAt(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const brandName = (b: string | null) => b === 'reglow' ? 'Reglow' : b === 'amura' ? 'Amura' : 'Semua brand'

// The Filter sheet records what produced the file, so a list that looks wrong can be traced back
// to the conditions that were set when Export was clicked.
async function exportRows(rows: CustomerRow[], filename: string, filter: (string | number)[][]) {
  const d = getDB()
  const broadcastByCustomer = new Map<number, string>()
  for (const r of rows) {
    const [b] = await d.select<{ broadcast_name: string }[]>(
      `SELECT broadcast_name FROM everpro_blasts WHERE customer_id=$1 AND blast_status IN ('success','delivered','read') ORDER BY ${everproWibSql('created_at_wib')} DESC NULLS LAST LIMIT 1`,
      [r.id]
    )
    if (b) broadcastByCustomer.set(r.id, b.broadcast_name)
  }

  const data = rows.map(r => ({
    Nama: r.customer_name, HP: r.customer_phone, Brand: r.brand, Segmen: r.rfm_segment,
    'R Score': r.rfm_r, 'F Score': r.rfm_f, 'M Score': r.rfm_m,
    'Total Order': r.total_orders, 'Total Spend': r.total_spend,
    'Last Order': r.last_order_at, Kota: r.customer_district,
    'Broadcast Pernah Diterima': broadcastByCustomer.get(r.id) ?? '—',
    'Last Contact': r.last_followup_at ?? '—', 'Last Closing': r.last_closing_at ?? '—',
    'Order Terakhir Lewat': r.last_order_team === 'new' ? 'Tim New' : r.last_order_team === 'repeat' ? 'Tim Repeat' : '—',
    'CS Retention (Order Terakhir)': r.cs_retention_name ?? '—',
    'CS Retention (Pernah Menangani)': r.cs_retention_all ?? '—',
    'CS New (Order Terakhir)': r.cs_new_name ?? '—',
  }))
  const ws = XLSX.utils.json_to_sheet(data)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Customers')
  const filterSheet = XLSX.utils.aoa_to_sheet([...filter, ['Diekspor', exportedAt()], ['Jumlah Customer', rows.length]])
  filterSheet['!cols'] = [{ wch: 22 }, { wch: 90 }]
  XLSX.utils.book_append_sheet(wb, filterSheet, 'Filter')
  const dest = await save({ defaultPath: filename, filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
  if (!dest) return
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
  await writeFile(dest, new Uint8Array(out))
}

const DRILLDOWN_PAGE_SIZE = 50

// Segments can run into the tens of thousands (22k+ New Customer seen live) — `rows` here is
// still the full fetched set (Buat To Do / Export need every matching customer, not just one
// page), but rendering all of it as <tr> at once is what made this "berat". Paginate the render
// only; give this component a `key` tied to the active segment/CS filter at the call site so its
// internal page state resets whenever the underlying result set changes.
function CustomerDrilldownTable({ rows }: { rows: CustomerRow[] }) {
  const [page, setPage] = useState(0)
  if (rows.length === 0) return <div style={{ padding: 32, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Tidak ada customer yang cocok dengan kondisi ini.</div>
  const pageCount = Math.max(1, Math.ceil(rows.length / DRILLDOWN_PAGE_SIZE))
  const pageRows = rows.slice(page * DRILLDOWN_PAGE_SIZE, page * DRILLDOWN_PAGE_SIZE + DRILLDOWN_PAGE_SIZE)
  return (
    <div>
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
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>CS Retention (Order Terakhir)</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>CS New (Order Terakhir)</th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map(r => (
              <tr key={r.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                <td style={{ padding: '10px', fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.customer_name}</td>
                <td className="font-mono" style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}><Phone size={11} />{r.customer_phone}</span>
                </td>
                <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.rfm_r ?? '–'} · {r.rfm_f ?? '–'} · {r.rfm_m ?? '–'}</td>
                <td style={{ padding: '10px' }}>{r.total_orders}</td>
                <td style={{ padding: '10px' }}>{rupiah(r.total_spend)}</td>
                <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.last_order_at?.slice(0, 10) ?? '—'}</td>
                <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{daysSince(r.last_followup_at)}</td>
                <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{daysSince(r.last_closing_at)}</td>
                <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.cs_retention_name ?? '—'}</td>
                <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.cs_new_name ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table></CardTable>
      </div>
      {pageCount > 1 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--color-text-secondary)', padding: '12px 10px 4px' }}>
          <span>{page * DRILLDOWN_PAGE_SIZE + 1}–{page * DRILLDOWN_PAGE_SIZE + pageRows.length} dari {rows.length}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0} style={{
              height: 30, padding: '0 10px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: page === 0 ? 'default' : 'pointer', fontFamily: 'inherit',
              border: '1px solid var(--color-border)', background: 'var(--color-surface)',
              color: page === 0 ? 'var(--color-text-muted)' : 'var(--color-text-primary)', opacity: page === 0 ? 0.5 : 1,
            }}>Prev</button>
            <span>Hal {page + 1} / {pageCount}</span>
            <button onClick={() => setPage(p => Math.min(pageCount - 1, p + 1))} disabled={page >= pageCount - 1} style={{
              height: 30, padding: '0 10px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: page >= pageCount - 1 ? 'default' : 'pointer', fontFamily: 'inherit',
              border: '1px solid var(--color-border)', background: 'var(--color-surface)',
              color: page >= pageCount - 1 ? 'var(--color-text-muted)' : 'var(--color-text-primary)', opacity: page >= pageCount - 1 ? 0.5 : 1,
            }}>Next</button>
          </div>
        </div>
      )}
    </div>
  )
}

function CreateTodoDialog({ defaultTitle, onConfirm, onCancel }: {
  defaultTitle: string
  onConfirm: (fields: { title: string, deadline: string, priority: string }) => void
  onCancel: () => void
}) {
  const [title, setTitle] = useState(defaultTitle)
  const [deadline, setDeadline] = useState('')
  const [priority, setPriority] = useState('sedang')

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }} onClick={onCancel}>
      <div style={{ ...cardStyle, width: 'min(400px, calc(100vw - 32px))', padding: 24 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 18 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>Buat To Do</h2>
          <button onClick={onCancel} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}><X size={18} /></button>
        </div>
        <label style={labelStyle}>Judul</label>
        <input value={title} onChange={e => setTitle(e.target.value)} style={{ ...inputStyle, marginBottom: 14 }} />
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
          <button onClick={onCancel} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center' }}>Batal</button>
          <button onClick={() => onConfirm({ title, deadline, priority })} disabled={!title.trim()} style={{ ...primaryBtnStyle, flex: 1, opacity: title.trim() ? 1 : 0.5 }}>Buat</button>
        </div>
      </div>
    </div>
  )
}

/** The clickable DAN / ATAU between two condition rows. */
function JoinerToggle({ value, onClick, strong }: { value: 'AND' | 'OR', onClick: () => void, strong?: boolean }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '6px 0' }}>
      <div style={{ flex: 1, height: 1, background: 'var(--color-border)' }} />
      <button onClick={onClick} title={`Klik untuk ganti ke ${value === 'AND' ? 'ATAU' : 'DAN'}`} style={{
        padding: '3px 12px', borderRadius: 999, fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
        border: strong ? 'none' : '1px solid var(--color-border)',
        background: strong ? 'var(--color-warning-subtle)' : 'var(--color-surface)',
        color: strong ? 'var(--color-warning)' : 'var(--color-text-secondary)',
      }}>{value === 'AND' ? 'DAN' : 'ATAU'} ⇄</button>
      <div style={{ flex: 1, height: 1, background: 'var(--color-border)' }} />
    </div>
  )
}

export default function Segmentasi() {
  const narrow = useNarrow()
  const activeBrand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [activeTab, setActiveTab] = useState<'overview' | 'builder'>('overview')
  const [tableMode, setTableMode] = useState<'value' | 'freq'>('value')
  const [formulaOpen, setFormulaOpen] = useState(false)

  const [segmentCounts, setSegmentCounts] = useState<SegmentCount[]>([])
  const [ltvData, setLtvData] = useState<{ rows: SegmentLtvRow[], total: SegmentLtvRow } | null>(null)
  const [ltvError, setLtvError] = useState<string | null>(null)
  const [selectedSegment, setSelectedSegment] = useState<string | null>(null)
  const [drilldownCs, setDrilldownCs] = useState('')
  const [csOptions, setCsOptions] = useState<string[]>([])
  const [drilldownRows, setDrilldownRows] = useState<CustomerRow[]>([])
  const [drilldownLoading, setDrilldownLoading] = useState(false)

  const [builderName, setBuilderName] = useState('')
  const [builderDescription, setBuilderDescription] = useState('')
  const [builderLogic, setBuilderLogic] = useState<'AND' | 'OR'>('AND')
  const [builderConditions, setBuilderConditions] = useState<SegmentCondition[]>([])

  const [previewRows, setPreviewRows] = useState<CustomerRow[]>([])
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [totalCustomers, setTotalCustomers] = useState(0)

  const [savedSegments, setSavedSegments] = useState<SavedSegment[]>([])
  const [savedCounts, setSavedCounts] = useState<Record<number, number>>({})
  const [saving, setSaving] = useState(false)

  const [todoSource, setTodoSource] = useState<{ title: string, rows: CustomerRow[] } | null>(null)
  const [csTodoDialogOpen, setCsTodoDialogOpen] = useState(false)

  const builderOpen = activeTab === 'builder'

  async function loadSegmentCounts() {
    if (!activeBrand) return
    setSegmentCounts(await getSegmentCounts(activeBrand))
  }

  async function loadSavedSegments() {
    if (!activeBrand) return
    const segs = await getSavedSegments()
    setSavedSegments(segs)
    const counts: Record<number, number> = {}
    for (const s of segs) {
      try {
        const parsed = JSON.parse(s.conditions_json)
        const rows = await executeSegmentBuilder(parsed.conditions, parsed.logic, activeBrand)
        counts[s.id] = rows.length
      } catch { counts[s.id] = 0 }
    }
    setSavedCounts(counts)
  }

  useEffect(() => {
    if (!activeBrand) return
    let stale = false
    setLtvData(null)
    setLtvError(null)
    setSelectedSegment(null)
    loadSegmentCounts()
    loadSavedSegments()
    getSegmentLtv(activeBrand)
      .then(raw => { if (!stale) setLtvData(summarizeSegmentLtv(raw, SEGMENT_ORDER)) })
      .catch(e => { if (!stale) setLtvError(e instanceof Error ? e.message : String(e)) })
    ;(async () => {
      const d = getDB()
      const [{ c }] = await d.select<{ c: number }[]>('SELECT COUNT(*) as c FROM customers WHERE brand=$1', [activeBrand])
      if (!stale) setTotalCustomers(c)
      const csRows = await d.select<{ name: string }[]>(
        `SELECT DISTINCT cs_retention_name as name FROM orders WHERE cs_retention_name IS NOT NULL AND brand=$1
         UNION SELECT DISTINCT cs_retention_name as name FROM cs_new_mappings WHERE is_active=1`,
        [activeBrand]
      )
      if (!stale) setCsOptions(csRows.map(r => r.name).filter(Boolean).sort())
    })()
    return () => { stale = true }
  }, [activeBrand])

  async function handleCardClick(segment: string) {
    if (!activeBrand) return
    if (selectedSegment === segment && !drilldownCs) {
      setSelectedSegment(null)
      return
    }
    setSelectedSegment(segment)
    setDrilldownLoading(true)
    try {
      setDrilldownRows(await getCustomersBySegment(segment, activeBrand, drilldownCs || undefined))
    } finally {
      setDrilldownLoading(false)
    }
  }

  useEffect(() => {
    if (!selectedSegment || !activeBrand) return
    setDrilldownLoading(true)
    getCustomersBySegment(selectedSegment, activeBrand, drilldownCs || undefined)
      .then(setDrilldownRows)
      .finally(() => setDrilldownLoading(false))
  }, [drilldownCs])

  useEffect(() => {
    if (!builderOpen || !activeBrand) return
    setPreviewLoading(true)
    setPreviewError(null)
    // A slower run for older conditions must not land after a newer one and overwrite it.
    let stale = false
    const t = setTimeout(async () => {
      try {
        const rows = await executeSegmentBuilder(builderConditions, builderLogic, activeBrand)
        if (!stale) setPreviewRows(rows)
      } catch (e) {
        console.error('executeSegmentBuilder failed', e)
        if (!stale) setPreviewError(e instanceof Error ? e.message : String(e))
      } finally {
        if (!stale) setPreviewLoading(false)
      }
    }, 500)
    return () => { stale = true; clearTimeout(t) }
  }, [builderConditions, builderLogic, activeBrand, builderOpen])

  // A new row takes the joiner of the row above it (or the segment-wide one), so adding to an
  // all-OR segment keeps it all-OR instead of silently opening an AND chain.
  function addCondition() {
    setBuilderConditions(prev => {
      const last = prev[prev.length - 1]
      const joiner = last ? resolveJoiner(last, builderLogic) : builderLogic
      return [...prev, { id: crypto.randomUUID(), field: 'rfm_segment', operator: 'eq', value: [], joiner }]
    })
  }
  function setJoiner(id: string, joiner: 'AND' | 'OR') {
    setBuilderConditions(prev => prev.map(c => c.id === id ? { ...c, joiner } : c))
  }
  function setAllJoiners(joiner: 'AND' | 'OR') {
    setBuilderLogic(joiner)
    setBuilderConditions(prev => prev.map(c => ({ ...c, joiner })))
  }
  function updateCondition(id: string, next: SegmentCondition) {
    setBuilderConditions(prev => prev.map(c => c.id === id ? next : c))
  }
  function removeCondition(id: string) {
    setBuilderConditions(prev => prev.filter(c => c.id !== id))
  }

  async function handleSaveSegment() {
    if (!builderName.trim() || builderConditions.length === 0 || !activeBrand) return
    setSaving(true)
    try {
      const json = JSON.stringify({ logic: builderLogic, conditions: builderConditions })
      await saveSegment(builderName.trim(), builderDescription, json, activeBrand)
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
      setActiveTab('builder')
      await touchSegment(seg.id)
    } catch { /* ignore malformed saved segment */ }
  }

  async function handleDeleteSegment(id: number) {
    await deleteSegment(id)
    await loadSavedSegments()
  }

  async function handleCreateTodoConfirm(fields: { title: string, deadline: string, priority: string }) {
    if (!todoSource) return
    await createTodo(
      {
        title: fields.title, description: null, sourceSegment: todoSource.title,
        deadline: fields.deadline || null, priority: fields.priority as TodoPriority,
        brand: activeBrand,
      },
      todoSource.rows.map(c => c.id)
    )
    setTodoSource(null)
  }

  async function handleCreateCsTodoConfirm(fields: { title: string, deadline: string, priority: CsTodoPriority }) {
    const createdAt = new Date().toISOString().slice(0, 10)
    // The price list and CS targets ride along so FairTrack CS reaches Finance-basis GMV/CLTV with
    // no separate file to copy (CLTV spec release 4).
    const { skuPrices, csTargets, kirimdevBlasts } = await loadCsTodoReferenceData(activeBrand)
    const payload = buildCsTodoExportPayload({
      exportId: crypto.randomUUID(),
      title: fields.title,
      brand: activeBrand,
      logic: builderLogic,
      conditions: builderConditions,
      priority: fields.priority,
      deadline: fields.deadline,
      createdAt,
      // FairTrack CS takes this list as the To Do. Re-running the conditions there gave a different
      // answer: its engine knows fewer fields and ignores the DAN/ATAU groups.
      customers: previewRows,
      skuPrices,
      csTargets,
      kirimdevBlasts,
    })
    const filename = buildCsTodoExportFilename(fields.title, createdAt, fields.deadline)
    if (await saveCsTodoFile(payload, filename)) setCsTodoDialogOpen(false)
  }

  const selectedMeta = selectedSegment ? SEGMENT_META[selectedSegment] : null

  function drilldownFilter(): (string | number)[][] {
    return [
      ['Segmen', selectedMeta?.label ?? selectedSegment ?? ''],
      ['Brand', brandName(activeBrand)],
      ['CS Retention', drilldownCs ? `${drilldownCs} (customer yang pernah punya order lewat CS ini)` : 'Semua CS'],
    ]
  }

  function builderFilter(): (string | number)[][] {
    const groups = groupConditions(builderConditions, builderLogic)
    return [
      ['Nama Segmen', builderName.trim() || '-'],
      ['Brand', brandName(activeBrand)],
      ...groups.flatMap((g, gi) => g.map((c, i) => [i === 0 ? `Grup ${gi + 1}` : '', describeCondition(c)])),
      ...(groups.length > 1 ? [['', 'Kondisi dalam satu grup digabung dengan DAN, antar grup dengan ATAU.']] : []),
    ]
  }

  // Export and the CS To Do both ship previewRows, which lags the conditions until the preview reruns.
  const previewBusy = previewLoading || !!previewError

  const ltvRowMap = useMemo(() => {
    const map = new Map<string, SegmentLtvRow>()
    if (ltvData) {
      for (const r of ltvData.rows) map.set(r.segment, r)
    }
    return map
  }, [ltvData])

  const countMap = useMemo(() => {
    const map = new Map<string, SegmentCount>()
    for (const s of segmentCounts) map.set(s.segment, s)
    return map
  }, [segmentCounts])

  // Gabungkan semua 7 segmen agar angka pelanggan & total nilai selalu tampil lengkap meski 0.
  const orderedRows = useMemo<SegmentLtvRow[]>(() => {
    const totalCust = ltvData?.total.customers ?? segmentCounts.reduce((s, r) => s + r.count, 0)
    const totalRev = ltvData?.total.revenue ?? 0
    return SEGMENT_ORDER.map(seg => {
      const existing = ltvRowMap.get(seg)
      if (existing) return existing
      const sc = countMap.get(seg)
      const customers = sc?.count ?? 0
      const revenue = (sc?.avg_spend ?? 0) * customers
      return {
        segment: seg,
        customers,
        customerShare: totalCust > 0 ? customers / totalCust : 0,
        orders: Math.round((sc?.avg_orders ?? 0) * customers),
        frequency: sc?.avg_orders ?? 0,
        aov: (sc?.avg_orders ?? 0) > 0 ? (sc?.avg_spend ?? 0) / (sc?.avg_orders ?? 1) : 0,
        ltv: sc?.avg_spend ?? 0,
        revenue,
        revenueShare: totalRev > 0 ? revenue / totalRev : 0,
        repeatRate: 0,
        lifespanDays: null,
        gapDays: null,
        repeat_span_days: 0,
        repeat_gaps: 0,
        f0: seg === 'unsegmented' ? customers : 0,
        f1: 0, f2: 0, f3: 0, f4_5: 0, f6_plus: 0,
      }
    })
  }, [ltvData, ltvRowMap, countMap, segmentCounts])

  const kpiSummary = useMemo(() => {
    const total = ltvData?.total
    const allCust = total?.customers ?? orderedRows.reduce((s, r) => s + r.customers, 0)
    const allRev = total?.revenue ?? orderedRows.reduce((s, r) => s + r.revenue, 0)
    const unseg = orderedRows.find(r => r.segment === 'unsegmented')?.customers ?? 0
    const activeRows = orderedRows.filter(r => ACTIVE_SEGMENTS.has(r.segment))
    const churnRows = orderedRows.filter(r => CHURN_SEGMENTS.has(r.segment))
    const activeCust = activeRows.reduce((s, r) => s + r.customers, 0)
    const activeRev = activeRows.reduce((s, r) => s + r.revenue, 0)
    const churnCust = churnRows.reduce((s, r) => s + r.customers, 0)
    const churnRev = churnRows.reduce((s, r) => s + r.revenue, 0)
    const atRiskCust = orderedRows.find(r => r.segment === 'at_risk')?.customers ?? 0
    const loyalActiveRows = orderedRows.filter(r => r.segment === 'loyal' || r.segment === 'active')
    const laCustShare = allCust > 0 ? loyalActiveRows.reduce((s, r) => s + r.customers, 0) / allCust : 0
    const laRevShare = allRev > 0 ? loyalActiveRows.reduce((s, r) => s + r.revenue, 0) / allRev : 0
    const maxCustShare = Math.max(...orderedRows.map(r => r.customerShare), 0.01)
    const maxRevShare = Math.max(...orderedRows.map(r => r.revenueShare), 0.01)
    return {
      allCust, allRev, segmentedCust: Math.max(0, allCust - unseg), unseg,
      activeCust, activeRev, activeShare: allCust > 0 ? activeCust / allCust : 0,
      churnCust, churnRev, churnShare: allCust > 0 ? churnCust / allCust : 0, atRiskCust,
      avgLtv: total?.ltv ?? (allCust > 0 ? allRev / allCust : 0),
      avgAov: total?.aov ?? 0,
      avgFreq: total?.frequency ?? 0,
      repeatRate: total?.repeatRate ?? 0,
      laCustShare, laRevShare, maxCustShare, maxRevShare,
    }
  }, [ltvData, orderedRows])

  async function exportLtvXlsx() {
    if (!ltvData || !activeBrand) return
    const labelOf = (seg: string) => seg === 'total' ? 'Total' : SEGMENT_META[seg]?.label ?? seg
    const rows = [...orderedRows, ltvData.total].map(r => ({
      Segmen: labelOf(r.segment),
      Pelanggan: r.customers,
      '% Pelanggan': Math.round(r.customerShare * 1000) / 10,
      'Total Order': r.orders,
      'Frekuensi (order/pelanggan)': Math.round(r.frequency * 100) / 100,
      AOV: Math.round(r.aov),
      'LTV per Pelanggan': Math.round(r.ltv),
      'Total Nilai / Omzet': Math.round(r.revenue),
      '% Omzet': Math.round(r.revenueShare * 1000) / 10,
      'Repeat Rate %': Math.round(r.repeatRate * 1000) / 10,
      'Lifespan Repeat (hari)': r.lifespanDays == null ? null : Math.round(r.lifespanDays),
      'Jarak Beli (hari)': r.gapDays == null ? null : Math.round(r.gapDays),
      ...Object.fromEntries(FREQ_BANDS.map(b => [`Pelanggan ${b.label}`, r[b.key]])),
      'Tanpa order valid': r.f0,
    }))
    await saveXlsx(`Segmentasi_LTV_${activeBrand}_${fileDateStamp()}.xlsx`, [{ name: 'Segmentasi & LTV', rows }])
  }

  const thCell = { padding: '10px 14px', fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase' as const, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' as const }
  const tdCell = { padding: '12px 14px', whiteSpace: 'nowrap' as const, verticalAlign: 'middle' as const }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* ── Top Control Bar: View Switcher + Export + Buat Filter Kustom ── */}
      <div style={{ display: 'flex', alignItems: narrow ? 'stretch' : 'center', justifyContent: 'space-between', flexDirection: narrow ? 'column' : 'row', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
          Distribusi segmen RFM, total nilai omzet per segmen, dan retensi pelanggan · <strong style={{ color: 'var(--color-text-primary)' }}>{brandName(activeBrand)}</strong>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 2, padding: 3, background: 'var(--color-surface-alt)', borderRadius: 10, border: '1px solid var(--color-border)' }}>
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              style={{
                height: 30, padding: '0 12px', border: 'none', borderRadius: 7, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: 600,
                background: activeTab === 'overview' ? 'var(--color-surface)' : 'transparent',
                color: activeTab === 'overview' ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                boxShadow: activeTab === 'overview' ? 'var(--shadow-sm)' : 'none',
              }}
            >Ringkasan RFM</button>
            <button
              type="button"
              onClick={() => setActiveTab('builder')}
              style={{
                height: 30, padding: '0 12px', border: 'none', borderRadius: 7, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: 600,
                background: activeTab === 'builder' ? 'var(--color-surface)' : 'transparent',
                color: activeTab === 'builder' ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                boxShadow: activeTab === 'builder' ? 'var(--shadow-sm)' : 'none',
              }}
            >Filter Kustom{savedSegments.length > 0 ? ` (${savedSegments.length})` : ''}</button>
          </div>
          {activeTab === 'overview' && (
            <>
              <button type="button" onClick={exportLtvXlsx} disabled={!ltvData} style={{ ...ghostBtnStyle, height: 36, padding: '0 12px', fontSize: 12 }}>
                <Download size={14} /> Export Excel
              </button>
              <button type="button" onClick={() => setActiveTab('builder')} style={{ ...primaryBtnStyle, height: 36, padding: '0 14px', fontSize: 12 }}>
                <Plus size={14} /> Buat Filter Kustom
              </button>
            </>
          )}
        </div>
      </div>

      {activeTab === 'overview' && (
        <>
          {/* ── 4 Executive KPI Cards ───────────────────────────────────── */}
          <div style={{ display: 'grid', gridTemplateColumns: narrow ? 'repeat(2, minmax(0, 1fr))' : 'repeat(4, minmax(0, 1fr))', gap: 14 }}>
            <div style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>Total Pelanggan</div>
              <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-primary)', fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>{num(kpiSummary.allCust)}</div>
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                Total nilai: <strong style={{ color: 'var(--color-text-primary)' }}>{rupiah(kpiSummary.allRev)}</strong>
              </div>
              <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                {num(kpiSummary.segmentedCust)} tersegmentasi · {num(kpiSummary.unseg)} belum order
              </div>
            </div>

            <div style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>Basis Aktif (≤ 90 hr)</span>
                <span style={{ padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600, background: 'var(--color-success-subtle)', color: 'var(--color-success-text)' }}>{pct1(kpiSummary.activeShare)}</span>
              </div>
              <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-primary)', fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>{num(kpiSummary.activeCust)}</div>
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                Nilai: <strong style={{ color: 'var(--color-text-primary)' }}>{rupiah(kpiSummary.activeRev)}</strong>
              </div>
              <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>Loyal, Active, Developing &amp; New</div>
            </div>

            <div style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>Risiko Churn</span>
                <span style={{ padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600, background: 'var(--color-warning-subtle)', color: 'var(--color-warning-text)' }}>{pct1(kpiSummary.churnShare)}</span>
              </div>
              <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-primary)', fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>{num(kpiSummary.churnCust)}</div>
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                Nilai historis: <strong style={{ color: 'var(--color-text-primary)' }}>{rupiah(kpiSummary.churnRev)}</strong>
              </div>
              <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{num(kpiSummary.atRiskCust)} At-Risk (prioritas winback)</div>
            </div>

            <div style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>Rata-rata LTV</span>
                <span style={{ padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600, background: 'var(--color-primary-subtle)', color: 'var(--color-primary)' }}>{pct1(kpiSummary.repeatRate)} repeat</span>
              </div>
              <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-primary)', fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>{rupiah(kpiSummary.avgLtv)}</div>
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                AOV <strong style={{ color: 'var(--color-text-primary)' }}>{rupiah(kpiSummary.avgAov)}</strong> · {dec2(kpiSummary.avgFreq)}x order
              </div>
              <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>Sepanjang data order valid</div>
            </div>
          </div>

          {/* ── Komposisi Pelanggan vs Kontribusi Omzet + Ringkasan Nilai per Segmen ── */}
          <div style={{ ...cardStyle, padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>Komposisi Pelanggan vs Kontribusi Nilai per Segmen</h2>
              {kpiSummary.allRev > 0 && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 999, fontSize: 12, fontWeight: 600, background: 'var(--color-success-subtle)', color: 'var(--color-success-text)' }}>
                  <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#10B981' }} />
                  Loyal &amp; Active ({pct1(kpiSummary.laCustShare)} pelanggan) menyumbang {pct1(kpiSummary.laRevShare)} total omzet
                </span>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {[
                { label: 'Porsi Pelanggan', key: 'customerShare' as const },
                { label: 'Porsi Nilai / Omzet', key: 'revenueShare' as const },
              ].map(track => (
                <div key={track.key} style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: narrow ? 'wrap' : 'nowrap' }}>
                  <span style={{ width: narrow ? '100%' : 132, flexShrink: 0, fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' }}>{track.label}</span>
                  <div style={{ flex: 1, height: 14, borderRadius: 7, background: 'var(--color-surface-alt)', overflow: 'hidden', display: 'flex', gap: 2 }}>
                    {orderedRows.map(r => {
                      const share = r[track.key]
                      if (share <= 0) return null
                      const meta = SEGMENT_META[r.segment]
                      return (
                        <div
                          key={r.segment}
                          onClick={() => handleCardClick(r.segment)}
                          title={`${meta.label}: ${num(r.customers)} pelanggan (${pct1(r.customerShare)}) · ${rupiah(r.revenue)} (${pct1(r.revenueShare)})`}
                          style={{
                            width: `${share * 100}%`, height: '100%', background: meta.color, cursor: 'pointer',
                            opacity: selectedSegment && selectedSegment !== r.segment ? 0.35 : 1,
                            transition: 'opacity 0.15s ease',
                          }}
                        />
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>

            {/* 7 Interactive Segment Value Pills: jumlah pelanggan + total nilai (Rp penuh) tiap segmen */}
            <div style={{ display: 'grid', gridTemplateColumns: narrow ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, paddingTop: 4 }}>
              {orderedRows.map(r => {
                const meta = SEGMENT_META[r.segment]
                const active = selectedSegment === r.segment
                return (
                  <button
                    key={r.segment}
                    type="button"
                    onClick={() => handleCardClick(r.segment)}
                    style={{
                      textAlign: 'left', padding: '10px 12px', borderRadius: 10, cursor: 'pointer', fontFamily: 'inherit',
                      border: active ? `1.5px solid ${meta.color}` : '1px solid var(--color-border)',
                      background: active ? meta.tintBg : 'var(--color-bg)',
                      display: 'flex', flexDirection: 'column', gap: 4, transition: 'border-color 0.12s ease, background 0.12s ease',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: active ? meta.tintText : 'var(--color-text-primary)', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        <span style={{ width: 8, height: 8, borderRadius: 2, background: meta.color, flexShrink: 0 }} />
                        {meta.shortLabel}
                      </span>
                      <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', fontVariantNumeric: 'tabular-nums' }}>{pct1(r.revenueShare)}</span>
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {rupiah(r.revenue)}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                      {num(r.customers)} plg · {pct1(r.customerShare)}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* ── Master Segmentation Table (Unified RFM, Nilai/Omzet, LTV & Frekuensi) ── */}
          <div style={{ ...cardStyle, overflow: 'hidden' }}>
            <div style={{ padding: '16px 18px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', borderBottom: '1px solid var(--color-border)' }}>
              <div>
                <h2 style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>Tabel Segmen RFM, Nilai &amp; Retensi</h2>
                <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2 }}>
                  Klik baris segmen mana pun untuk membuka daftar pelanggan, filter CS, Buat To Do, atau Export.
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', gap: 2, padding: 3, background: 'var(--color-surface-alt)', borderRadius: 9 }}>
                  <button
                    type="button"
                    onClick={() => setTableMode('value')}
                    style={{
                      height: 28, padding: '0 11px', border: 'none', borderRadius: 6, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: 600,
                      background: tableMode === 'value' ? 'var(--color-surface)' : 'transparent',
                      color: tableMode === 'value' ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                      boxShadow: tableMode === 'value' ? 'var(--shadow-sm)' : 'none',
                    }}
                  >Nilai &amp; Retensi</button>
                  <button
                    type="button"
                    onClick={() => setTableMode('freq')}
                    style={{
                      height: 28, padding: '0 11px', border: 'none', borderRadius: 6, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: 600,
                      background: tableMode === 'freq' ? 'var(--color-surface)' : 'transparent',
                      color: tableMode === 'freq' ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                      boxShadow: tableMode === 'freq' ? 'var(--shadow-sm)' : 'none',
                    }}
                  >Distribusi Frekuensi (1x–6x+)</button>
                </div>
                <button
                  type="button"
                  onClick={() => setFormulaOpen(o => !o)}
                  title="Penjelasan cara hitung metrik"
                  style={{ ...ghostBtnStyle, height: 32, padding: '0 10px', fontSize: 12 }}
                >
                  <Info size={13} /> Rumus
                </button>
              </div>
            </div>

            {formulaOpen && (
              <div style={{ padding: '10px 18px', background: 'var(--color-bg)', borderBottom: '1px solid var(--color-border)', fontSize: 12, color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
                <strong>LTV / Pelanggan</strong> = AOV × frekuensi = total omzet ÷ jumlah pelanggan. <strong>Lifespan</strong> = rata-rata lama dari order pertama sampai terakhir, <strong>Jarak Beli</strong> = rata-rata jarak antar order (keduanya dihitung untuk pelanggan 2x order ke atas). Seluruh angka memakai order valid yang sama dengan RFM (tanpa batal &amp; retur).
              </div>
            )}

            {ltvError && (
              <div style={{ padding: 18, color: 'var(--color-danger-text)', fontSize: 13 }}>Gagal memuat metrik LTV: {ltvError}</div>
            )}
            {!ltvError && !ltvData && (
              <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
                {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} style={{ width: '100%', height: 40, borderRadius: 8 }} />)}
              </div>
            )}
            {!ltvError && ltvData && (
              <div style={{ overflowX: 'auto' }}>
                <CardTable>
                  {tableMode === 'value' ? (
                    <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                      <thead>
                        <tr style={{ background: 'var(--color-bg)', borderBottom: '1px solid var(--color-border)', textAlign: 'left' }}>
                          <th style={thCell}>Segmen &amp; Kriteria</th>
                          <th style={{ ...thCell, textAlign: 'right' }}>Pelanggan &amp; Porsi</th>
                          <th style={{ ...thCell, textAlign: 'right' }}>Total Nilai / Omzet</th>
                          <th style={{ ...thCell, textAlign: 'right' }}>LTV / Pelanggan &amp; AOV</th>
                          <th style={{ ...thCell, textAlign: 'right' }}>Frekuensi &amp; Repeat</th>
                          <th style={{ ...thCell, textAlign: 'right' }}>Lifespan &amp; Jarak Beli</th>
                          <th style={{ ...thCell, textAlign: 'right' }}>Aksi</th>
                        </tr>
                      </thead>
                      <tbody>
                        {orderedRows.map(r => {
                          const meta = SEGMENT_META[r.segment]
                          const isSelected = selectedSegment === r.segment
                          return (
                            <tr
                              key={r.segment}
                              onClick={() => handleCardClick(r.segment)}
                              style={{
                                borderTop: '1px solid var(--color-border)', cursor: 'pointer',
                                background: isSelected ? meta.tintBg : 'var(--color-surface)',
                                transition: 'background 0.12s ease',
                              }}
                            >
                              <td style={tdCell}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                  <span style={{ width: 10, height: 10, borderRadius: 3, background: meta.color, flexShrink: 0 }} />
                                  <div>
                                    <div style={{ fontWeight: 700, color: isSelected ? meta.tintText : 'var(--color-text-primary)' }}>
                                      {meta.label}
                                    </div>
                                    <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 1 }}>
                                      {getSegmentCriteriaLabel(r.segment, activeBrand)}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td style={{ ...tdCell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                                <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>
                                  {num(r.customers)} <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--color-text-secondary)' }}>({pct1(r.customerShare)})</span>
                                </div>
                                <div style={{ height: 4, width: 96, marginLeft: 'auto', marginTop: 5, borderRadius: 2, background: 'var(--color-surface-alt)', overflow: 'hidden' }}>
                                  <div style={{ height: '100%', width: `${Math.max(r.customers > 0 ? 4 : 0, (r.customerShare / kpiSummary.maxCustShare) * 100)}%`, background: meta.color }} />
                                </div>
                              </td>
                              <td style={{ ...tdCell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                                <div style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                  {rupiah(r.revenue)} <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--color-text-secondary)' }}>({pct1(r.revenueShare)})</span>
                                </div>
                                <div style={{ height: 4, width: 112, marginLeft: 'auto', marginTop: 5, borderRadius: 2, background: 'var(--color-surface-alt)', overflow: 'hidden' }}>
                                  <div style={{ height: '100%', width: `${Math.max(r.revenue > 0 ? 4 : 0, (r.revenueShare / kpiSummary.maxRevShare) * 100)}%`, background: meta.color }} />
                                </div>
                              </td>
                              <td style={{ ...tdCell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                                <div style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>{rupiah(r.ltv)}</div>
                                <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 1 }}>AOV {rupiah(r.aov)}</div>
                              </td>
                              <td style={{ ...tdCell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                                <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{dec2(r.frequency)}x</div>
                                <div style={{ fontSize: 11, fontWeight: 600, color: r.repeatRate >= 0.5 ? 'var(--color-success-text)' : 'var(--color-text-secondary)', marginTop: 1 }}>
                                  {pct1(r.repeatRate)} repeat
                                </div>
                              </td>
                              <td style={{ ...tdCell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                                <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{spanLabel(r.lifespanDays)}</div>
                                <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 1 }}>
                                  {r.gapDays != null ? `tiap ${spanLabel(r.gapDays)}` : '—'}
                                </div>
                              </td>
                              <td style={{ ...tdCell, textAlign: 'right' }}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600, color: isSelected ? meta.tintText : 'var(--color-primary)' }}>
                                  {isSelected ? <>Dibuka <ArrowDown size={13} /></> : <>Lihat <ArrowRight size={13} /></>}
                                </span>
                              </td>
                            </tr>
                          )
                        })}
                        <tr style={{ borderTop: '2px solid var(--color-border)', background: 'var(--color-bg)', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                          <td style={tdCell}>Total Semua Segmen ({SEGMENT_ORDER.length} segmen)</td>
                          <td style={{ ...tdCell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{num(ltvData.total.customers)} (100%)</td>
                          <td style={{ ...tdCell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{rupiah(ltvData.total.revenue)} (100%)</td>
                          <td style={{ ...tdCell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                            <div>{rupiah(ltvData.total.ltv)}</div>
                            <div style={{ fontSize: 11, fontWeight: 500, color: 'var(--color-text-secondary)' }}>AOV {rupiah(ltvData.total.aov)}</div>
                          </td>
                          <td style={{ ...tdCell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                            <div>{dec2(ltvData.total.frequency)}x</div>
                            <div style={{ fontSize: 11, fontWeight: 500, color: 'var(--color-text-secondary)' }}>{pct1(ltvData.total.repeatRate)} repeat</div>
                          </td>
                          <td style={{ ...tdCell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                            <div>{spanLabel(ltvData.total.lifespanDays)}</div>
                            <div style={{ fontSize: 11, fontWeight: 500, color: 'var(--color-text-secondary)' }}>{ltvData.total.gapDays != null ? `tiap ${spanLabel(ltvData.total.gapDays)}` : '—'}</div>
                          </td>
                          <td style={{ ...tdCell, textAlign: 'right', fontSize: 11, fontWeight: 500, color: 'var(--color-text-muted)' }}>
                            {num(ltvData.total.orders)} order
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  ) : (
                    <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                      <thead>
                        <tr style={{ background: 'var(--color-bg)', borderBottom: '1px solid var(--color-border)', textAlign: 'left' }}>
                          <th style={thCell}>Segmen</th>
                          <th style={{ ...thCell, textAlign: 'right' }}>Pelanggan</th>
                          <th style={{ ...thCell, textAlign: 'right' }}>Total Order</th>
                          <th style={{ ...thCell, textAlign: 'right' }}>Total Nilai</th>
                          {FREQ_BANDS.map(b => <th key={b.key} style={{ ...thCell, textAlign: 'right' }}>{b.label}</th>)}
                          <th style={{ ...thCell, textAlign: 'right' }}>0x (Belum Valid)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...orderedRows, ltvData.total].map(r => {
                          const isTotal = r.segment === 'total'
                          const meta = isTotal ? null : SEGMENT_META[r.segment]
                          const isSelected = !isTotal && selectedSegment === r.segment
                          return (
                            <tr
                              key={r.segment}
                              onClick={isTotal ? undefined : () => handleCardClick(r.segment)}
                              style={{
                                borderTop: isTotal ? '2px solid var(--color-border)' : '1px solid var(--color-border)',
                                background: isTotal ? 'var(--color-bg)' : isSelected && meta ? meta.tintBg : 'var(--color-surface)',
                                fontWeight: isTotal ? 700 : 400, cursor: isTotal ? 'default' : 'pointer',
                                color: 'var(--color-text-primary)',
                              }}
                            >
                              <td style={{ ...tdCell, fontWeight: isTotal ? 700 : 600 }}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                                  {meta && <span style={{ width: 9, height: 9, borderRadius: 2, background: meta.color }} />}
                                  {isTotal ? 'Total Semua Segmen' : meta?.label ?? r.segment}
                                </span>
                              </td>
                              <td style={{ ...tdCell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{num(r.customers)}</td>
                              <td style={{ ...tdCell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{num(r.orders)}</td>
                              <td style={{ ...tdCell, textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{rupiah(r.revenue)}</td>
                              {FREQ_BANDS.map(b => (
                                <td key={b.key} style={{ ...tdCell, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: r[b.key] === 0 ? 'var(--color-text-muted)' : undefined }}>
                                  {num(r[b.key])}
                                </td>
                              ))}
                              <td style={{ ...tdCell, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: r.f0 === 0 ? 'var(--color-text-muted)' : undefined }}>
                                {num(r.f0)}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  )}
                </CardTable>
              </div>
            )}
          </div>

          {/* ── Contextual Drilldown Panel ──────────────────────────────── */}
          {selectedSegment && selectedMeta && (
            <div style={{ ...cardStyle, overflow: 'hidden', border: `1.5px solid ${selectedMeta.color}` }}>
              <div style={{
                padding: '12px 18px', background: selectedMeta.tintBg, borderBottom: '1px solid var(--color-border)',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span style={{ width: 10, height: 10, borderRadius: 3, background: selectedMeta.color }} />
                  <h2 style={{ fontSize: 15, fontWeight: 700, color: selectedMeta.tintText, margin: 0 }}>
                    Drilldown: {selectedMeta.label} — {num(drilldownRows.length)} Pelanggan
                  </h2>
                  <span style={{ fontSize: 12, color: selectedMeta.tintText, opacity: 0.85 }}>
                    {getSegmentCriteriaLabel(selectedSegment, activeBrand)}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Select value={drilldownCs} onChange={setDrilldownCs} style={{ height: 34, width: 160 }} searchable placeholder="Semua CS">
                    <option value="">Semua CS</option>
                    {csOptions.map(c => <option key={c} value={c}>{c}</option>)}
                  </Select>
                  <button type="button" onClick={() => setTodoSource({ title: selectedMeta.label, rows: drilldownRows })} style={{ ...primaryBtnStyle, height: 34, padding: '0 12px', fontSize: 12 }}>
                    <ListTodo size={14} /> Buat To Do
                  </button>
                  <button type="button" onClick={() => exportRows(drilldownRows, `segmen_${selectedSegment}.xlsx`, drilldownFilter())} style={{ ...ghostBtnStyle, height: 34, padding: '0 12px', fontSize: 12, background: 'var(--color-surface)' }}>
                    <Download size={14} /> Export
                  </button>
                  <button type="button" onClick={() => setSelectedSegment(null)} aria-label="Tutup drilldown" style={{ ...ghostBtnStyle, width: 34, height: 34, padding: 0, justifyContent: 'center', background: 'var(--color-surface)' }}>
                    <X size={15} />
                  </button>
                </div>
              </div>
              <div style={{ padding: 16 }}>
                {drilldownLoading ? (
                  <div style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Memuat daftar pelanggan…</div>
                ) : (
                  <CustomerDrilldownTable key={`${selectedSegment}-${drilldownCs}`} rows={drilldownRows} />
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* ── Filter Kustom & Saved Segments Tab ──────────────────────────── */}
      {activeTab === 'builder' && (
        <>
          <div style={{ ...cardStyle, padding: 18 }}>
            <div style={{ marginBottom: 14 }}>
              <h2 style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>Buat Filter Kustom</h2>
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2 }}>
                Susun kombinasi kondisi DAN / ATAU untuk membuat segmen target, export Excel, atau kirim To Do ke CS.
              </div>
            </div>
            <div className="segment-builder" style={{ padding: 0 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
                <div>
                  <label style={labelStyle}>Nama Segmen</label>
                  <input value={builderName} onChange={e => setBuilderName(e.target.value)} style={{ ...inputStyle, marginBottom: 10 }} placeholder="cth. Aktif Belum Closing" />
                  <label style={labelStyle}>Deskripsi (opsional)</label>
                  <textarea value={builderDescription} onChange={e => setBuilderDescription(e.target.value)} style={textareaStyle} />
                </div>

                <div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {(['AND', 'OR'] as const).map(l => {
                      const active = builderConditions.slice(1).every(c => resolveJoiner(c, builderLogic) === l) && (builderConditions.length > 1 || builderLogic === l)
                      return (
                        <button key={l} onClick={() => setAllJoiners(l)} style={{
                          flex: 1, height: 40, borderRadius: 10, fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                          border: active ? 'none' : '1px solid var(--color-border)',
                          background: active ? 'var(--color-primary)' : 'var(--color-surface)',
                          color: active ? '#fff' : 'var(--color-text-primary)',
                        }}>{l === 'AND' ? 'SEMUA kondisi (AND)' : 'SALAH SATU (OR)'}</button>
                      )
                    })}
                  </div>
                  {builderConditions.length > 1 && (
                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 6 }}>
                      Klik DAN / ATAU di antara kondisi untuk menggantinya satu per satu. DAN diproses lebih dulu: A DAN B ATAU C = (A DAN B) ATAU C.
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {groupConditions(builderConditions, builderLogic).map((group, gi, groups) => (
                    <div key={group[0].id}>
                      {gi > 0 && <JoinerToggle value="OR" onClick={() => setJoiner(group[0].id, 'AND')} strong />}
                      <div style={groups.length > 1 ? {
                        display: 'flex', flexDirection: 'column', gap: 0, padding: 8, borderRadius: 14,
                        border: '1.5px dashed var(--color-border-strong)',
                      } : { display: 'flex', flexDirection: 'column', gap: 0 }}>
                        {group.map((c, i) => (
                          <div key={c.id}>
                            {i > 0 && <JoinerToggle value="AND" onClick={() => setJoiner(c.id, 'OR')} />}
                            <SegmentConditionRow condition={c} onChange={next => updateCondition(c.id, next)} onRemove={() => removeCondition(c.id)} brand={activeBrand ?? undefined} />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                <button onClick={addCondition} style={{
                  width: '100%', height: 42, borderRadius: 10, border: '1.5px dashed var(--color-border-strong)',
                  background: 'transparent', color: 'var(--color-text-secondary)', fontSize: 13, fontWeight: 600,
                  cursor: 'pointer', fontFamily: 'inherit',
                }}>+ Tambah Kondisi</button>

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <button onClick={handleSaveSegment} disabled={saving || !builderName.trim() || builderConditions.length === 0} style={{ ...primaryBtnStyle, flex: 1, opacity: (!builderName.trim() || builderConditions.length === 0) ? 0.5 : 1 }}>
                    {saving ? <Loader2 size={16} className="spin" /> : 'Simpan Segmen'}
                  </button>
                  <button onClick={() => exportRows(previewRows, `${builderName || 'segmen'}.xlsx`, builderFilter())} disabled={previewBusy} title={previewLoading ? 'Tunggu preview selesai dihitung' : undefined} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center', opacity: previewBusy ? 0.5 : 1 }}>Export Hasil</button>
                  <button onClick={() => setCsTodoDialogOpen(true)} disabled={builderConditions.length === 0 || previewBusy} title={previewLoading ? 'Tunggu preview selesai dihitung' : undefined} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center', opacity: (builderConditions.length === 0 || previewBusy) ? 0.5 : 1 }}>
                    <FileJson size={14} /> Buat To Do untuk CS
                  </button>
                </div>
              </div>

              <div className="segment-builder-preview">
                {previewLoading ? (
                  <SkeletonPreview />
                ) : previewError ? (
                  <div style={{ fontSize: 12, color: 'var(--color-danger)' }}>Gagal memuat preview: {previewError}</div>
                ) : (
                  <>
                    <div style={{ fontSize: 32, fontWeight: 700, color: 'var(--color-primary)', lineHeight: 1 }}>{num(previewRows.length)}</div>
                    <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginBottom: 16 }}>pelanggan cocok dari total {num(totalCustomers)} customer</div>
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
          </div>

          {savedSegments.length > 0 && (
            <div style={{ ...cardStyle, padding: 18 }}>
              <h2 style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 12px' }}>Segmen Tersimpan ({savedSegments.length})</h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {savedSegments.map(s => (
                  <div key={s.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', borderRadius: 10, border: '1px solid var(--color-border)' }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{s.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>
                        {num(savedCounts[s.id] ?? 0)} customer · diperbarui {(s.updated_at ?? s.created_at).slice(0, 10)}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button onClick={() => handleLoadSegment(s)} style={{ ...ghostBtnStyle, height: 34, padding: '0 12px', fontSize: 12 }}><FolderOpen size={13} /> Load</button>
                      <button onClick={() => handleDeleteSegment(s.id)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-danger)', display: 'flex', padding: 8 }}><Trash2 size={14} /></button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {todoSource && (
        <CreateTodoDialog
          defaultTitle={`Follow up segmen ${todoSource.title}`}
          onConfirm={handleCreateTodoConfirm}
          onCancel={() => setTodoSource(null)}
        />
      )}

      {csTodoDialogOpen && (
        <CreateCsTodoDialog
          defaultTitle={builderName || 'Segmen Kustom'}
          customerCount={previewRows.length}
          onConfirm={handleCreateCsTodoConfirm}
          onCancel={() => setCsTodoDialogOpen(false)}
        />
      )}
    </div>
  )
}
