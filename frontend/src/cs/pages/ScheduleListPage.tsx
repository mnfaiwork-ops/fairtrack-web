import { useEffect, useRef, useState } from 'react'
import { checkAchievements } from '../lib/achievements'
import { DEFAULT_HIDDEN, getHiddenColumns, type OptionalColumn } from '../lib/tableColumns'
import { Info, X, ChevronLeft, ChevronRight, Search } from 'lucide-react'
import {
  getScheduleList, getScheduleCounts, markScheduleDone, markScheduleSkip,
  bulkMarkScheduleDone, bulkMarkScheduleSkip,
  type ScheduleTable, type ScheduleRow, type ScheduleStatus, type ScheduleCounts,
} from '../lib/scheduleQueries'
import type { TrackerStatus } from '../lib/trackerQueries'
import OnboardingTable from '../components/OnboardingTable'
import MarkDoneDialog from '../components/MarkDoneDialog'
import SkipDialog from '../components/SkipDialog'
import DatePicker from '../../components/DatePicker'
import { cardStyle, infoBoxStyle, inputStyle, ghostBtnStyle } from '../../lib/styles'
import { stageLabel, STAGE_CP, isReadOnlyStage } from '../lib/checkpoints'
import { PRIORITY_LABEL } from '../lib/priority'
import { StageTabs, FilterBar, StatusFilter, ResetFilterButton, FILTER_HEIGHT } from '../components/ListFilters'
import { exportToXLSX } from '../../lib/laporanQueries'
import { getCurrentUser } from '../../lib/db'
import { todayStr } from '../lib/trackerQueries'
import ExportXlsxButton from '../../components/ExportXlsxButton'
import { useNarrow } from '../lib/useNarrow'
import ScheduleCardsMobile from '../components/mobile/ScheduleCardsMobile'
import { MChips, mBtn, mBtnPrimary, mCard } from '../components/mobile/ui'
import { CpScriptAside, CpScriptSheet, type ScriptLoad } from '../components/CpScriptPanel'
import { defaultContactStatus, fetchCpScripts, hasScriptStage } from '../lib/cpScripts'

const STATUS_LABEL: Record<ScheduleStatus, string> = { belum: 'Belum', sudah: 'Sudah', skip: 'Skip' }

type StageTab = 'all' | 0 | 15 | 30 | 35 | 39
const PAGE_SIZE = 50

