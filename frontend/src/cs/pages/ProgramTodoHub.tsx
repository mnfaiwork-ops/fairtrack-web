// khusus web: hub To Do CS (daftar program + ringkasan). Desain: Claude Design "To Do CS daftar program", revisi 9 Des.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useNarrow } from '../../lib/useNarrow'
import { getCurrentUser, subscribeCurrentUser } from '../../lib/db'
import {
  getCsHubInsights,
  listCsHistoryPrograms,
  listCsPrograms,
  readSavedPosition,
  type CsHistoryProgramItem,
  type CsHubInsights,
  type CsProgramSummary,
} from '../lib/programTodo'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
const MONTHS_LONG = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu']
const MAX_PROGRAM_ROWS = 5
const NEAR_DEADLINE_DAYS = 3

const C = {
  ink: '#0F172A', body: '#334155', muted: '#475569', faint: '#64748B',
  line: '#E2E8F0', lineStrong: '#CBD5E1', bg: '#FFFFFF', soft: '#F8FAFC',
  accent: '#4F46E5', accentSoft: '#EEF2FF', accentLine: '#C7D2FE', accentInk: '#3730A3',
  warnInk: '#B45309', waitBg: '#FEF3C7', waitInk: '#92400E', lateBg: '#FEE2E2', lateInk: '#991B1B',
}

function todayWib(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date())
}

