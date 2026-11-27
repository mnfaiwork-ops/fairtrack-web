import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useSearchParams } from 'react-router-dom'
import * as XLSX from 'xlsx'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { ArrowDown, ArrowUp, ArrowUpDown, Phone } from 'lucide-react'
import { getDB } from '../lib/db'
import { getMonitorCsKpi, type MonitorCsKpiRow } from '../lib/laporanQueries'
import { getGmvBasis } from '../lib/gmvTargets'
import type { GmvBasis } from '../lib/gmvValue'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import Select from '../components/Select'
import CsPerformanceCompare from '../components/CsPerformanceCompare'
import CsComparisonPanel from '../components/CsComparisonPanel'
import ReturnReasonPanel from '../components/ReturnReasonPanel'
import NewToRepeatPanel from '../components/NewToRepeatPanel'
import ReturHandlingPanel from '../components/ReturHandlingPanel'
import ProblemEscalationPanel from '../components/ProblemEscalationPanel'
import CsActivityPanel from '../components/CsActivityPanel'
import FollowUpRecapPanel from '../components/FollowUpRecapPanel'
import CsAchievementPanel from '../components/CsAchievementPanel'
import { cardStyle } from '../lib/styles'
import ExportXlsxButton from '../components/ExportXlsxButton'
import { useNarrow } from '../lib/useNarrow'
import CardTable from '../components/mobile/CardTable'

function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

/**
 * Monitor CS used to be one long scroll: the activity calendar, then team KPIs, then return
 * handling, then activity totals, then return reasons, then new-to-repeat. Two unrelated stories
 * (what CS did vs what happened to the returns) interleaved, so neither read cleanly. The tabs
 * split by question, not by data source.
 */
type Mode = 'aktivitas' | 'retur' | 'performa' | 'compare' | 'achievement'

const MODE_LABEL: Record<Mode, string> = {
  aktivitas: 'Aktivitas',
  retur: 'Retur',
  performa: 'Performa',
  compare: 'Compare CS',
  achievement: 'Achievement',
}

type TrackerSource = 'manual' | 'onboarding' | 'follow_up' | 'return_alert'

interface TrackerEntry {
  id: string
  customer_name: string
  customer_phone: string | null
  channel: string | null
  status: string
  note: string | null
  source: TrackerSource
  cs_name: string | null
}

const SOURCE_ORDER: TrackerSource[] = ['manual', 'onboarding', 'follow_up', 'return_alert']
const SOURCE_LABEL: Record<TrackerSource, string> = {
  manual: 'Manual',
  onboarding: 'Onboarding',
  follow_up: 'Follow Up',
  return_alert: 'Return Alert',
}

// Tanggal WIB, sama dengan cap track_date di server. UTC membuat entri sebelum 07:00 WIB tidak terlihat di hari ini.
function dateStr(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d)
}

function buildLast35Days(): string[] {
  const days: string[] = []
  const today = new Date()
  for (let i = 34; i >= 0; i--) {
    const d = new Date(today)
    d.setDate(d.getDate() - i)
    days.push(dateStr(d))
  }
  return days
}

const WEEKDAY_LABELS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min']
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

// Mon=0..Sun=6, so the grid's 7 columns line up with real weekdays instead of an arbitrary
// "day 1 of 35" offset.
function weekdayIndex(date: string): number {
  return (new Date(date).getDay() + 6) % 7
}

type SortKey = 'gmv' | 'order_count' | 'aov' | 'gmv_problem' | 'gmv_at_risk' | 'gmv_lost'