export default function ScheduleListPage({ table, headerNote, showOrganicContact }: {
  table: ScheduleTable
  headerNote: string
  showOrganicContact: boolean
}) {
  const [stageTab, setStageTab] = useState<StageTab>('all')
  const [statuses, setStatuses] = useState<ScheduleStatus[]>(['belum'])
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [search, setSearch] = useState('')

  const [rows, setRows] = useState<ScheduleRow[]>([])
  const [counts, setCounts] = useState<ScheduleCounts>({ all: 0, day0: 0, day15: 0, day30: 0, cp4: 0, cp5: 0 })
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [page, setPage] = useState(1)

  const [markDoneRow, setMarkDoneRow] = useState<ScheduleRow | null>(null)
  const [markDoneIds, setMarkDoneIds] = useState<number[] | null>(null)
  const [skipRow, setSkipRow] = useState<ScheduleRow | null>(null)
  const [skipIds, setSkipIds] = useState<number[] | null>(null)
  const [hiddenColumns, setHiddenColumns] = useState<Set<OptionalColumn>>(() => new Set(DEFAULT_HIDDEN[table]))
  const narrow = useNarrow()
  useEffect(() => { getHiddenColumns(table).then(setHiddenColumns).catch(console.error) }, [table])

  // khusus web (T16): naskah CP1/CP2. Kode naskah yang terakhir disalin per jadwal ikut terkirim saat Tandai selesai.
  const [scriptLoad, setScriptLoad] = useState<ScriptLoad>({ state: 'loading' })
  const [pickedId, setPickedId] = useState<number | null>(null)
  const [sheetId, setSheetId] = useState<number | null>(null)
  const [usedCodes, setUsedCodes] = useState<Record<number, string>>({})
  const scriptSeq = useRef(0)
  function loadScripts() {
    const seq = ++scriptSeq.current
    setScriptLoad({ state: 'loading' })
    fetchCpScripts(table)
      .then(set => { if (seq === scriptSeq.current) setScriptLoad({ state: 'ready', set }) })
      .catch(err => { console.error(err); if (seq === scriptSeq.current) setScriptLoad({ state: 'error' }) })
  }
  useEffect(() => { loadScripts(); setUsedCodes({}); setPickedId(null) }, [table])
  const scriptStageTab = stageTab === 0 || stageTab === 15

  const filters = {
    stage: stageTab === 'all' ? undefined : stageTab,
    statuses: statuses.length > 0 ? statuses : undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
  }

  // Only the latest load may fill the table: switching tabs while the previous tab still loads used
  // to let the older result land last and show, e.g., CP2 rows under the CP1 tab.
  const loadSeq = useRef(0)
  const [loadError, setLoadError] = useState<string | null>(null)

  async function load() {
    const seq = ++loadSeq.current
    setLoading(true)
    setLoadError(null)
    try {
      const [r, c] = await Promise.all([
        getScheduleList(table, filters),
        getScheduleCounts(table, filters),
      ])
      if (seq !== loadSeq.current) return
      setRows(r)
      setCounts(c)
      setSelected(new Set())
      setPage(1)
    } catch (err) {
      if (seq !== loadSeq.current) return
      console.error(err)
      setRows([])
      setLoadError(String(err))
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }

  useEffect(() => { load() }, [table, stageTab, statuses.join(','), dateFrom, dateTo])

  useEffect(() => { setPage(1) }, [search])

  function digitsOnly(s: string): string {
    return s.replace(/\D/g, '')
  }

  const filteredRows = (() => {
    const q = search.trim()
    if (!q) return rows
    const qLower = q.toLowerCase()
    const qDigits = digitsOnly(q)
    return rows.filter(r => {
      const nameMatch = !!r.customer_name && r.customer_name.toLowerCase().includes(qLower)
      const phoneMatch = qDigits.length > 0 && !!r.customer_phone && digitsOnly(r.customer_phone).includes(qDigits)
      return nameMatch || phoneMatch
    })
  })()

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE))
  const pagedRows = filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  function toggleSelect(id: number) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  function toggleSelectAll() {
    // CP3 rows are read-only, so "select all" never picks them up for a bulk Selesai/Skip.
    const selectable = pagedRows.filter(r => !isReadOnlyStage(r.stage))
    setSelected(prev => selectable.every(r => prev.has(r.id)) ? new Set() : new Set(selectable.map(r => r.id)))
  }

  async function handleMarkDoneConfirm(channel: 'organic_wa' | 'everpro', status: TrackerStatus, note: string) {
    if (markDoneRow) await markScheduleDone(table, markDoneRow.id, channel, status, note, usedCodes[markDoneRow.id] ?? null)
    else if (markDoneIds) {
      const codes: Record<number, string> = {}
      for (const id of markDoneIds) if (usedCodes[id]) codes[id] = usedCodes[id]
      await bulkMarkScheduleDone(table, markDoneIds, channel, status, note, codes)
    }
    setMarkDoneRow(null); setMarkDoneIds(null); setSheetId(null)
    await load()
    void checkAchievements()
  }

  async function handleSkipConfirm(reason: string) {
    if (skipRow) await markScheduleSkip(table, skipRow.id, reason)
    else if (skipIds) await bulkMarkScheduleSkip(table, skipIds, reason)
    setSkipRow(null); setSkipIds(null)
    await load()
  }

  async function handleExport() {
    const sheetRows = filteredRows.map(r => ({
      Nama: r.customer_name ?? '',
      HP: r.customer_phone ?? '',
      Produk: r.product_summary ?? '',
      Brand: r.brand ?? '',
      Tahap: stageLabel(r.stage),
      Prioritas: r.priority.tier ? PRIORITY_LABEL[r.priority.tier] : '',
      'Alasan Prioritas': r.priority.reason,
      'Broadcast CP3': r.broadcast_at ? `${r.broadcast_at.slice(0, 16)} ${r.broadcast_source === 'kirimdev' ? 'Kirimdev' : 'EverPro'}` : '',
      'Tanggal Jadwal': r.scheduled_date,
      'Sisa Hari': r.sisa_hari,
      Status: STATUS_LABEL[r.status],
      Channel: r.channel ?? '',
      'Status Kontak': r.contact_status ?? '',
      Catatan: r.note ?? '',
      AWB: r.awb ?? '',
    }))
    const user = getCurrentUser()
    const csName = user?.display_name || user?.username || 'cs'
    const slug = csName.trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '')
    const label = table === 'onboarding' ? 'Onboarding' : 'FollowUp'
    const filename = `CS_${slug}_${label}_${todayStr().replace(/-/g, '')}.xlsx`
    await exportToXLSX(sheetRows, filename, label)
  }

  const tabs: { key: StageTab, cp: string, sub?: string, count: number }[] = [
    { key: 'all', cp: 'Semua', count: counts.all },
    { key: 0, cp: STAGE_CP[0].cp, sub: STAGE_CP[0].day, count: counts.day0 },
    { key: 15, cp: STAGE_CP[15].cp, sub: STAGE_CP[15].day, count: counts.day15 },
    { key: 30, cp: STAGE_CP[30].cp, sub: `${STAGE_CP[30].day} · EverPro/Kirimdev`, count: counts.day30 },
    { key: 35, cp: STAGE_CP[35].cp, sub: STAGE_CP[35].day, count: counts.cp4 },
    { key: 39, cp: STAGE_CP[39].cp, sub: STAGE_CP[39].day, count: counts.cp5 },
  ]
  const filtersAtDefault = statuses.length === 1 && statuses[0] === 'belum'

  const pickedRow = pickedId == null ? null : rows.find(r => r.id === pickedId) ?? null
  const sheetRow = sheetId == null ? null : rows.find(r => r.id === sheetId) ?? null

  function scriptTitle(code: string): string {
    const s = scriptLoad.state === 'ready' ? scriptLoad.set.scripts.find(x => x.code === code) : undefined
    return s?.angle ? `${code} · ${s.angle}` : code
  }
  const markDoneScriptInfo = (() => {
    if (markDoneRow) {
      const code = usedCodes[markDoneRow.id]
      return code ? { label: scriptTitle(code), note: 'Kode naskah ini disimpan bersama jadwal, lalu dipakai Lead untuk melihat naskah mana yang paling sering dibalas.' } : null
    }
    if (markDoneIds) {
      const n = markDoneIds.filter(id => usedCodes[id]).length
      return n > 0 ? { label: `${n} dari ${markDoneIds.length} customer`, note: 'Customer yang naskahnya sudah disalin ikut tercatat kode naskahnya. Sisanya tersimpan tanpa kode.' } : null
    }
    return null
  })()
  const markDoneStage = markDoneRow ? markDoneRow.stage : (typeof stageTab === 'number' ? stageTab : null)
  const markDoneDefault = markDoneStage != null ? defaultContactStatus(markDoneStage) ?? undefined : undefined
  const markDoneTitle = markDoneRow && hasScriptStage(markDoneRow.stage)
    ? `Tandai selesai ${STAGE_CP[markDoneRow.stage].cp}: ${markDoneRow.customer_name ?? 'customer'}`
    : undefined

  const dialogs = (
    <>
      {(markDoneRow || markDoneIds) && (
        <MarkDoneDialog
          title={markDoneTitle}
          defaultStatus={markDoneDefault}
          scriptInfo={markDoneScriptInfo}
          everproInfo={markDoneRow?.everpro_broadcast_name ? { broadcast_name: markDoneRow.everpro_broadcast_name, created_at_wib: markDoneRow.everpro_created_at ?? '' } : null}
          onConfirm={handleMarkDoneConfirm}
          onCancel={() => { setMarkDoneRow(null); setMarkDoneIds(null) }}
        />
      )}
      {(skipRow || skipIds) && (
        <SkipDialog
          onConfirm={handleSkipConfirm}
          onCancel={() => { setSkipRow(null); setSkipIds(null) }}
        />
      )}
      {narrow && sheetRow && !markDoneRow && (
        <CpScriptSheet load={scriptLoad} table={table} row={sheetRow} usedCode={usedCodes[sheetRow.id] ?? null}
          onCopied={code => setUsedCodes(prev => ({ ...prev, [sheetRow.id]: code }))}
          onMarkDone={row => setMarkDoneRow(row)} onRetry={loadScripts} onClose={() => setSheetId(null)} />
      )}
    </>
  )

  // Layar sempit: tabel jadi kartu, filter jadi chip, aksi massal menempel di atas nav bar bawah.
  if (narrow) {
    const statusKey = statuses.length === 0 ? 'semua' : statuses.length === 1 ? statuses[0] : 'lain'
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <details style={{ ...mCard, background: 'var(--color-info-subtle)', borderColor: 'var(--color-info-subtle)' }}>
          <summary style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, padding: '0 14px', fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', cursor: 'pointer' }}>
            <Info size={15} color="var(--color-info)" /> Cara kerja daftar ini
          </summary>
          <p style={{ margin: 0, padding: '0 14px 12px', fontSize: 13, lineHeight: 1.5, color: 'var(--color-text-secondary)' }}>{headerNote} Daftar diurutkan dari Prioritas, Tinggi paling atas.</p>
        </details>

        <MChips<string> label="Tahap" value={String(stageTab)} onChange={v => setStageTab(v === 'all' ? 'all' : Number(v) as StageTab)}
          options={tabs.map(t => ({ value: String(t.key), label: `${t.cp} · ${t.count}` }))} />
        <MChips<string> label="Status" value={statusKey} onChange={v => setStatuses(v === 'semua' ? [] : [v as ScheduleStatus])} options={[
          { value: 'belum', label: 'Belum' }, { value: 'sudah', label: 'Sudah' }, { value: 'skip', label: 'Skip' }, { value: 'semua', label: 'Semua' },
        ]} />
        <div style={{ position: 'relative' }}>
          <Search size={16} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Cari nama atau no. telp" aria-label="Cari nama atau no. telp"
            style={{ ...inputStyle, height: 48, paddingLeft: 40, fontSize: 15 }} />
        </div>
        <details style={{ ...mCard }}>
          <summary style={{ display: 'flex', alignItems: 'center', minHeight: 44, padding: '0 14px', fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', cursor: 'pointer' }}>
            Jatuh tempo dan export{dateFrom || dateTo ? ' · aktif' : ''}
          </summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '0 14px 14px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
              <DatePicker value={dateFrom} onChange={setDateFrom} placeholder="Dari" />
              <DatePicker value={dateTo} onChange={setDateTo} placeholder="Sampai" />
            </div>
            <ExportXlsxButton onExport={handleExport} disabled={filteredRows.length === 0} style={{ height: 44 }} />
          </div>
        </details>

        {loading ? (
          <div style={{ padding: 32, textAlign: 'center', color: 'var(--color-text-secondary)' }}>Memuat...</div>
        ) : loadError ? (
          <div style={{ ...mCard, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span style={{ color: 'var(--color-danger)', fontSize: 13 }}>Gagal memuat daftar: {loadError}</span>
            <button type="button" onClick={load} style={mBtn}>Coba lagi</button>
          </div>
        ) : (
          <>
            <ScheduleCardsMobile rows={pagedRows} showOrganicContact={showOrganicContact} hiddenColumns={hiddenColumns}
              selected={selected} onToggleSelect={toggleSelect} onMarkDone={row => setMarkDoneRow(row)} onSkip={row => setSkipRow(row)}
              onNaskah={row => setSheetId(row.id)} />
            {filteredRows.length > PAGE_SIZE && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <button type="button" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} style={{ ...mBtn, opacity: page === 1 ? 0.5 : 1 }}><ChevronLeft size={16} /> Sebelumnya</button>
                <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Hal {page} / {totalPages}</span>
                <button type="button" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages} style={{ ...mBtn, opacity: page === totalPages ? 0.5 : 1 }}>Berikutnya <ChevronRight size={16} /></button>
              </div>
            )}
          </>
        )}

        {selected.size > 0 && (
          <div style={{
            position: 'sticky', bottom: 8, display: 'flex', alignItems: 'center', gap: 8, padding: 10, borderRadius: 16,
            background: 'var(--color-text-primary)', color: 'var(--color-surface)', boxShadow: 'var(--shadow)', zIndex: 20,
          }}>
            <span style={{ flex: 1, fontSize: 13, fontWeight: 600, paddingLeft: 6 }}>{selected.size} dipilih</span>
            <button type="button" onClick={() => setSelected(new Set())} aria-label="Batalkan pilihan" style={{ ...mBtn, width: 44, padding: 0, background: 'transparent', borderColor: 'transparent', color: 'inherit' }}><X size={16} /></button>
            <button type="button" onClick={() => setSkipIds(Array.from(selected))} style={{ ...mBtn, background: 'var(--color-warning)', borderColor: 'var(--color-warning)', color: '#FFFFFF' }}>Skip</button>
            <button type="button" onClick={() => setMarkDoneIds(Array.from(selected))} style={mBtnPrimary}>Selesai</button>
          </div>
        )}
        {dialogs}
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={infoBoxStyle}>
        <Info size={16} color="var(--color-info)" style={{ flexShrink: 0, marginTop: 1 }} />
        <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>{headerNote} Daftar diurutkan dari Prioritas, Tinggi paling atas. Arahkan kursor ke badge Prioritas untuk melihat alasannya.{stageTab === 30 && ' CP3 dikirim penuh lewat broadcast EverPro atau Kirimdev, jadi daftar ini hanya info dan tidak perlu ditandai. Tanggal broadcast diambil dari import EverPro dan file To Do dari Lead (Kirimdev).'}{(stageTab === 35 || stageTab === 39) && ' Wajib dihubungi. Customer masuk daftar saat jatuh tempo, dihitung dari tanggal broadcast CP3. CP5 baru muncul setelah CP4 customer itu ditandai selesai atau lewat 7 hari. Customer yang closing di CP4 tidak masuk CP5, dan yang sudah order lagi hilang sendiri.'}{scriptStageTab && ` Klik baris customer untuk membuka naskah ${STAGE_CP[stageTab].cp} di panel kanan. Salin naskah, kirim lewat WA, lalu Tandai selesai supaya kode naskahnya ikut tercatat.`}</span>
      </div>

      <StageTabs tabs={tabs} active={stageTab} onChange={setStageTab} />

      <FilterBar>
        <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: 360 }}>
          <Search size={16} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Cari nama atau no. telp..."
            aria-label="Cari nama atau no. telp"
            style={{ ...inputStyle, height: FILTER_HEIGHT, paddingLeft: 40, fontSize: 13 }}
          />
        </div>
        <StatusFilter value={statuses} onChange={setStatuses} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 13, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>Jatuh tempo</span>
          <DatePicker value={dateFrom} onChange={setDateFrom} placeholder="Dari" style={{ height: FILTER_HEIGHT, fontSize: 13, width: 140, padding: '0 12px' }} />
          <span style={{ color: 'var(--color-text-muted)' }}>–</span>
          <DatePicker value={dateTo} onChange={setDateTo} placeholder="Sampai" style={{ height: FILTER_HEIGHT, fontSize: 13, width: 140, padding: '0 12px' }} />
        </div>
        {!filtersAtDefault && <ResetFilterButton onClick={() => setStatuses(['belum'])} />}
        <ExportXlsxButton onExport={handleExport} disabled={filteredRows.length === 0} style={{ marginLeft: 'auto', height: FILTER_HEIGHT, fontSize: 13 }} />
      </FilterBar>

      <div style={scriptStageTab ? { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(300px, 360px)', gap: 16, alignItems: 'start' } : undefined}>
        <div style={{ ...cardStyle, minWidth: 0, padding: 4 }}>
          {loading ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-secondary)' }}>Memuat...</div>
          ) : loadError ? (
            <div style={{ padding: 40, textAlign: 'center' }}>
              <p style={{ color: 'var(--color-danger)', marginBottom: 12 }}>Gagal memuat daftar: {loadError}</p>
              <button onClick={load} style={ghostBtnStyle}>Coba lagi</button>
            </div>
          ) : (
            <>
              <OnboardingTable
                rows={pagedRows}
                showOrganicContact={showOrganicContact}
                hiddenColumns={hiddenColumns}
                selected={selected}
                onToggleSelect={toggleSelect}
                onToggleSelectAll={toggleSelectAll}
                onMarkDone={row => setMarkDoneRow(row)}
                onSkip={row => setSkipRow(row)}
                onPick={scriptStageTab ? row => setPickedId(row.id) : undefined}
                pickedId={pickedId}
              />
              {filteredRows.length > 0 && (
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '12px 14px', borderTop: '1px solid var(--color-border)',
                }}>
                  <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                    Menampilkan {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filteredRows.length)} dari {filteredRows.length}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30,
                      border: '1px solid var(--color-border)', borderRadius: 8, background: 'var(--color-surface)',
                      color: 'var(--color-text-secondary)', cursor: page === 1 ? 'not-allowed' : 'pointer', opacity: page === 1 ? 0.5 : 1,
                    }}><ChevronLeft size={14} /></button>
                    <span style={{ fontSize: 12, color: 'var(--color-text-secondary)', minWidth: 70, textAlign: 'center' }}>Hal {page} / {totalPages}</span>
                    <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages} style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30,
                      border: '1px solid var(--color-border)', borderRadius: 8, background: 'var(--color-surface)',
                      color: 'var(--color-text-secondary)', cursor: page === totalPages ? 'not-allowed' : 'pointer', opacity: page === totalPages ? 0.5 : 1,
                    }}><ChevronRight size={14} /></button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
        {scriptStageTab && (
          <CpScriptAside load={scriptLoad} table={table} row={pickedRow} cpLabel={STAGE_CP[stageTab].cp}
            usedCode={pickedRow ? usedCodes[pickedRow.id] ?? null : null}
            onCopied={code => { if (pickedRow) setUsedCodes(prev => ({ ...prev, [pickedRow.id]: code })) }}
            onMarkDone={row => setMarkDoneRow(row)} onRetry={loadScripts} />
        )}
      </div>

      {selected.size > 0 && (
        <div style={{
          position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)',
          background: 'var(--color-text-primary)', color: '#fff', borderRadius: 12,
          padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 14, boxShadow: 'var(--shadow)', zIndex: 100,
        }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{selected.size} dipilih</span>
          <button onClick={() => setMarkDoneIds(Array.from(selected))} style={{
            border: 'none', background: 'var(--color-primary)', color: '#fff', borderRadius: 8, padding: '7px 14px',
            fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
          }}>Tandai Selesai</button>
          <button onClick={() => setSkipIds(Array.from(selected))} style={{
            border: 'none', background: 'var(--color-warning)', color: '#fff', borderRadius: 8, padding: '7px 14px',
            fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
          }}>Skip</button>
          <button onClick={() => setSelected(new Set())} style={{
            border: 'none', background: 'transparent', color: '#fff', display: 'flex', alignItems: 'center', gap: 4,
            fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', opacity: 0.8,
          }}><X size={13} /> Batalkan</button>
        </div>
      )}

      {dialogs}
    </div>
  )
}
