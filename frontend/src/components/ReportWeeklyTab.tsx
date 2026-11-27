import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import {
  buildReport, buildSheetPasteText, calendarWeeks, daysInMonth, defaultLastDay, meetingWeeks, monthLabel,
  parseCustomWeeks, previousMonth, reportFileName, reportSubtitle, shortMonth, toggleWeekBoundary, weekday, weeksToText,
  DAY_NAMES, DEFAULT_MERGE_FIRST_WEEK_DAYS, MAX_WEEKS, SCHEME_LABEL,
  type DayBucket, type DayRow, type ReportScheme, type WeekRange,
} from '../lib/reportWeekly'
import { buildReportWorkbook } from '../lib/reportWeeklyXlsx'
import {
  getReportDaily, getReportTargets, getReportWeekSettings, saveReportTargets, saveReportWeekSettings,
  type ReportWeekSettings,
} from '../lib/reportWeeklyQueries'
import { getAvailableMonths, getDefaultMonth } from '../lib/momRunrateQueries'
import { cardStyle, primaryBtnStyle } from '../lib/styles'
import ExportXlsxButton from './ExportXlsxButton'
import PillToggle from './PillToggle'
import Select from './Select'
import { Skeleton } from './Skeleton'
import WeekRangePicker from './WeekRangePicker'
import CardTable from './mobile/CardTable'

const CONTROL_HEIGHT = 40
const selectBox: CSSProperties = { height: CONTROL_HEIGHT, fontSize: 13, padding: '0 12px' }
const inputBox: CSSProperties = {
  width: '100%', height: CONTROL_HEIGHT, boxSizing: 'border-box', padding: '0 12px', border: '1px solid var(--color-border)',
  borderRadius: 11, fontSize: 13, fontFamily: 'inherit', color: 'var(--color-text-primary)',
  background: 'var(--color-surface)', outline: 'none', fontVariantNumeric: 'tabular-nums',
}
const sectionStyle: CSSProperties = { ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 10, overflowX: 'auto' }
const sectionTitle: CSSProperties = { margin: 0, fontSize: 13, fontWeight: 700 }
const tableStyle: CSSProperties = { width: '100%', borderCollapse: 'collapse', fontVariantNumeric: 'tabular-nums', fontSize: 13 }
const th: CSSProperties = { padding: '7px 8px', textAlign: 'right', fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }
const td: CSSProperties = { padding: '7px 8px', textAlign: 'right', whiteSpace: 'nowrap' }
const tdLabel: CSSProperties = { ...td, textAlign: 'left', fontWeight: 600 }
const rowLine: CSSProperties = { borderTop: '1px solid var(--color-border)' }

function num(n: number): string {
  return Math.round(n).toLocaleString('id-ID')
}

function signed(n: number): string {
  const rounded = Math.round(n)
  return `${rounded > 0 ? '+' : ''}${rounded.toLocaleString('id-ID')}`
}

function pct(n: number): string {
  return `${(n * 100).toFixed(1).replace('.', ',')}%`
}

function amount(s: string): number {
  return Number(s.replace(/[^\d]/g, '')) || 0
}

function closingText(r?: DayRow): string {
  if (!r) return ''
  return `${r.closing.toLocaleString('id-ID')}${r.splitOf ? '*' : ''}`
}

function omzetText(r?: DayRow): string {
  if (!r) return ''
  return `${num(r.omzet)}${r.splitOf ? '*' : ''}`
}

function Field({ label, children }: { label: string, children: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
      <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)' }}>{label}</span>
      {children}
    </div>
  )
}

function defaultWeekSettings(month: string): ReportWeekSettings {
  return {
    mode: 'meeting',
    meetingDay: 5,
    mergeFirstWeekDays: DEFAULT_MERGE_FIRST_WEEK_DAYS,
    customText: weeksToText(meetingWeeks(month, 5)),
  }
}

