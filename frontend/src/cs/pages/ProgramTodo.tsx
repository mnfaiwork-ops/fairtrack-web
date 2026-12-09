import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNarrow } from '../../lib/useNarrow'
import {
  buildWaLink,
  escalateCustomer,
  getProgramCustomerDetail,
  getProgramQueue,
  listCsPrograms,
  markStepSent,
  saveCustomerOutcome,
  type CsProgramSummary,
  type CustomerDetailResponse,
  type QueueCounts,
  type QueueRow,
  type QueueTab,
} from '../lib/programTodo'

const TAB_DEFS: { key: QueueTab; label: string; shortLabel: string }[] = [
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

function statusChipMeta(row: QueueRow): { label: string; next: string; bg: string; fg: string } {
  if (row.is_due) {
    return {
      label: row.is_overdue ? 'Pesan 2 terlambat' : 'Pesan 2 jatuh tempo',
      next: row.is_overdue ? 'Kirim Pesan 2 (lewat H+3)' : 'Kirim Pesan 2 hari ini',
      bg: '#FFFBEB',
      fg: '#B45309',
    }
  }
  switch (row.flow_status) {
    case 'belum':
      return { label: 'Belum dichat', next: 'Kirim Pesan 1', bg: '#EEF2FF', fg: '#4338CA' }
    case 'p1_sent':
      return {
        label: 'Pesan 1 terkirim',
        next: row.next_due_on ? `Pesan 2 pada ${row.next_due_on}` : 'Menunggu balasan',
        bg: '#F1F5F9',
        fg: '#475569',
      }
    case 'replied':
      return { label: 'Dibalas - konsultasi', next: 'Lanjut konsultasi', bg: '#ECFDF5', fg: '#047857' }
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

export default function ProgramTodo() {
  const narrow = useNarrow()
  const [programs, setPrograms] = useState<CsProgramSummary[]>([])
  const [programId, setProgramId] = useState<number | null>(null)
  const [loadingPrograms, setLoadingPrograms] = useState(true)
  const [showSop, setShowSop] = useState(false)

  const [tab, setTab] = useState<QueueTab>('hari')
  const [page, setPage] = useState(1)
  const [rows, setRows] = useState<QueueRow[]>([])
  const [total, setTotal] = useState(0)
  const [lastPage, setLastPage] = useState(1)
  const [counts, setCounts] = useState<QueueCounts>({
    hari: 0, belum: 0, due: 0, replied: 0, waiting: 0, done: 0, total: 0, contacted: 0, reordered: 0,
  })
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
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const activeProgram = useMemo(
    () => programs.find(p => p.id === programId) ?? null,
    [programs, programId],
  )

  const loadPrograms = useCallback(async () => {
    setLoadingPrograms(true)
    try {
      const res = await listCsPrograms()
      setPrograms(res.programs)
      setProgramId(prev => {
        if (prev && res.programs.some(p => p.id === prev)) return prev
        return res.programs[0]?.id ?? null
      })
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setLoadingPrograms(false)
    }
  }, [])

  useEffect(() => {
    void loadPrograms()
  }, [loadPrograms])

  const loadQueue = useCallback(async (pid: number, qTab: QueueTab, qPage: number, preferredSelectId?: number | null) => {
    setLoadingQueue(true)
    try {
      const res = await getProgramQueue(pid, { tab: qTab, page: qPage, per_page: 50 })
      // Jika halaman sekarang kosong karena baris terakhir pindah tab, mundur 1 halaman tanpa lompat ke halaman 1.
      if (res.rows.length === 0 && qPage > 1 && res.total > 0) {
        const targetPage = Math.min(qPage - 1, res.last_page)
        setPage(targetPage)
        const retry = await getProgramQueue(pid, { tab: qTab, page: targetPage, per_page: 50 })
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
  }, [])

  useEffect(() => {
    if (!programId) return
    void loadQueue(programId, tab, page)
  }, [programId, tab, page, loadQueue])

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

  function handleTabChange(nextTab: QueueTab) {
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

  async function handleMarkSent(stepNo: number) {
    if (!programId || !selectedId) return
    setBusyAction(true)
    setFeedback(null)
    try {
      await markStepSent(programId, selectedId, stepNo)
      setFeedback({ kind: 'ok', text: `Pesan ${stepNo} ditandai terkirim.` })
      await loadQueue(programId, tab, page, selectedId)
      await loadDetail(programId, selectedId)
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusyAction(false)
    }
  }

  async function handleSaveOutcome() {
    if (!programId || !selectedId) return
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
    if (!programId || !selectedId) return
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

  const sopLines = useMemo(() => {
    if (!activeProgram?.sop) return []
    return activeProgram.sop.split('\n').map(s => s.trim()).filter(Boolean)
  }, [activeProgram])

  const selectedIndex = rows.findIndex(r => r.id === selectedId)
  const nextRow = selectedIndex >= 0 ? rows[selectedIndex + 1] : null
  const rangeStart = total === 0 ? 0 : (page - 1) * 50 + 1
  const rangeEnd = Math.min(page * 50, total)
  const progressPct = counts.total > 0 ? Math.min(100, Math.round((counts.contacted / counts.total) * 100)) : 0

  if (loadingPrograms) {
    return <div style={{ padding: 24, color: '#64748B', fontSize: 14 }}>Memuat program To Do...</div>
  }

  if (!activeProgram) {
    return (
      <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: 28, textAlign: 'center', color: '#475569' }}>
        <h2 style={{ margin: '0 0 6px', fontSize: 17, color: '#0F172A' }}>Belum ada Program To Do aktif</h2>
        <p style={{ margin: 0, fontSize: 13 }}>Program yang dibuat Lead untuk akun Anda akan muncul di sini.</p>
      </section>
    )
  }

  // =========================================================================
  // TAMPILAN HP (< 768 px) — mengikuti MobileCS.dc.html
  // =========================================================================
  if (narrow) {
    const activeCustomer = detail?.customer ?? rows[0] ?? null
    const step1 = detail?.steps.find(s => s.step_no === 1) ?? null
    const step2 = detail?.steps.find(s => s.step_no === 2) ?? null
    const showStep2Primary = Boolean(activeCustomer && (activeCustomer.is_due || (step1?.sent_at && !step2?.sent_at && activeCustomer.flow_status === 'p1_sent')))
    const primaryStep = showStep2Primary && step2 ? step2 : step1
    const chip = activeCustomer ? statusChipMeta(activeCustomer) : null
    const remainingRows = rows.filter(r => r.id !== selectedId)

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, color: '#0F172A', fontSize: 14, maxWidth: '100%', overflowX: 'hidden' }}>
        {programs.length > 1 && (
          <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
            {programs.map(p => (
              <button
                key={p.id}
                type="button"
                onClick={() => { setProgramId(p.id); setPage(1) }}
                style={{
                  flexShrink: 0, height: 34, padding: '0 12px', borderRadius: 8, fontSize: 12, fontWeight: 600,
                  border: p.id === programId ? '1px solid #4F46E5' : '1px solid #CBD5E1',
                  background: p.id === programId ? '#EEF2FF' : '#FFFFFF',
                  color: p.id === programId ? '#4338CA' : '#475569', fontFamily: 'inherit',
                }}
              >
                {p.name}
              </button>
            ))}
          </div>
        )}

        <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: '14px 16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: '#475569' }}>Program To Do</span>
            <button
              type="button"
              onClick={() => setShowSop(s => !s)}
              style={{ border: 0, background: 'transparent', color: '#4F46E5', fontWeight: 600, fontSize: 12, padding: 0, fontFamily: 'inherit' }}
            >
              {showSop ? 'Tutup SOP' : 'Cara kerja'}
            </button>
          </div>
          <h2 style={{ margin: '4px 0 8px', fontSize: 17, lineHeight: 1.25 }}>{activeProgram.name}</h2>
          <div style={{ height: 6, borderRadius: 3, background: '#F1F5F9', overflow: 'hidden' }}>
            <div style={{ width: `${progressPct}%`, height: 6, borderRadius: 3, background: '#4F46E5' }} />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', marginTop: 6, fontSize: 12, color: '#475569' }}>
            <span>{counts.contacted} / {counts.total} dichat</span>
            <span>{counts.replied} dibalas</span>
            <span>{counts.due} Pesan 2 hari ini</span>
          </div>
          {showSop && sopLines.length > 0 && (
            <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: '#334155', lineHeight: 1.45 }}>
              {sopLines.map((line, i) => <div key={i}>{line}</div>)}
            </div>
          )}
        </section>

        <div role="tablist" style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
          {TAB_DEFS.map(t => {
            const on = tab === t.key
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => handleTabChange(t.key)}
                style={{
                  flexShrink: 0, height: 36, padding: '0 12px', border: 0, borderRadius: 8,
                  background: on ? '#EEF2FF' : '#FFFFFF',
                  color: on ? '#4338CA' : '#475569',
                  fontWeight: 600, fontSize: 13, fontFamily: 'inherit',
                }}
              >
                {t.shortLabel} {counts[t.key]}
              </button>
            )
          })}
        </div>

        {feedback && (
          <div style={{
            padding: '10px 12px', borderRadius: 8, fontSize: 13,
            background: feedback.kind === 'ok' ? '#ECFDF5' : '#FEF2F2',
            color: feedback.kind === 'ok' ? '#047857' : '#991B1B',
            border: `1px solid ${feedback.kind === 'ok' ? '#A7F3D0' : '#FECACA'}`,
          }}>
            {feedback.text}
          </div>
        )}

        {loadingQueue ? (
          <div style={{ padding: 24, textAlign: 'center', color: '#64748B' }}>Memuat antrian...</div>
        ) : !activeCustomer ? (
          <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: 24, textAlign: 'center', color: '#475569', fontSize: 13 }}>
            Tidak ada customer di tab ini.
          </div>
        ) : (
          <>
            <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, color: '#64748B', fontWeight: 600 }}>
                    #{activeCustomer.sort_order ?? '-'} · {shortCity(activeCustomer.context.kota)}
                  </div>
                  <h3 style={{ margin: '2px 0 0', fontSize: 17, wordBreak: 'break-word' }}>{activeCustomer.customer_name || '-'}</h3>
                  {activeCustomer.context.flag && (
                    <span style={{ display: 'inline-block', marginTop: 4, padding: '2px 7px', borderRadius: 5, background: '#FFFBEB', color: '#B45309', border: '1px solid #FDE68A', fontSize: 11, fontWeight: 600 }}>
                      {activeCustomer.context.flag}
                    </span>
                  )}
                </div>
                {chip && (
                  <span style={{ padding: '3px 8px', borderRadius: 6, background: chip.bg, color: chip.fg, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', flexShrink: 0 }}>
                    {chip.label}
                  </span>
                )}
              </div>

              <div style={{ fontSize: 12, color: '#475569', lineHeight: 1.5 }}>
                Order {activeCustomer.context.tgl_order || '-'}
                {activeCustomer.context.hari_sejak_order !== undefined ? ` · ${activeCustomer.context.hari_sejak_order} hari lalu` : ''}
                {' · '}{formatRp(activeCustomer.context.nilai_order)}
                {activeCustomer.context.produk && (
                  <div style={{ marginTop: 2 }}>{activeCustomer.context.produk}</div>
                )}
              </div>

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
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                    <button
                      type="button"
                      onClick={() => handleCopy(primaryStep.step_no, primaryStep.body)}
                      style={{ height: 44, border: 0, borderRadius: 8, background: '#4F46E5', color: '#FFFFFF', fontWeight: 600, fontSize: 14, fontFamily: 'inherit' }}
                    >
                      {copiedStep === primaryStep.step_no ? 'Tersalin' : `Salin ${primaryStep.label}`}
                    </button>
                    <a
                      href={buildWaLink(activeCustomer.customer_phone, primaryStep.body)}
                      target="_blank"
                      rel="noreferrer"
                      style={{
                        height: 44, border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#0F172A',
                        fontWeight: 600, fontSize: 14, textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}
                    >
                      Buka WA
                    </a>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => handleMarkSent(primaryStep.step_no)}
                    style={{
                      height: 44, border: '1px solid #4F46E5', borderRadius: 8, background: '#EEF2FF', color: '#4338CA',
                      fontWeight: 600, fontSize: 14, fontFamily: 'inherit',
                    }}
                  >
                    {primaryStep.sent_at ? `Terkirim (${primaryStep.sent_at})` : `Tandai ${primaryStep.label} terkirim`}
                  </button>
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
            </section>

            {remainingRows.length > 0 && (
              <>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#475569' }}>Berikutnya</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {remainingRows.slice(0, 10).map(r => {
                    const m = statusChipMeta(r)
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setSelectedId(r.id)}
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
                        <span style={{ fontSize: 12, color: m.fg, fontWeight: 600, whiteSpace: 'nowrap' }}>{m.next}</span>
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
      </div>
    )
  }

  // =========================================================================
  // TAMPILAN DESKTOP — mengikuti Main.dc.html
  // =========================================================================
  const detailCustomer = detail?.customer ?? null
  const step1 = detail?.steps.find(s => s.step_no === 1) ?? null
  const step2 = detail?.steps.find(s => s.step_no === 2) ?? null
  const detailChip = detailCustomer ? statusChipMeta(detailCustomer) : null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, color: '#0F172A', fontSize: 14 }}>
      {programs.length > 1 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: '#475569' }}>Program aktif</span>
          {programs.map(p => (
            <button
              key={p.id}
              type="button"
              onClick={() => { setProgramId(p.id); setPage(1) }}
              style={{
                padding: '8px 12px', borderRadius: 8, fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer',
                border: p.id === programId ? '1px solid #0F172A' : '1px solid #CBD5E1',
                background: p.id === programId ? '#0F172A' : '#FFFFFF',
                color: p.id === programId ? '#FFFFFF' : '#0F172A',
              }}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}

      <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: '20px 24px', display: 'flex', flexWrap: 'wrap', gap: '20px 40px', alignItems: 'flex-end' }}>
        <div style={{ flex: '1 1 420px', minWidth: 0 }}>
          <div style={{ fontSize: 12, color: '#64748B', fontWeight: 600 }}>
            Program · mulai {activeProgram.starts_on}
          </div>
          <h2 style={{ margin: '6px 0 4px', fontSize: 22, lineHeight: 1.25 }}>{activeProgram.name}</h2>
          {activeProgram.description && (
            <p style={{ margin: 0, color: '#475569', lineHeight: 1.5 }}>{activeProgram.description}</p>
          )}
        </div>
        <div style={{ flex: '0 1 360px', minWidth: 260 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
            <span style={{ color: '#475569' }}>Sudah dichat</span>
            <strong>{counts.contacted} / {counts.total}</strong>
          </div>
          <div style={{ height: 8, borderRadius: 4, background: '#F1F5F9', overflow: 'hidden' }}>
            <div style={{ width: `${progressPct}%`, height: '100%', background: '#4F46E5' }} />
          </div>
          <div style={{ display: 'flex', gap: 16, marginTop: 8, fontSize: 12, color: '#475569' }}>
            <span>Dibalas {counts.replied}</span>
            <span>Order lagi {counts.reordered}</span>
            <span>Deadline {activeProgram.deadline || '-'}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowSop(s => !s)}
          style={{ height: 40, padding: '0 16px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#0F172A', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
        >
          Cara kerja &amp; naskah
        </button>
      </section>

      {showSop && (
        <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: '18px 24px', display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px 32px', fontSize: 13, lineHeight: 1.5, color: '#334155' }}>
          {sopLines.length > 0 ? sopLines.map((line, i) => <div key={i}>{line}</div>) : (
            <div>Belum ada panduan cara kerja di program ini.</div>
          )}
        </section>
      )}

      {feedback && (
        <div style={{
          padding: '10px 14px', borderRadius: 8, fontSize: 13,
          background: feedback.kind === 'ok' ? '#ECFDF5' : '#FEF2F2',
          color: feedback.kind === 'ok' ? '#047857' : '#991B1B',
          border: `1px solid ${feedback.kind === 'ok' ? '#A7F3D0' : '#FECACA'}`,
        }}>
          {feedback.text}
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' }}>
        <section style={{ flex: '999 1 560px', minWidth: 0, background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, overflow: 'hidden' }}>
          <div role="tablist" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>
            {TAB_DEFS.map(t => {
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
                    {counts[t.key]}
                  </span>
                </button>
              )
            })}
          </div>

          <div style={{ overflowX: 'auto' }}>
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
                  const chip = statusChipMeta(r)
                  return (
                    <tr
                      key={r.id}
                      onClick={() => setSelectedId(r.id)}
                      style={{ cursor: 'pointer', background: sel ? '#F8FAFC' : '#FFFFFF' }}
                    >
                      <td style={{
                        padding: '10px 12px', borderBottom: '1px solid #E2E8F0', fontVariantNumeric: 'tabular-nums', fontWeight: 600,
                        color: sel ? '#FFFFFF' : '#475569', background: sel ? '#4F46E5' : 'transparent',
                      }}>
                        {r.sort_order ?? '-'}
                      </td>
                      <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>
                        <div style={{ fontWeight: 600 }}>{r.customer_name || '-'}</div>
                        <div style={{ color: '#64748B', fontSize: 12 }}>{shortCity(r.context.kota)}</div>
                      </td>
                      <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>
                        <div>{r.context.tgl_order || '-'}</div>
                        {r.context.hari_sejak_order !== undefined && (
                          <div style={{ color: '#64748B', fontSize: 12 }}>{r.context.hari_sejak_order} hari lalu</div>
                        )}
                      </td>
                      <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                        {formatRp(r.context.nilai_order)}
                      </td>
                      <td style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', color: '#334155' }}>
                        {r.script_code || '-'}
                      </td>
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
          </div>

          {!loadingQueue && rows.length === 0 && (
            <div style={{ padding: 32, textAlign: 'center', color: '#475569' }}>
              Tidak ada customer di tab ini. Pesan 2 muncul di tab Pesan 2 jatuh tempo 3 hari setelah Pesan 1 terkirim.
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
            <div style={{ color: '#64748B', fontSize: 13 }}>Pilih customer di daftar sebelah kiri untuk melihat naskah dan mencatat hasil chat.</div>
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
                  {detailCustomer.context.flag && (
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
                      onClick={() => handleCopy(2, step2.body)}
                      style={{ height: 38, padding: '0 14px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#0F172A', fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}
                    >
                      {copiedStep === 2 ? 'Tersalin' : 'Salin Pesan 2'}
                    </button>
                    <a
                      href={buildWaLink(detailCustomer.customer_phone, step2.body)}
                      target="_blank"
                      rel="noreferrer"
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
                      onClick={() => handleMarkSent(2)}
                      style={{
                        height: 38, padding: '0 14px', border: '1px solid #4F46E5', borderRadius: 8, background: '#EEF2FF', color: '#4338CA',
                        fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
                      }}
                    >
                      Tandai Pesan 2 terkirim
                    </button>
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
        </aside>
      </div>
    </div>
  )
}
