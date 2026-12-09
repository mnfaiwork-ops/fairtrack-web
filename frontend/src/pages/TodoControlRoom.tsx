import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { getActiveBrand, subscribeActiveBrand } from '../lib/brandStore'
import {
  closeTodoProgram,
  exportProgramXlsx,
  getControlRoom,
  getLeadProgramCustomers,
  getProgramScripts,
  listLeadCsUsers,
  listLeadPrograms,
  reassignProgramCustomers,
  updateProgramAttribution,
  updateProgramScripts,
  type ControlRoomResponse,
  type CsUserOption,
  type LeadProgramCustomerRow,
} from '../lib/todoProgram'

const FILTER_OPTIONS = [
  { key: 'all', label: 'Semua' },
  { key: 'belum', label: 'Belum dichat' },
  { key: 'due', label: 'Pesan 2 jatuh tempo' },
  { key: 'overdue', label: 'Pesan 2 terlambat' },
  { key: 'replied', label: 'Dibalas' },
  { key: 'waiting', label: 'Menunggu' },
  { key: 'done', label: 'Selesai' },
  { key: 'escalated', label: 'Eskalasi' },
]

function formatRp(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '-'
  return 'Rp' + Math.round(Number(v)).toLocaleString('id-ID')
}

function statusBadge(r: LeadProgramCustomerRow): { label: string; bg: string; fg: string } {
  if (r.is_overdue) return { label: 'Pesan 2 terlambat', bg: '#FEF2F2', fg: '#B91C1C' }
  if (r.is_due) return { label: 'Pesan 2 jatuh tempo', bg: '#FFFBEB', fg: '#B45309' }
  switch (r.flow_status) {
    case 'belum': return { label: 'Belum dichat', bg: '#EEF2FF', fg: '#4338CA' }
    case 'p1_sent': return { label: 'Pesan 1 terkirim', bg: '#F1F5F9', fg: '#475569' }
    case 'p2_sent': return { label: 'Pesan 2 terkirim', bg: '#F1F5F9', fg: '#475569' }
    case 'replied': return { label: 'Dibalas', bg: '#ECFDF5', fg: '#047857' }
    case 'reordered': return { label: 'Order lagi', bg: '#ECFDF5', fg: '#047857' }
    case 'no_response': return { label: 'Tidak respon', bg: '#F1F5F9', fg: '#475569' }
    case 'dead': return { label: 'Dead / tidak cocok', bg: '#FEF2F2', fg: '#B91C1C' }
    default: return { label: r.flow_status, bg: '#F1F5F9', fg: '#475569' }
  }
}

