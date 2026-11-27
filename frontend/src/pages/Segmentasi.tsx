import { everproWibSql } from '../lib/everproDate'
import { useEffect, useState, useSyncExternalStore } from 'react'
import * as XLSX from 'xlsx'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { Phone, Download, ListTodo, Loader2, Trash2, FolderOpen, X, FileJson } from 'lucide-react'
import {
  getSegmentCounts, getCustomersBySegment, executeSegmentBuilder,
  getSavedSegments, saveSegment, deleteSegment, touchSegment, getSegmentCriteriaLabel,
  type SegmentCount, type CustomerRow, type SavedSegment,
} from '../lib/segmentasiQueries'
import { groupConditions, resolveJoiner, type SegmentCondition } from '../lib/segmentEngine'
import { createTodo, type TodoPriority } from '../lib/todosQueries'
import { buildCsTodoExportPayload, buildCsTodoExportFilename, loadCsTodoReferenceData, type CsTodoPriority } from '../lib/csTodoExport'
import { saveCsTodoFile } from '../lib/csTodoFile'
import CreateCsTodoDialog from '../components/CreateCsTodoDialog'
import SegmentLtvPanel from '../components/SegmentLtvPanel'
import { getDB } from '../lib/db'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import SegmentConditionRow, { describeCondition } from '../components/SegmentConditionRow'
import Select from '../components/Select'
import DatePicker from '../components/DatePicker'
import { SkeletonPreview } from '../components/Skeleton'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle, textareaStyle, labelStyle } from '../lib/styles'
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
  const activeBrand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [segmentCounts, setSegmentCounts] = useState<SegmentCount[]>([])
  const [selectedSegment, setSelectedSegment] = useState<string | null>(null)
  const [drilldownCs, setDrilldownCs] = useState('')
  const [csOptions, setCsOptions] = useState<string[]>([])
  const [drilldownRows, setDrilldownRows] = useState<CustomerRow[]>([])

  const [builderOpen, setBuilderOpen] = useState(false)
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
    loadSegmentCounts()
    loadSavedSegments()
    ;(async () => {
      const d = getDB()
      const [{ c }] = await d.select<{ c: number }[]>('SELECT COUNT(*) as c FROM customers WHERE brand=$1', [activeBrand])
      setTotalCustomers(c)
      const csRows = await d.select<{ name: string }[]>(
        `SELECT DISTINCT cs_retention_name as name FROM orders WHERE cs_retention_name IS NOT NULL AND brand=$1
         UNION SELECT DISTINCT cs_retention_name as name FROM cs_new_mappings WHERE is_active=1`,
        [activeBrand]
      )
      setCsOptions(csRows.map(r => r.name).filter(Boolean).sort())
    })()
  }, [activeBrand])

  async function handleCardClick(segment: string) {
    if (!activeBrand) return
    setSelectedSegment(segment)
    setDrilldownRows(await getCustomersBySegment(segment, activeBrand, drilldownCs || undefined))
  }

  useEffect(() => {
    if (selectedSegment) handleCardClick(selectedSegment)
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
      setBuilderOpen(true)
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 14 }}>
        {SEGMENT_ORDER.map(seg => {
          const data = segmentCounts.find(s => s.segment === seg)
          const meta = SEGMENT_META[seg]
          const count = data?.count ?? 0
          const pct = data?.percentage ?? 0
          return (
            <div key={seg} onClick={() => handleCardClick(seg)} style={{
              ...cardStyle, padding: 18, cursor: 'pointer', borderLeft: `4px solid ${meta.color}`,
              outline: selectedSegment === seg ? `2px solid ${meta.color}` : 'none',
            }}>
              <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)' }}>{meta.label}</div>
              <div style={{ fontSize: 32, fontWeight: 700, color: 'var(--color-text-primary)', lineHeight: 1.1 }}>{count}</div>
              <div style={{ fontSize: 14, color: 'var(--color-text-secondary)', marginBottom: 6 }}>{pct}%</div>
              <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 8 }}>{getSegmentCriteriaLabel(seg)}</div>
              <div style={{ height: 5, borderRadius: 3, background: 'var(--color-surface-alt)', marginBottom: 10, overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${pct}%`, background: meta.color }} />
              </div>
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                Avg: {rupiah(data?.avg_spend ?? 0)} · {(data?.avg_orders ?? 0).toFixed(1)} order
              </div>
            </div>
          )
        })}
      </div>

      {activeBrand && <SegmentLtvPanel brand={activeBrand} segmentMeta={SEGMENT_META} segmentOrder={SEGMENT_ORDER} />}

      {selectedSegment && selectedMeta && (
        <div style={{ ...cardStyle, padding: 18 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>{selectedMeta.label} — {drilldownRows.length} Pelanggan</h2>
              <span style={{ padding: '4px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700, background: `${selectedMeta.color}1A`, color: selectedMeta.color }}>{selectedMeta.label}</span>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Select value={drilldownCs} onChange={setDrilldownCs} style={{ height: 38, width: 160 }} searchable placeholder="Semua CS">
                <option value="">Semua CS</option>
                {csOptions.map(c => <option key={c} value={c}>{c}</option>)}
              </Select>
              <button onClick={() => setTodoSource({ title: selectedMeta.label, rows: drilldownRows })} style={{ ...primaryBtnStyle, height: 38, padding: '0 14px', fontSize: 13 }}>
                <ListTodo size={14} /> Buat To Do
              </button>
              <button onClick={() => exportRows(drilldownRows, `segmen_${selectedSegment}.xlsx`, drilldownFilter())} style={{ ...ghostBtnStyle, height: 38, fontSize: 13 }}>
                <Download size={14} /> Export
              </button>
            </div>
          </div>
          <CustomerDrilldownTable key={`${selectedSegment}-${drilldownCs}`} rows={drilldownRows} />
        </div>
      )}

      <div style={cardStyle}>
        <button onClick={() => setBuilderOpen(o => !o)} style={{
          width: '100%', textAlign: 'left', padding: 18, border: 'none', background: 'transparent', cursor: 'pointer',
          fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)', fontFamily: 'inherit',
        }}>Buat Filter Kustom {builderOpen ? '▲' : '▼'}</button>

        {builderOpen && (
          <div className="segment-builder">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
              <div>
                <label style={labelStyle}>Nama Segmen</label>
                <input value={builderName} onChange={e => setBuilderName(e.target.value)} style={{ ...inputStyle, marginBottom: 10 }} placeholder="cth. Aktif Belum Closing" />
                <label style={labelStyle}>Deskripsi (opsional)</label>
                <textarea value={builderDescription} onChange={e => setBuilderDescription(e.target.value)} style={textareaStyle} />
              </div>

              {/* The segment-wide toggle is now a shortcut: it sets every row's joiner at once. Each
                  joiner between two rows can then be flipped on its own, which is how a segment gets
                  "A dan B atau C". It shows as selected only while every row agrees with it. */}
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

              <div style={{ display: 'flex', gap: 10 }}>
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
          <h2 style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 12px' }}>Saved Segments</h2>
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