export default function MonitorCS() {
  const [mode, setMode] = useState<Mode>('aktivitas')
  const narrow = useNarrow()
  const [csList, setCsList] = useState<string[]>([])
  const [selectedCs, setSelectedCs] = useState<string>('semua')
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [stats, setStats] = useState({ totalCustomer: 0, onboardingActive: 0, fuPending: 0, closingRate: 0 })
  const [heatmap, setHeatmap] = useState<Record<string, number>>({})
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [dateEntries, setDateEntries] = useState<TrackerEntry[]>([])
  const [channelFilter, setChannelFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [sourceFilter, setSourceFilter] = useState<TrackerSource | ''>('')
  const [channelOptions, setChannelOptions] = useState<string[]>([])
  const [statusOptions, setStatusOptions] = useState<string[]>([])
  const [onboardingSummary, setOnboardingSummary] = useState<{ stage: number, belum: number, sudah: number }[]>([])
  const [kpiRows, setKpiRows] = useState<MonitorCsKpiRow[]>([])
  const [kpiBasis, setKpiBasis] = useState<GmvBasis>('finance')
  const [sortKey, setSortKey] = useState<SortKey>('gmv')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [searchParams, setSearchParams] = useSearchParams()
  // Deep-link seeds live in their own state rather than reusing selectedCs: the CS-list effect
  // normalises selectedCs back to 'semua' for any name outside csList, and the Dashboard alert
  // can legitimately flag a CS that csList's `HAVING COUNT(*) >= 5` filter excludes.
  const [deepLinkCs, setDeepLinkCs] = useState<string | null>(null)
  const [deepLinkMonth, setDeepLinkMonth] = useState<string | null>(null)

  useEffect(() => {
    (async () => {
      const d = getDB()
      const rows = await d.select<{ name: string }[]>(
        brand
          ? `SELECT cs_retention_name as name FROM orders WHERE cs_retention_name IS NOT NULL AND brand=$1 AND order_at >= date('now','-12 months')
             GROUP BY cs_retention_name HAVING COUNT(*) >= 5
             UNION SELECT DISTINCT dt.cs_name as name FROM daily_tracker dt LEFT JOIN customers c ON c.id=dt.customer_id WHERE dt.cs_name IS NOT NULL AND c.brand=$1`
          : `SELECT cs_retention_name as name FROM orders WHERE cs_retention_name IS NOT NULL AND order_at >= date('now','-12 months')
             GROUP BY cs_retention_name HAVING COUNT(*) >= 5
             UNION SELECT DISTINCT cs_name FROM daily_tracker WHERE cs_name IS NOT NULL`,
        brand ? [brand] : []
      )
      const names = rows.map(r => r.name).filter(Boolean).sort()
      setCsList(names)
      setSelectedCs(prev => (prev !== 'semua' && !names.includes(prev)) ? 'semua' : prev)
    })()
  }, [brand])

  // Deep-link params express a one-time intent ("show me this CS"), not persistent view state, so
  // they're consumed exactly once on mount and then stripped from the URL. Re-applying them later
  // (this effect used to be keyed on csList, which changes on every brand switch) would silently
  // yank the user back to Compare mode long after they navigated away from it.
  const deepLinkApplied = useRef(false)
  useEffect(() => {
    if (deepLinkApplied.current) return
    deepLinkApplied.current = true
    const qpMode = searchParams.get('mode')
    const qpCs = searchParams.get('cs')
    const qpMonth = searchParams.get('month')
    // 'monitor' is the pre-tab-split name and still arrives from older deep links.
    if (qpMode === 'compare') setMode('compare')
    else if (qpMode === 'monitor' || qpMode === 'aktivitas') setMode('aktivitas')
    else if (qpMode === 'retur' || qpMode === 'performa') setMode(qpMode)
    // No csList membership check: the Dashboard alert is computed over a wider CS set than csList.
    if (qpCs) { setDeepLinkCs(qpCs); setSelectedCs(qpCs) }
    if (qpMonth) setDeepLinkMonth(qpMonth)
    if (qpMode || qpCs || qpMonth) setSearchParams({}, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (mode !== 'aktivitas') return
    (async () => {
      const d = getDB()
      const csFilter = selectedCs !== 'semua'
      const hasFilter = csFilter || brand != null
      const today = dateStr(new Date())
      const monthStart = today.slice(0, 7) + '-01'

      // Total Customer
      let totalCustomer: number
      if (csFilter) {
        const params: unknown[] = [selectedCs, selectedCs]
        const conditions = ['(o.cs_retention_name=$1 OR m.cs_retention_name=$2)']
        if (brand) { params.push(brand); conditions.push(`o.brand=$${params.length}`) }
        const [{ c }] = await d.select<{ c: number }[]>(
          `SELECT COUNT(DISTINCT o.customer_id) as c FROM orders o
           LEFT JOIN cs_new_mappings m ON m.cs_new_name=o.cs_new_name AND m.is_active=1
           WHERE ${conditions.join(' AND ')}`, params
        )
        totalCustomer = c
      } else if (brand) {
        const [{ c }] = await d.select<{ c: number }[]>(`SELECT COUNT(*) as c FROM customers WHERE brand=$1`, [brand])
        totalCustomer = c
      } else {
        const [{ c }] = await d.select<{ c: number }[]>(`SELECT COUNT(*) as c FROM customers`)
        totalCustomer = c
      }

      // Onboarding Active
      let onboardingActive: number
      if (hasFilter) {
        const joinMapping = csFilter ? `JOIN cs_new_mappings m ON m.cs_new_name=o.cs_new_name AND m.is_active=1` : ''
        const conditions: string[] = [`ob.status='belum'`]
        const params: unknown[] = []
        if (csFilter) { params.push(selectedCs); conditions.push(`m.cs_retention_name=$${params.length}`) }
        if (brand) { params.push(brand); conditions.push(`o.brand=$${params.length}`) }
        const [{ c }] = await d.select<{ c: number }[]>(
          `SELECT COUNT(*) as c FROM onboarding ob JOIN orders o ON o.id=ob.order_id ${joinMapping}
           WHERE ${conditions.join(' AND ')}`, params
        )
        onboardingActive = c
      } else {
        const [{ c }] = await d.select<{ c: number }[]>(`SELECT COUNT(*) as c FROM onboarding WHERE status='belum'`)
        onboardingActive = c
      }

      // FU Pending
      let fuPending: number
      if (hasFilter) {
        const conditions: string[] = [`fu.status='belum'`]
        const params: unknown[] = []
        if (csFilter) { params.push(selectedCs); conditions.push(`o.cs_retention_name=$${params.length}`) }
        if (brand) { params.push(brand); conditions.push(`o.brand=$${params.length}`) }
        const [{ c }] = await d.select<{ c: number }[]>(
          `SELECT COUNT(*) as c FROM follow_ups fu JOIN orders o ON o.id=fu.order_id WHERE ${conditions.join(' AND ')}`, params
        )
        fuPending = c
      } else {
        const [{ c }] = await d.select<{ c: number }[]>(`SELECT COUNT(*) as c FROM follow_ups WHERE status='belum'`)
        fuPending = c
      }

      // Closing rate (daily_tracker)
      {
        const conditions: string[] = [`dt.track_date >= $1`]
        const params: unknown[] = [monthStart]
        if (csFilter) { params.push(selectedCs); conditions.push(`dt.cs_name=$${params.length}`) }
        if (brand) { params.push(brand); conditions.push(`c.brand=$${params.length}`) }
        const joinCustomers = brand ? 'LEFT JOIN customers c ON c.id=dt.customer_id' : ''
        const [{ total, closing }] = await d.select<{ total: number, closing: number }[]>(
          `SELECT COUNT(*) as total, SUM(CASE WHEN dt.status='closing' THEN 1 ELSE 0 END) as closing
           FROM daily_tracker dt ${joinCustomers} WHERE ${conditions.join(' AND ')}`, params
        )
        setStats({
          totalCustomer, onboardingActive, fuPending,
          closingRate: total > 0 ? Math.round(((closing ?? 0) / total) * 1000) / 10 : 0,
        })
      }

      // Heatmap — counts the same four activity sources loadDateEntries() lists when a cell is
      // clicked. It used to count daily_tracker alone, which meant a day a CS spent entirely on
      // onboarding calls, follow-ups or return handling painted red at "0 entri" and then opened
      // to a full list of entries. Return handling was the visible case: the CS marks it in
      // FairTrack CS, and Monitor CS reported no activity at all.
      const days = buildLast35Days()
      {
        const params: unknown[] = []
        const p = (v: unknown) => { params.push(v); return `$${params.length}` }
        const from = p(days[0])
        const parts: string[] = []

        {
          const conds = [`dt.track_date >= ${from}`]
          if (csFilter) conds.push(`dt.cs_name=${p(selectedCs)}`)
          if (brand) conds.push(`c1.brand=${p(brand)}`)
          parts.push(`SELECT dt.track_date as d FROM daily_tracker dt LEFT JOIN customers c1 ON c1.id=dt.customer_id WHERE ${conds.join(' AND ')}`)
        }
        {
          const conds = [`ob.contact_status IS NOT NULL`, `date(ob.completed_at) >= ${from}`]
          if (csFilter) conds.push(`m.cs_retention_name=${p(selectedCs)}`)
          if (brand) conds.push(`c2.brand=${p(brand)}`)
          parts.push(`SELECT date(ob.completed_at) as d FROM onboarding ob JOIN orders o ON o.id=ob.order_id
            LEFT JOIN cs_new_mappings m ON m.cs_new_name=o.cs_new_name AND m.is_active=1
            JOIN customers c2 ON c2.id=ob.customer_id WHERE ${conds.join(' AND ')}`)
        }
        {
          const conds = [`fu.contact_status IS NOT NULL`, `date(fu.completed_at) >= ${from}`]
          if (csFilter) conds.push(`o2.cs_retention_name=${p(selectedCs)}`)
          if (brand) conds.push(`c3.brand=${p(brand)}`)
          parts.push(`SELECT date(fu.completed_at) as d FROM follow_ups fu JOIN orders o2 ON o2.id=fu.order_id
            JOIN customers c3 ON c3.id=fu.customer_id WHERE ${conds.join(' AND ')}`)
        }
        {
          const conds = [`ra.is_handled=1`, `date(ra.handled_at) >= ${from}`]
          if (csFilter) conds.push(`o3.cs_retention_name=${p(selectedCs)}`)
          if (brand) conds.push(`c4.brand=${p(brand)}`)
          parts.push(`SELECT date(ra.handled_at) as d FROM return_alerts ra JOIN orders o3 ON o3.id=ra.order_id
            JOIN customers c4 ON c4.id=ra.customer_id WHERE ${conds.join(' AND ')}`)
        }

        const trackerRows = await d.select<{ d: string, c: number }[]>(
          `SELECT d, COUNT(*) as c FROM (${parts.join(' UNION ALL ')}) GROUP BY d`, params
        )
        const map: Record<string, number> = {}
        for (const r of trackerRows) map[r.d] = r.c
        setHeatmap(map)
      }

      // Onboarding & FU summary by stage
      {
        let stages: { stage: number, status: string, c: number }[]
        if (hasFilter) {
          const joinMapping = csFilter ? `JOIN cs_new_mappings m ON m.cs_new_name=o.cs_new_name AND m.is_active=1` : ''
          const conditions: string[] = []
          const params: unknown[] = []
          if (csFilter) { params.push(selectedCs); conditions.push(`m.cs_retention_name=$${params.length}`) }
          if (brand) { params.push(brand); conditions.push(`o.brand=$${params.length}`) }
          const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
          stages = await d.select<{ stage: number, status: string, c: number }[]>(
            `SELECT ob.stage, ob.status, COUNT(*) as c FROM onboarding ob JOIN orders o ON o.id=ob.order_id ${joinMapping}
             ${whereClause} GROUP BY ob.stage, ob.status`, params
          )
        } else {
          stages = await d.select<{ stage: number, status: string, c: number }[]>(
            `SELECT stage, status, COUNT(*) as c FROM onboarding GROUP BY stage, status`
          )
        }
        const summary: Record<number, { belum: number, sudah: number }> = { 0: { belum: 0, sudah: 0 }, 15: { belum: 0, sudah: 0 }, 30: { belum: 0, sudah: 0 } }
        for (const s of stages) {
          if (!summary[s.stage]) continue
          if (s.status === 'belum') summary[s.stage].belum = s.c
          else if (s.status === 'sudah') summary[s.stage].sudah = s.c
        }
        setOnboardingSummary([0, 15, 30].map(stage => ({ stage, ...summary[stage] })))
      }
    })()
  }, [selectedCs, brand, mode])

  useEffect(() => {
    if (mode !== 'performa') return
    const today = dateStr(new Date())
    const monthStart = today.slice(0, 7) + '-01'
    // GMV in the basis from Pengaturan and counting returns too, like the Dashboard and the
    // comparison panel above it; the return columns then show how much of it is at stake.
    getGmvBasis().then(basis => { setKpiBasis(basis); return getMonitorCsKpi(brand ?? undefined, monthStart, today, basis) })
      .then(rows => setKpiRows(rows.map(r => ({ ...r, gmv: r.gmv_gross }))))
  }, [brand, mode])

  // Pulls together every CS activity type for the clicked day — daily_tracker (manual log
  // entries) plus the same onboarding/follow_up/return_alert sources fairtrack-cs's own tracker
  // blends into one feed (see its trackerQueries.ts COMBINED_SELECT). channel/status filters
  // apply per-branch; a source filter just drops the branches that don't match instead of adding
  // a WHERE clause, since 'source' is a literal each branch supplies, not a real column.
  async function loadDateEntries(date: string) {
    const d = getDB()
    const csFilter = selectedCs !== 'semua'
    const params: unknown[] = []
    const p = (v: unknown) => { params.push(v); return `$${params.length}` }
    const includeSource = (s: TrackerSource) => !sourceFilter || sourceFilter === s
    const subqueries: string[] = []

    if (includeSource('manual')) {
      const conds = [`dt.track_date=${p(date)}`]
      if (csFilter) conds.push(`dt.cs_name=${p(selectedCs)}`)
      if (brand) conds.push(`c1.brand=${p(brand)}`)
      if (channelFilter) conds.push(`dt.channel=${p(channelFilter)}`)
      if (statusFilter) conds.push(`dt.status=${p(statusFilter)}`)
      subqueries.push(`SELECT 'manual-'||dt.id as id, dt.customer_name, dt.customer_phone, dt.channel, dt.status, dt.note, 'manual' as source, dt.cs_name as cs_name
        FROM daily_tracker dt LEFT JOIN customers c1 ON c1.id=dt.customer_id WHERE ${conds.join(' AND ')}`)
    }

    if (includeSource('onboarding')) {
      const conds = [`ob.contact_status IS NOT NULL`, `date(ob.completed_at)=${p(date)}`]
      // Always LEFT JOIN (not just when csFilter) so cs_name can be resolved for every row in
      // "Semua CS" view too — the WHERE-clause filter below still only fires when csFilter is set.
      const joinMapping = `LEFT JOIN cs_new_mappings m ON m.cs_new_name=o.cs_new_name AND m.is_active=1`
      if (csFilter) conds.push(`m.cs_retention_name=${p(selectedCs)}`)
      if (brand) conds.push(`c2.brand=${p(brand)}`)
      if (channelFilter) conds.push(`ob.channel=${p(channelFilter)}`)
      if (statusFilter) conds.push(`ob.contact_status=${p(statusFilter)}`)
      subqueries.push(`SELECT 'onboarding-'||ob.id as id, c2.customer_name, c2.customer_phone, ob.channel, ob.contact_status as status, ob.note, 'onboarding' as source, COALESCE(m.cs_retention_name, o.cs_retention_name) as cs_name
        FROM onboarding ob JOIN orders o ON o.id=ob.order_id ${joinMapping} JOIN customers c2 ON c2.id=ob.customer_id WHERE ${conds.join(' AND ')}`)
    }

    if (includeSource('follow_up')) {
      const conds = [`fu.contact_status IS NOT NULL`, `date(fu.completed_at)=${p(date)}`]
      if (csFilter) conds.push(`o2.cs_retention_name=${p(selectedCs)}`)
      if (brand) conds.push(`c3.brand=${p(brand)}`)
      if (channelFilter) conds.push(`fu.channel=${p(channelFilter)}`)
      if (statusFilter) conds.push(`fu.contact_status=${p(statusFilter)}`)
      subqueries.push(`SELECT 'follow_up-'||fu.id as id, c3.customer_name, c3.customer_phone, fu.channel, fu.contact_status as status, fu.note, 'follow_up' as source, o2.cs_retention_name as cs_name
        FROM follow_ups fu JOIN orders o2 ON o2.id=fu.order_id JOIN customers c3 ON c3.id=fu.customer_id WHERE ${conds.join(' AND ')}`)
    }

    // return_alerts has no channel column and its status is the fixed literal 'komplain_retur' —
    // a channel filter or a status filter for anything else can never match, so skip the branch
    // outright rather than emitting a WHERE clause that always evaluates false.
    if (includeSource('return_alert') && !channelFilter && (!statusFilter || statusFilter === 'komplain_retur')) {
      const conds = [`ra.is_handled=1`, `date(ra.handled_at)=${p(date)}`]
      if (csFilter) conds.push(`o3.cs_retention_name=${p(selectedCs)}`)
      if (brand) conds.push(`c4.brand=${p(brand)}`)
      subqueries.push(`SELECT 'return_alert-'||ra.id as id, c4.customer_name, c4.customer_phone, NULL as channel, 'komplain_retur' as status, ra.handling_note as note, 'return_alert' as source, o3.cs_retention_name as cs_name
        FROM return_alerts ra JOIN orders o3 ON o3.id=ra.order_id JOIN customers c4 ON c4.id=ra.customer_id WHERE ${conds.join(' AND ')}`)
    }

    if (subqueries.length === 0) { setDateEntries([]); return }
    const rows = await d.select<TrackerEntry[]>(subqueries.join(' UNION ALL '), params)
    setDateEntries(rows)
  }

  async function handleExportTracker() {
    if (!selectedDate) return
    const data = dateEntries.map(e => ({
      Customer: e.customer_name, Sumber: SOURCE_LABEL[e.source], 'Nama CS': e.cs_name ?? '', HP: e.customer_phone ?? '',
      Channel: e.channel ?? '', Status: e.status, Catatan: e.note ?? '',
    }))
    const ws = XLSX.utils.json_to_sheet(data)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Tracker')
    const dest = await save({ defaultPath: `tracker_${selectedDate}.xlsx`, filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
    if (!dest) return
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
    await writeFile(dest, new Uint8Array(out))
  }

  function handleCellClick(date: string) {
    setSelectedDate(prev => prev === date ? null : date)
    if (selectedDate !== date) loadDateEntries(date)
  }

  // Re-run the day's entries when a filter changes without needing to re-click the cell.
  useEffect(() => {
    if (selectedDate) loadDateEntries(selectedDate)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelFilter, statusFilter, sourceFilter])

  useEffect(() => {
    (async () => {
      const d = getDB()
      const channels = await d.select<{ channel: string }[]>(
        `SELECT channel FROM daily_tracker WHERE channel IS NOT NULL
         UNION SELECT channel FROM onboarding WHERE channel IS NOT NULL
         UNION SELECT channel FROM follow_ups WHERE channel IS NOT NULL
         ORDER BY channel`
      )
      const statuses = await d.select<{ status: string }[]>(
        `SELECT status FROM daily_tracker WHERE status IS NOT NULL
         UNION SELECT contact_status as status FROM onboarding WHERE contact_status IS NOT NULL
         UNION SELECT contact_status as status FROM follow_ups WHERE contact_status IS NOT NULL
         UNION SELECT 'komplain_retur' as status WHERE EXISTS (SELECT 1 FROM return_alerts WHERE is_handled=1)
         ORDER BY status`
      )
      setChannelOptions(channels.map(c => c.channel))
      setStatusOptions(statuses.map(s => s.status))
    })()
  }, [])

  const days = buildLast35Days()

  // CS still works Saturdays — only Sunday is a real day off.
  function isDayOff(date: string): boolean {
    return new Date(date).getDay() === 0
  }

  function cellColor(date: string): string {
    const count = heatmap[date] ?? 0
    if (isDayOff(date) && count === 0) return 'var(--color-surface-alt)'
    if (count >= 5) return 'var(--color-success)'
    if (count >= 1) return 'var(--color-warning)'
    return 'var(--color-danger)'
  }

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir(d => d === 'desc' ? 'asc' : 'desc')
    } else {
      setSortKey(key)
      setSortDir('desc')
    }
  }

  const sortedKpiRows = useMemo(() => {
    const rows = [...kpiRows]
    rows.sort((a, b) => (a[sortKey] - b[sortKey]) * (sortDir === 'desc' ? -1 : 1))
    return rows
  }, [kpiRows, sortKey, sortDir])

  const worstCs = useMemo(() => {
    const withLoss = kpiRows.filter(r => r.gmv_lost > 0)
    if (withLoss.length === 0) return null
    return withLoss.reduce((worst, r) => r.gmv_lost > worst.gmv_lost ? r : worst).cs
  }, [kpiRows])

  // Consecutive active days ending today (or yesterday, if today has no entries yet) — Sundays
  // don't break the streak since they're not a working day (see isDayOff).
  const streak = useMemo(() => {
    let count = 0
    const cursor = new Date()
    if ((heatmap[dateStr(cursor)] ?? 0) === 0 && !isDayOff(dateStr(cursor))) cursor.setDate(cursor.getDate() - 1)
    for (let i = 0; i < 60; i++) {
      const key = dateStr(cursor)
      if (isDayOff(key)) { cursor.setDate(cursor.getDate() - 1); continue }
      if ((heatmap[key] ?? 0) === 0) break
      count++
      cursor.setDate(cursor.getDate() - 1)
    }
    return count
  }, [heatmap])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Layar sempit: lima tab tidak muat, jadi barisnya bisa digeser. */}
      <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--color-border)', overflowX: narrow ? 'auto' : undefined }}>
        {(['aktivitas', 'retur', 'performa', 'compare', 'achievement'] as Mode[]).map(m => (
          <button key={m} onClick={() => setMode(m)} aria-pressed={mode === m} style={{
            minHeight: 44, whiteSpace: 'nowrap', flexShrink: 0,
            border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
            padding: '10px 16px', fontSize: 13, fontWeight: 600,
            color: mode === m ? 'var(--color-primary)' : 'var(--color-text-secondary)',
            borderBottom: mode === m ? '2px solid var(--color-primary)' : '2px solid transparent',
          }}>{MODE_LABEL[m]}</button>
        ))}
      </div>

      {/* One CS selector for all three data tabs — Compare CS brings its own, and leaving this
          one on screen there gave the page two competing pickers. */}
      {mode !== 'compare' && mode !== 'achievement' && (
        <div style={{ display: 'flex', gap: 10 }}>
          <Select value={selectedCs} onChange={setSelectedCs} style={narrow ? { flex: 1, minWidth: 0, height: 44 } : { width: 220 }}>
            <option value="semua">Semua CS</option>
            {csList.map(cs => <option key={cs} value={cs}>{cs}</option>)}
          </Select>
        </div>
      )}

      {mode === 'achievement' && <CsAchievementPanel />}

      {mode === 'compare' && <CsPerformanceCompare brand={brand} initialCs={deepLinkCs} initialMonth={deepLinkMonth} />}

      {mode === 'aktivitas' && <>
      {/* Daily activity leads — this is the actual "is CS working" monitoring signal, so it
          comes before the summary/ranking cards rather than after them. */}
      <div style={{ ...cardStyle, padding: narrow ? 16 : 20, display: 'grid', gridTemplateColumns: narrow ? 'minmax(0, 1fr)' : '1fr auto', gap: narrow ? 16 : 24, alignItems: 'start' }}>
        <div>
          <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 4px' }}>Aktivitas Harian — 35 Hari Terakhir</h2>
          <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '0 0 14px' }}>
            {MONTH_SHORT[new Date(days[0]).getMonth()]} {new Date(days[0]).getDate()} – {MONTH_SHORT[new Date(days[days.length - 1]).getMonth()]} {new Date(days[days.length - 1]).getDate()} {new Date(days[days.length - 1]).getFullYear()}
            {' · klik tanggal untuk lihat detail'}
          </p>
          <div style={{ display: 'inline-grid', gridTemplateColumns: 'repeat(7, 40px)', gap: 5 }}>
            {WEEKDAY_LABELS.map(w => (
              <div key={w} style={{ fontSize: 10, fontWeight: 600, textAlign: 'center', color: 'var(--color-text-muted)' }}>{w}</div>
            ))}
            {Array.from({ length: weekdayIndex(days[0]) }).map((_, i) => <div key={`pad-${i}`} />)}
            {days.map(date => {
              const neutral = isDayOff(date) && (heatmap[date] ?? 0) === 0
              return (
                <div
                  key={date}
                  title={`${date}: ${heatmap[date] ?? 0} entri`}
                  onClick={() => handleCellClick(date)}
                  style={{
                    width: 40, height: 40, borderRadius: 8, background: cellColor(date), cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 12, fontWeight: 600, color: neutral ? 'var(--color-text-muted)' : '#fff',
                    outline: selectedDate === date ? '2px solid var(--color-primary)' : 'none', outlineOffset: 1,
                  }}
                >{new Date(date).getDate()}</div>
              )
            })}
          </div>
          <div style={{ display: 'flex', gap: 14, marginTop: 12, fontSize: 11, color: 'var(--color-text-secondary)' }}>
            <Legend color="var(--color-success)" label="≥5 entri" />
            <Legend color="var(--color-warning)" label="1-4 entri" />
            <Legend color="var(--color-danger)" label="0 entri" />
            <Legend color="var(--color-surface-alt)" label="Minggu" />
          </div>
        </div>

        <div style={narrow
          ? { borderTop: '1px solid var(--color-border)', paddingTop: 16 }
          : { borderLeft: '1px solid var(--color-border)', paddingLeft: 24, minWidth: 140 }}>
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>Streak Aktif</div>
          <div style={{ fontSize: 40, fontWeight: 700, color: streak > 0 ? 'var(--color-success)' : 'var(--color-text-muted)', lineHeight: 1 }}>{streak}</div>
          <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>hari kerja berturut-turut ada entri tracker</div>
        </div>

        {selectedDate && (
          <div style={{ gridColumn: '1 / -1', marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--color-border)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', flex: 1 }}>Tracker {selectedDate}</div>
              <Select value={sourceFilter} onChange={v => setSourceFilter(v as TrackerSource | '')} style={{ width: 170 }}>
                <option value="">Semua Sumber</option>
                {SOURCE_ORDER.map(s => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}
              </Select>
              <Select value={channelFilter} onChange={setChannelFilter} style={{ width: 170 }}>
                <option value="">Semua Channel</option>
                {channelOptions.map(c => <option key={c} value={c}>{c}</option>)}
              </Select>
              <Select value={statusFilter} onChange={setStatusFilter} style={{ width: 170 }}>
                <option value="">Semua Status</option>
                {statusOptions.map(s => <option key={s} value={s}>{s}</option>)}
              </Select>
              <ExportXlsxButton onExport={handleExportTracker} disabled={dateEntries.length === 0} style={{}} />
            </div>
            {dateEntries.length === 0 ? (
              <div style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Tidak ada entri.</div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
              <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <th style={{ padding: '6px 10px', fontWeight: 600 }}>Customer</th>
                    <th style={{ padding: '6px 10px', fontWeight: 600 }}>Sumber</th>
                    {selectedCs === 'semua' && <th style={{ padding: '6px 10px', fontWeight: 600 }}>Nama CS</th>}
                    <th style={{ padding: '6px 10px', fontWeight: 600 }}>HP</th>
                    <th style={{ padding: '6px 10px', fontWeight: 600 }}>Channel</th>
                    <th style={{ padding: '6px 10px', fontWeight: 600 }}>Status</th>
                    <th style={{ padding: '6px 10px', fontWeight: 600 }}>Catatan</th>
                  </tr>
                </thead>
                <tbody>
                  {dateEntries.map(e => (
                    <tr key={e.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td style={{ padding: '8px 10px' }}>{e.customer_name}</td>
                      <td style={{ padding: '8px 10px' }}>
                        <span style={{
                          padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700,
                          background: e.source === 'manual' ? 'var(--color-surface-alt)' : 'var(--color-primary-subtle)',
                          color: e.source === 'manual' ? 'var(--color-text-secondary)' : 'var(--color-primary)',
                        }}>{SOURCE_LABEL[e.source]}</span>
                      </td>
                      {selectedCs === 'semua' && <td style={{ padding: '8px 10px', color: 'var(--color-text-secondary)' }}>{e.cs_name ?? '—'}</td>}
                      <td className="font-mono" style={{ padding: '8px 10px', color: 'var(--color-text-secondary)' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}><Phone size={11} />{e.customer_phone}</span>
                      </td>
                      <td style={{ padding: '8px 10px', color: 'var(--color-text-secondary)' }}>{e.channel ?? '—'}</td>
                      <td style={{ padding: '8px 10px' }}>{e.status}</td>
                      <td style={{ padding: '8px 10px', color: 'var(--color-text-secondary)' }}>{e.note ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table></CardTable>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Layar sempit: empat kolom jadi dua baris dua kolom. */}
      <div style={narrow
        ? { ...cardStyle, padding: 16, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 16 }
        : { ...cardStyle, padding: 18, display: 'flex' }}>
        <StatCol label="Total Customer" value={stats.totalCustomer} period="Sepanjang waktu" stacked={narrow} />
        <StatCol label="Onboarding Active" value={stats.onboardingActive} period="Saat ini" stacked={narrow} />
        <StatCol label="FU Pending" value={stats.fuPending} period="Saat ini" stacked={narrow} />
        <StatCol label="Closing Rate" value={`${stats.closingRate}%`} period="Bulan ini" last stacked={narrow} />
      </div>

      {/* Totals for the same "apa yang dikerjakan bulan ini" the calendar above shows per day,
          so the two read as one story instead of being separated by a KPI table. */}
      <CsActivityPanel brand={brand} csRetention={selectedCs === 'semua' ? null : selectedCs} />

      {/* "Apa yang sudah dan belum" for a period the Lead picks — the question CsActivityPanel
          (running month, completions only) and the all-time summary below both cannot answer.
          Sits between them so the three read in order: what was done, what is due, what is left. */}
      <FollowUpRecapPanel brand={brand} csRetention={selectedCs === 'semua' ? null : selectedCs} />

      <div style={{ ...cardStyle, padding: 16 }}>
        <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 12px' }}>Onboarding & Follow Up Summary</h2>
        <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
              <th style={{ padding: '6px 10px', fontWeight: 600 }}>Stage</th>
              <th style={{ padding: '6px 10px', fontWeight: 600 }}>Belum</th>
              <th style={{ padding: '6px 10px', fontWeight: 600 }}>Sudah</th>
              <th style={{ padding: '6px 10px', fontWeight: 600 }}>% Selesai</th>
            </tr>
          </thead>
          <tbody>
            {onboardingSummary.map(s => {
              const totalStage = s.belum + s.sudah
              const pct = totalStage > 0 ? Math.round((s.sudah / totalStage) * 100) : 0
              return (
                <tr key={s.stage} style={{ borderTop: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '8px 10px' }}>Day {s.stage}</td>
                  <td style={{ padding: '8px 10px', color: 'var(--color-warning)' }}>{s.belum}</td>
                  <td style={{ padding: '8px 10px', color: 'var(--color-success)' }}>{s.sudah}</td>
                  <td style={{ padding: '8px 10px', color: 'var(--color-text-secondary)' }}>{pct}%</td>
                </tr>
              )
            })}
          </tbody>
        </table></CardTable>
      </div>
      </>}

      {mode === 'retur' && <>
      {/* Both panels answer a return question and nothing else, which is the whole point of the
          split: "berapa yang ditangani dan bagaimana hasilnya", then "kenapa returnya". Reading
          them needs the return-handling numbers to be trustworthy — see importCsDb.ts step 4 for
          why a CS's "sudah dicoba kirim ulang" used never to reach this page at all. */}
      <ProblemEscalationPanel brand={brand} />

      <ReturHandlingPanel brand={brand} csRetention={selectedCs === 'semua' ? null : selectedCs} />

      <ReturnReasonPanel brand={brand} csRetention={selectedCs === 'semua' ? null : selectedCs} />
      </>}

      {mode === 'performa' && <>
      {/* Opens the Performa tab: period-over-period is the question this tab exists to answer,
          so it leads rather than sitting under a KPI table. The CS dropdown deliberately does not
          filter it — this section is the whole team's comparison, with its own per-CS table. */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div>
          <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 2px' }}>Perbandingan Periode</h2>
          <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: 0 }}>
            {selectedCs === 'semua'
              ? 'Seluruh tim, dengan rincian per CS.'
              : `Difokuskan ke ${selectedCs} — rincian per CS disembunyikan.`}
          </p>
        </div>
        <CsComparisonPanel brand={brand} csFilter={selectedCs === 'semua' ? null : selectedCs} />
      </div>


      <NewToRepeatPanel brand={brand} csRetention={selectedCs === 'semua' ? null : selectedCs} />

      <div style={{ ...cardStyle, padding: 4 }}>
        <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0, padding: '14px 18px 4px' }}>Omzet dan retur per CS, bulan ini</h2>
        <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '0 18px 10px' }}>
          {kpiBasis === 'finance' ? 'GMV Finance' : 'Omzet kotor'} dari tanggal 1 sampai hari ini, termasuk order yang diretur. Tiga kolom kanan menunjukkan berapa dari GMV itu yang paketnya bermasalah atau diretur.
        </p>
        {worstCs && (
          <div style={{ margin: '0 18px 10px', fontSize: 11, color: 'var(--color-danger)' }}>
            {worstCs} punya nilai paket sudah retur terbesar bulan ini. Perlu ditinjau.
          </div>
        )}
        {kpiRows.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Belum ada data bulan ini.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
          <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>CS</th>
                <SortableTh label="Closingan" sortKey="order_count" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="right" />
                <SortableTh label="GMV" sortKey="gmv" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="right" />
                <SortableTh label="Rata-rata order" sortKey="aov" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="right" />
                <SortableTh label="Paket bermasalah" sortKey="gmv_problem" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="right" title="Kurir melaporkan masalah, paket belum kembali. Masih bisa diselamatkan." />
                <SortableTh label="Sedang diretur" sortKey="gmv_at_risk" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="right" title="Ada permintaan retur, paket belum pasti kembali." />
                <SortableTh label="Sudah retur" sortKey="gmv_lost" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="right" title="Paket sudah dikonfirmasi kembali." />
              </tr>
            </thead>
            <tbody>
              {sortedKpiRows.map(r => (
                <tr key={r.cs} style={{
                  borderTop: '1px solid var(--color-border)',
                  background: r.cs === worstCs ? 'var(--color-danger-subtle)' : undefined,
                }}>
                  <td style={{ padding: '8px 10px', fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.cs}</td>
                  <td style={{ padding: '8px 10px', textAlign: 'right', color: 'var(--color-text-secondary)' }}>{r.order_count}</td>
                  <td style={{ padding: '8px 10px', textAlign: 'right', color: 'var(--color-text-primary)', fontWeight: 600 }}>{rupiah(r.gmv)}</td>
                  <td style={{ padding: '8px 10px', textAlign: 'right', color: 'var(--color-text-secondary)' }}>{rupiah(r.aov)}</td>
                  <td style={{ padding: '8px 10px', textAlign: 'right', color: r.gmv_problem > 0 ? 'var(--color-info)' : 'var(--color-text-secondary)' }}>{rupiah(r.gmv_problem)}</td>
                  <td style={{ padding: '8px 10px', textAlign: 'right', color: r.gmv_at_risk > 0 ? 'var(--color-warning)' : 'var(--color-text-secondary)' }}>{rupiah(r.gmv_at_risk)}</td>
                  <td style={{ padding: '8px 10px', textAlign: 'right', color: r.gmv_lost > 0 ? 'var(--color-danger)' : 'var(--color-text-secondary)', fontWeight: r.cs === worstCs ? 700 : 400 }}>{rupiah(r.gmv_lost)}</td>
                </tr>
              ))}
            </tbody>
          </table></CardTable>
          </div>
        )}
      </div>
      </>}
    </div>
  )
}

function StatCol({ label, value, period, last, stacked }: { label: string, value: number | string, period: string, last?: boolean, stacked?: boolean }) {
  return (
    <div style={stacked ? { minWidth: 0 } : { flex: 1, borderRight: last ? 'none' : '1px solid var(--color-border)', paddingRight: 16, marginRight: 16 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-primary)' }}>{value}</div>
      <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 2 }}>{period}</div>
    </div>
  )
}

function SortableTh({ label, sortKey, activeKey, dir, onSort, align, title }: {
  label: string, sortKey: SortKey, activeKey: SortKey, dir: 'asc' | 'desc', onSort: (k: SortKey) => void, align?: 'right' | 'left', title?: string,
}) {
  const active = sortKey === activeKey
  const Icon = active ? (dir === 'desc' ? ArrowDown : ArrowUp) : ArrowUpDown
  return (
    <th
      onClick={() => onSort(sortKey)}
      title={title}
      style={{
        padding: '8px 10px', fontWeight: 600, textAlign: align ?? 'left', cursor: 'pointer', userSelect: 'none',
        color: active ? 'var(--color-primary)' : 'var(--color-text-secondary)',
      }}
    >
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexDirection: align === 'right' ? 'row-reverse' : 'row' }}>
        {label}<Icon size={11} />
      </span>
    </th>
  )
}

function Legend({ color, label }: { color: string, label: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
      <span style={{ width: 10, height: 10, borderRadius: 2, background: color }} />
      {label}
    </div>
  )
}