export default function TodoControlRoom() {
  const activeBrand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand) ?? 'amura'
  const navigate = useNavigate()
  const listSectionRef = useRef<HTMLElement | null>(null)

  const [programs, setPrograms] = useState<{ id: number; name: string; status: string; cs_count: number; total_customers: number; starts_on: string; deadline: string | null }[]>([])
  const [selectedProgramId, setSelectedProgramId] = useState<number | null>(null)
  const [loadingPrograms, setLoadingPrograms] = useState(true)

  const [data, setData] = useState<ControlRoomResponse | null>(null)
  const [loadingRoom, setLoadingRoom] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [csOptions, setCsOptions] = useState<CsUserOption[]>([])

  // Fase 3 modals / inline panels
  const [reassignOpen, setReassignOpen] = useState(false)
  const [reassignSourceTodo, setReassignSourceTodo] = useState<number | ''>('')
  const [reassignTargetUser, setReassignTargetUser] = useState<number | ''>('')
  const [reassignCount, setReassignCount] = useState(10)
  const [selectedRowIds, setSelectedRowIds] = useState<number[]>([])

  const [scriptsOpen, setScriptsOpen] = useState(false)
  const [editScripts, setEditScripts] = useState<{ code: string; angle: string; step_no: number; body: string }[]>([])
  const [attrDaysInput, setAttrDaysInput] = useState(14)
  const [busyAction, setBusyAction] = useState(false)

  // Daftar customer berpaging 50 (muncul saat Lead klik CS / "Lihat daftar" / posisi / naskah)
  const [listOpen, setListOpen] = useState(false)
  const [listTodoId, setListTodoId] = useState<number | null>(null)
  const [listFilter, setListFilter] = useState('all')
  const [listScript, setListScript] = useState('')
  const [listSearch, setListSearch] = useState('')
  const [listPage, setListPage] = useState(1)
  const [listRows, setListRows] = useState<LeadProgramCustomerRow[]>([])
  const [listTotal, setListTotal] = useState(0)
  const [listLastPage, setListLastPage] = useState(1)
  const [loadingList, setLoadingList] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoadingPrograms(true)
    setError(null)
    listLeadPrograms(activeBrand)
      .then(res => {
        if (cancelled) return
        setPrograms(res.programs)
        setSelectedProgramId(prev => {
          if (prev && res.programs.some(p => p.id === prev)) return prev
          return res.programs[0]?.id ?? null
        })
      })
      .catch(err => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoadingPrograms(false)
      })
    return () => { cancelled = true }
  }, [activeBrand])

  const reloadRoom = useCallback(async (pid: number) => {
    setLoadingRoom(true)
    setError(null)
    try {
      const res = await getControlRoom(pid)
      setData(res)
      setAttrDaysInput(res.program.attribution_days ?? 14)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoadingRoom(false)
    }
  }, [])

  useEffect(() => {
    listLeadCsUsers(activeBrand).then(r => setCsOptions(r.users)).catch(() => {})
  }, [activeBrand])

  useEffect(() => {
    if (!selectedProgramId) {
      setData(null)
      return
    }
    setListOpen(false)
    setReassignOpen(false)
    setScriptsOpen(false)
    setSelectedRowIds([])
    void reloadRoom(selectedProgramId)
  }, [selectedProgramId, reloadRoom])

  const loadCustomerList = useCallback(async (
    pid: number,
    opts: { todoId: number | null; filter: string; script: string; q: string; page: number },
  ) => {
    setLoadingList(true)
    try {
      const res = await getLeadProgramCustomers(pid, {
        todo_id: opts.todoId,
        filter: opts.filter,
        script_code: opts.script,
        q: opts.q,
        page: opts.page,
        per_page: 50,
      })
      setListRows(res.rows)
      setListTotal(res.total)
      setListLastPage(res.last_page)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoadingList(false)
    }
  }, [])

  useEffect(() => {
    if (!listOpen || !selectedProgramId) return
    void loadCustomerList(selectedProgramId, {
      todoId: listTodoId,
      filter: listFilter,
      script: listScript,
      q: listSearch,
      page: listPage,
    })
  }, [listOpen, selectedProgramId, listTodoId, listFilter, listScript, listSearch, listPage, loadCustomerList])

  function openList(opts: { todoId?: number | null; filter?: string; script?: string }) {
    setListTodoId(opts.todoId ?? null)
    setListFilter(opts.filter ?? 'all')
    setListScript(opts.script ?? '')
    setListSearch('')
    setListPage(1)
    setListOpen(true)
    setTimeout(() => listSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
  }

  async function handleReassignBottom() {
    if (!selectedProgramId || !reassignSourceTodo || !reassignTargetUser) return
    setBusyAction(true)
    setError(null)
    setNotice(null)
    try {
      const res = await reassignProgramCustomers(selectedProgramId, {
        mode: 'bottom_uncontacted',
        source_todo_id: Number(reassignSourceTodo),
        target_user_id: Number(reassignTargetUser),
        count: Math.max(1, reassignCount),
      })
      setNotice(`${res.moved_count} customer dipindahkan ke ${res.target_cs}.`)
      setReassignOpen(false)
      await reloadRoom(selectedProgramId)
      if (listOpen) {
        await loadCustomerList(selectedProgramId, { todoId: listTodoId, filter: listFilter, script: listScript, q: listSearch, page: listPage })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyAction(false)
    }
  }

  async function handleReassignSelected() {
    if (!selectedProgramId || selectedRowIds.length === 0 || !reassignTargetUser) return
    setBusyAction(true)
    setError(null)
    setNotice(null)
    try {
      const res = await reassignProgramCustomers(selectedProgramId, {
        mode: 'selected',
        target_user_id: Number(reassignTargetUser),
        todo_customer_ids: selectedRowIds,
      })
      setNotice(`${res.moved_count} customer terpilih dipindahkan ke ${res.target_cs}.`)
      setSelectedRowIds([])
      await reloadRoom(selectedProgramId)
      if (listOpen) {
        await loadCustomerList(selectedProgramId, { todoId: listTodoId, filter: listFilter, script: listScript, q: listSearch, page: listPage })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyAction(false)
    }
  }

  async function handleOpenScripts() {
    if (!selectedProgramId) return
    setScriptsOpen(v => !v)
    if (!scriptsOpen) {
      try {
        const res = await getProgramScripts(selectedProgramId)
        setEditScripts(res.scripts.map(s => ({ code: s.code, angle: s.angle ?? '', step_no: s.step_no, body: s.body })))
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }
  }

  async function handleSaveScripts() {
    if (!selectedProgramId || editScripts.length === 0) return
    setBusyAction(true)
    setError(null)
    setNotice(null)
    try {
      const res = await updateProgramScripts(selectedProgramId, editScripts)
      setNotice(`${res.updated} naskah diperbarui (berlaku untuk langkah yang belum terkirim).`)
      setScriptsOpen(false)
      await reloadRoom(selectedProgramId)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyAction(false)
    }
  }

  async function handleExport() {
    if (!selectedProgramId) return
    setBusyAction(true)
    setError(null)
    setNotice(null)
    try {
      const n = await exportProgramXlsx(selectedProgramId)
      setNotice(`File xlsx berhasil diunduh (${n} baris).`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyAction(false)
    }
  }

  async function handleCloseProgram() {
    if (!selectedProgramId || !data) return
    if (!window.confirm(`Tutup program "${data.program.name}"? Program akan hilang dari antrian CS dan tetap tersimpan di Control Room.`)) return
    setBusyAction(true)
    setError(null)
    setNotice(null)
    try {
      await closeTodoProgram(selectedProgramId)
      setNotice('Program ditutup (status selesai).')
      const list = await listLeadPrograms(activeBrand)
      setPrograms(list.programs)
      await reloadRoom(selectedProgramId)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyAction(false)
    }
  }

  async function handleSaveAttribution() {
    if (!selectedProgramId) return
    setBusyAction(true)
    setError(null)
    setNotice(null)
    try {
      await updateProgramAttribution(selectedProgramId, Math.max(1, Math.min(90, attrDaysInput)))
      setNotice(`Jendela atribusi diperbarui ke ${attrDaysInput} hari.`)
      await reloadRoom(selectedProgramId)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyAction(false)
    }
  }

  const hasAttention = useMemo(() => {
    if (!data) return false
    const a = data.attention
    return a.escalations.length > 0 || a.overdue_cs.length > 0 || a.inactive_today_cs.length > 0 || a.lagging_cs.length > 0
  }, [data])

  const stepsSubtitle = useMemo(() => {
    if (!data || data.program.steps.length === 0) return ''
    return data.program.steps
      .map(s => s.offset_days === 0 ? s.label : `${s.label} di H+${s.offset_days}`)
      .join(' lalu ')
  }, [data])

  const rangeStart = listTotal === 0 ? 0 : (listPage - 1) * 50 + 1
  const rangeEnd = Math.min(listPage * 50, listTotal)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, color: '#0F172A', fontSize: 14 }}>
      <nav aria-label="Program aktif" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: '#475569', marginRight: 4 }}>Program</span>
        {programs.map(p => {
          const on = p.id === selectedProgramId
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelectedProgramId(p.id)}
              style={{
                padding: '8px 12px', borderRadius: 8, fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
                border: on ? '1px solid #0F172A' : '1px solid #CBD5E1',
                background: on ? '#0F172A' : '#FFFFFF',
                color: on ? '#FFFFFF' : '#0F172A',
              }}
            >
              {p.name}{p.status !== 'aktif' ? ' (Selesai)' : ''}
            </button>
          )
        })}
        <button
          type="button"
          onClick={() => navigate('/buat-program')}
          style={{
            marginLeft: 'auto', padding: '10px 16px', borderRadius: 8, border: 0,
            background: '#4F46E5', color: '#FFFFFF', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit',
          }}
        >
          Buat program
        </button>
      </nav>

      {error && (
        <div style={{ padding: '12px 16px', borderRadius: 10, background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', fontSize: 13 }}>
          {error}
        </div>
      )}
      {notice && (
        <div style={{ padding: '12px 16px', borderRadius: 10, background: '#ECFDF5', border: '1px solid #A7F3D0', color: '#047857', fontSize: 13 }}>
          {notice}
        </div>
      )}

      {loadingPrograms ? (
        <div style={{ padding: 24, color: '#64748B' }}>Memuat daftar program...</div>
      ) : !selectedProgramId ? (
        <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: 32, textAlign: 'center', color: '#475569' }}>
          <h2 style={{ margin: '0 0 6px', fontSize: 18, color: '#0F172A' }}>Belum ada Program To Do untuk {activeBrand.toUpperCase()}</h2>
          <p style={{ margin: '0 0 16px', fontSize: 13 }}>Buat program pertama dari file .xlsx To Do CS agar progres per CS terbaca di sini.</p>
          <button
            type="button"
            onClick={() => navigate('/buat-program')}
            style={{ height: 40, padding: '0 18px', border: 0, borderRadius: 8, background: '#4F46E5', color: '#FFFFFF', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}
          >
            Buat program sekarang
          </button>
        </section>
      ) : loadingRoom || !data ? (
        <div style={{ padding: 24, color: '#64748B' }}>Memuat data Control Room...</div>
      ) : (
        <>
          <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: '20px 24px', display: 'flex', flexWrap: 'wrap', gap: '20px 32px', alignItems: 'center' }}>
            <div style={{ flex: '1 1 380px', minWidth: 0 }}>
              <h2 style={{ margin: '0 0 4px', fontSize: 22 }}>{data.program.name}</h2>
              <p style={{ margin: 0, color: '#475569', lineHeight: 1.5 }}>
                {data.summary.total} customer · {data.program.cs_count} CS · mulai {data.program.starts_on}
                {stepsSubtitle ? ` · ${stepsSubtitle}` : ''}
                {data.summary.initial_order_value > 0 ? ` · nilai order awal ${formatRp(data.summary.initial_order_value)}` : ''}
              </p>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 28 }}>
              <div>
                <div style={{ fontSize: 26, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                  {data.summary.contacted}<span style={{ fontSize: 14, color: '#64748B', fontWeight: 500 }}> / {data.summary.total}</span>
                </div>
                <div style={{ fontSize: 12, color: '#475569' }}>sudah dichat</div>
              </div>
              <div>
                <div style={{ fontSize: 26, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{data.summary.replied_pct}%</div>
                <div style={{ fontSize: 12, color: '#475569' }}>dibalas ({data.summary.replied})</div>
              </div>
              <div>
                <div style={{ fontSize: 26, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{data.summary.reordered}</div>
                <div style={{ fontSize: 12, color: '#475569' }}>order lagi</div>
              </div>
              <div>
                <div style={{ fontSize: 26, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                  {data.summary.reorder_revenue !== null ? formatRp(data.summary.reorder_revenue) : 'Rp0'}
                </div>
                <div style={{ fontSize: 12, color: '#475569' }}>omzet order lagi ({data.program.attribution_days} hari)</div>
              </div>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, flexBasis: '100%', alignItems: 'center' }}>
              <button
                type="button"
                onClick={() => openList({ todoId: null, filter: 'all', script: '' })}
                style={{ height: 38, padding: '0 14px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', fontWeight: 600, fontSize: 13, color: '#0F172A', cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Lihat daftar ({data.summary.total})
              </button>
              <button
                type="button"
                disabled={data.program.status !== 'aktif'}
                onClick={() => { setReassignOpen(v => !v); setScriptsOpen(false) }}
                style={{ height: 38, padding: '0 14px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', fontWeight: 600, fontSize: 13, color: '#0F172A', cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Pindahkan customer
              </button>
              <button
                type="button"
                disabled={data.program.status !== 'aktif'}
                onClick={() => navigate(`/buat-program?batch_from=${data.program.id}&name=${encodeURIComponent(data.program.name)}`)}
                style={{ height: 38, padding: '0 14px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', fontWeight: 600, fontSize: 13, color: '#0F172A', cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Tambah Batch 2
              </button>
              <button
                type="button"
                onClick={handleOpenScripts}
                style={{ height: 38, padding: '0 14px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', fontWeight: 600, fontSize: 13, color: '#0F172A', cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Ubah naskah
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={handleExport}
                style={{ height: 38, padding: '0 14px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', fontWeight: 600, fontSize: 13, color: '#0F172A', cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Export xlsx
              </button>
              {data.program.status === 'aktif' && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={handleCloseProgram}
                  style={{ height: 38, padding: '0 14px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', fontWeight: 600, fontSize: 13, color: '#B91C1C', cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  Tutup program
                </button>
              )}
              <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#475569' }}>
                <span>Atribusi</span>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={attrDaysInput}
                  onChange={e => setAttrDaysInput(Number(e.target.value) || 14)}
                  style={{ width: 54, height: 32, padding: '0 6px', borderRadius: 6, border: '1px solid #CBD5E1', fontSize: 13, fontFamily: 'inherit' }}
                />
                <span>hari</span>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={handleSaveAttribution}
                  style={{ height: 32, padding: '0 10px', borderRadius: 6, border: '1px solid #CBD5E1', background: '#FFFFFF', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  Simpan
                </button>
              </div>
            </div>
          </section>

          {reassignOpen && (
            <section style={{ background: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: 12, padding: 16, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
              <div style={{ flexBasis: '100%', fontWeight: 700, fontSize: 15 }}>Pindahkan N customer terbawah yang belum dichat</div>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600, color: '#475569' }}>
                Dari CS
                <select value={reassignSourceTodo} onChange={e => setReassignSourceTodo(e.target.value ? Number(e.target.value) : '')} style={{ height: 36, padding: '0 8px', borderRadius: 6, border: '1px solid #CBD5E1', fontFamily: 'inherit' }}>
                  <option value="">-- Pilih CS asal --</option>
                  {data.by_cs.map(c => <option key={c.todo_id} value={c.todo_id}>{c.cs_name} ({c.total - c.contacted} belum)</option>)}
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600, color: '#475569' }}>
                Jumlah (N terbawah)
                <input type="number" min={1} max={500} value={reassignCount} onChange={e => setReassignCount(Number(e.target.value) || 1)} style={{ height: 36, width: 100, padding: '0 8px', borderRadius: 6, border: '1px solid #CBD5E1', fontFamily: 'inherit' }} />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600, color: '#475569' }}>
                Ke CS tujuan
                <select value={reassignTargetUser} onChange={e => setReassignTargetUser(e.target.value ? Number(e.target.value) : '')} style={{ height: 36, padding: '0 8px', borderRadius: 6, border: '1px solid #CBD5E1', fontFamily: 'inherit' }}>
                  <option value="">-- Pilih CS tujuan --</option>
                  {csOptions.map(u => <option key={u.id} value={u.id}>{u.display_name}</option>)}
                </select>
              </label>
              <button
                type="button"
                disabled={busyAction || !reassignSourceTodo || !reassignTargetUser}
                onClick={handleReassignBottom}
                style={{ height: 36, padding: '0 16px', border: 0, borderRadius: 8, background: '#4F46E5', color: '#FFFFFF', fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Pindahkan sekarang
              </button>
              <button
                type="button"
                onClick={() => setReassignOpen(false)}
                style={{ height: 36, padding: '0 12px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Batal
              </button>
            </section>
          )}

          {scriptsOpen && (
            <section style={{ background: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: 12, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16 }}>Ubah naskah program</h3>
                  <div style={{ fontSize: 12, color: '#475569' }}>Berlaku untuk langkah yang belum terkirim. Placeholder <code>[nama]</code> dan <code>[nama CS]</code> tetap diisi otomatis.</div>
                </div>
                <button type="button" onClick={() => setScriptsOpen(false)} style={{ height: 34, padding: '0 12px', borderRadius: 6, border: '1px solid #CBD5E1', background: '#FFFFFF', cursor: 'pointer', fontFamily: 'inherit' }}>Tutup</button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {editScripts.map((sc, i) => (
                  <div key={`${sc.code}-${sc.step_no}`} style={{ padding: 10, borderRadius: 8, border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{sc.code} · Langkah {sc.step_no}{sc.angle ? ` · ${sc.angle}` : ''}</div>
                    <textarea
                      rows={2}
                      value={sc.body}
                      onChange={e => setEditScripts(prev => prev.map((it, idx) => idx === i ? { ...it, body: e.target.value } : it))}
                      style={{ padding: 8, borderRadius: 6, border: '1px solid #CBD5E1', fontSize: 13, fontFamily: 'inherit' }}
                    />
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" disabled={busyAction} onClick={handleSaveScripts} style={{ height: 38, padding: '0 16px', border: 0, borderRadius: 8, background: '#4F46E5', color: '#FFFFFF', fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}>
                  Simpan perubahan naskah
                </button>
              </div>
            </section>
          )}

          <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, overflow: 'hidden' }}>
            <div style={{ padding: '14px 16px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
              <h3 style={{ margin: 0, fontSize: 16 }}>Progres per CS</h3>
              <span style={{ fontSize: 12, color: '#475569' }}>Pesan 2 terlambat = lewat H+3 dan belum dikirim · klik nama CS untuk melihat daftar</span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', minWidth: 860, borderCollapse: 'separate', borderSpacing: 0, fontSize: 13 }}>
                <thead>
                  <tr>
                    <th scope="col" style={{ width: '18%', textAlign: 'left', padding: '10px 12px', fontSize: 12, color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', borderTop: '1px solid #E2E8F0' }}>CS</th>
                    <th scope="col" style={{ width: '14%', textAlign: 'left', padding: '10px 12px', fontSize: 12, color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', borderTop: '1px solid #E2E8F0' }}>Sudah dichat</th>
                    <th scope="col" style={{ width: '11%', textAlign: 'right', padding: '10px 12px', fontSize: 12, color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', borderTop: '1px solid #E2E8F0' }}>Dibalas</th>
                    <th scope="col" style={{ width: '14%', textAlign: 'right', padding: '10px 12px', fontSize: 12, color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', borderTop: '1px solid #E2E8F0' }}>Pesan 2 jatuh tempo</th>
                    <th scope="col" style={{ width: '9%', textAlign: 'right', padding: '10px 12px', fontSize: 12, color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', borderTop: '1px solid #E2E8F0' }}>Order lagi</th>
                    <th scope="col" style={{ width: '10%', textAlign: 'right', padding: '10px 12px', fontSize: 12, color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', borderTop: '1px solid #E2E8F0' }}>Omzet</th>
                    <th scope="col" style={{ width: '12%', textAlign: 'right', padding: '10px 12px', fontSize: 12, color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', borderTop: '1px solid #E2E8F0' }}>Nilai order awal</th>
                    <th scope="col" style={{ width: '12%', textAlign: 'left', padding: '10px 12px', fontSize: 12, color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', borderTop: '1px solid #E2E8F0' }}>Terakhir aktif</th>
                  </tr>
                </thead>
                <tbody>
                  {data.by_cs.map(row => {
                    const pct = row.total > 0 ? Math.min(100, Math.round((row.contacted / row.total) * 100)) : 0
                    return (
                      <tr
                        key={row.todo_id}
                        onClick={() => openList({ todoId: row.todo_id, filter: 'all', script: '' })}
                        style={{ cursor: 'pointer' }}
                      >
                        <th scope="row" style={{ textAlign: 'left', padding: '11px 12px', borderBottom: '1px solid #E2E8F0', fontWeight: 600, color: '#4F46E5' }}>
                          {row.cs_name}
                        </th>
                        <td style={{ padding: '11px 12px', borderBottom: '1px solid #E2E8F0', fontVariantNumeric: 'tabular-nums' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <div style={{ flex: 1, height: 6, background: '#F1F5F9', borderRadius: 3, overflow: 'hidden' }}>
                              <div style={{ width: `${pct}%`, height: 6, background: '#4F46E5', borderRadius: 3 }} />
                            </div>
                            <span>{row.contacted}</span>
                          </div>
                        </td>
                        <td style={{ padding: '11px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {row.replied} · {row.replied_pct}%
                        </td>
                        <td style={{
                          padding: '11px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right', fontVariantNumeric: 'tabular-nums',
                          color: row.overdue_count > 0 ? '#B45309' : '#0F172A', fontWeight: row.overdue_count > 0 ? 700 : 400,
                        }}>
                          {row.overdue_count > 0 ? `${row.due_count} · ${row.overdue_count} terlambat` : row.due_count}
                        </td>
                        <td style={{ padding: '11px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{row.reordered}</td>
                        <td style={{ padding: '11px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {formatRp(row.reorder_revenue ?? 0)}
                        </td>
                        <td style={{ padding: '11px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {formatRp(row.initial_order_value)}
                        </td>
                        <td style={{
                          padding: '11px 12px', borderBottom: '1px solid #E2E8F0',
                          color: !row.active_today && row.contacted < row.total ? '#B91C1C' : '#334155',
                          fontWeight: !row.active_today && row.contacted < row.total ? 600 : 400,
                        }}>
                          {row.last_active_at || 'Belum aktif'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td style={{ padding: '11px 12px', borderTop: '1px solid #CBD5E1', fontWeight: 700, background: '#F8FAFC' }}>Total</td>
                    <td style={{ padding: '11px 12px', borderTop: '1px solid #CBD5E1', fontWeight: 700, background: '#F8FAFC', fontVariantNumeric: 'tabular-nums' }}>{data.summary.contacted} / {data.summary.total}</td>
                    <td style={{ padding: '11px 12px', borderTop: '1px solid #CBD5E1', fontWeight: 700, background: '#F8FAFC', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{data.summary.replied} · {data.summary.replied_pct}%</td>
                    <td style={{ padding: '11px 12px', borderTop: '1px solid #CBD5E1', fontWeight: 700, background: '#F8FAFC', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{data.summary.due_count}</td>
                    <td style={{ padding: '11px 12px', borderTop: '1px solid #CBD5E1', fontWeight: 700, background: '#F8FAFC', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{data.summary.reordered}</td>
                    <td style={{ padding: '11px 12px', borderTop: '1px solid #CBD5E1', fontWeight: 700, background: '#F8FAFC', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{formatRp(data.summary.reorder_revenue ?? 0)}</td>
                    <td style={{ padding: '11px 12px', borderTop: '1px solid #CBD5E1', fontWeight: 700, background: '#F8FAFC', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{formatRp(data.summary.initial_order_value)}</td>
                    <td style={{ padding: '11px 12px', borderTop: '1px solid #CBD5E1', background: '#F8FAFC' }} />
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'stretch' }}>
            <section style={{ flex: '1 1 500px', minWidth: 0, background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: '16px 20px' }}>
              <h3 style={{ margin: '0 0 4px', fontSize: 16 }}>Posisi {data.summary.total} customer sekarang</h3>
              <p style={{ margin: '0 0 14px', fontSize: 12, color: '#475569' }}>Status alur program, bukan status Daily Tracker</p>
              <div style={{ display: 'grid', gridTemplateColumns: '165px minmax(0, 1fr) 44px', gap: '9px 12px', alignItems: 'center', fontSize: 13 }}>
                {data.positions.map(pos => {
                  const pct = data.summary.total > 0 ? Math.min(100, (pos.count / data.summary.total) * 100) : 0
                  return (
                    <div key={pos.key} style={{ display: 'contents' }}>
                      <button
                        type="button"
                        onClick={() => openList({ todoId: null, filter: pos.filter, script: '' })}
                        style={{ textAlign: 'left', border: 0, background: 'transparent', padding: 0, color: '#0F172A', fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}
                      >
                        {pos.label}
                      </button>
                      <div style={{ height: 14, background: '#F1F5F9', borderRadius: 3, overflow: 'hidden' }}>
                        <div style={{ width: `${pct}%`, height: 14, background: pos.color, borderRadius: 3 }} />
                      </div>
                      <span style={{ textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{pos.count}</span>
                    </div>
                  )
                })}
              </div>
            </section>

            <section style={{ flex: '1 1 400px', minWidth: 0, background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h3 style={{ margin: 0, fontSize: 16 }}>Perlu perhatian hari ini</h3>
              {!hasAttention && (
                <div style={{ padding: 14, borderRadius: 8, background: '#F8FAFC', border: '1px solid #E2E8F0', color: '#475569', fontSize: 13 }}>
                  Tidak ada eskalasi, Pesan 2 terlambat, atau CS tertinggal hari ini.
                </div>
              )}

              {data.attention.escalations.map(esc => (
                <div key={esc.todo_customer_id} style={{ padding: 12, borderRadius: 8, background: '#FEF2F2' }}>
                  <div style={{ fontWeight: 600, color: '#991B1B' }}>Eskalasi belum selesai · {esc.customer_name || 'Customer'}</div>
                  <div style={{ fontSize: 13, color: '#334155', marginTop: 2 }}>
                    Daftar {esc.cs_name} #{esc.sort_order ?? '-'} · {esc.created_at}{esc.body ? ` · ${esc.body}` : ''}
                  </div>
                  <button
                    type="button"
                    onClick={() => openList({ todoId: esc.todo_id, filter: 'escalated', script: '' })}
                    style={{ marginTop: 4, border: 0, background: 'transparent', padding: 0, color: '#4F46E5', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                  >
                    Lihat daftar
                  </button>
                </div>
              ))}

              {data.attention.overdue_cs.map(cs => (
                <div key={`ov-${cs.todo_id}`} style={{ padding: 12, borderRadius: 8, background: '#FFFBEB' }}>
                  <div style={{ fontWeight: 600, color: '#92400E' }}>{cs.cs_name}: {cs.overdue_count} Pesan 2 lewat H+3</div>
                  <div style={{ fontSize: 13, color: '#334155', marginTop: 2 }}>
                    Terlambat hingga {cs.max_overdue_days} hari
                  </div>
                  <button
                    type="button"
                    onClick={() => openList({ todoId: cs.todo_id, filter: 'overdue', script: '' })}
                    style={{ marginTop: 4, border: 0, background: 'transparent', padding: 0, color: '#4F46E5', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                  >
                    Lihat daftar
                  </button>
                </div>
              ))}

              {data.attention.inactive_today_cs.map(cs => (
                <div key={`in-${cs.todo_id}`} style={{ padding: 12, borderRadius: 8, background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                  <div style={{ fontWeight: 600 }}>{cs.cs_name} belum aktif hari ini</div>
                  <div style={{ fontSize: 13, color: '#334155', marginTop: 2 }}>
                    {cs.last_active_at ? `Terakhir ${cs.last_active_at}` : 'Belum ada aktivitas'} · sisa {cs.total - cs.contacted} belum dichat
                  </div>
                  <button
                    type="button"
                    onClick={() => openList({ todoId: cs.todo_id, filter: 'belum', script: '' })}
                    style={{ marginTop: 4, border: 0, background: 'transparent', padding: 0, color: '#4F46E5', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                  >
                    Lihat daftar
                  </button>
                </div>
              ))}

              {data.attention.lagging_cs.map(cs => (
                <div key={`lg-${cs.todo_id}`} style={{ padding: 12, borderRadius: 8, background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                  <div style={{ fontWeight: 600 }}>{cs.cs_name} baru {cs.contacted} dari {cs.total}</div>
                  <div style={{ fontSize: 13, color: '#334155', marginTop: 2 }}>
                    Rata-rata CS lain {cs.avg_others}. Pertimbangkan cek beban atau pindahkan sebagian.
                  </div>
                  <button
                    type="button"
                    onClick={() => openList({ todoId: cs.todo_id, filter: 'belum', script: '' })}
                    style={{ marginTop: 4, border: 0, background: 'transparent', padding: 0, color: '#4F46E5', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                  >
                    Lihat daftar
                  </button>
                </div>
              ))}
            </section>
          </div>

          <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, overflow: 'hidden' }}>
            <div style={{ padding: '14px 16px' }}>
              <h3 style={{ margin: 0, fontSize: 16 }}>Naskah mana yang paling sering dibalas?</h3>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', minWidth: 680, borderCollapse: 'separate', borderSpacing: 0, fontSize: 13 }}>
                <thead>
                  <tr>
                    <th scope="col" style={{ width: '40%', textAlign: 'left', padding: '10px 12px', fontSize: 12, color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', borderTop: '1px solid #E2E8F0' }}>Kode · angle</th>
                    <th scope="col" style={{ width: '12%', textAlign: 'right', padding: '10px 12px', fontSize: 12, color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', borderTop: '1px solid #E2E8F0' }}>Customer</th>
                    <th scope="col" style={{ width: '12%', textAlign: 'right', padding: '10px 12px', fontSize: 12, color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', borderTop: '1px solid #E2E8F0' }}>Dichat</th>
                    <th scope="col" style={{ width: '18%', textAlign: 'right', padding: '10px 12px', fontSize: 12, color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', borderTop: '1px solid #E2E8F0' }}>Dibalas</th>
                    <th scope="col" style={{ width: '18%', textAlign: 'right', padding: '10px 12px', fontSize: 12, color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', borderTop: '1px solid #E2E8F0' }}>Order lagi</th>
                  </tr>
                </thead>
                <tbody>
                  {data.scripts.map((sc, idx) => (
                    <tr
                      key={sc.code}
                      onClick={() => openList({ todoId: null, filter: 'all', script: sc.code === '(Tanpa kode)' ? '' : sc.code })}
                      style={{ cursor: 'pointer' }}
                    >
                      <td style={{ padding: '11px 12px', borderBottom: '1px solid #E2E8F0' }}>
                        <strong>{sc.code}</strong>{sc.angle ? ` · ${sc.angle}` : ''}
                      </td>
                      <td style={{ padding: '11px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{sc.total}</td>
                      <td style={{ padding: '11px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{sc.contacted}</td>
                      <td style={{
                        padding: '11px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right', fontVariantNumeric: 'tabular-nums',
                        fontWeight: idx < 2 && sc.replied > 0 ? 700 : 400,
                        color: idx < 2 && sc.replied > 0 ? '#047857' : '#0F172A',
                      }}>
                        {sc.replied} · {sc.replied_pct}%
                      </td>
                      <td style={{ padding: '11px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{sc.reordered}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {listOpen && (
            <section ref={listSectionRef} style={{ background: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: 12, overflow: 'hidden' }}>
              <div style={{ padding: '14px 16px', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', borderBottom: '1px solid #E2E8F0', background: '#F8FAFC' }}>
                <h3 style={{ margin: 0, fontSize: 16, marginRight: 'auto' }}>Daftar customer program</h3>
                <select
                  value={listTodoId ?? ''}
                  onChange={e => { setListTodoId(e.target.value ? Number(e.target.value) : null); setListPage(1) }}
                  style={{ height: 34, padding: '0 8px', borderRadius: 6, border: '1px solid #CBD5E1', background: '#FFFFFF', fontSize: 13, fontFamily: 'inherit' }}
                >
                  <option value="">Semua CS</option>
                  {data.by_cs.map(c => <option key={c.todo_id} value={c.todo_id}>{c.cs_name}</option>)}
                </select>
                <select
                  value={listFilter}
                  onChange={e => { setListFilter(e.target.value); setListPage(1) }}
                  style={{ height: 34, padding: '0 8px', borderRadius: 6, border: '1px solid #CBD5E1', background: '#FFFFFF', fontSize: 13, fontFamily: 'inherit' }}
                >
                  {FILTER_OPTIONS.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
                </select>
                <input
                  value={listSearch}
                  onChange={e => { setListSearch(e.target.value); setListPage(1) }}
                  placeholder="Cari nama / No WA..."
                  style={{ height: 34, width: 180, padding: '0 10px', borderRadius: 6, border: '1px solid #CBD5E1', fontSize: 13, fontFamily: 'inherit' }}
                />
                <button
                  type="button"
                  onClick={() => setListOpen(false)}
                  style={{ height: 34, padding: '0 12px', borderRadius: 6, border: '1px solid #CBD5E1', background: '#FFFFFF', fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  Tutup
                </button>
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', minWidth: 820, borderCollapse: 'separate', borderSpacing: 0, fontSize: 13 }}>
                  <thead>
                    <tr>
                      <th scope="col" style={{ width: 32, padding: '10px 8px', textAlign: 'center', fontSize: 12, color: '#475569', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>
                        <input
                          type="checkbox"
                          aria-label="Pilih semua di halaman ini"
                          checked={listRows.length > 0 && listRows.every(r => selectedRowIds.includes(r.id))}
                          onChange={e => setSelectedRowIds(e.target.checked ? listRows.map(r => r.id) : [])}
                        />
                      </th>
                      <th scope="col" style={{ padding: '10px 12px', textAlign: 'left', fontSize: 12, color: '#475569', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>#</th>
                      <th scope="col" style={{ padding: '10px 12px', textAlign: 'left', fontSize: 12, color: '#475569', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>CS</th>
                      <th scope="col" style={{ padding: '10px 12px', textAlign: 'left', fontSize: 12, color: '#475569', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>Customer</th>
                      <th scope="col" style={{ padding: '10px 12px', textAlign: 'right', fontSize: 12, color: '#475569', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>Nilai</th>
                      <th scope="col" style={{ padding: '10px 12px', textAlign: 'left', fontSize: 12, color: '#475569', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>Naskah</th>
                      <th scope="col" style={{ padding: '10px 12px', textAlign: 'left', fontSize: 12, color: '#475569', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>Status</th>
                      <th scope="col" style={{ padding: '10px 12px', textAlign: 'left', fontSize: 12, color: '#475569', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>Respon / Catatan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loadingList ? (
                      <tr><td colSpan={8} style={{ padding: 24, textAlign: 'center', color: '#64748B' }}>Memuat daftar customer...</td></tr>
                    ) : listRows.length === 0 ? (
                      <tr><td colSpan={8} style={{ padding: 24, textAlign: 'center', color: '#64748B' }}>Tidak ada customer sesuai filter ini.</td></tr>
                    ) : listRows.map(r => {
                      const b = statusBadge(r)
                      const checked = selectedRowIds.includes(r.id)
                      return (
                        <tr key={r.id}>
                          <td style={{ padding: '10px 8px', borderBottom: '1px solid #E2E8F0', textAlign: 'center' }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={e => setSelectedRowIds(prev => e.target.checked ? [...prev, r.id] : prev.filter(id => id !== r.id))}
                            />
                          </td>
                          <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', fontVariantNumeric: 'tabular-nums', color: '#475569' }}>{r.sort_order ?? '-'}</td>
                          <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', fontWeight: 600 }}>{r.cs_name}</td>
                          <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>
                            <div style={{ fontWeight: 600 }}>{r.customer_name || '-'}</div>
                            <div style={{ fontSize: 12, color: '#64748B' }}>{r.customer_phone || '-'}</div>
                          </td>
                          <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{formatRp(r.context.nilai_order)}</td>
                          <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>{r.script_code || '-'}</td>
                          <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>
                            <span style={{ display: 'inline-block', padding: '3px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600, background: b.bg, color: b.fg, whiteSpace: 'nowrap' }}>
                              {b.label}
                            </span>
                          </td>
                          <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', fontSize: 12, color: '#334155', maxWidth: 260 }}>
                            {r.latest_escalation && <div style={{ color: '#991B1B', fontWeight: 600 }}>Eskalasi: {r.latest_escalation}</div>}
                            {r.customer_reply && <div>Respon: {r.customer_reply}</div>}
                            {r.cs_note && <div style={{ color: '#64748B' }}>Catatan: {r.cs_note}</div>}
                            {!r.latest_escalation && !r.customer_reply && !r.cs_note && '-'}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {selectedRowIds.length > 0 && (
                <div style={{ padding: '10px 16px', background: '#EEF2FF', borderTop: '1px solid #C7D2FE', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                  <strong style={{ fontSize: 13, color: '#3730A3' }}>{selectedRowIds.length} customer dipilih</strong>
                  <select
                    value={reassignTargetUser}
                    onChange={e => setReassignTargetUser(e.target.value ? Number(e.target.value) : '')}
                    style={{ height: 34, padding: '0 8px', borderRadius: 6, border: '1px solid #CBD5E1', background: '#FFFFFF', fontSize: 13, fontFamily: 'inherit' }}
                  >
                    <option value="">-- Pindahkan ke CS --</option>
                    {csOptions.map(u => <option key={u.id} value={u.id}>{u.display_name}</option>)}
                  </select>
                  <button
                    type="button"
                    disabled={busyAction || !reassignTargetUser}
                    onClick={handleReassignSelected}
                    style={{ height: 34, padding: '0 14px', border: 0, borderRadius: 6, background: '#4F46E5', color: '#FFFFFF', fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}
                  >
                    Pindahkan
                  </button>
                </div>
              )}

              <nav aria-label="Halaman daftar customer Control Room" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', padding: '10px 12px', borderTop: '1px solid #E2E8F0' }}>
                <span style={{ color: '#475569', fontSize: 12, marginRight: 'auto' }}>
                  {rangeStart}-{rangeEnd} dari {listTotal} · 50 per halaman
                </span>
                <button
                  type="button"
                  disabled={listPage <= 1}
                  onClick={() => setListPage(p => Math.max(1, p - 1))}
                  style={{ height: 32, padding: '0 10px', borderRadius: 6, border: '1px solid #CBD5E1', background: '#FFFFFF', color: listPage <= 1 ? '#94A3B8' : '#0F172A', fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: listPage <= 1 ? 'default' : 'pointer' }}
                >
                  Sebelumnya
                </button>
                <span style={{ fontSize: 13, color: '#475569' }}>Halaman {listPage} / {listLastPage}</span>
                <button
                  type="button"
                  disabled={listPage >= listLastPage}
                  onClick={() => setListPage(p => Math.min(listLastPage, p + 1))}
                  style={{ height: 32, padding: '0 10px', borderRadius: 6, border: '1px solid #CBD5E1', background: '#FFFFFF', color: listPage >= listLastPage ? '#94A3B8' : '#0F172A', fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: listPage >= listLastPage ? 'default' : 'pointer' }}
                >
                  Berikutnya
                </button>
              </nav>
            </section>
          )}
        </>
      )}
    </div>
  )
}
