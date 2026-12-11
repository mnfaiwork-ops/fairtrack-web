import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useNarrow } from '../../lib/useNarrow'
import { getCurrentUser, subscribeCurrentUser } from '../../lib/db'
import { ApiError } from '../../web/api'
import ProgramTodoHub from './ProgramTodoHub'
import {
  buildWaLink,
  escalateCustomer,
  getProgramCustomerDetail,
  getProgramQueue,
  getStep2GuardWarning,
  listCsHistoryPrograms,
  listCsPrograms,
  markStepSent,
  saveCustomerOutcome,
  undoStepSent,
  type ClosedProgramMeta,
  type CsHistoryProgramItem,
  type CsProgramSummary,
  type CustomerDetailResponse,
  type CustomerEventItem,
  type QueueRow,
  type Step2GuardWarning,
  readSavedPosition,
  writeSavedPosition,
} from '../lib/programTodo'

const ACTIVE_TAB_DEFS: { key: string; label: string; shortLabel: string }[] = [
  { key: 'hari', label: 'Hari ini', shortLabel: 'Hari ini' },
  { key: 'belum', label: 'Belum dichat', shortLabel: 'Belum' },
  { key: 'due', label: 'Pesan 2 jatuh tempo', shortLabel: 'Pesan 2' },
  { key: 'replied', label: 'Dibalas', shortLabel: 'Dibalas' },
  { key: 'waiting', label: 'Menunggu balasan', shortLabel: 'Menunggu' },
  { key: 'done', label: 'Selesai', shortLabel: 'Selesai' },
]

const OUTCOME_BUTTONS = [
  { key: 'replied', label: 'Dibalas' },
  { key: 'no_response', label: 'Tidak respon' },
  { key: 'reordered', label: 'Order lagi' },
  { key: 'dead', label: 'Dead / tidak cocok' },
]

function formatRp(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '-'
  return 'Rp' + Math.round(Number(v)).toLocaleString('id-ID')
}

function formatShortDate(raw?: string | null): string {
  if (!raw) return '-'
  const d = raw.slice(0, 10)
  const parts = d.split('-')
  if (parts.length !== 3) return raw
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
  const m = Number(parts[1])
  return `${Number(parts[2])} ${months[m - 1] ?? parts[1]} ${parts[0]}`
}

function formatSentStamp(raw: string): string {
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' })
  const time = raw.slice(11, 16)
  if (raw.slice(0, 10) === today) return `hari ini ${time}`
  const parts = formatShortDate(raw).split(' ')
  return `${parts[0]} ${parts[1]} ${time}`
}

function shortCity(kota?: string): string {
  if (!kota) return '-'
  const parts = kota.split(',').map(s => s.trim()).filter(Boolean)
  if (parts.length >= 2) return parts[1]
  return parts[0] || '-'
}

function maskPhone(phone?: string | null): string {
  const digits = String(phone ?? '').replace(/\D/g, '')
  if (digits.length < 8) return phone || '-'
  return '+' + digits.slice(0, 5) + '•••' + digits.slice(-4)
}

function statusChipMeta(row: QueueRow, closed: boolean): { label: string; next: string; bg: string; fg: string } {
  if (!closed && row.is_due) {
    return {
      label: row.is_overdue ? 'Pesan 2 terlambat' : 'Pesan 2 jatuh tempo',
      next: row.is_overdue ? 'Kirim Pesan 2 (lewat H+3)' : 'Kirim Pesan 2 hari ini',
      bg: '#FFFBEB',
      fg: '#B45309',
    }
  }
  switch (row.flow_status) {
    case 'belum':
      return { label: closed ? 'Tidak sempat dichat' : 'Belum dichat', next: closed ? 'Tidak sempat dichat' : 'Kirim Pesan 1', bg: closed ? '#F1F5F9' : '#EEF2FF', fg: closed ? '#475569' : '#4338CA' }
    case 'p1_sent':
      return {
        label: 'Pesan 1 terkirim',
        next: row.next_due_on ? `Pesan 2 pada ${row.next_due_on}` : 'Menunggu balasan',
        bg: '#F1F5F9',
        fg: '#475569',
      }
    case 'replied':
      return { label: 'Dibalas', next: 'Lanjut konsultasi', bg: '#ECFDF5', fg: '#047857' }
    case 'p2_sent':
      return { label: 'Pesan 2 terkirim', next: 'Menunggu balasan P2', bg: '#F1F5F9', fg: '#475569' }
    case 'reordered':
      return { label: 'Order lagi', next: 'Selesai · Order lagi', bg: '#ECFDF5', fg: '#047857' }
    case 'no_response':
      return { label: 'Tidak respon', next: 'Selesai · Tidak respon', bg: '#F1F5F9', fg: '#475569' }
    case 'dead':
      return { label: 'Dead / tidak cocok', next: 'Selesai · Dead', bg: '#FEF2F2', fg: '#B91C1C' }
    default:
      return { label: row.flow_status, next: row.flow_status, bg: '#F1F5F9', fg: '#475569' }
  }
}

function formatEventLine(ev: CustomerEventItem): string {
  const ts = ev.created_at ? ev.created_at.slice(0, 16) : ''
  if (ev.kind === 'sent') {
    return `${ts} · Pesan ${ev.step_no ?? 1} terkirim`
  }
  if (ev.kind === 'escalate') {
    return `${ts} · Eskalasi ke Lead${ev.body ? `: ${ev.body}` : ''}`
  }
  if (ev.kind === 'reassign') {
    return `${ts} · ${ev.body || 'Dipindahkan oleh Lead'}`
  }
  const statusMap: Record<string, string> = {
    replied: 'Dibalas',
    reordered: 'Order lagi',
    no_response: 'Tidak respon',
    dead: 'Dead / tidak cocok',
  }
  const label = ev.flow_status ? (statusMap[ev.flow_status] ?? ev.flow_status) : 'Catatan'
  return `${ts} · ${label}${ev.body ? ` · ${ev.body}` : ''}`
}

// khusus web: tanpa ?program= halaman membuka daftar program (hub), dengan ?program= membuka antrean.
export default function ProgramTodo() {
  const [searchParams] = useSearchParams()
  return searchParams.get('program') ? <ProgramQueue /> : <ProgramTodoHub />
}