function parseYmd(raw: string): Date {
  const [y, m, d] = raw.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function daysBetween(from: string, to: string): number {
  return Math.round((parseYmd(to).getTime() - parseYmd(from).getTime()) / 86400000)
}

function shortDate(raw?: string | null): string {
  if (!raw) return '-'
  const d = parseYmd(raw)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}

function rangeLabel(from: string, to: string): string {
  const a = parseYmd(from)
  const b = parseYmd(to)
  return a.getUTCDate() === b.getUTCDate() ? shortDate(to) : `${a.getUTCDate()}-${b.getUTCDate()} ${MONTHS[b.getUTCMonth()]}`
}

function rpShort(v: number): string {
  if (v >= 1_000_000) return `Rp${(v / 1_000_000).toFixed(1).replace('.', ',')} jt`
  if (v >= 1_000) return `Rp${Math.round(v / 1_000)} rb`
  return `Rp${Math.round(v)}`
}

function pct(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0
}

type DeadlineInfo = { text: string; tone: 'normal' | 'near' | 'late' | 'done' } | null

function deadlineInfo(deadline: string | null, today: string, p1Done = false): DeadlineInfo {
  if (!deadline) return null
  if (p1Done) return { text: 'Pesan 1 selesai', tone: 'done' }
  const left = daysBetween(today, deadline)
  if (left < 0) return { text: `Lewat ${-left} hari`, tone: 'late' }
  if (left === 0) return { text: 'Hari ini', tone: 'near' }
  return { text: `${left} hari lagi`, tone: left <= NEAR_DEADLINE_DAYS ? 'near' : 'normal' }
}

function breakdownText(p: CsProgramSummary): string {
  const parts: string[] = []
  if (p.needs_unsent > 0) parts.push(`${p.needs_unsent} baru`)
  if (p.needs_due > 0) parts.push(`${p.needs_due} Pesan 2`)
  if (p.needs_replied > 0) parts.push(`${p.needs_replied} balas`)
  return parts.join(' · ')
}

const linkBtn: React.CSSProperties = {
  border: 0, background: 'transparent', padding: 0, color: C.ink, fontWeight: 600, fontSize: 14,
  textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
}

export default function ProgramTodoHub() {
  const narrow = useNarrow()
  const currentUser = useSyncExternalStore(subscribeCurrentUser, getCurrentUser)
  const userId = currentUser?.id ?? 'anon'
  const [, setSearchParams] = useSearchParams()

  const [programs, setPrograms] = useState<CsProgramSummary[]>([])
  const [historyTotal, setHistoryTotal] = useState(0)
  const [insights, setInsights] = useState<CsHubInsights | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showAllPrograms, setShowAllPrograms] = useState(false)

  const [history, setHistory] = useState<CsHistoryProgramItem[]>([])
  const [historyMatched, setHistoryMatched] = useState(0)
  const [historyQuery, setHistoryQuery] = useState('')
  const [historyPage, setHistoryPage] = useState(1)
  const [historyLoading, setHistoryLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [list, ins] = await Promise.all([listCsPrograms(), getCsHubInsights()])
      setPrograms(list.programs)
      setHistoryTotal(list.history_total)
      setInsights(ins)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  // Riwayat: 5 terbaru, cari dengan jeda 250 ms, "Tampilkan lebih banyak" per 20.
  useEffect(() => {
    if (loading || historyTotal === 0) return
    const q = historyQuery.trim()
    const timer = setTimeout(async () => {
      setHistoryLoading(true)
      try {
        const res = await listCsHistoryPrograms({ page: 1, per_page: q ? 20 : 5, q: q || undefined })
        setHistory(res.programs)
        setHistoryMatched(res.total)
        setHistoryPage(1)
      } catch {
        // daftar riwayat lama tetap tampil kalau pencarian gagal
      } finally {
        setHistoryLoading(false)
      }
    }, q ? 250 : 0)
    return () => clearTimeout(timer)
  }, [historyQuery, loading, historyTotal])

  const loadMoreHistory = async () => {
    setHistoryLoading(true)
    try {
      const q = historyQuery.trim()
      // Halaman 1 per 20 menggantikan 5 baris awal, lalu halaman berikutnya ditambahkan.
      const nextPage = history.length <= 5 && !q ? 1 : historyPage + 1
      const res = await listCsHistoryPrograms({ page: nextPage, per_page: 20, q: q || undefined })
      setHistory(prev => {
        if (nextPage === 1) return res.programs
        const seen = new Set(prev.map(h => h.id))
        return [...prev, ...res.programs.filter(h => !seen.has(h.id))]
      })
      setHistoryMatched(res.total)
      setHistoryPage(nextPage)
    } finally {
      setHistoryLoading(false)
    }
  }

  const today = insights?.today ?? todayWib()
  const running = useMemo(() => programs.filter(p => !p.not_started), [programs])
  const upcoming = useMemo(() => programs.filter(p => p.not_started), [programs])

  // Program tanpa customer menunggu disembunyikan, kecuali Pesan 1 belum selesai dan deadline 3 hari lagi atau sudah lewat.
  const visibleRunning = useMemo(() => running.filter(p => {
    if (p.needs_today > 0) return true
    const p1Done = p.needs_unsent === 0 && p.progress.total > 0
    const d = deadlineInfo(p.deadline, today, p1Done)
    return d !== null && (d.tone === 'near' || d.tone === 'late')
  }), [running, today])
  const quietCount = running.length - visibleRunning.length
  const shownRunning = showAllPrograms ? running : visibleRunning.slice(0, MAX_PROGRAM_ROWS)
  const hiddenCount = running.length - shownRunning.length

  const totals = useMemo(() => running.reduce(
    (acc, p) => ({
      all: acc.all + p.needs_today,
      unsent: acc.unsent + p.needs_unsent,
      due: acc.due + p.needs_due,
      replied: acc.replied + p.needs_replied,
    }),
    { all: 0, unsent: 0, due: 0, replied: 0 },
  ), [running])

  const topBy = (key: 'needs_unsent' | 'needs_due' | 'needs_replied' | 'needs_today') =>
    running.reduce<CsProgramSummary | null>((best, p) => (p[key] > 0 && (!best || p[key] > best[key]) ? p : best), null)

  const openProgram = (id: number, tab?: string) => {
    setSearchParams(tab ? { program: String(id), tab } : { program: String(id) })
  }

  const resumeLabel = (p: CsProgramSummary): string => {
    const saved = readSavedPosition(userId, p.id)
    if (saved?.rowNo) return `Lanjut dari #${saved.rowNo}`
    return p.progress.contacted > 0 ? 'Lanjutkan' : 'Mulai'
  }

  const dateHeading = useMemo(() => {
    const d = parseYmd(today)
    return `Hari ini, ${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
  }, [today])

  if (loading) {
    return <div role="status" style={{ padding: 24, color: C.faint, fontSize: 14 }}>Memuat program To Do kamu...</div>
  }

  if (error) {
    return (
      <section role="alert" style={{ background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12, padding: 24, color: C.body }}>
        <h2 style={{ margin: '0 0 6px', fontSize: 17, color: C.ink }}>Daftar program gagal dimuat</h2>
        <p style={{ margin: '0 0 14px', fontSize: 13 }}>{error}. Cek koneksi, lalu coba lagi.</p>
        <button type="button" onClick={() => void load()} style={{ height: 44, padding: '0 16px', borderRadius: 8, border: 0, background: C.accent, color: '#FFFFFF', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}>
          Coba lagi
        </button>
      </section>
    )
  }

  if (programs.length === 0 && historyTotal === 0) {
    return (
      <section style={{ background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12, padding: 28, color: C.muted }}>
        <h2 style={{ margin: '0 0 6px', fontSize: 17, color: C.ink }}>Belum ada program To Do</h2>
        <p style={{ margin: 0, fontSize: 13 }}>Program yang dibuat Lead untuk kamu akan muncul di sini.</p>
      </section>
    )
  }

  const top = topBy('needs_today')
  const picks: { label: string; value: number; program: CsProgramSummary | null; tab: string }[] = [
    { label: 'Belum dichat', value: totals.unsent, program: topBy('needs_unsent'), tab: 'belum' },
    { label: 'Pesan 2 jatuh tempo', value: totals.due, program: topBy('needs_due'), tab: 'due' },
    { label: 'Sudah balas, belum kamu jawab', value: totals.replied, program: topBy('needs_replied'), tab: 'replied' },
  ]

  const deadlineCell = (p: CsProgramSummary) => {
    const p1Done = p.needs_unsent === 0 && p.progress.total > 0
    const d = deadlineInfo(p.deadline, today, p1Done)
    if (!p.deadline) return <span style={{ color: C.faint }}>-</span>
    return (
      <>
        {shortDate(p.deadline)}
        {d && d.tone === 'done' ? (
          <div style={{ fontSize: 12, color: '#047857', fontWeight: 600 }}>{d.text}</div>
        ) : d && d.tone === 'late' ? (
          <div><span style={{ display: 'inline-block', marginTop: 4, padding: '2px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600, background: C.lateBg, color: C.lateInk }}>{d.text}</span></div>
        ) : d ? (
          <div style={{ fontSize: 12, color: d.tone === 'near' ? C.warnInk : C.faint, fontWeight: d.tone === 'near' ? 600 : 400 }}>{d.text}</div>
        ) : null}
      </>
    )
  }

  const waitingChip = (p: CsProgramSummary) => (
    p.needs_today > 0 ? (
      <span style={{ padding: '3px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600, background: C.waitBg, color: C.waitInk, whiteSpace: 'nowrap' }}>{p.needs_today} menunggu</span>
    ) : (
      <span style={{ fontSize: 12, color: C.faint }}>Tidak ada yang menunggu</span>
    )
  )

  const progressBar = (value: number, height = 6) => (
    <div style={{ height, borderRadius: height / 2, background: '#F1F5F9', overflow: 'hidden' }}>
      <div style={{ width: `${Math.min(100, value)}%`, height, background: C.accent }} />
    </div>
  )

  // ---------------------------------------------------------------- Hari ini
  const todayBlock = (
    <section aria-labelledby="hub-today" style={{ background: C.accentSoft, border: `1px solid ${C.accentLine}`, borderRadius: 12, padding: narrow ? '16px' : '22px 24px', display: 'flex', flexDirection: 'column', gap: narrow ? 14 : 18 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 32px', alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ color: C.accentInk, fontWeight: 600, fontSize: narrow ? 13 : 14 }}>{dateHeading}</div>
          {running.length === 0 ? (
            <>
              <h1 id="hub-today" style={{ margin: '6px 0 0', fontSize: narrow ? 22 : 28, lineHeight: 1.2 }}>Belum ada program yang jalan</h1>
              <p style={{ margin: '6px 0 0', color: C.body }}>
                {upcoming.length > 0 ? `${upcoming.length} program akan mulai, lihat di bawah.` : 'Program baru dari Lead akan muncul di sini.'}
              </p>
            </>
          ) : totals.all === 0 ? (
            <>
              <h1 id="hub-today" style={{ margin: '6px 0 0', fontSize: narrow ? 22 : 28, lineHeight: 1.2 }}>Semua beres untuk hari ini</h1>
              <p style={{ margin: '6px 0 0', color: C.body }}>
                Tidak ada customer yang menunggu · sudah kamu chat hari ini: <strong>{insights?.chatted_today ?? 0}</strong>
              </p>
            </>
          ) : (
            <>
              <h1 id="hub-today" style={{ margin: '6px 0 0', fontSize: narrow ? 24 : 30, lineHeight: 1.2 }}>{totals.all} customer menunggu kamu</h1>
              <p style={{ margin: '6px 0 0', color: C.body }}>
                dari {running.length} program yang sedang jalan · sudah kamu chat hari ini: <strong>{insights?.chatted_today ?? 0}</strong>
              </p>
            </>
          )}
        </div>
        {top && (
          <button
            type="button"
            onClick={() => openProgram(top.id)}
            style={{ height: 44, padding: '0 18px', borderRadius: 8, border: 0, background: C.accent, color: '#FFFFFF', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit', width: narrow ? '100%' : undefined, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            Kerjakan {top.name} ({top.needs_today})
          </button>
        )}
      </div>
      {totals.all > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr' : 'repeat(3, minmax(0, 1fr))', gap: narrow ? 8 : 10 }}>
          {picks.map(pk => {
            const inner = (
              <>
                <span style={{ fontSize: 12, color: C.muted }}>{pk.label}</span>
                <span style={{ fontWeight: 700, fontSize: 20 }}>{pk.value}</span>
              </>
            )
            const boxStyle: React.CSSProperties = {
              display: 'flex', flexDirection: narrow ? 'row' : 'column', justifyContent: narrow ? 'space-between' : 'center',
              alignItems: narrow ? 'center' : 'flex-start', minHeight: narrow ? 48 : 56, padding: '6px 14px',
              border: `1px solid ${C.accentLine}`, borderRadius: 8, background: C.bg, color: C.ink,
              fontFamily: 'inherit', textAlign: 'left',
            }
            return pk.program ? (
              <button key={pk.tab} type="button" onClick={() => openProgram(pk.program!.id, pk.tab)} style={{ ...boxStyle, cursor: 'pointer' }} title={`Buka ${pk.program.name}`}>
                {inner}
              </button>
            ) : (
              <div key={pk.tab} style={{ ...boxStyle, opacity: 0.7 }}>{inner}</div>
            )
          })}
        </div>
      )}
    </section>
  )

  // ---------------------------------------------------------------- Program jalan
  const moreToggle = (hiddenCount > 0 || showAllPrograms) && running.length > 0 && (
    <button type="button" onClick={() => setShowAllPrograms(v => !v)} style={{ ...linkBtn, fontSize: 13, minHeight: 44 }}>
      {showAllPrograms
        ? 'Tampilkan yang perlu dikerjakan saja'
        : `Tampilkan ${hiddenCount} program lain${quietCount > 0 ? ` (${quietCount} tanpa customer menunggu)` : ''}`}
    </button>
  )

  const programTable = (
    <div style={{ background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12, overflow: 'hidden' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr style={{ background: C.soft }}>
            {['Program', 'Sudah dichat', 'Dibalas', 'Order lagi', 'Deadline Pesan 1', 'Hari ini'].map((h, i) => (
              <th key={h} scope="col" style={{ textAlign: i >= 2 && i <= 3 ? 'right' : i === 5 ? 'right' : 'left', padding: '10px 14px', color: C.muted, fontWeight: 600, borderBottom: `1px solid ${C.line}`, width: i === 0 ? '28%' : i === 5 ? '27%' : undefined }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shownRunning.map(p => {
            const contactedPct = pct(p.progress.contacted, p.progress.total)
            const breakdown = breakdownText(p)
            return (
              <tr key={p.id} style={{ borderBottom: `1px solid ${C.line}` }}>
                <th scope="row" style={{ textAlign: 'left', padding: '12px 14px', fontWeight: 400, verticalAlign: 'middle' }}>
                  <button type="button" onClick={() => openProgram(p.id)} style={{ ...linkBtn, textDecoration: 'none' }}>{p.name}</button>
                  <div style={{ fontSize: 12, color: C.faint, marginTop: 2 }}>Mulai {shortDate(p.starts_on)} · {p.progress.total} customer</div>
                </th>
                <td style={{ padding: '12px 14px', minWidth: 120 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <span>{p.progress.contacted} / {p.progress.total}</span>
                    <span style={{ color: C.faint }}>{contactedPct}%</span>
                  </div>
                  {progressBar(contactedPct)}
                </td>
                <td style={{ padding: '12px 14px', textAlign: 'right' }}>
                  <strong>{p.progress.replied_any}</strong> <span style={{ color: C.faint }}>{pct(p.progress.replied_any, p.progress.contacted)}%</span>
                </td>
                <td style={{ padding: '12px 14px', textAlign: 'right' }}><strong>{p.progress.reordered}</strong></td>
                <td style={{ padding: '12px 14px' }}>{deadlineCell(p)}</td>
                <td style={{ padding: '12px 14px', textAlign: 'right' }}>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'flex-end' }}>
                    <div>
                      {waitingChip(p)}
                      {breakdown && <div style={{ fontSize: 12, color: C.muted, marginTop: 4 }}>{breakdown}</div>}
                    </div>
                    <button type="button" onClick={() => openProgram(p.id)} style={{ height: 40, padding: '0 14px', border: `1px solid ${C.lineStrong}`, borderRadius: 8, background: C.bg, color: C.ink, fontWeight: 600, fontSize: 13, whiteSpace: 'nowrap', cursor: 'pointer', fontFamily: 'inherit' }}>
                      {resumeLabel(p)}
                    </button>
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )

  const programCards = (
    <div style={{ display: 'flex', flexDirection: 'column', background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12 }}>
      {shownRunning.map((p, i) => {
        const p1Done = p.needs_unsent === 0 && p.progress.total > 0
        const d = deadlineInfo(p.deadline, today, p1Done)
        const breakdown = breakdownText(p)
        return (
          <div key={p.id} style={{ padding: '12px 14px', borderTop: i === 0 ? 0 : `1px solid ${C.line}`, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}>
              <button type="button" onClick={() => openProgram(p.id)} style={{ ...linkBtn, textDecoration: 'none', minHeight: 24 }}>{p.name}</button>
              {waitingChip(p)}
            </div>
            <div style={{ fontSize: 12, color: C.muted, display: 'flex', flexWrap: 'wrap', gap: '2px 10px' }}>
              <span>Dichat {p.progress.contacted}/{p.progress.total}</span>
              <span>Dibalas {p.progress.replied_any}</span>
              {p.deadline && (
                d?.tone === 'done'
                  ? <span style={{ color: '#047857', fontWeight: 600 }}>Deadline P1 {shortDate(p.deadline)} · {d.text}</span>
                  : d?.tone === 'late'
                    ? <span style={{ padding: '0 6px', borderRadius: 4, background: C.lateBg, color: C.lateInk, fontWeight: 600 }}>Deadline P1 {shortDate(p.deadline)} · {d.text}</span>
                    : <span style={{ color: d?.tone === 'near' ? C.warnInk : C.muted, fontWeight: d?.tone === 'near' ? 600 : 400 }}>Deadline P1 {shortDate(p.deadline)}{d?.tone === 'near' ? ` · ${d.text}` : ''}</span>
              )}
            </div>
            {progressBar(pct(p.progress.contacted, p.progress.total), 4)}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 12, color: C.muted }}>{breakdown}</span>
              <button type="button" onClick={() => openProgram(p.id)} style={{ height: 44, padding: '0 14px', border: `1px solid ${C.lineStrong}`, borderRadius: 8, background: C.bg, color: C.ink, fontWeight: 600, fontSize: 14, whiteSpace: 'nowrap', cursor: 'pointer', fontFamily: 'inherit' }}>
                {resumeLabel(p)}
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )

  const upcomingBlock = upcoming.length > 0 && (
    <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
      {upcoming.map(p => (
        <div key={p.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 16px', padding: '10px 14px', border: `1px dashed ${C.lineStrong}`, borderRadius: 12, fontSize: 13 }}>
          <strong>Akan mulai</strong>
          <span>{p.name}</span>
          <span style={{ color: C.faint }}>
            {p.progress.total} customer · mulai {shortDate(p.starts_on)}{p.deadline ? ` · deadline P1 ${shortDate(p.deadline)}` : ''}
          </span>
          <button type="button" onClick={() => openProgram(p.id)} style={{ ...linkBtn, fontSize: 13, marginLeft: narrow ? 0 : 'auto', minHeight: 44 }}>Lihat daftar</button>
        </div>
      ))}
    </div>
  )

  const runningSection = (running.length > 0 || upcoming.length > 0) && (
    <section aria-labelledby="hub-running">
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
        <h2 id="hub-running" style={{ margin: 0, fontSize: 16 }}>Program jalan</h2>
        <span style={{ color: C.faint, fontSize: 13 }}>
          {running.length}{running.length > 1 ? ' · urut dari yang paling banyak menunggu' : ''}
        </span>
      </div>
      {shownRunning.length > 0 ? (narrow ? programCards : programTable) : running.length > 0 && (
        <p style={{ margin: 0, fontSize: 13, color: C.muted }}>Tidak ada program yang menunggu atau dekat deadline.</p>
      )}
      {moreToggle}
      {upcomingBlock}
    </section>
  )

  // ---------------------------------------------------------------- Hasil kamu
  const ro = insights?.reorder
  const bench = insights?.reply_benchmark ?? null
  const runningWithChats = running.filter(p => p.progress.contacted > 0)
  const prevMonthName = ro ? MONTHS_LONG[parseYmd(ro.previous_full.from).getUTCMonth()] : ''

  const resultsSection = ro && (
    <section aria-labelledby="hub-results" style={{ background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12, padding: narrow ? 16 : '18px 20px' }}>
      <h2 id="hub-results" style={{ margin: '0 0 14px', fontSize: 16 }}>Hasil kamu</h2>
      <div style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr' : 'minmax(0, 1fr) minmax(0, 1fr)', gap: narrow ? 18 : 28 }}>
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <div>
              <div style={{ fontSize: 12, color: C.muted }}>Order lagi {rangeLabel(ro.current.from, ro.current.to)}</div>
              <div style={{ fontSize: narrow ? 20 : 24, fontWeight: 700, marginTop: 2 }}>{ro.current.customers} customer</div>
              <div style={{ fontSize: 13, color: C.body }}>{rpShort(ro.current.gmv)} omzet</div>
            </div>
            <div>
              <div style={{ fontSize: 12, color: C.muted }}>Periode sama bulan lalu ({rangeLabel(ro.previous.from, ro.previous.to)})</div>
              <div style={{ fontSize: narrow ? 20 : 24, fontWeight: 700, marginTop: 2, color: C.body }}>{ro.previous.customers} customer</div>
              <div style={{ fontSize: 13, color: C.muted }}>{rpShort(ro.previous.gmv)} omzet</div>
            </div>
          </div>
          <p style={{ margin: '12px 0 0', fontSize: 12, color: C.faint, lineHeight: 1.5 }}>
            Sebulan penuh {prevMonthName}: {ro.previous_full.customers} customer, {rpShort(ro.previous_full.gmv)}. Dihitung dari customer program kamu yang order dalam masa atribusi program.
          </p>
        </div>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600 }}>Persen balasan, program yang masih jalan</div>
          <div style={{ fontSize: 12, color: C.faint, marginTop: 2 }}>Dibalas dibagi sudah dichat. Angka masih bisa naik sampai program ditutup.</div>
          {runningWithChats.length === 0 ? (
            <p style={{ margin: '10px 0 0', fontSize: 13, color: C.muted }}>Belum ada customer yang kamu chat di program yang jalan.</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
              {runningWithChats.map(p => {
                const v = pct(p.progress.replied_any, p.progress.contacted)
                return (
                  <div key={p.id} style={{ display: 'grid', gridTemplateColumns: narrow ? 'minmax(0, 1fr) 72px 36px' : 'minmax(0, 1fr) 120px 40px', gap: 10, alignItems: 'center', fontSize: 13 }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                    {progressBar(v, 8)}
                    <span style={{ textAlign: 'right', fontWeight: 600 }}>{v}%</span>
                  </div>
                )
              })}
            </div>
          )}
          {bench && (
            <div style={{ marginTop: 12, fontSize: 13, color: C.body }}>
              Patokan dari {bench.programs} program kamu yang sudah selesai: rata-rata <strong>{bench.avg_pct}%</strong> membalas
              {bench.programs > 1 ? ` (terendah ${bench.min_pct}%, tertinggi ${bench.max_pct}%)` : ''}.
            </div>
          )}
        </div>
      </div>
    </section>
  )

  // ---------------------------------------------------------------- Riwayat
  const historyRows = history
  const historyHasMore = historyRows.length < historyMatched
  const historySection = historyTotal > 0 && (
    <section aria-labelledby="hub-history">
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 10 }}>
        <h2 id="hub-history" style={{ margin: 0, fontSize: 16 }}>Riwayat, sudah ditutup Lead</h2>
        <span style={{ color: C.faint, fontSize: 13 }}>{historyTotal}</span>
      </div>
      <div style={{ background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12, overflow: 'hidden' }}>
        <div style={{ padding: 12, borderBottom: `1px solid ${C.line}` }}>
          <label style={{ display: 'block' }}>
            <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Cari program selesai</span>
            <input
              value={historyQuery}
              onChange={e => setHistoryQuery(e.target.value)}
              placeholder="Cari nama program..."
              style={{ width: '100%', maxWidth: narrow ? undefined : 320, height: narrow ? 44 : 40, padding: '0 12px', border: `1px solid ${C.lineStrong}`, borderRadius: 8, fontSize: 14, fontFamily: 'inherit', boxSizing: 'border-box' }}
            />
          </label>
        </div>
        {historyRows.length === 0 ? (
          <p style={{ margin: 0, padding: 14, fontSize: 13, color: C.muted }}>
            {historyLoading ? 'Memuat riwayat...' : historyQuery.trim() ? `Tidak ada program selesai dengan nama "${historyQuery.trim()}".` : 'Belum ada riwayat.'}
          </p>
        ) : narrow ? (
          historyRows.map((h, i) => (
            <button key={h.id} type="button" onClick={() => openProgram(h.id)} style={{ display: 'block', width: '100%', textAlign: 'left', padding: '12px 14px', minHeight: 56, border: 0, borderTop: i === 0 ? 0 : `1px solid ${C.line}`, background: C.bg, cursor: 'pointer', fontFamily: 'inherit', color: C.ink }}>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{h.name}</div>
              <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>
                Ditutup {shortDate(h.closed_at)} · dibalas {pct(h.replied, h.contacted)}% · order lagi {h.reorder_customers} · {rpShort(h.reorder_gmv)}
              </div>
            </button>
          ))
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: C.soft }}>
                {['Program', 'Ditutup', 'Dibalas', 'Order lagi', 'Omzet'].map((t, i) => (
                  <th key={t} scope="col" style={{ textAlign: i >= 2 ? 'right' : 'left', padding: '10px 14px', color: C.muted, fontWeight: 600, borderBottom: `1px solid ${C.line}` }}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {historyRows.map(h => (
                <tr key={h.id} style={{ borderBottom: `1px solid ${C.line}` }}>
                  <th scope="row" style={{ textAlign: 'left', padding: '12px 14px', fontWeight: 400 }}>
                    <button type="button" onClick={() => openProgram(h.id)} style={{ ...linkBtn, fontSize: 13, textDecoration: 'none' }}>{h.name}</button>
                    <div style={{ fontSize: 12, color: C.faint }}>dichat {h.contacted}/{h.total}</div>
                  </th>
                  <td style={{ padding: '12px 14px' }}>{shortDate(h.closed_at)}</td>
                  <td style={{ padding: '12px 14px', textAlign: 'right' }}>{h.replied} <span style={{ color: C.faint }}>{pct(h.replied, h.contacted)}%</span></td>
                  <td style={{ padding: '12px 14px', textAlign: 'right' }}>{h.reorder_customers}</td>
                  <td style={{ padding: '12px 14px', textAlign: 'right' }}>{rpShort(h.reorder_gmv)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {historyRows.length > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '4px 14px', borderTop: `1px solid ${C.line}`, fontSize: 13, color: C.faint, minHeight: 44 }}>
            <span>{historyRows.length} dari {historyMatched}</span>
            {historyHasMore && (
              <button type="button" disabled={historyLoading} onClick={() => void loadMoreHistory()} style={{ ...linkBtn, fontSize: 13, minHeight: 44 }}>
                {historyLoading ? 'Memuat...' : 'Tampilkan lebih banyak'}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: narrow ? 20 : 28, color: C.ink, fontSize: 14, maxWidth: '100%', overflowX: 'hidden' }}>
      {todayBlock}
      {runningSection}
      {resultsSection}
      {historySection}
    </div>
  )
}