export default function ReportWeeklyTab({ brand }: { brand: string }) {
  const [months, setMonths] = useState<string[]>([])
  const [month, setMonth] = useState('')
  const [compareMonth, setCompareMonth] = useState('')
  const [scheme, setScheme] = useState<ReportScheme>('finance')
  const [weekSettings, setWeekSettings] = useState<ReportWeekSettings | null>(null)
  const [lastDay, setLastDay] = useState(0)
  const [targetOmzet, setTargetOmzet] = useState('')
  const [targetAov, setTargetAov] = useState('')
  const [data, setData] = useState<{ current: Map<number, DayBucket>, previous: Map<number, DayBucket> } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState<string | null>(null)
  const [weekNotice, setWeekNotice] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setMonth('')
    setData(null)
    setError(null)
    Promise.all([getAvailableMonths(brand), getDefaultMonth(brand, 'gross', 'repeat')]).then(([ms, def]) => {
      if (!alive) return
      setMonths(ms)
      setMonth(def || ms[0] || '')
    }).catch(e => { if (alive) setError(String(e)) })
    return () => { alive = false }
  }, [brand])

  useEffect(() => {
    if (!month) return
    let alive = true
    setCompareMonth(previousMonth(month))
    setWeekSettings(null)
    getReportWeekSettings(brand, month).then(saved => {
      if (!alive) return
      const settings = saved ?? defaultWeekSettings(month)
      setWeekSettings(settings)
      setLastDay(defaultLastDay(month, new Date(), settings.mode === 'meeting' ? settings.meetingDay : null))
    }).catch(e => { if (alive) setError(String(e)) })
    return () => { alive = false }
  }, [brand, month])

  useEffect(() => {
    if (!month || !compareMonth) return
    let alive = true
    setData(null)
    setError(null)
    Promise.all([getReportDaily(brand, month, scheme), getReportDaily(brand, compareMonth, scheme)]).then(async ([current, previous]) => {
      if (!alive) return
      const closing = [...previous.values()].reduce((s, b) => s + b.closing, 0)
      const omzet = [...previous.values()].reduce((s, b) => s + b.omzet, 0)
      const targets = await getReportTargets(brand, scheme, month, closing ? omzet / closing : 0)
      if (!alive) return
      setTargetOmzet(String(targets.omzet))
      setTargetAov(String(targets.aov))
      setData({ current, previous })
    }).catch(e => { if (alive) setError(String(e)) })
    return () => { alive = false }
  }, [brand, month, compareMonth, scheme])

  const weeks = useMemo<{ list: WeekRange[], error: string | null }>(() => {
    if (!month || !weekSettings) return { list: [], error: null }
    try {
      const list = weekSettings.mode === 'meeting'
        ? meetingWeeks(month, weekSettings.meetingDay, weekSettings.mergeFirstWeekDays)
        : weekSettings.mode === 'calendar' ? calendarWeeks(month) : parseCustomWeeks(weekSettings.customText, month)
      if (list.length > MAX_WEEKS) return { list: [], error: `Ada ${list.length} minggu, sheet hanya punya ${MAX_WEEKS} kolom. Gabungkan minggu pertama.` }
      return { list, error: null }
    } catch (e) {
      return { list: [], error: e instanceof Error ? e.message : String(e) }
    }
  }, [month, weekSettings])

  function changeWeeks(patch: Partial<ReportWeekSettings>) {
    if (!weekSettings) return
    const next = { ...weekSettings, ...patch }
    if (patch.mode === 'custom' && patch.customText === undefined) next.customText = weeksToText(weeks.list)
    setWeekNotice(null)
    setWeekSettings(next)
    void saveReportWeekSettings(brand, month, next)
    if (patch.mode !== undefined || patch.meetingDay !== undefined) {
      setLastDay(defaultLastDay(month, new Date(), next.mode === 'meeting' ? next.meetingDay : null))
    }
  }

  function toggleBoundary(day: number) {
    const next = toggleWeekBoundary(weeks.list, day)
    if (next.length > MAX_WEEKS) {
      setWeekNotice(`Maksimal ${MAX_WEEKS} minggu, sesuai kolom di sheet. Gabungkan dulu minggu lain.`)
      return
    }
    changeWeeks({ mode: 'custom', customText: weeksToText(next) })
  }

  const brandLabel = brand === 'amura' ? 'Amura' : brand === 'reglow' ? 'Reglow' : brand

  const report = useMemo(() => {
    if (!data || !month || !compareMonth || !weekSettings || weeks.error) return null
    return buildReport({
      brandLabel, scheme, month, compareMonth,
      current: data.current, previous: data.previous,
      lastDay, weeks: weeks.list,
      targetOmzet: amount(targetOmzet), targetAov: amount(targetAov),
    })
  }, [brandLabel, scheme, month, compareMonth, data, lastDay, weeks, weekSettings, targetOmzet, targetAov])

  function persistTargets() {
    const omzet = amount(targetOmzet)
    const aov = amount(targetAov)
    if (month && omzet > 0 && aov > 0) void saveReportTargets(brand, scheme, month, { omzet, aov })
  }

  async function exportReport() {
    if (!report) return
    const dest = await save({ defaultPath: reportFileName(report), filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
    if (!dest) return
    persistTargets()
    await writeFile(dest, buildReportWorkbook(report))
  }

  async function copyForSheet() {
    if (!report) return
    setCopyError(null)
    try {
      persistTargets()
      await navigator.clipboard.writeText(buildSheetPasteText(report))
      setCopied(true)
      setTimeout(() => setCopied(false), 5000)
    } catch (e) {
      setCopyError(e instanceof Error ? e.message : String(e))
    }
  }

  if (error) return <div style={{ ...cardStyle, padding: 24, color: 'var(--color-danger)' }}>Gagal memuat data: {error}</div>
  if (!month) return <Skeleton style={{ width: '100%', height: 260, borderRadius: 12 }} />

  const dim = daysInMonth(month)
  const compareOptions = [...new Set([previousMonth(month), ...months])]
  const prevLabel = shortMonth(compareMonth || previousMonth(month))
  const curLabel = shortMonth(month)
  const meetingForSubtitle = weekSettings?.mode === 'meeting' ? weekSettings.meetingDay : null
  const cur = report?.currentTotal
  const prev = report?.previousToDate
  const currentByDay = new Map(report?.currentRows.map(r => [r.day, r]))
  const previousByDay = new Map(report?.previousRows.map(r => [r.day, r]))
  const tableDays = Math.max(dim, compareMonth ? daysInMonth(compareMonth) : dim)
  const maxClosing = Math.max(1, ...[...currentByDay.values(), ...previousByDay.values()].map(r => r.closing))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700, letterSpacing: '-0.01em' }}>{brandLabel}, {monthLabel(month)}</h1>
          <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
            {report ? reportSubtitle(report, meetingForSubtitle) : 'Memuat data...'}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
          <ExportXlsxButton onExport={exportReport} disabled={!report} />
          <button type="button" onClick={copyForSheet} disabled={!report} style={{ ...primaryBtnStyle, height: CONTROL_HEIGHT, fontSize: 14, whiteSpace: 'nowrap', opacity: report ? 1 : 0.5 }}>
            {copied ? <Check size={16} /> : <Copy size={16} />}
            {copied ? 'Tersalin, tempel di sel A1' : 'Salin ke Spreadsheet'}
          </button>
        </div>
      </div>
      {copyError && <div role="alert" style={{ fontSize: 12, color: 'var(--color-danger)' }}>Gagal menyalin: {copyError}</div>}

      <div style={{ ...cardStyle, padding: '14px 16px', display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr)) auto', gap: 12 }}>
        <Field label="Bulan">
          <Select value={month} onChange={setMonth} style={selectBox}>
            {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </Select>
        </Field>
        <Field label="Banding">
          <Select value={compareMonth} onChange={setCompareMonth} style={selectBox}>
            {compareOptions.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </Select>
        </Field>
        <Field label="Data sampai tanggal">
          <Select value={String(lastDay)} onChange={v => setLastDay(Number(v))} style={selectBox}>
            {Array.from({ length: dim + 1 }, (_, d) => <option key={d} value={String(d)}>{d}</option>)}
          </Select>
        </Field>
        <Field label="Target omzet (Rp)">
          <input aria-label="Target omzet" value={targetOmzet} onChange={e => setTargetOmzet(e.target.value)} onBlur={persistTargets} style={inputBox} />
        </Field>
        <Field label="Target AOV (Rp)">
          <input aria-label="Target AOV" value={targetAov} onChange={e => setTargetAov(e.target.value)} onBlur={persistTargets} style={inputBox} />
        </Field>
        <Field label="Skema">
          <PillToggle height={CONTROL_HEIGHT - 2} value={scheme} onChange={setScheme} options={[
            { value: 'internal', label: SCHEME_LABEL.internal },
            { value: 'finance', label: SCHEME_LABEL.finance },
          ]} />
        </Field>
      </div>

      <section style={{ ...sectionStyle, gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <h2 style={sectionTitle}>Rentang minggu</h2>
            <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Klik di antara dua tanggal untuk memisah, klik garis ungu untuk menggabung.</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {weekSettings?.mode === 'meeting' && (
              <Select ariaLabel="Hari meeting" value={String(weekSettings.meetingDay)} onChange={v => changeWeeks({ meetingDay: Number(v) })} style={{ ...selectBox, width: 120 }}>
                {[1, 2, 3, 4, 5, 6].map(d => <option key={d} value={String(d)}>{DAY_NAMES[d]}</option>)}
              </Select>
            )}
            <PillToggle height={CONTROL_HEIGHT - 2} value={weekSettings?.mode ?? 'meeting'} onChange={mode => changeWeeks({ mode })} options={[
              { value: 'meeting', label: 'Ikut meeting' },
              { value: 'calendar', label: 'Kalender' },
              { value: 'custom', label: 'Manual' },
            ]} />
          </div>
        </div>
        {weeks.list.length > 0 && (
          <WeekRangePicker month={month} weeks={weeks.list} dataThrough={report?.throughDay ?? lastDay} onToggle={toggleBoundary} />
        )}
        {weekNotice && <div role="status" style={{ fontSize: 12, color: 'var(--color-text-primary)' }}>{weekNotice}</div>}
        {weeks.error && <div role="alert" style={{ fontSize: 12, color: 'var(--color-danger)' }}>{weeks.error}</div>}
      </section>

      {!report ? <Skeleton style={{ width: '100%', height: 260, borderRadius: 12 }} /> : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 5fr) minmax(0, 7fr)', gap: 16 }}>
            <section style={sectionStyle}>
              <h2 style={sectionTitle}>Analisis Total, tanggal 1-{report.throughDay}</h2>
              <CardTable><table style={tableStyle}>
                <thead><tr><th style={{ ...th, textAlign: 'left' }} /><th style={th}>Closing</th><th style={th}>Omzet</th><th style={th}>AOV</th></tr></thead>
                <tbody>
                  {[
                    [monthLabel(compareMonth), num(prev!.closing), num(prev!.omzet), num(prev!.aov)],
                    [monthLabel(month), num(cur!.closing), num(cur!.omzet), num(cur!.aov)],
                    ['Monthly Gap', signed(cur!.closing - prev!.closing), signed(cur!.omzet - prev!.omzet), signed(cur!.aov - prev!.aov)],
                    ['Target', num(report.targetClosing), num(report.targetOmzet), num(report.targetAov)],
                    ['Achievement',
                      pct(report.targetClosing ? cur!.closing / report.targetClosing : 0),
                      pct(report.targetOmzet ? cur!.omzet / report.targetOmzet : 0),
                      pct(report.targetAov ? cur!.aov / report.targetAov : 0)],
                  ].map(row => (
                    <tr key={row[0]} style={rowLine}>
                      {row.map((c, i) => <td key={i} style={i === 0 ? tdLabel : td}>{c}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table></CardTable>
            </section>

            <section style={sectionStyle}>
              <h2 style={sectionTitle}>Analisis per Minggu</h2>
              <CardTable><table style={tableStyle}>
                <thead><tr>
                  <th style={{ ...th, textAlign: 'left' }}>Minggu</th>
                  {['Bulan lalu', 'Target', 'Running', 'vs Bulan lalu', 'vs Target'].map(h => <th key={h} style={th}>{h}</th>)}
                </tr></thead>
                <tbody>
                  {report.weekResults.map(w => (
                    <tr key={w.label} style={{ ...rowLine, color: w.hasData ? undefined : 'var(--color-text-secondary)' }}>
                      <td style={tdLabel}>{w.label}</td>
                      {w.hasData ? (
                        <>
                          <td style={td}>{num(w.lm)}</td>
                          <td style={td}>{num(w.target)}</td>
                          <td style={td}>{num(w.running)}</td>
                          <td style={td}>{signed(w.running - w.lm)}</td>
                          <td style={td}>{signed(w.running - w.target)}</td>
                        </>
                      ) : <td colSpan={5} style={td}>Belum ada data</td>}
                    </tr>
                  ))}
                </tbody>
              </table></CardTable>
            </section>
          </div>

          <section style={{ ...sectionStyle, gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 style={sectionTitle}>Closing per tanggal</h2>
              <div style={{ display: 'flex', gap: 16, fontSize: 12, color: 'var(--color-text-secondary)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 12, height: 12, background: 'var(--color-border-strong)' }} />{monthLabel(compareMonth)}
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 12, height: 12, background: 'var(--color-primary)' }} />{monthLabel(month)}
                </span>
              </div>
            </div>
            <div style={{ height: 150, display: 'grid', gridTemplateColumns: 'repeat(31, minmax(0, 1fr))', gap: 4, alignItems: 'end', borderBottom: '1px solid var(--color-border-strong)' }}>
              {Array.from({ length: 31 }, (_, i) => i + 1).map(d => {
                const p = previousByDay.get(d)?.closing ?? 0
                const c = currentByDay.get(d)?.closing ?? 0
                return (
                  <div key={d} title={`Tanggal ${d}: ${prevLabel} ${p.toLocaleString('id-ID')}, ${curLabel} ${c.toLocaleString('id-ID')}`}
                    style={{ height: 150, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', gap: 1 }}>
                    <div style={{ width: '45%', height: `${(p / maxClosing) * 100}%`, background: 'var(--color-border-strong)' }} />
                    <div style={{ width: '45%', height: `${(c / maxClosing) * 100}%`, background: 'var(--color-primary)' }} />
                  </div>
                )
              })}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(31, minmax(0, 1fr))', gap: 4, fontSize: 11, color: 'var(--color-text-secondary)', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
              {Array.from({ length: 31 }, (_, i) => <span key={i}>{i + 1}</span>)}
            </div>
          </section>

          <section style={sectionStyle}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 style={sectionTitle}>Tabel harian</h2>
              <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Senin dibagi dua dengan Minggu, ditandai *</span>
            </div>
            <CardTable><table style={tableStyle}>
              <thead><tr>
                <th style={{ ...th, textAlign: 'left' }}>Tanggal</th>
                {[`Closing ${prevLabel}`, `Omzet ${prevLabel}`, `AOV ${prevLabel}`, `Closing ${curLabel}`, `Omzet ${curLabel}`, `AOV ${curLabel}`].map(h => <th key={h} style={th}>{h}</th>)}
              </tr></thead>
              <tbody>
                {Array.from({ length: tableDays }, (_, i) => i + 1).map(d => {
                  const p = previousByDay.get(d)
                  const c = currentByDay.get(d)
                  return (
                    <tr key={d} style={rowLine}>
                      <td style={tdLabel}>{d <= dim ? `${d} (${DAY_NAMES[weekday(month, d)].slice(0, 3)})` : d}</td>
                      <td style={td}>{closingText(p)}</td>
                      <td style={td}>{omzetText(p)}</td>
                      <td style={td}>{p?.aov != null ? num(p.aov) : ''}</td>
                      <td style={td}>{closingText(c)}</td>
                      <td style={td}>{omzetText(c)}</td>
                      <td style={td}>{c?.aov != null ? num(c.aov) : ''}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table></CardTable>
          </section>
        </>
      )}
    </div>
  )
}