function ProgramQueue() {
  const narrow = useNarrow()
  const currentUser = useSyncExternalStore(subscribeCurrentUser, getCurrentUser)
  const userId = currentUser?.id ?? 'anon'
  const [searchParams, setSearchParams] = useSearchParams()
  const urlProgramId = searchParams.get('program') ? Number(searchParams.get('program')) : null

  const [programs, setPrograms] = useState<CsProgramSummary[]>([])
  const [historyTotal, setHistoryTotal] = useState(0)
  const [historyItems, setHistoryItems] = useState<CsHistoryProgramItem[]>([])
  const [historyPage, setHistoryPage] = useState(1)
  const [historyHasMore, setHistoryHasMore] = useState(false)
  const [loadingHistory, setLoadingHistory] = useState(false)

  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerSearch, setPickerSearch] = useState('')
  const [pickerIndex, setPickerIndex] = useState(0)
  const switcherBtnRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const mobileCardRef = useRef<HTMLElement | null>(null)

  const [programId, setProgramId] = useState<number | null>(urlProgramId)
  const [closedMeta, setClosedMeta] = useState<ClosedProgramMeta | null>(null)
  const [loadingPrograms, setLoadingPrograms] = useState(true)
  const [showSop, setShowSop] = useState(false)
  const [notFoundMsg, setNotFoundMsg] = useState<string | null>(null)

  const [tab, setTab] = useState<string>('hari')
  const [page, setPage] = useState(1)
  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [rows, setRows] = useState<QueueRow[]>([])
  const [total, setTotal] = useState(0)
  const [lastPage, setLastPage] = useState(1)
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [loadingQueue, setLoadingQueue] = useState(false)

  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detail, setDetail] = useState<CustomerDetailResponse | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)

  const [copiedStep, setCopiedStep] = useState<number | null>(null)
  const [chosenOutcome, setChosenOutcome] = useState<string | null>(null)
  const [replyText, setReplyText] = useState('')
  const [noteText, setNoteText] = useState('')
  const [mobileNotesOpen, setMobileNotesOpen] = useState(false)
  const [escalateOpen, setEscalateOpen] = useState(false)
  const [escalateNote, setEscalateNote] = useState('')
  const [busyAction, setBusyAction] = useState(false)
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string; undo?: { customerId: number; stepNo: number } } | null>(null)
  const [mobileShowStep2Early, setMobileShowStep2Early] = useState(false)
  const [pendingWaReturn, setPendingWaReturn] = useState<{
    customerId: number
    customerName: string
    stepNo: number
    stepLabel: string
    returned: boolean
  } | null>(null)
  const [step2Confirm, setStep2Confirm] = useState<{
    action: 'copy' | 'wa' | 'mark_sent'
    warning: Step2GuardWarning
  } | null>(null)

  const activeProgram = useMemo(
    () => programs.find(p => p.id === programId) ?? null,
    [programs, programId],
  )
  const activeProgramIndex = useMemo(
    () => programs.findIndex(p => p.id === programId),
    [programs, programId],
  )
  const historyMatch = useMemo(
    () => historyItems.find(h => h.id === programId) ?? null,
    [historyItems, programId],
  )
  const isClosedProgram = closedMeta !== null || (activeProgram === null && historyMatch !== null)

  // Muat daftar program aktif + 5 riwayat pertama
  const loadPrograms = useCallback(async () => {
    setLoadingPrograms(true)
    try {
      const res = await listCsPrograms()
      setPrograms(res.programs)
      setHistoryTotal(res.history_total)
      if (res.history_total > 0) {
        const hist = await listCsHistoryPrograms({ page: 1, per_page: 5 })
        setHistoryItems(hist.programs)
        setHistoryPage(1)
        setHistoryHasMore(hist.total > hist.programs.length)
      } else {
        setHistoryItems([])
        setHistoryHasMore(false)
      }
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setLoadingPrograms(false)
    }
  }, [])

  useEffect(() => {
    void loadPrograms()
  }, [loadPrograms])

  // Sinkronkan URL ?program=ID dengan state programId & pulihkan posisi dari sessionStorage
  useEffect(() => {
    if (loadingPrograms) return
    const fallbackId = programs[0]?.id ?? historyItems[0]?.id ?? null
    const targetId = urlProgramId ?? fallbackId
    if (!targetId) {
      setProgramId(null)
      return
    }

    if (urlProgramId === null && fallbackId !== null) {
      setSearchParams({ program: String(fallbackId) }, { replace: true })
    }

    const isKnownActive = programs.some(p => p.id === targetId)
    const saved = readSavedPosition(userId, targetId)
    const defaultTab = isKnownActive ? 'hari' : 'semua'
    const urlTab = searchParams.get('tab')
    const nextTab = urlTab ?? saved?.tab ?? defaultTab
    const safeTab = !isKnownActive && ['hari', 'due', 'waiting'].includes(nextTab) ? 'semua' : nextTab

    if (urlTab) {
      setSearchParams({ program: String(targetId) }, { replace: true })
    }
    setProgramId(targetId)
    setTab(safeTab)
    setPage(urlTab ? 1 : saved?.page ?? 1)
    setSelectedId(urlTab ? null : saved?.selectedId ?? null)
    setShowSop(false)
    setFeedback(null)
    setSearchInput('')
    setSearchQuery('')
    setPendingWaReturn(null)
    if (isKnownActive) {
      setClosedMeta(null)
    }
  }, [loadingPrograms, urlProgramId, programs, historyItems, userId, setSearchParams]) // eslint-disable-line react-hooks/exhaustive-deps

  // Simpan posisi per program ke sessionStorage
  useEffect(() => {
    if (!programId) return
    const rowNo = rows.find(r => r.id === selectedId)?.sort_order ?? null
    writeSavedPosition(userId, programId, { tab, page, selectedId, rowNo })
  }, [userId, programId, tab, page, selectedId, rows])

  // Muat riwayat lebih lama / pencarian riwayat
  const loadMoreHistory = async () => {
    setLoadingHistory(true)
    try {
      const nextPage = historyItems.length <= 5 ? 1 : historyPage + 1
      const res = await listCsHistoryPrograms({ page: nextPage, per_page: 20, q: pickerSearch.trim() || undefined })
      setHistoryItems(prev => {
        const seen = new Set(prev.map(i => i.id))
        const merged = nextPage === 1 && prev.length <= 5 ? res.programs : [...prev, ...res.programs.filter(i => !seen.has(i.id))]
        setHistoryHasMore(merged.length < res.total)
        return merged
      })
      setHistoryPage(nextPage)
    } finally {
      setLoadingHistory(false)
    }
  }

  // Pencarian riwayat di popover saat user mengetik
  useEffect(() => {
    if (!pickerOpen || historyTotal === 0) return
    const q = pickerSearch.trim()
    const timer = setTimeout(async () => {
      try {
        const res = await listCsHistoryPrograms({ page: 1, per_page: q ? 20 : 5, q: q || undefined })
        setHistoryItems(res.programs)
        setHistoryPage(1)
        setHistoryHasMore(res.programs.length < res.total)
      } catch {
        // abaikan error pencarian sementara
      }
    }, 250)
    return () => clearTimeout(timer)
  }, [pickerSearch, pickerOpen, historyTotal])

  // Debounce pencarian cepat customer (nama, 4 digit akhir HP, atau #urut)
  useEffect(() => {
    const trimmed = searchInput.trim()
    const timer = setTimeout(() => {
      setSearchQuery(prev => {
        if (prev !== trimmed) setPage(1)
        return trimmed
      })
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput])

  // Deteksi saat CS kembali ke PWA/tab setelah membuka WhatsApp -> tampilkan bar konfirmasi aman (tidak otomatis menandai terkirim)
  useEffect(() => {
    if (!pendingWaReturn || pendingWaReturn.returned) return
    const onBack = () => {
      if (document.visibilityState === 'visible') {
        setPendingWaReturn(prev => (prev ? { ...prev, returned: true } : null))
      }
    }
    const onFocus = () => {
      setPendingWaReturn(prev => (prev ? { ...prev, returned: true } : null))
    }
    document.addEventListener('visibilitychange', onBack)
    window.addEventListener('focus', onFocus)
    return () => {
      document.removeEventListener('visibilitychange', onBack)
      window.removeEventListener('focus', onFocus)
    }
  }, [pendingWaReturn])

  const loadQueue = useCallback(async (pid: number, qTab: string, qPage: number, preferredSelectId?: number | null, qSearch?: string) => {
    setLoadingQueue(true)
    const activeQuery = (qSearch !== undefined ? qSearch : searchQuery).trim() || undefined
    try {
      let res: Awaited<ReturnType<typeof getProgramQueue>>
      try {
        res = await getProgramQueue(pid, { tab: qTab, page: qPage, per_page: 50, q: activeQuery })
      } catch (err) {
        // Jika URL memuat program selesai tapi tab default masih 'hari', ulangi dengan tab 'semua'
        if (err instanceof ApiError && err.status === 422 && qTab !== 'semua') {
          setTab('semua')
          res = await getProgramQueue(pid, { tab: 'semua', page: 1, per_page: 50, q: activeQuery })
        } else if (err instanceof ApiError && err.status === 404) {
          const fallback = programs[0]?.id ?? null
          setNotFoundMsg('Program tidak ditemukan')
          if (fallback && fallback !== pid) {
            setSearchParams({ program: String(fallback) }, { replace: true })
          }
          return
        } else {
          throw err
        }
      }

      if (res.program_status === 'selesai' && res.program) {
        setClosedMeta(res.program)
      } else if (res.program_status === 'aktif') {
        setClosedMeta(null)
      }

      if (res.rows.length === 0 && qPage > 1 && res.total > 0) {
        const targetPage = Math.min(qPage - 1, res.last_page)
        setPage(targetPage)
        const retry = await getProgramQueue(pid, { tab: qTab, page: targetPage, per_page: 50, q: activeQuery })
        setRows(retry.rows)
        setTotal(retry.total)
        setLastPage(retry.last_page)
        setCounts(retry.counts)
        setSelectedId(retry.rows[0]?.id ?? null)
        return
      }

      setRows(res.rows)
      setTotal(res.total)
      setLastPage(res.last_page)
      setCounts(res.counts)
      setSelectedId(prev => {
        const target = preferredSelectId !== undefined ? preferredSelectId : prev
        if (target && res.rows.some(r => r.id === target)) return target
        return res.rows[0]?.id ?? null
      })
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setLoadingQueue(false)
    }
  }, [programs, setSearchParams, searchQuery])

  useEffect(() => {
    if (!programId) return
    void loadQueue(programId, tab, page, selectedId, searchQuery)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [programId, tab, page, searchQuery])

  const loadDetail = useCallback(async (pid: number, tcId: number) => {
    setLoadingDetail(true)
    try {
      const res = await getProgramCustomerDetail(pid, tcId)
      setDetail(res)
      setChosenOutcome(
        OUTCOME_BUTTONS.some(b => b.key === res.customer.flow_status) ? res.customer.flow_status : null,
      )
      setReplyText(res.customer.customer_reply ?? '')
      setNoteText(res.customer.cs_note ?? '')
      setCopiedStep(null)
      setEscalateOpen(false)
      setEscalateNote('')
      setMobileShowStep2Early(false)
      setStep2Confirm(null)
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setLoadingDetail(false)
    }
  }, [])

  useEffect(() => {
    if (!programId || !selectedId) {
      setDetail(null)
      return
    }
    void loadDetail(programId, selectedId)
  }, [programId, selectedId, loadDetail])

  // Tutup popover jika klik di luar atau tekan Esc
  useEffect(() => {
    if (!pickerOpen) return
    function onDocClick(e: MouseEvent) {
      if (
        popoverRef.current && !popoverRef.current.contains(e.target as Node)
        && switcherBtnRef.current && !switcherBtnRef.current.contains(e.target as Node)
      ) {
        setPickerOpen(false)
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        setPickerOpen(false)
        switcherBtnRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [pickerOpen])

  const filteredActiveForPicker = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase()
    if (!q) return programs
    return programs.filter(p => p.name.toLowerCase().includes(q))
  }, [programs, pickerSearch])

  const pickerFlatList = useMemo(() => {
    return [
      ...filteredActiveForPicker.map(p => ({ id: p.id, isHistory: false })),
      ...historyItems.map(h => ({ id: h.id, isHistory: true })),
    ]
  }, [filteredActiveForPicker, historyItems])

  function selectProgram(nextId: number) {
    setNotFoundMsg(null)
    setPickerOpen(false)
    setPickerSearch('')
    if (nextId !== programId) {
      setSearchParams({ program: String(nextId) })
    }
    switcherBtnRef.current?.focus()
  }

  function handlePickerKeyDown(e: React.KeyboardEvent) {
    if (pickerFlatList.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setPickerIndex(i => (i + 1) % pickerFlatList.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setPickerIndex(i => (i - 1 + pickerFlatList.length) % pickerFlatList.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const item = pickerFlatList[pickerIndex]
      if (item) selectProgram(item.id)
    }
  }

  function handleTabChange(nextTab: string) {
    setTab(nextTab)
    setPage(1)
    setFeedback(null)
  }

  async function handleCopy(stepNo: number, text: string) {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    setCopiedStep(stepNo)
  }

  async function handleMarkSent(stepNo: number, advanceToNext = false) {
    if (!programId || !selectedId || isClosedProgram) return
    const targetCustomerId = selectedId
    const curIdx = rows.findIndex(r => r.id === targetCustomerId)
    const nextRowId = rows[curIdx + 1]?.id ?? rows[curIdx - 1]?.id ?? null
    setBusyAction(true)
    setFeedback(null)
    setPendingWaReturn(null)
    try {
      await markStepSent(programId, targetCustomerId, stepNo)
      setFeedback({
        kind: 'ok',
        text: `Pesan ${stepNo} ditandai terkirim.`,
        undo: { customerId: targetCustomerId, stepNo },
      })
      const preferred = advanceToNext ? nextRowId : targetCustomerId
      await loadQueue(programId, tab, page, preferred, searchQuery)
      if (!advanceToNext || preferred === targetCustomerId) {
        await loadDetail(programId, targetCustomerId)
      } else if (narrow) {
        mobileCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusyAction(false)
    }
  }

  async function handleUndoSent(customerId: number, stepNo: number) {
    if (!programId || isClosedProgram) return
    setBusyAction(true)
    setFeedback(null)
    try {
      await undoStepSent(programId, customerId, stepNo)
      setFeedback({ kind: 'ok', text: `Tanda terkirim Pesan ${stepNo} dibatalkan.` })
      await loadQueue(programId, tab, page, customerId, searchQuery)
      await loadDetail(programId, customerId)
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusyAction(false)
    }
  }

  function selectMobileCustomer(id: number) {
    setSelectedId(id)
    setPendingWaReturn(null)
    requestAnimationFrame(() => {
      mobileCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  function trackWaOpen(customer: QueueRow, stepNo: number, stepLabel: string, alreadySent: boolean) {
    if (alreadySent || isClosedProgram) return
    setPendingWaReturn({
      customerId: customer.id,
      customerName: customer.customer_name || 'customer ini',
      stepNo,
      stepLabel,
      returned: false,
    })
  }

  useEffect(() => {
    if (!step2Confirm) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        setStep2Confirm(null)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [step2Confirm])

  function currentStep2Warning(): Step2GuardWarning | null {
    const cust = detail?.customer ?? null
    const s1 = detail?.steps.find(s => s.step_no === 1) ?? null
    const s2 = detail?.steps.find(s => s.step_no === 2) ?? null
    if (!cust || !s2) return null
    return getStep2GuardWarning({
      step1SentAt: s1?.sent_at ?? null,
      step2SentAt: s2.sent_at,
      step2OffsetDays: s2.offset_days,
      flowStatus: cust.flow_status,
      isDue: cust.is_due,
      nextDueOn: cust.next_due_on,
    })
  }

  function executeStep2Action(action: 'copy' | 'wa' | 'mark_sent') {
    const cust = detail?.customer ?? null
    const s2 = detail?.steps.find(s => s.step_no === 2) ?? null
    if (!cust || !s2) return
    if (action === 'copy') {
      void handleCopy(2, s2.body)
    } else if (action === 'wa') {
      trackWaOpen(cust, 2, s2.label, Boolean(s2.sent_at))
      window.open(buildWaLink(cust.customer_phone, s2.body), '_blank', 'noopener,noreferrer')
    } else {
      void handleMarkSent(2)
    }
  }

  function runStep2Action(action: 'copy' | 'wa' | 'mark_sent') {
    const warning = currentStep2Warning()
    if (warning) {
      setStep2Confirm({ action, warning })
      return
    }
    executeStep2Action(action)
  }

  function confirmStep2Action() {
    if (!step2Confirm) return
    const action = step2Confirm.action
    setStep2Confirm(null)
    executeStep2Action(action)
  }

  function renderStep2ConfirmDialog() {
    if (!step2Confirm) return null
    const confirmLabel = step2Confirm.action === 'copy'
      ? 'Tetap salin Pesan 2'
      : step2Confirm.action === 'wa'
        ? 'Tetap buka WA Pesan 2'
        : 'Tetap tandai Pesan 2 terkirim'
    return (
      <div
        style={{
          position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(15,23,42,0.52)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
        }}
        onClick={() => setStep2Confirm(null)}
      >
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="step2-guard-title"
          aria-describedby="step2-guard-body"
          onClick={e => e.stopPropagation()}
          style={{
            width: 'min(440px, 100%)', background: '#FFFFFF', borderRadius: 14,
            border: '1px solid #FDE68A', boxShadow: '0 18px 40px rgba(15,23,42,0.24)',
            padding: 20, display: 'flex', flexDirection: 'column', gap: 14, color: '#0F172A',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
            <span
              aria-hidden="true"
              style={{
                width: 36, height: 36, borderRadius: 10, flexShrink: 0,
                background: '#FFFBEB', border: '1px solid #FDE68A', color: '#B45309',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 18, fontWeight: 700,
              }}
            >
              !
            </span>
            <div style={{ minWidth: 0 }}>
              <h4 id="step2-guard-title" style={{ margin: 0, fontSize: 16, lineHeight: 1.35, color: '#92400E' }}>
                {step2Confirm.warning.title}
              </h4>
              <p id="step2-guard-body" style={{ margin: '6px 0 0', fontSize: 13.5, lineHeight: 1.55, color: '#334155' }}>
                {step2Confirm.warning.body}
              </p>
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
            <button
              type="button"
              autoFocus
              onClick={() => setStep2Confirm(null)}
              style={{
                height: 40, padding: '0 16px', border: 0, borderRadius: 8,
                background: '#0F172A', color: '#FFFFFF', fontWeight: 600, fontSize: 13.5,
                cursor: 'pointer', fontFamily: 'inherit',
              }}
            >
              Batal, kembali
            </button>
            <button
              type="button"
              onClick={confirmStep2Action}
              style={{
                height: 40, padding: '0 14px', border: '1px solid #F59E0B', borderRadius: 8,
                background: '#FFFBEB', color: '#92400E', fontWeight: 600, fontSize: 13,
                cursor: 'pointer', fontFamily: 'inherit',
              }}
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    )
  }

  async function handleSaveOutcome() {
    if (!programId || !selectedId || isClosedProgram) return
    setBusyAction(true)
    setFeedback(null)
    try {
      const curIdx = rows.findIndex(r => r.id === selectedId)
      const nextRowId = rows[curIdx + 1]?.id ?? rows[curIdx - 1]?.id ?? null

      await saveCustomerOutcome(programId, selectedId, {
        flow_status: chosenOutcome,
        customer_reply: replyText.trim() || null,
        cs_note: noteText.trim() || null,
      })
      setFeedback({ kind: 'ok', text: 'Hasil chat tersimpan.' })
      await loadQueue(programId, tab, page, nextRowId)
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusyAction(false)
    }
  }

  async function handleEscalate() {
    if (!programId || !selectedId || isClosedProgram) return
    const text = (escalateNote || noteText).trim()
    if (text.length < 2) {
      setFeedback({ kind: 'err', text: 'Tulis catatan singkat untuk eskalasi ke Lead.' })
      return
    }
    setBusyAction(true)
    setFeedback(null)
    try {
      await escalateCustomer(programId, selectedId, text)
      setFeedback({ kind: 'ok', text: 'Eskalasi dikirim ke Control Room Lead.' })
      setEscalateOpen(false)
      setEscalateNote('')
      await loadDetail(programId, selectedId)
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusyAction(false)
    }
  }

  // Tab definitions: aktif vs riwayat
  const tabDefs = useMemo(() => {
    if (!isClosedProgram) return ACTIVE_TAB_DEFS
    const terminalStatuses = (closedMeta?.statuses ?? []).filter(s => s.is_terminal)
    const finals = terminalStatuses.length > 0
      ? terminalStatuses
      : [
          { key: 'reordered', label: 'Order lagi' },
          { key: 'no_response', label: 'Tidak respon' },
          { key: 'dead', label: 'Dead' },
        ]
    return [
      { key: 'semua', label: 'Semua', shortLabel: 'Semua' },
      { key: 'replied', label: 'Dibalas', shortLabel: 'Dibalas' },
      ...finals.map(s => ({ key: `final:${s.key}`, label: s.label, shortLabel: s.label })),
      { key: 'belum', label: 'Tidak sempat dichat', shortLabel: 'Belum' },
    ]
  }, [isClosedProgram, closedMeta])

  const displayProgramName = activeProgram?.name ?? closedMeta?.name ?? historyMatch?.name ?? 'Program To Do'
  const displayDescription = activeProgram?.description ?? closedMeta?.description ?? historyMatch?.description ?? null
  const displaySop = activeProgram?.sop ?? closedMeta?.sop ?? historyMatch?.sop ?? null
  const displayStartsOn = activeProgram?.starts_on ?? closedMeta?.starts_on ?? historyMatch?.starts_on ?? ''
  const displayDeadline = activeProgram?.deadline ?? closedMeta?.deadline ?? historyMatch?.deadline ?? null
  const displayClosedAt = closedMeta?.closed_at ?? historyMatch?.closed_at ?? null
  const displayReorderGmv = closedMeta?.reorder_gmv ?? historyMatch?.reorder_gmv ?? 0

  const sopLines = useMemo(() => {
    if (!displaySop) return []
    return displaySop.split('\n').map(s => s.trim()).filter(Boolean)
  }, [displaySop])

  const showPickerSearch = programs.length + historyTotal > 6
  const switcherLabel = isClosedProgram
    ? 'Riwayat · Ganti program'
    : `Program aktif ${Math.max(1, activeProgramIndex + 1)} dari ${Math.max(1, programs.length)} · Ganti program`

  const selectedIndex = rows.findIndex(r => r.id === selectedId)
  const nextRow = selectedIndex >= 0 ? rows[selectedIndex + 1] : null
  const rangeStart = total === 0 ? 0 : (page - 1) * 50 + 1
  const rangeEnd = Math.min(page * 50, total)
  const totalCust = counts.total ?? 0
  const contactedCust = counts.contacted ?? 0
  const repliedCust = counts.replied ?? 0
  const reorderedCust = counts.reordered ?? 0
  const dueCust = counts.due ?? 0
  const progressPct = totalCust > 0 ? Math.min(100, Math.round((contactedCust / totalCust) * 100)) : 0

  const chronologicalEvents = useMemo(
    () => [...(detail?.events ?? [])].reverse(),
    [detail?.events],
  )

  if (loadingPrograms) {
    return <div style={{ padding: 24, color: '#64748B', fontSize: 14 }}>Memuat program To Do...</div>
  }

  if (!programId) {
    return (
      <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: 28, textAlign: 'center', color: '#475569' }}>
        <h2 style={{ margin: '0 0 6px', fontSize: 17, color: '#0F172A' }}>Belum ada Program To Do</h2>
        <p style={{ margin: 0, fontSize: 13 }}>Program yang dibuat Lead untuk akun Anda akan muncul di sini.</p>
      </section>
    )
  }

  // Isi daftar program untuk popover desktop & lembar bawah HP
  const renderPickerContent = (isMobileSheet: boolean) => (
    <div onKeyDown={handlePickerKeyDown}>
      {showPickerSearch && (
        <div style={{ padding: isMobileSheet ? '8px 16px' : '12px 14px', borderBottom: '1px solid #E2E8F0' }}>
          <input
            aria-label="Cari program"
            value={pickerSearch}
            onChange={e => { setPickerSearch(e.target.value); setPickerIndex(0) }}
            placeholder="Cari nama program..."
            style={{ width: '100%', height: isMobileSheet ? 40 : 36, padding: '0 10px', border: '1px solid #CBD5E1', borderRadius: 8, fontSize: 14, fontFamily: 'inherit', boxSizing: 'border-box' }}
          />
        </div>
      )}

      <div style={{ padding: isMobileSheet ? '8px 16px 4px' : '10px 14px 4px', fontSize: 12, fontWeight: 700, color: '#475569' }}>
        Aktif ({filteredActiveForPicker.length})
      </div>
      <div style={{ padding: isMobileSheet ? 0 : '0 6px 6px' }}>
        {filteredActiveForPicker.length === 0 ? (
          <div style={{ padding: '10px 16px', fontSize: 12, color: '#64748B' }}>Tidak ada program aktif.</div>
        ) : filteredActiveForPicker.map((p, idx) => {
          const isCurrent = p.id === programId
          const isHighlighted = !isMobileSheet && pickerIndex === idx
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => selectProgram(p.id)}
              style={{
                width: '100%', textAlign: 'left', border: 0, cursor: 'pointer', fontFamily: 'inherit',
                padding: isMobileSheet ? '12px 16px' : '10px',
                minHeight: isMobileSheet ? 56 : undefined,
                borderRadius: isMobileSheet ? 0 : 8,
                borderBottom: isMobileSheet ? '1px solid #F1F5F9' : undefined,
                background: isCurrent ? '#EEF2FF' : isHighlighted ? '#F8FAFC' : 'transparent',
                display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between',
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, color: '#0F172A', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</div>
                <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>
                  {p.not_started
                    ? `Dichat ${p.progress.contacted}/${p.progress.total} · mulai ${formatShortDate(p.starts_on)}`
                    : `Dichat ${p.progress.contacted}/${p.progress.total}${p.deadline ? ` · deadline P1 ${formatShortDate(p.deadline)}` : ''}`}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexShrink: 0, alignItems: 'center' }}>
                {p.not_started ? (
                  <span style={{ padding: '3px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600, background: '#F1F5F9', color: '#475569', whiteSpace: 'nowrap' }}>Belum mulai</span>
                ) : (
                  <span style={{ padding: '3px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600, background: '#FFFBEB', color: '#B45309', whiteSpace: 'nowrap' }}>{p.needs_today} perlu hari ini</span>
                )}
                {isCurrent && !isMobileSheet && (
                  <span style={{ padding: '3px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600, background: '#E0E7FF', color: '#3730A3', whiteSpace: 'nowrap' }}>Sedang dibuka</span>
                )}
              </div>
            </button>
          )
        })}
      </div>

      {historyTotal > 0 && (
        <>
          <div style={{ padding: isMobileSheet ? '12px 16px 4px' : '10px 14px 4px', fontSize: 12, fontWeight: 700, color: '#475569', borderTop: '1px solid #E2E8F0' }}>
            Riwayat, sudah ditutup Lead ({historyTotal})
          </div>
          <div style={{ padding: isMobileSheet ? 0 : '0 6px 8px' }}>
            {historyItems.map((h, hIdx) => {
              const flatIdx = filteredActiveForPicker.length + hIdx
              const isCurrent = h.id === programId
              const isHighlighted = !isMobileSheet && pickerIndex === flatIdx
              return (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => selectProgram(h.id)}
                  style={{
                    width: '100%', textAlign: 'left', border: 0, cursor: 'pointer', fontFamily: 'inherit',
                    padding: isMobileSheet ? '12px 16px' : '10px',
                    minHeight: isMobileSheet ? 56 : undefined,
                    borderRadius: isMobileSheet ? 0 : 8,
                    borderBottom: isMobileSheet ? '1px solid #F1F5F9' : undefined,
                    background: isCurrent ? '#EEF2FF' : isHighlighted ? '#F8FAFC' : 'transparent',
                    display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between',
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, color: '#334155', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.name}</div>
                    <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
                      Ditutup {formatShortDate(h.closed_at)} · dichat {h.contacted}/{h.total} · dibalas {h.replied} · order lagi {h.reordered}
                    </div>
                  </div>
                  <span style={{ padding: '3px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600, background: '#F1F5F9', color: '#475569', flexShrink: 0 }}>Selesai</span>
                </button>
              )
            })}
            {historyHasMore && (
              <button
                type="button"
                disabled={loadingHistory}
                onClick={loadMoreHistory}
                style={{
                  margin: isMobileSheet ? '8px 16px' : '4px 4px 0', height: isMobileSheet ? 44 : 36,
                  padding: '0 10px', border: 0, background: 'transparent', color: '#4F46E5',
                  fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
                }}
              >
                {loadingHistory ? 'Memuat...' : 'Tampilkan riwayat lebih lama'}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )

  // =========================================================================
  // TAMPILAN HP (< 768 px) — Frame C + MobileCS
  // =========================================================================
  if (narrow) {
    const activeCustomer = detail?.customer ?? rows[0] ?? null
    const step1 = detail?.steps.find(s => s.step_no === 1) ?? null
    const step2 = detail?.steps.find(s => s.step_no === 2) ?? null
    const showStep2Primary = Boolean(!isClosedProgram && activeCustomer && step2 && (activeCustomer.is_due || Boolean(step2.sent_at) || mobileShowStep2Early))
    const primaryStep = showStep2Primary && step2 ? step2 : step1
    const chip = activeCustomer ? statusChipMeta(activeCustomer, isClosedProgram) : null
    const remainingRows = rows.filter(r => r.id !== selectedId)
    const prevRow = selectedIndex > 0 ? rows[selectedIndex - 1] : null
    const canUndoPrimary = Boolean(
      !isClosedProgram
      && activeCustomer
      && primaryStep?.sent_at
      && activeCustomer.flow_status !== 'replied'
      && !['reordered', 'no_response', 'dead'].includes(activeCustomer.flow_status)
      && (primaryStep.step_no === 2 || !step2?.sent_at),
    )

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, color: '#0F172A', fontSize: 14, maxWidth: '100%', overflowX: 'hidden' }}>
        {notFoundMsg && (
          <div role="status" style={{ padding: '10px 12px', borderRadius: 8, background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E', fontSize: 13 }}>
            {notFoundMsg}
          </div>
        )}

        {/* Header program ringkas 1 baris agar kartu customer langsung masuk layar HP */}
        <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 7 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              aria-label="Kembali ke semua program"
              title="Semua program"
              onClick={() => setSearchParams({})}
              style={{
                width: 36, height: 36, flexShrink: 0, borderRadius: 8,
                border: '1px solid #CBD5E1', background: '#FFFFFF', color: '#0F172A',
                fontWeight: 700, fontSize: 16, fontFamily: 'inherit',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              ←
            </button>
            <button
              ref={switcherBtnRef}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={pickerOpen}
              onClick={() => { setPickerOpen(true); setPickerIndex(0) }}
              style={{
                flex: 1, minWidth: 0, height: 36, padding: '0 10px', borderRadius: 8,
                border: '1px solid #CBD5E1', background: '#F8FAFC', color: '#0F172A',
                fontWeight: 600, fontSize: 13.5, fontFamily: 'inherit',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, textAlign: 'left',
              }}
            >
              <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayProgramName}</span>
              <span aria-hidden="true">▾</span>
            </button>
            {!isClosedProgram && (
              <button
                type="button"
                onClick={() => setShowSop(s => !s)}
                style={{
                  height: 36, padding: '0 10px', flexShrink: 0, borderRadius: 8,
                  border: '1px solid #E2E8F0', background: showSop ? '#EEF2FF' : '#FFFFFF',
                  color: '#4F46E5', fontWeight: 600, fontSize: 12, fontFamily: 'inherit',
                }}
              >
                {showSop ? 'Tutup' : 'SOP'}
              </button>
            )}
          </div>

          {!isClosedProgram ? (
            <>
              <div style={{ height: 4, borderRadius: 2, background: '#F1F5F9', overflow: 'hidden' }}>
                <div style={{ width: `${progressPct}%`, height: 4, borderRadius: 2, background: '#4F46E5' }} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 11.5, color: '#475569' }}>
                <span>Dichat <strong>{contactedCust}/{totalCust}</strong> · {repliedCust} dibalas</span>
                <span>{dueCust} Pesan 2 hari ini</span>
              </div>
            </>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6, fontSize: 12 }}>
              <div><div style={{ color: '#64748B' }}>Dichat</div><strong>{contactedCust}</strong></div>
              <div><div style={{ color: '#64748B' }}>Dibalas</div><strong>{repliedCust}</strong></div>
              <div><div style={{ color: '#64748B' }}>Order lagi</div><strong>{reorderedCust}</strong></div>
              <div><div style={{ color: '#64748B' }}>Omzet</div><strong>{formatRp(displayReorderGmv)}</strong></div>
            </div>
          )}

          {showSop && sopLines.length > 0 && (
            <div style={{ paddingTop: 8, borderTop: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: '#334155', lineHeight: 1.45 }}>
              {sopLines.map((line, i) => <div key={i}>{line}</div>)}
            </div>
          )}
        </section>

        {isClosedProgram && (
          <div role="status" style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#FFFFFF', color: '#334155', fontSize: 13, lineHeight: 1.45 }}>
            Program ini sudah ditutup Lead. Kamu masih bisa melihat customer, naskah, dan hasil chat, tapi tidak bisa kirim pesan atau mengubah hasil.
          </div>
        )}

        <div role="tablist" style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
          {tabDefs.map(t => {
            const on = tab === t.key
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => handleTabChange(t.key)}
                style={{
                  flexShrink: 0, height: 34, padding: '0 11px', border: 0, borderRadius: 8,
                  background: on ? '#EEF2FF' : '#FFFFFF',
                  color: on ? '#4338CA' : '#475569',
                  fontWeight: 600, fontSize: 12.5, fontFamily: 'inherit',
                }}
              >
                {t.shortLabel} {counts[t.key] ?? 0}
              </button>
            )
          })}
        </div>

        {/* Pencarian cepat customer di antrean */}
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
          <input
            type="search"
            aria-label="Cari nama atau nomor HP customer"
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            placeholder="Cari nama, 4 digit HP, atau #urut..."
            style={{
              width: '100%', height: 38, padding: searchInput ? '0 36px 0 12px' : '0 12px',
              borderRadius: 8, border: '1px solid #CBD5E1', background: '#FFFFFF',
              color: '#0F172A', fontSize: 13.5, fontFamily: 'inherit', boxSizing: 'border-box',
            }}
          />
          {searchInput && (
            <button
              type="button"
              aria-label="Hapus pencarian"
              onClick={() => setSearchInput('')}
              style={{
                position: 'absolute', right: 6, width: 28, height: 28, border: 0, borderRadius: 6,
                background: '#F1F5F9', color: '#475569', fontWeight: 700, fontSize: 14, fontFamily: 'inherit',
              }}
            >
              ×
            </button>
          )}
        </div>

        {feedback && (
          <div style={{
            padding: '10px 12px', borderRadius: 8, fontSize: 13,
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
            background: feedback.kind === 'ok' ? '#ECFDF5' : '#FEF2F2',
            color: feedback.kind === 'ok' ? '#047857' : '#991B1B',
            border: `1px solid ${feedback.kind === 'ok' ? '#A7F3D0' : '#FECACA'}`,
          }}>
            <span>{feedback.text}</span>
            {feedback.undo && (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => feedback.undo && handleUndoSent(feedback.undo.customerId, feedback.undo.stepNo)}
                style={{
                  flexShrink: 0, height: 30, padding: '0 10px', borderRadius: 6,
                  border: '1px solid #047857', background: '#FFFFFF', color: '#047857',
                  fontWeight: 600, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit',
                }}
              >
                Batalkan
              </button>
            )}
          </div>
        )}

        {loadingQueue ? (
          <div style={{ padding: 24, textAlign: 'center', color: '#64748B' }}>Memuat antrian...</div>
        ) : !activeCustomer ? (
          <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: 24, textAlign: 'center', color: '#475569', fontSize: 13 }}>
            {searchQuery ? `Tidak ada customer cocok dengan "${searchQuery}" di tab ini.` : 'Tidak ada customer di tab ini.'}
          </div>
        ) : (
          <>
            <section ref={mobileCardRef} style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: 14, display: 'flex', flexDirection: 'column', gap: 10, scrollMarginTop: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, color: '#64748B', fontWeight: 600 }}>
                    #{activeCustomer.sort_order ?? '-'} · {shortCity(activeCustomer.context.kota)}
                  </div>
                  <h3 style={{ margin: '2px 0 0', fontSize: 17, wordBreak: 'break-word' }}>{activeCustomer.customer_name || '-'}</h3>
                  {!isClosedProgram && activeCustomer.context.flag && (
                    <span style={{ display: 'inline-block', marginTop: 4, padding: '2px 7px', borderRadius: 5, background: '#FFFBEB', color: '#B45309', border: '1px solid #FDE68A', fontSize: 11, fontWeight: 600 }}>
                      {activeCustomer.context.flag}
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6, flexShrink: 0 }}>
                  {chip && (
                    <span style={{ padding: '3px 8px', borderRadius: 6, background: chip.bg, color: chip.fg, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
                      {chip.label}
                    </span>
                  )}
                  {rows.length > 1 && (
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <button
                        type="button"
                        aria-label="Customer sebelumnya"
                        disabled={!prevRow}
                        onClick={() => prevRow && selectMobileCustomer(prevRow.id)}
                        style={{
                          width: 30, height: 28, borderRadius: 6, border: '1px solid #CBD5E1',
                          background: '#FFFFFF', color: prevRow ? '#0F172A' : '#CBD5E1',
                          fontWeight: 700, fontSize: 14, fontFamily: 'inherit',
                        }}
                      >
                        ‹
                      </button>
                      <span style={{ fontSize: 11, color: '#64748B', minWidth: 34, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                        {selectedIndex + 1}/{rows.length}
                      </span>
                      <button
                        type="button"
                        aria-label="Customer berikutnya"
                        disabled={!nextRow}
                        onClick={() => nextRow && selectMobileCustomer(nextRow.id)}
                        style={{
                          width: 30, height: 28, borderRadius: 6, border: '1px solid #CBD5E1',
                          background: '#FFFFFF', color: nextRow ? '#0F172A' : '#CBD5E1',
                          fontWeight: 700, fontSize: 14, fontFamily: 'inherit',
                        }}
                      >
                        ›
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div style={{ fontSize: 12, color: '#475569', lineHeight: 1.5 }}>
                Order {activeCustomer.context.tgl_order || '-'}
                {activeCustomer.context.hari_sejak_order !== undefined ? ` · ${activeCustomer.context.hari_sejak_order} hari lalu` : ''}
                {' · '}{formatRp(activeCustomer.context.nilai_order)}
                {activeCustomer.context.produk && <div style={{ marginTop: 2 }}>{activeCustomer.context.produk}</div>}
              </div>

              {isClosedProgram ? (
                <>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#334155' }}>Jejak kerja</div>
                  {chronologicalEvents.length === 0 ? (
                    <div style={{ fontSize: 12, color: '#64748B' }}>Belum ada jejak aktivitas untuk customer ini.</div>
                  ) : (
                    <ol style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.55, color: '#334155' }}>
                      {chronologicalEvents.map(ev => <li key={ev.id}>{formatEventLine(ev)}</li>)}
                    </ol>
                  )}
                  {primaryStep && primaryStep.body && (
                    <div style={{ padding: 10, border: '1px solid #E2E8F0', borderRadius: 8, lineHeight: 1.5, fontSize: 13, color: '#475569', whiteSpace: 'pre-line', wordBreak: 'break-word' }}>
                      {primaryStep.body}
                    </div>
                  )}
                </>
              ) : (
                <>
                  {loadingDetail ? (
                    <div style={{ fontSize: 12, color: '#64748B' }}>Memuat naskah...</div>
                  ) : primaryStep && (
                    <>
                      <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>
                        Langkah {primaryStep.step_no} · {primaryStep.label} {primaryStep.script_code ? `(${primaryStep.script_code})` : ''}
                      </div>
                      <div style={{ padding: 10, border: '1px solid #E2E8F0', borderRadius: 8, lineHeight: 1.5, fontSize: 13, color: '#1E293B', whiteSpace: 'pre-line', wordBreak: 'break-word' }}>
                        {primaryStep.body || 'Belum ada naskah untuk kode ini.'}
                      </div>
                      {pendingWaReturn && pendingWaReturn.returned && pendingWaReturn.customerId === activeCustomer.id && !primaryStep.sent_at && (
                        <div style={{
                          padding: '10px 12px', borderRadius: 10, background: '#ECFDF5', border: '1px solid #6EE7B7',
                          display: 'flex', flexDirection: 'column', gap: 8,
                        }}>
                          <div style={{ fontSize: 13, fontWeight: 600, color: '#065F46' }}>
                            Sudah kirim {pendingWaReturn.stepLabel} ke {pendingWaReturn.customerName} di WhatsApp?
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8 }}>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => handleMarkSent(pendingWaReturn.stepNo, true)}
                              style={{
                                height: 40, padding: '0 12px', border: 0, borderRadius: 8,
                                background: '#059669', color: '#FFFFFF', fontWeight: 600, fontSize: 13, fontFamily: 'inherit',
                              }}
                            >
                              {nextRow ? 'Ya, terkirim & lanjut' : 'Ya, tandai terkirim'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingWaReturn(null)}
                              style={{
                                height: 40, padding: '0 12px', border: '1px solid #A7F3D0', borderRadius: 8,
                                background: '#FFFFFF', color: '#065F46', fontWeight: 600, fontSize: 12.5, fontFamily: 'inherit',
                              }}
                            >
                              Belum
                            </button>
                          </div>
                        </div>
                      )}
                      <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: 8 }}>
                        <a
                          href={buildWaLink(activeCustomer.customer_phone, primaryStep.body)}
                          target="_blank"
                          rel="noreferrer"
                          onClick={e => {
                            if (primaryStep.step_no === 2 && currentStep2Warning()) {
                              e.preventDefault()
                              runStep2Action('wa')
                              return
                            }
                            trackWaOpen(activeCustomer, primaryStep.step_no, primaryStep.label, Boolean(primaryStep.sent_at))
                          }}
                          style={{
                            height: 44, border: 0, borderRadius: 8, background: '#16A34A', color: '#FFFFFF',
                            fontWeight: 600, fontSize: 14, textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center',
                          }}
                        >
                          Buka WA
                        </a>
                        <button
                          type="button"
                          onClick={() => primaryStep.step_no === 2 ? runStep2Action('copy') : handleCopy(primaryStep.step_no, primaryStep.body)}
                          style={{ height: 44, border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#0F172A', fontWeight: 600, fontSize: 13.5, fontFamily: 'inherit' }}
                        >
                          {copiedStep === primaryStep.step_no ? 'Tersalin' : `Salin ${primaryStep.label}`}
                        </button>
                      </div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <button
                          type="button"
                          disabled={busyAction || Boolean(primaryStep.sent_at)}
                          onClick={() => primaryStep.step_no === 2 ? runStep2Action('mark_sent') : handleMarkSent(primaryStep.step_no)}
                          style={{
                            flex: 1, height: 42, border: `1px solid ${primaryStep.sent_at ? '#A7F3D0' : '#4F46E5'}`, borderRadius: 8,
                            background: primaryStep.sent_at ? '#ECFDF5' : '#EEF2FF',
                            color: primaryStep.sent_at ? '#047857' : '#4338CA',
                            fontWeight: 600, fontSize: 13.5, fontFamily: 'inherit',
                          }}
                        >
                          {primaryStep.sent_at ? `Terkirim ${formatSentStamp(primaryStep.sent_at)}` : `Tandai ${primaryStep.label} terkirim`}
                        </button>
                        {canUndoPrimary && (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => handleUndoSent(activeCustomer.id, primaryStep.step_no)}
                            style={{
                              height: 42, padding: '0 12px', border: '1px solid #FECACA', borderRadius: 8,
                              background: '#FEF2F2', color: '#B91C1C', fontWeight: 600, fontSize: 12.5, fontFamily: 'inherit',
                              flexShrink: 0,
                            }}
                          >
                            Batalkan
                          </button>
                        )}
                      </div>
                      {step1?.sent_at && step2 && !showStep2Primary && (
                        <div style={{
                          padding: '10px 12px', borderRadius: 8, background: '#FFFBEB', border: '1px solid #FDE68A',
                          display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, color: '#92400E',
                        }}>
                          <div>
                            {activeCustomer.flow_status === 'replied'
                              ? 'Customer sudah membalas Pesan 1. Lanjutkan konsultasi di WA tanpa kirim Pesan 2.'
                              : activeCustomer.next_due_on
                                ? `Pesan 1 baru terkirim. Jadwal Pesan 2 jatuh tempo pada ${formatShortDate(activeCustomer.next_due_on)}.`
                                : `Pesan 1 baru terkirim. Pesan 2 dijadwalkan H+${step2.offset_days} setelah Pesan 1.`}
                          </div>
                          <button
                            type="button"
                            onClick={() => setMobileShowStep2Early(true)}
                            style={{
                              alignSelf: 'flex-start', border: 0, background: 'transparent', padding: 0,
                              color: '#B45309', fontWeight: 600, fontSize: 12, textDecoration: 'underline', fontFamily: 'inherit',
                            }}
                          >
                            Lihat Pesan 2 lebih awal
                          </button>
                        </div>
                      )}
                      {mobileShowStep2Early && !activeCustomer.is_due && !step2?.sent_at && (
                        <button
                          type="button"
                          onClick={() => setMobileShowStep2Early(false)}
                          style={{
                            alignSelf: 'flex-start', border: 0, background: 'transparent', padding: 0,
                            color: '#475569', fontWeight: 600, fontSize: 12, textDecoration: 'underline', fontFamily: 'inherit',
                          }}
                        >
                          Kembali ke Pesan 1
                        </button>
                      )}
                    </>
                  )}

                  <div style={{ fontSize: 12, fontWeight: 600, color: '#475569', marginTop: 2 }}>Hasil</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                    {OUTCOME_BUTTONS.map(o => {
                      const on = chosenOutcome === o.key
                      return (
                        <button
                          key={o.key}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setChosenOutcome(on ? null : o.key)}
                          style={{
                            height: 44, borderRadius: 8, fontWeight: 600, fontSize: 13, fontFamily: 'inherit',
                            border: `1px solid ${on ? '#4F46E5' : '#CBD5E1'}`,
                            background: on ? '#EEF2FF' : '#FFFFFF',
                            color: on ? '#4338CA' : '#0F172A',
                          }}
                        >
                          {o.label}
                        </button>
                      )
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => setMobileNotesOpen(v => !v)}
                    style={{ height: 40, border: 0, background: 'transparent', color: '#4F46E5', fontWeight: 600, fontSize: 13, textAlign: 'left', padding: 0, fontFamily: 'inherit' }}
                  >
                    {mobileNotesOpen ? 'Sembunyikan respon & catatan' : 'Tambah respon customer & catatan'}
                  </button>

                  {mobileNotesOpen && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <textarea
                        rows={2}
                        value={replyText}
                        onChange={e => setReplyText(e.target.value)}
                        placeholder="Apa jawaban customer..."
                        style={{ padding: 10, border: '1px solid #CBD5E1', borderRadius: 8, fontSize: 14, fontFamily: 'inherit' }}
                      />
                      <textarea
                        rows={2}
                        value={noteText}
                        onChange={e => setNoteText(e.target.value)}
                        placeholder="Catatan untuk diri sendiri atau Lead..."
                        style={{ padding: 10, border: '1px solid #CBD5E1', borderRadius: 8, fontSize: 14, fontFamily: 'inherit' }}
                      />
                    </div>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => setEscalateOpen(v => !v)}
                      style={{ height: 44, border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#B91C1C', fontWeight: 600, fontSize: 13, fontFamily: 'inherit' }}
                    >
                      Eskalasi Lead
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={handleSaveOutcome}
                      style={{ height: 44, border: 0, borderRadius: 8, background: '#0F172A', color: '#FFFFFF', fontWeight: 600, fontSize: 13, fontFamily: 'inherit' }}
                    >
                      Simpan &amp; lanjut
                    </button>
                  </div>

                  {escalateOpen && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10, borderRadius: 8, background: '#FEF2F2', border: '1px solid #FECACA' }}>
                      <textarea
                        rows={2}
                        value={escalateNote}
                        onChange={e => setEscalateNote(e.target.value)}
                        placeholder="Jelaskan kendala/komplain untuk Lead..."
                        style={{ padding: 8, border: '1px solid #FCA5A5', borderRadius: 6, fontSize: 13, fontFamily: 'inherit' }}
                      />
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={handleEscalate}
                        style={{ height: 44, border: 0, borderRadius: 8, background: '#B91C1C', color: '#FFFFFF', fontWeight: 600, fontSize: 13, fontFamily: 'inherit' }}
                      >
                        Kirim eskalasi
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>

            {remainingRows.length > 0 && (
              <>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#475569' }}>Berikutnya</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {remainingRows.map(r => {
                    const m = statusChipMeta(r, isClosedProgram)
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => selectMobileCustomer(r.id)}
                        style={{
                          width: '100%', textAlign: 'left', background: '#FFFFFF', border: '1px solid #E2E8F0',
                          borderRadius: 10, padding: '10px 12px', display: 'flex', justifyContent: 'space-between',
                          gap: 8, alignItems: 'center', fontFamily: 'inherit',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, color: '#0F172A' }}>#{r.sort_order ?? '-'} {r.customer_name || '-'}</div>
                          <div style={{ fontSize: 12, color: '#64748B' }}>{formatRp(r.context.nilai_order)} · {r.script_code || '-'}</div>
                        </div>
                        <span style={{ fontSize: 12, color: m.fg, fontWeight: 600, whiteSpace: 'nowrap' }}>{m.label}</span>
                      </button>
                    )
                  })}
                </div>
              </>
            )}

            <nav aria-label="Halaman daftar customer" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingBottom: 8 }}>
              <span style={{ fontSize: 12, color: '#475569' }}>{rangeStart}-{rangeEnd} dari {total}</span>
              <div style={{ display: 'flex', gap: 8 }}>
                {page > 1 && (
                  <button
                    type="button"
                    onClick={() => setPage(p => Math.max(1, p - 1))}
                    style={{ height: 44, padding: '0 14px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#0F172A', fontWeight: 600, fontSize: 13, fontFamily: 'inherit' }}
                  >
                    Sebelumnya
                  </button>
                )}
                <button
                  type="button"
                  disabled={page >= lastPage}
                  onClick={() => setPage(p => Math.min(lastPage, p + 1))}
                  style={{
                    height: 44, padding: '0 14px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF',
                    color: page >= lastPage ? '#94A3B8' : '#0F172A', fontWeight: 600, fontSize: 13, fontFamily: 'inherit',
                  }}
                >
                  Halaman berikutnya
                </button>
              </div>
            </nav>
          </>
        )}

        {/* Lembar bawah HP untuk memilih program (Frame C) */}
        {pickerOpen && (
          <div style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(15,23,42,.45)', display: 'flex', alignItems: 'flex-end' }} onClick={() => setPickerOpen(false)}>
            <div
              ref={popoverRef}
              role="dialog"
              aria-label="Pilih program"
              onClick={e => e.stopPropagation()}
              style={{
                width: '100%', maxHeight: '80vh', overflowY: 'auto', background: '#FFFFFF',
                borderRadius: '16px 16px 0 0', padding: '8px 0 20px', boxSizing: 'border-box',
              }}
            >
              <div style={{ width: 40, height: 4, borderRadius: 2, background: '#CBD5E1', margin: '4px auto 8px' }} />
              <div style={{ display: 'flex', alignItems: 'center', padding: '0 16px 8px' }}>
                <strong style={{ fontSize: 16 }}>Pilih program</strong>
                <button
                  type="button"
                  onClick={() => { setPickerOpen(false); switcherBtnRef.current?.focus() }}
                  style={{ marginLeft: 'auto', height: 44, padding: '0 12px', border: 0, background: 'transparent', color: '#0F172A', fontWeight: 600, fontSize: 14, fontFamily: 'inherit' }}
                >
                  Tutup
                </button>
              </div>
              {renderPickerContent(true)}
            </div>
          </div>
        )}
        {renderStep2ConfirmDialog()}
      </div>
    )
  }

  // =========================================================================
  // TAMPILAN DESKTOP — Frame A (aktif) & Frame B (riwayat hanya lihat)
  // =========================================================================
  const detailCustomer = detail?.customer ?? null
  const step1 = detail?.steps.find(s => s.step_no === 1) ?? null
  const step2 = detail?.steps.find(s => s.step_no === 2) ?? null
  const detailChip = detailCustomer ? statusChipMeta(detailCustomer, isClosedProgram) : null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, color: '#0F172A', fontSize: 14 }}>
      {notFoundMsg && (
        <div role="status" style={{ padding: '10px 14px', borderRadius: 8, background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E', fontSize: 13 }}>
          {notFoundMsg}
        </div>
      )}

      <section style={{ position: 'relative', background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: '18px 22px', display: 'flex', flexWrap: 'wrap', gap: '16px 36px', alignItems: 'flex-end' }}>
        <div style={{ flex: '1 1 420px', minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setSearchParams({})}
              style={{ height: 40, padding: '0 12px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#0F172A', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}
            >
              Semua program
            </button>
            <button
              ref={switcherBtnRef}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={pickerOpen}
              onClick={() => { setPickerOpen(o => !o); setPickerIndex(0) }}
              style={{
                height: 40, padding: '0 14px', borderRadius: 8, fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit',
                display: 'inline-flex', alignItems: 'center', gap: 8,
                border: pickerOpen || !isClosedProgram ? '1px solid #4F46E5' : '1px solid #CBD5E1',
                background: pickerOpen || !isClosedProgram ? '#EEF2FF' : '#FFFFFF',
                color: pickerOpen || !isClosedProgram ? '#3730A3' : '#0F172A',
              }}
            >
              <span>{switcherLabel}</span>
              <span aria-hidden="true">▾</span>
            </button>
            {isClosedProgram ? (
              <span style={{ padding: '4px 10px', borderRadius: 6, background: '#F1F5F9', color: '#334155', fontSize: 12, fontWeight: 600 }}>
                Selesai · ditutup Lead {formatShortDate(displayClosedAt)}
              </span>
            ) : (
              <span style={{ fontSize: 12, color: '#64748B' }}>Mulai {formatShortDate(displayStartsOn)}</span>
            )}
          </div>
          <h2 style={{ margin: '10px 0 4px', fontSize: 22, lineHeight: 1.25, color: isClosedProgram ? '#334155' : '#0F172A' }}>{displayProgramName}</h2>
          {isClosedProgram ? (
            <p style={{ margin: 0, color: '#475569' }}>
              Berjalan {formatShortDate(displayStartsOn)} sampai {formatShortDate(displayClosedAt)} · {totalCust} customer
            </p>
          ) : (
            displayDescription && <p style={{ margin: 0, color: '#475569', lineHeight: 1.5 }}>{displayDescription}</p>
          )}
        </div>

        {isClosedProgram ? (
          <div style={{ flex: '0 1 420px', minWidth: 260, display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
            <div><div style={{ fontSize: 12, color: '#64748B' }}>Dichat</div><strong style={{ fontSize: 16 }}>{contactedCust}</strong></div>
            <div><div style={{ fontSize: 12, color: '#64748B' }}>Dibalas</div><strong style={{ fontSize: 16 }}>{repliedCust}</strong></div>
            <div><div style={{ fontSize: 12, color: '#64748B' }}>Order lagi</div><strong style={{ fontSize: 16 }}>{reorderedCust}</strong></div>
            <div><div style={{ fontSize: 12, color: '#64748B' }}>Omzet order lagi</div><strong style={{ fontSize: 16 }}>{formatRp(displayReorderGmv)}</strong></div>
          </div>
        ) : (
          <>
            <div style={{ flex: '0 1 340px', minWidth: 240 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                <span style={{ color: '#475569' }}>Sudah dichat</span>
                <strong>{contactedCust} / {totalCust}</strong>
              </div>
              <div style={{ height: 8, borderRadius: 4, background: '#F1F5F9', overflow: 'hidden' }}>
                <div style={{ width: `${progressPct}%`, height: '100%', background: '#4F46E5' }} />
              </div>
              <div style={{ display: 'flex', gap: 16, marginTop: 8, fontSize: 12, color: '#475569' }}>
                <span>Dibalas {repliedCust}</span>
                <span>Order lagi {reorderedCust}</span>
                <span>Deadline P1 {displayDeadline ? formatShortDate(displayDeadline) : '-'}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowSop(s => !s)}
              style={{ height: 40, padding: '0 16px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#0F172A', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
            >
              Cara kerja &amp; naskah
            </button>
          </>
        )}

        {/* Popover pemilih program desktop (Frame A) */}
        {pickerOpen && (
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="Pilih program"
            style={{
              position: 'absolute', left: 22, top: 66, width: 560, maxWidth: 'calc(100vw - 64px)',
              maxHeight: '70vh', overflowY: 'auto', background: '#FFFFFF',
              border: '1px solid #CBD5E1', borderRadius: 12, boxShadow: '0 12px 32px rgba(15,23,42,.18)', zIndex: 40,
            }}
          >
            {renderPickerContent(false)}
          </div>
        )}
      </section>

      {isClosedProgram && (
        <div role="status" style={{ padding: '10px 14px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#334155', fontSize: 13 }}>
          Program ini sudah ditutup Lead. Kamu masih bisa melihat customer, naskah, dan hasil chat, tapi tidak bisa kirim pesan atau mengubah hasil.
        </div>
      )}

      {!isClosedProgram && showSop && (
        <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: '18px 24px', display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px 32px', fontSize: 13, lineHeight: 1.5, color: '#334155' }}>
          {sopLines.length > 0 ? sopLines.map((line, i) => <div key={i}>{line}</div>) : (
            <div>Belum ada panduan cara kerja di program ini.</div>
          )}
        </section>
      )}

      {feedback && (
        <div style={{
          padding: '10px 14px', borderRadius: 8, fontSize: 13,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
          background: feedback.kind === 'ok' ? '#ECFDF5' : '#FEF2F2',
          color: feedback.kind === 'ok' ? '#047857' : '#991B1B',
          border: `1px solid ${feedback.kind === 'ok' ? '#A7F3D0' : '#FECACA'}`,
        }}>
          <span>{feedback.text}</span>
          {feedback.undo && (
            <button
              type="button"
              disabled={busyAction}
              onClick={() => feedback.undo && handleUndoSent(feedback.undo.customerId, feedback.undo.stepNo)}
              style={{
                height: 30, padding: '0 12px', borderRadius: 6,
                border: '1px solid #047857', background: '#FFFFFF', color: '#047857',
                fontWeight: 600, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit',
              }}
            >
              Batalkan (Undo)
            </button>
          )}
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' }}>
        <section style={{ flex: '999 1 560px', minWidth: 0, background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, overflow: 'hidden' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>
            <div role="tablist" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {tabDefs.map(t => {
              const on = tab === t.key
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => handleTabChange(t.key)}
                  style={{
                    height: 36, padding: '0 12px', border: 0, borderRadius: 8, fontSize: 13, fontWeight: 600,
                    background: on ? '#EEF2FF' : 'transparent',
                    color: on ? '#4338CA' : '#475569',
                    cursor: 'pointer', fontFamily: 'inherit',
                  }}
                >
                  {t.label}{' '}
                  <span style={{ marginLeft: 4, fontWeight: 700, color: on ? '#4338CA' : '#64748B' }}>
                    {counts[t.key] ?? 0}
                  </span>
                </button>
              )
            })}
            </div>
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', flex: '0 1 230px', minWidth: 180 }}>
              <input
                type="search"
                aria-label="Cari nama atau nomor HP customer"
                value={searchInput}
                onChange={e => setSearchInput(e.target.value)}
                placeholder="Cari nama, HP, atau #urut..."
                style={{
                  width: '100%', height: 34, padding: searchInput ? '0 30px 0 10px' : '0 10px',
                  borderRadius: 8, border: '1px solid #CBD5E1', background: '#F8FAFC',
                  color: '#0F172A', fontSize: 13, fontFamily: 'inherit', boxSizing: 'border-box',
                }}
              />
              {searchInput && (
                <button
                  type="button"
                  aria-label="Hapus pencarian"
                  onClick={() => setSearchInput('')}
                  style={{
                    position: 'absolute', right: 4, width: 24, height: 24, border: 0, borderRadius: 6,
                    background: '#E2E8F0', color: '#475569', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
                  }}
                >
                  ×
                </button>
              )}
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            {isClosedProgram ? (
              <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: 13 }}>
                <thead>
                  <tr>
                    <th scope="col" style={{ width: '7%', textAlign: 'left', padding: '10px 12px', color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>#</th>
                    <th scope="col" style={{ width: '33%', textAlign: 'left', padding: '10px 12px', color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>Customer</th>
                    <th scope="col" style={{ width: '20%', textAlign: 'left', padding: '10px 12px', color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>Hasil akhir</th>
                    <th scope="col" style={{ width: '22%', textAlign: 'left', padding: '10px 12px', color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>Pesan terakhir</th>
                    <th scope="col" style={{ width: '18%', textAlign: 'right', padding: '10px 12px', color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>Order lagi</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(r => {
                    const sel = r.id === selectedId
                    const chip = statusChipMeta(r, true)
                    return (
                      <tr key={r.id} onClick={() => setSelectedId(r.id)} style={{ cursor: 'pointer', background: sel ? '#F8FAFC' : '#FFFFFF' }}>
                        <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: sel ? '#FFFFFF' : '#475569', background: sel ? '#4F46E5' : 'transparent' }}>
                          {r.sort_order ?? '-'}
                        </td>
                        <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>
                          <div style={{ fontWeight: 600 }}>{r.customer_name || '-'}</div>
                          <div style={{ color: '#64748B', fontSize: 12 }}>{shortCity(r.context.kota)}</div>
                        </td>
                        <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>
                          <span style={{ display: 'inline-block', padding: '3px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', background: chip.bg, color: chip.fg }}>
                            {chip.label}
                          </span>
                        </td>
                        <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', color: '#334155' }}>
                          {r.last_step_label ? `${r.last_step_label}${r.last_sent_at ? ` · ${formatShortDate(r.last_sent_at)}` : ''}` : '–'}
                        </td>
                        <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {r.reorder_gmv ? formatRp(r.reorder_gmv) : '–'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: 13 }}>
                <thead>
                  <tr>
                    <th scope="col" style={{ width: '6%', textAlign: 'left', padding: '10px 12px', color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>#</th>
                    <th scope="col" style={{ width: '30%', textAlign: 'left', padding: '10px 12px', color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>Customer</th>
                    <th scope="col" style={{ width: '16%', textAlign: 'left', padding: '10px 12px', color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>Order</th>
                    <th scope="col" style={{ width: '16%', textAlign: 'right', padding: '10px 12px', color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>Nilai</th>
                    <th scope="col" style={{ width: '12%', textAlign: 'left', padding: '10px 12px', color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>Naskah</th>
                    <th scope="col" style={{ width: '20%', textAlign: 'left', padding: '10px 12px', color: '#475569', fontWeight: 600, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>Langkah berikut</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(r => {
                    const sel = r.id === selectedId
                    const chip = statusChipMeta(r, false)
                    return (
                      <tr key={r.id} onClick={() => setSelectedId(r.id)} style={{ cursor: 'pointer', background: sel ? '#F8FAFC' : '#FFFFFF' }}>
                        <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: sel ? '#FFFFFF' : '#475569', background: sel ? '#4F46E5' : 'transparent' }}>
                          {r.sort_order ?? '-'}
                        </td>
                        <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>
                          <div style={{ fontWeight: 600 }}>{r.customer_name || '-'}</div>
                          <div style={{ color: '#64748B', fontSize: 12 }}>{shortCity(r.context.kota)}</div>
                        </td>
                        <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>
                          <div>{r.context.tgl_order || '-'}</div>
                          {r.context.hari_sejak_order !== undefined && <div style={{ color: '#64748B', fontSize: 12 }}>{r.context.hari_sejak_order} hari lalu</div>}
                        </td>
                        <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {formatRp(r.context.nilai_order)}
                        </td>
                        <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', color: '#334155' }}>{r.script_code || '-'}</td>
                        <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>
                          <span style={{ display: 'inline-block', padding: '3px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', background: chip.bg, color: chip.fg }}>
                            {chip.next}
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>

          {!loadingQueue && rows.length === 0 && (
            <div style={{ padding: 32, textAlign: 'center', color: '#475569' }}>
              Tidak ada customer di tab ini.
            </div>
          )}

          <nav aria-label="Halaman daftar customer" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', padding: '10px 12px', borderTop: '1px solid #E2E8F0' }}>
            <span style={{ color: '#475569', fontSize: 12, marginRight: 'auto' }}>
              {rangeStart}-{rangeEnd} dari {total} · 50 per halaman · urut sesuai prioritas Lead
            </span>
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage(p => Math.max(1, p - 1))}
              style={{
                height: 32, padding: '0 10px', borderRadius: 6, background: '#FFFFFF', fontSize: 13, fontWeight: 600, fontFamily: 'inherit',
                border: `1px solid ${page <= 1 ? '#E2E8F0' : '#CBD5E1'}`,
                color: page <= 1 ? '#94A3B8' : '#0F172A', cursor: page <= 1 ? 'default' : 'pointer',
              }}
            >
              Sebelumnya
            </button>
            {Array.from({ length: lastPage }, (_, i) => i + 1).map(n => (
              <button
                key={n}
                type="button"
                aria-current={n === page ? 'page' : undefined}
                onClick={() => setPage(n)}
                style={{
                  minWidth: 32, height: 32, padding: '0 8px', borderRadius: 6, fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer',
                  border: `1px solid ${n === page ? '#4F46E5' : '#CBD5E1'}`,
                  background: n === page ? '#EEF2FF' : '#FFFFFF',
                  color: n === page ? '#4338CA' : '#0F172A',
                }}
              >
                {n}
              </button>
            ))}
            <button
              type="button"
              disabled={page >= lastPage}
              onClick={() => setPage(p => Math.min(lastPage, p + 1))}
              style={{
                height: 32, padding: '0 10px', borderRadius: 6, background: '#FFFFFF', fontSize: 13, fontWeight: 600, fontFamily: 'inherit',
                border: `1px solid ${page >= lastPage ? '#E2E8F0' : '#CBD5E1'}`,
                color: page >= lastPage ? '#94A3B8' : '#0F172A', cursor: page >= lastPage ? 'default' : 'pointer',
              }}
            >
              Berikutnya
            </button>
          </nav>
        </section>

        <aside style={{ flex: '1 1 440px', minWidth: 0, background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {loadingDetail ? (
            <div style={{ color: '#64748B', fontSize: 13 }}>Memuat detail customer...</div>
          ) : !detailCustomer ? (
            <div style={{ color: '#64748B', fontSize: 13 }}>Pilih customer di daftar sebelah kiri.</div>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12, color: '#64748B', fontWeight: 600 }}>
                    #{detailCustomer.sort_order ?? '-'}
                    {detailCustomer.context.segmen_rfm ? ` · ${detailCustomer.context.segmen_rfm}` : ''}
                    {detailCustomer.context.cs_asal ? ` · dari ${detailCustomer.context.cs_asal}` : ''}
                  </div>
                  <h3 style={{ margin: '4px 0 2px', fontSize: 19 }}>{detailCustomer.customer_name || '-'}</h3>
                  {!isClosedProgram && detailCustomer.context.flag && (
                    <span style={{ display: 'inline-block', marginBottom: 4, padding: '2px 8px', borderRadius: 5, background: '#FFFBEB', color: '#B45309', border: '1px solid #FDE68A', fontSize: 11, fontWeight: 600 }}>
                      {detailCustomer.context.flag}
                    </span>
                  )}
                  <div style={{ color: '#475569', fontSize: 13 }}>
                    {maskPhone(detailCustomer.customer_phone)} · {detailCustomer.context.kota || detailCustomer.customer_district || '-'}
                  </div>
                </div>
                {detailChip && (
                  <span style={{ display: 'inline-block', padding: '3px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', background: detailChip.bg, color: detailChip.fg }}>
                    {detailChip.label}
                  </span>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10, background: '#F8FAFC', borderRadius: 8, padding: 12 }}>
                <div><div style={{ fontSize: 12, color: '#64748B' }}>Tgl order</div><div style={{ fontWeight: 600 }}>{detailCustomer.context.tgl_order || '-'}</div></div>
                <div><div style={{ fontSize: 12, color: '#64748B' }}>Sejak order</div><div style={{ fontWeight: 600 }}>{detailCustomer.context.hari_sejak_order !== undefined ? `${detailCustomer.context.hari_sejak_order} hari` : '-'}</div></div>
                <div><div style={{ fontSize: 12, color: '#64748B' }}>Nilai order</div><div style={{ fontWeight: 600 }}>{formatRp(detailCustomer.context.nilai_order)}</div></div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <div style={{ fontSize: 12, color: '#64748B' }}>Produk dibeli</div>
                  <div style={{ lineHeight: 1.5 }}>{detailCustomer.context.produk || '-'}</div>
                </div>
              </div>

              {isClosedProgram ? (
                <>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <strong style={{ fontSize: 14 }}>Jejak kerja</strong>
                    {chronologicalEvents.length === 0 ? (
                      <div style={{ fontSize: 13, color: '#64748B' }}>Belum ada jejak aktivitas untuk customer ini.</div>
                    ) : (
                      <ol style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.6, color: '#334155' }}>
                        {chronologicalEvents.map(ev => <li key={ev.id}>{formatEventLine(ev)}</li>)}
                      </ol>
                    )}
                  </div>

                  {detailCustomer.customer_reply && (
                    <div style={{ padding: 10, borderRadius: 8, background: '#F8FAFC', border: '1px solid #E2E8F0', fontSize: 13 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#64748B', marginBottom: 4 }}>Respon customer</div>
                      <div>{detailCustomer.customer_reply}</div>
                    </div>
                  )}
                  {detailCustomer.cs_note && (
                    <div style={{ padding: 10, borderRadius: 8, background: '#F8FAFC', border: '1px solid #E2E8F0', fontSize: 13 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#64748B', marginBottom: 4 }}>Catatan CS</div>
                      <div>{detailCustomer.cs_note}</div>
                    </div>
                  )}

                  {step1 && step1.body && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 12, borderTop: '1px solid #E2E8F0' }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#475569' }}>Naskah yang dipakai ({step1.script_code || 'Pesan 1'})</div>
                      <div style={{ padding: 12, border: '1px solid #E2E8F0', borderRadius: 8, lineHeight: 1.55, color: '#475569', whiteSpace: 'pre-line', fontSize: 13 }}>
                        {step1.body}
                      </div>
                    </div>
                  )}
                  {step2 && step2.body && (
                    <div style={{ padding: 12, border: '1px dashed #CBD5E1', borderRadius: 8, lineHeight: 1.55, color: '#475569', whiteSpace: 'pre-line', fontSize: 13 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Pesan 2 (H+{step2.offset_days})</div>
                      {step2.body}
                    </div>
                  )}
                </>
              ) : (
                <>
                  {step1 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                        <strong>Langkah 1 · {step1.label} (H+{step1.offset_days})</strong>
                        <span style={{ fontSize: 12, color: '#475569' }}>{step1.script_code || '-'}{step1.angle ? ` · ${step1.angle}` : ''}</span>
                      </div>
                      <div style={{ padding: 12, border: '1px solid #E2E8F0', borderRadius: 8, lineHeight: 1.55, color: '#1E293B', whiteSpace: 'pre-line' }}>
                        {step1.body || 'Naskah Pesan 1 tidak tersedia.'}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                        <button
                          type="button"
                          onClick={() => handleCopy(1, step1.body)}
                          style={{ height: 40, padding: '0 16px', border: 0, borderRadius: 8, background: '#4F46E5', color: '#FFFFFF', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}
                        >
                          {copiedStep === 1 ? 'Tersalin' : 'Salin Pesan 1'}
                        </button>
                        <a
                          href={buildWaLink(detailCustomer.customer_phone, step1.body)}
                          target="_blank"
                          rel="noreferrer"
                          style={{
                            height: 40, padding: '0 16px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#0F172A',
                            fontWeight: 600, fontSize: 14, textDecoration: 'none', display: 'inline-flex', alignItems: 'center',
                          }}
                        >
                          Buka WA
                        </a>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => handleMarkSent(1)}
                          style={{
                            height: 40, padding: '0 14px', border: '1px solid #4F46E5', borderRadius: 8, background: '#EEF2FF', color: '#4338CA',
                            fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
                          }}
                        >
                          Tandai terkirim
                        </button>
                        <span style={{ fontSize: 12, color: '#475569' }}>
                          {step1.sent_at ? `Terkirim ${step1.sent_at}` : 'Belum terkirim'}
                        </span>
                        {step1.sent_at && !step2?.sent_at && detailCustomer.flow_status === 'p1_sent' && (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => handleUndoSent(detailCustomer.id, 1)}
                            style={{
                              border: 0, background: 'transparent', padding: 0,
                              color: '#B91C1C', fontWeight: 600, fontSize: 12,
                              textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit',
                            }}
                          >
                            Batalkan terkirim
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {step2 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 14, borderTop: '1px solid #E2E8F0' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                        <strong>Langkah 2 · {step2.label} (H+{step2.offset_days})</strong>
                        <span style={{ fontSize: 12, color: detailCustomer.is_due ? '#B45309' : '#475569', fontWeight: detailCustomer.is_due ? 600 : 400 }}>
                          {step2.sent_at
                            ? `Terkirim ${step2.sent_at}`
                            : detailCustomer.flow_status === 'replied'
                              ? 'Tidak perlu, customer sudah balas'
                              : detailCustomer.is_due
                                ? 'Jatuh tempo hari ini'
                                : detailCustomer.next_due_on
                                  ? `Jatuh tempo ${detailCustomer.next_due_on}`
                                  : `Muncul ${step2.offset_days} hari setelah Pesan 1`}
                        </span>
                      </div>
                      <div style={{
                        padding: 12, borderRadius: 8, lineHeight: 1.55, whiteSpace: 'pre-line',
                        border: detailCustomer.is_due ? '1px solid #F59E0B' : '1px dashed #CBD5E1',
                        color: detailCustomer.is_due || step2.sent_at ? '#1E293B' : '#475569',
                      }}>
                        {step2.body || 'Naskah Pesan 2 tidak tersedia.'}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                        <button
                          type="button"
                          onClick={() => runStep2Action('copy')}
                          style={{ height: 38, padding: '0 14px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#0F172A', fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}
                        >
                          {copiedStep === 2 ? 'Tersalin' : 'Salin Pesan 2'}
                        </button>
                        <a
                          href={buildWaLink(detailCustomer.customer_phone, step2.body)}
                          target="_blank"
                          rel="noreferrer"
                          onClick={e => {
                            if (currentStep2Warning()) {
                              e.preventDefault()
                              runStep2Action('wa')
                            }
                          }}
                          style={{
                            height: 38, padding: '0 14px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#0F172A',
                            fontWeight: 600, fontSize: 13, textDecoration: 'none', display: 'inline-flex', alignItems: 'center',
                          }}
                        >
                          Buka WA
                        </a>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => runStep2Action('mark_sent')}
                          style={{
                            height: 38, padding: '0 14px', border: '1px solid #4F46E5', borderRadius: 8, background: '#EEF2FF', color: '#4338CA',
                            fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
                          }}
                        >
                          Tandai Pesan 2 terkirim
                        </button>
                        {step2.sent_at && detailCustomer.flow_status === 'p2_sent' && (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => handleUndoSent(detailCustomer.id, 2)}
                            style={{
                              border: 0, background: 'transparent', padding: 0,
                              color: '#B91C1C', fontWeight: 600, fontSize: 12,
                              textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit',
                            }}
                          >
                            Batalkan terkirim
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 14, borderTop: '1px solid #E2E8F0' }}>
                    <strong>Hasil chat</strong>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {OUTCOME_BUTTONS.map(o => {
                        const on = chosenOutcome === o.key
                        return (
                          <button
                            key={o.key}
                            type="button"
                            aria-pressed={on}
                            onClick={() => setChosenOutcome(on ? null : o.key)}
                            style={{
                              height: 40, padding: '0 14px', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                              border: `1px solid ${on ? '#4F46E5' : '#CBD5E1'}`,
                              background: on ? '#EEF2FF' : '#FFFFFF',
                              color: on ? '#4338CA' : '#0F172A',
                            }}
                          >
                            {o.label}
                          </button>
                        )
                      })}
                    </div>
                    <label style={{ fontSize: 12, color: '#475569', fontWeight: 600 }} htmlFor="pt-resp">Respon customer</label>
                    <textarea
                      id="pt-resp"
                      rows={2}
                      value={replyText}
                      onChange={e => setReplyText(e.target.value)}
                      placeholder="Apa jawaban customer..."
                      style={{ padding: 10, border: '1px solid #CBD5E1', borderRadius: 8, fontSize: 14, resize: 'vertical', fontFamily: 'inherit' }}
                    />
                    <label style={{ fontSize: 12, color: '#475569', fontWeight: 600 }} htmlFor="pt-note">Catatan CS</label>
                    <textarea
                      id="pt-note"
                      rows={2}
                      value={noteText}
                      onChange={e => setNoteText(e.target.value)}
                      placeholder="Catatan untuk diri sendiri atau Lead..."
                      style={{ padding: 10, border: '1px solid #CBD5E1', borderRadius: 8, fontSize: 14, resize: 'vertical', fontFamily: 'inherit' }}
                    />
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => setEscalateOpen(v => !v)}
                        style={{ height: 40, padding: '0 16px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#B91C1C', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}
                      >
                        Eskalasi ke Lead
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={handleSaveOutcome}
                        style={{ height: 40, padding: '0 18px', border: 0, borderRadius: 8, background: '#0F172A', color: '#FFFFFF', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}
                      >
                        {nextRow ? `Simpan & lanjut #${nextRow.sort_order ?? ''}` : 'Simpan hasil'}
                      </button>
                    </div>

                    {escalateOpen && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 12, borderRadius: 8, background: '#FEF2F2', border: '1px solid #FECACA' }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: '#991B1B' }}>Catatan eskalasi untuk Lead</div>
                        <textarea
                          rows={2}
                          value={escalateNote}
                          onChange={e => setEscalateNote(e.target.value)}
                          placeholder="Contoh: Customer keluhkan iritasi setelah 3 hari pemakaian..."
                          style={{ padding: 8, border: '1px solid #FCA5A5', borderRadius: 6, fontSize: 13, fontFamily: 'inherit' }}
                        />
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                          <button
                            type="button"
                            onClick={() => setEscalateOpen(false)}
                            style={{ height: 34, padding: '0 12px', border: '1px solid #CBD5E1', borderRadius: 6, background: '#FFFFFF', color: '#0F172A', fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}
                          >
                            Batal
                          </button>
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={handleEscalate}
                            style={{ height: 34, padding: '0 14px', border: 0, borderRadius: 6, background: '#B91C1C', color: '#FFFFFF', fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}
                          >
                            Kirim eskalasi
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </aside>
      </div>
      {renderStep2ConfirmDialog()}
    </div>
  )
}
