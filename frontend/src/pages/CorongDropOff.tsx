// Corong Drop-off: khusus web, tidak ada di desktop. Desain: docs/designs/corong-drop-off/canvas/.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { getActiveBrand, subscribeActiveBrand } from '../lib/brandStore'
import { useNarrow } from '../lib/useNarrow'
import DatePicker from '../components/DatePicker'
import CardTable from '../components/mobile/CardTable'
import BlastExportDialog from '../components/BlastExportDialog'
import { getBlastListDetails, type BlastListCustomer } from '../lib/blastListEngine'
import { saveBroadcastList, type BroadcastChannel } from '../lib/broadcastQueries'
import { isValidPhone, todayIso } from '../lib/broadcastFile'
import { normalizePhone } from '../lib/parser'
import {
  fmtDate, fmtNum, fmtPct, fmtRpShort, monthLabel, periodRange, ratedPct, simulate, todayWib,
  type CorongData, type Filter, type Gate, type Period, type RatedRow, type SkuLists,
} from '../lib/corongDropOff'
import { exportCorongBlast, fetchCorong, fetchCsSku, fetchDropCustomerIds } from '../lib/corongDropOffApi'

const GATE_NAMES: Record<number, { from: string, to: string, csRule: string }> = {
  1: { from: 'New', to: 'Developing', csRule: 'CS retensi pasangan CS New di hari order ke-1, sama dengan KPI Konversi Repeat.' },
  2: { from: '2x', to: '3x', csRule: 'CS retensi di order ke-2.' },
  3: { from: '3x', to: 'Active', csRule: 'CS retensi di order ke-3.' },
  4: { from: 'Active', to: 'Loyal', csRule: 'CS retensi di order ke-4.' },
}

// Lebar tiap lapisan dalam persen lebar corong; lapisan terakhir menyempit ke 36,5%.
const TIERS = [
  { name: 'New', rule: '1x order', width: 100, bg: 'var(--color-seg-new-bg)', fg: 'var(--color-seg-new-fg)' },
  { name: 'Developing', rule: 'order ke-2', width: 84.6, bg: 'var(--color-seg-developing-bg)', fg: 'var(--color-seg-developing-fg)' },
  { name: 'Developing', rule: 'order ke-3', width: 69.2, bg: 'var(--color-seg-developing-bg)', fg: 'var(--color-seg-developing-fg)' },
  { name: 'Active', rule: 'order ke-4', width: 55.8, bg: 'var(--color-seg-active-bg)', fg: 'var(--color-seg-active-fg)' },
  { name: 'Loyal', rule: 'order ke-6', width: 44.2, bg: 'var(--color-seg-loyal-bg)', fg: 'var(--color-seg-loyal-fg)' },
]
const BOTTOM_WIDTH = 36.5

const BIN_LABELS = ['0-14', '15-30', '31-45', '46-60', '61-90', '90+']
const STEPS = [1, 3, 5, 10]
const PERIODS: [Period, string][] = [['historis', 'Historis'], ['bulan_ini', 'Bulan ini'], ['bulan_lalu', 'Bulan lalu'], ['custom', 'Custom']]

const UP = 'var(--color-seg-developing)'
const UP_TEXT = 'var(--color-seg-developing-fg)'
const DOWN = 'var(--color-seg-at-risk)'
const DOWN_TEXT = 'var(--color-seg-at-risk-fg)'
const MUTED_BAR = 'var(--color-border-strong)'

const card: CSSProperties = {
  background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12, padding: 16,
  display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0, boxSizing: 'border-box',
}
const h3: CSSProperties = { margin: 0, fontSize: 14, fontWeight: 700 }
const note: CSSProperties = { margin: 0, fontSize: 12, color: 'var(--color-text-secondary)', lineHeight: 1.5 }

function rangeLabel(from?: string, to?: string): string {
  if (!from && !to) return 'kapan pun'
  if (from && to) return `${fmtDate(from)} sampai ${fmtDate(to)}`
  return from ? `sejak ${fmtDate(from)}` : `sampai ${fmtDate(to!)}`
}

export default function CorongDropOff() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const narrow = useNarrow()
  const [period, setPeriod] = useState<Period>('historis')
  const [custom, setCustom] = useState<{ from: string, to: string }>({ from: '', to: '' })
  const [data, setData] = useState<CorongData | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [reload, setReload] = useState(0)
  const [gate, setGate] = useState<number | null>(null)

  const range = useMemo(() => periodRange(period, todayWib(), custom), [period, custom])
  const customInvalid = period === 'custom' && !!range.from && !!range.to && range.from > range.to
  const filter: Filter = useMemo(() => ({ brand, ...range }), [brand, range])

  useEffect(() => {
    if (customInvalid) return
    let alive = true
    setLoading(true)
    setError(null)
    fetchCorong(filter)
      .then(d => { if (alive) setData(d) })
      .catch(e => { if (alive) setError(e instanceof Error ? e.message : String(e)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [filter, customInvalid, reload])

  // Gerbang awal: drop terbanyak di antara gerbang yang bisa dinilai.
  useEffect(() => {
    if (!data) return
    setGate(g => {
      if (g != null) return g
      const rated = data.gates.filter(x => x.pct != null)
      const pick = (rated.length ? rated : data.gates).reduce((a, b) => (b.drop > a.drop ? b : a))
      return pick.gate
    })
  }, [data])

  const brandName = brand === 'amura' ? 'Amura' : brand === 'reglow' ? 'Reglow' : 'Semua brand'
  const brandColor = brand === 'amura' ? 'var(--color-ws-amura)' : brand === 'reglow' ? 'var(--color-ws-reglow)' : 'var(--color-text-secondary)'
  const dropRule = brand && data?.at_risk_days[brand] != null
    ? `Drop = tidak order lagi lebih dari ${data.at_risk_days[brand]} hari.`
    : 'Drop = tidak order lagi lebih dari 90 hari (Amura) atau 120 hari (Reglow).'

  const sel = data?.gates.find(g => g.gate === gate) ?? null
  const empty = data != null && data.layers[0].customers === 0

  return (
    <div style={{ maxWidth: 1320, margin: '0 auto', padding: narrow ? '14px 12px 32px' : '28px 24px 48px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: narrow ? 14 : 20, fontVariantNumeric: 'tabular-nums' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0, flex: '1 1 320px' }}>
          <h1 style={{ margin: 0, fontSize: narrow ? 20 : 24, fontWeight: 700, letterSpacing: '-0.01em' }}>
            Corong Drop-off <span style={{ color: brandColor }}>{brandName}</span>
          </h1>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
            Customer dengan order pertama {rangeLabel(range.from, range.to)}, diikuti sampai hari ini. {dropRule}
            {data && ` Data per ${fmtDate(data.computed_at)}, ${data.computed_at.slice(11, 16).replace(':', '.')}.`}
          </p>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: narrow ? 'stretch' : 'flex-end', width: narrow ? '100%' : undefined }}>
          <div role="group" aria-label="Periode order pertama" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, auto))', gap: 4, padding: 4, background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 10 }}>
            {PERIODS.map(([key, label]) => {
              const on = period === key
              return (
                <button key={key} type="button" aria-pressed={on} onClick={() => setPeriod(key)} style={{
                  minHeight: 40, padding: '0 12px', border: 0, borderRadius: 7, fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
                  background: on ? 'var(--color-primary)' : 'transparent', color: on ? '#FFFFFF' : 'var(--color-text-primary)',
                }}>{label}</button>
              )
            })}
          </div>
          {period === 'custom' && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', fontSize: 13, color: 'var(--color-text-secondary)' }}>
              <span>Order pertama dari</span>
              <DatePicker value={custom.from} onChange={v => setCustom(c => ({ ...c, from: v }))} placeholder="Tanggal awal" style={{ width: 150 }} />
              <span>sampai</span>
              <DatePicker value={custom.to} onChange={v => setCustom(c => ({ ...c, to: v }))} placeholder="Tanggal akhir" style={{ width: 150 }} />
            </div>
          )}
        </div>
      </header>

      {customInvalid ? (
        <StateBox title="Tanggal awal setelah tanggal akhir." body="Ubah salah satu tanggal Custom supaya rentangnya benar." />
      ) : error ? (
        <StateBox tone="error" title="Data corong belum bisa dimuat." body={`${error}. Coba lagi, atau laporkan ke Fai kalau berulang.`}
          action={<button type="button" onClick={() => setReload(r => r + 1)} style={smallBtn}>Coba lagi</button>} />
      ) : data === undefined || (loading && data === null) ? (
        <LoadingBox brandName={brandName} />
      ) : data === null ? (
        <StateBox title="Corong belum dihitung." body="Hitungan pertama jalan malam ini pukul 02.00." />
      ) : empty ? (
        <StateBox title={`Belum ada customer dengan order pertama ${rangeLabel(range.from, range.to)}.`}
          body={`Periode ini belum punya order valid untuk ${brandName}. Pilih periode lain atau perpanjang tanggal Custom.`}
          action={<button type="button" onClick={() => setPeriod('historis')} style={smallBtn}>Lihat Historis</button>} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: narrow ? 14 : 20, opacity: loading ? 0.6 : 1 }} aria-busy={loading}>
          <FunnelSection data={data} gate={gate} onPick={setGate} narrow={narrow} />
          {sel && <GateDetail key={`${sel.gate}-${period}-${range.from}-${range.to}-${brand}`} data={data} gate={sel} filter={filter} narrow={narrow} />}
        </div>
      )}
    </div>
  )
}

const smallBtn: CSSProperties = {
  minHeight: 44, padding: '0 16px', borderRadius: 8, border: '1px solid var(--color-border-strong)', background: 'var(--color-surface)',
  color: 'var(--color-text-primary)', fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer', alignSelf: 'flex-start',
}

function StateBox({ title, body, action, tone }: { title: string, body: string, action?: ReactNode, tone?: 'error' }) {
  return (
    <section role={tone === 'error' ? 'alert' : 'status'} style={{ ...card, padding: 20, borderColor: tone === 'error' ? 'var(--color-danger)' : 'var(--color-border)' }}>
      <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: tone === 'error' ? 'var(--color-danger-text)' : 'var(--color-text-primary)' }}>{title}</h2>
      <p style={{ ...note, fontSize: 13 }}>{body}</p>
      {action}
    </section>
  )
}

function LoadingBox({ brandName }: { brandName: string }) {
  const bar = (w: string, h = 56): CSSProperties => ({ width: w, height: h, borderRadius: 8, background: 'var(--color-surface-alt)', margin: '0 auto' })
  return (
    <section role="status" aria-live="polite" style={{ ...card, padding: 20 }}>
      <p style={{ ...note, fontSize: 13 }}>Menghitung corong {brandName}...</p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {[100, 85, 69, 56, 44].map(w => <div key={w} style={bar(`${w}%`)} />)}
      </div>
    </section>
  )
}

function FunnelSection({ data, gate, onPick, narrow }: { data: CorongData, gate: number | null, onPick: (g: number) => void, narrow: boolean }) {
  const total = data.layers[0].customers
  const rated = data.gates.filter(g => g.pct != null)
  const minPct = rated.length ? Math.min(...rated.map(g => g.pct as number)) : null
  const maxDrop = Math.max(...data.gates.map(g => g.drop))

  const tier = (i: number) => {
    const t = TIERS[i]
    const next = i + 1 < TIERS.length ? TIERS[i + 1].width : BOTTOM_WIDTH
    const inset = ((t.width - next) / 2 / t.width) * 100
    const n = data.layers[i].customers
    return (
      <div key={`t${i}`} style={{
        boxSizing: 'border-box', width: `${t.width}%`, height: narrow ? 70 : 78, margin: '0 auto', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        gap: 1, textAlign: 'center', background: t.bg, color: t.fg, clipPath: `polygon(0 0, 100% 0, ${100 - inset}% 100%, ${inset}% 100%)`,
      }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>{t.name} <span style={{ fontWeight: 500 }}>· {t.rule}</span></span>
        <span style={{ fontSize: narrow ? 22 : 26, fontWeight: 700, lineHeight: 1.1 }}>{fmtNum(n)}</span>
        <span style={{ fontSize: 12, fontWeight: 500 }}>{i === 0 ? '100% cohort' : `${fmtPct(total ? (100 * n) / total : 0)} dari New`}</span>
      </div>
    )
  }

  const gateCard = (g: Gate) => {
    const on = g.gate === gate
    const names = GATE_NAMES[g.gate]
    const flags: { text: string, wait?: boolean }[] = []
    if (g.pct != null && g.pct === minPct) flags.push({ text: 'Persen naik terendah' })
    if (g.drop === maxDrop && g.drop > 0) flags.push({ text: 'Drop terbanyak' })
    if (g.pct == null) flags.push({ text: `Belum bisa dinilai: ${fmtNum(g.jalan)} dari ${fmtNum(g.masuk)} masih berjalan`, wait: true })
    return (
      <button key={`g${g.gate}`} type="button" aria-pressed={on} onClick={() => onPick(g.gate)} style={{
        boxSizing: 'border-box', width: '100%', minHeight: 78, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 4, padding: '8px 14px',
        borderRadius: 10, cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', color: 'var(--color-text-primary)',
        background: on ? 'var(--color-primary-subtle)' : 'var(--color-surface)', border: on ? '2px solid var(--color-primary)' : '1px solid var(--color-border)', margin: on ? 0 : 1,
      }}>
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'baseline', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{names.from} → {names.to}</span>
          <span style={{ fontSize: 18, fontWeight: 700, color: g.pct == null ? 'var(--color-text-secondary)' : undefined }}>{g.pct == null ? 'naik –' : `${fmtPct(g.pct)} naik`}</span>
        </span>
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', fontSize: 12, color: 'var(--color-text-secondary)' }}>
          <span style={{ color: DOWN_TEXT, fontWeight: 600 }}>Drop {fmtNum(g.drop)}</span>
          <span>Naik {fmtNum(g.naik)}</span>
          <span>Berjalan {fmtNum(g.jalan)}</span>
        </span>
        {flags.length > 0 && (
          <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {flags.map(f => (
              <span key={f.text} style={{
                padding: '2px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600,
                background: f.wait ? 'var(--color-surface-alt)' : 'var(--color-seg-at-risk-bg)', color: f.wait ? 'var(--color-text-primary)' : 'var(--color-seg-at-risk-fg)',
              }}>{f.text}</span>
            ))}
          </span>
        )}
      </button>
    )
  }

  return (
    <section aria-labelledby="corong-h" style={{ ...card, padding: narrow ? 14 : 20, gap: 14 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <h2 id="corong-h" style={{ margin: 0, fontSize: 14, fontWeight: 700 }}>Dari {fmtNum(total)} customer baru, sampai mana mereka bertahan</h2>
        <p style={note}>{narrow ? 'Ketuk kebocoran untuk lihat detail.' : 'Klik kebocoran di kanan untuk lihat CS dan produknya.'}</p>
      </div>
      {narrow ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {TIERS.map((_, i) => [tier(i), i < data.gates.length ? gateCard(data.gates[i]) : null])}
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 24, alignItems: 'flex-start' }}>
          <div aria-label="Corong tahap" style={{ flex: '0 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {TIERS.map((_, i) => tier(i))}
          </div>
          <div style={{ flex: '1 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 44 }}>
            {data.gates.map(gateCard)}
          </div>
        </div>
      )}
      <p style={note}>Persen naik dihitung dari customer yang sudah jelas hasilnya (naik + drop). Gerbang dengan lebih dari separuh customer masih berjalan belum dinilai.</p>
    </section>
  )
}

function Bar({ pct, color, height = 14 }: { pct: number, color: string, height?: number }) {
  return (
    <span aria-hidden="true" style={{ position: 'relative', display: 'block', height, background: 'var(--color-surface-alt)', borderRadius: 3 }}>
      <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${Math.max(0, Math.min(100, pct))}%`, background: color, borderRadius: 3 }} />
    </span>
  )
}

function compareColor(p: number | null, avg: number | null): string {
  if (p == null || avg == null) return MUTED_BAR
  return p >= avg ? UP : DOWN
}

function GateDetail({ data, gate, filter, narrow }: { data: CorongData, gate: Gate, filter: Filter, narrow: boolean }) {
  const names = GATE_NAMES[gate.gate]
  const row = (flex: string): CSSProperties => ({ ...card, flex })
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'baseline', justifyContent: 'space-between', paddingTop: 4 }}>
        <h2 style={{ margin: 0, fontSize: narrow ? 16 : 18, fontWeight: 700 }}>Detail kebocoran: {names.from} → {names.to}</h2>
        <p style={note}>Semua bagian di bawah ikut gerbang yang dipilih di corong.</p>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'stretch' }}>
        <section aria-labelledby="touch-h" style={row('1 1 440px')}><TouchPanel data={data} gate={gate} /></section>
        <section aria-labelledby="timing-h" style={row('1 1 440px')}><TimingPanel gate={gate} /></section>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'stretch' }}>
        <section aria-labelledby="trend-h" style={row('999 1 560px')}><TrendPanel gate={gate} filter={filter} /></section>
        <section aria-labelledby="value-h" style={row('1 1 360px')}><ValuePanel gate={gate} filter={filter} /></section>
      </div>
      <CsAndProducts gate={gate} filter={filter} narrow={narrow} />
    </>
  )
}

function TouchRows({ title, rows, labels, avg, footer }: { title: string, rows: (RatedRow & { key: string })[], labels: Record<string, string>, avg: number | null, footer?: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ fontSize: 12, fontWeight: 600 }}>{title}</div>
      {rows.map(r => {
        const p = ratedPct(r)
        return (
          <div key={r.key} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 190px) minmax(0, 1fr) 56px', gap: 10, alignItems: 'center', fontSize: 13 }}>
            <span style={{ minWidth: 0 }}>{labels[r.key]}<br /><span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{fmtNum(r.masuk)} customer{p == null ? ' · belum dinilai' : ''}</span></span>
            <Bar pct={p ?? 0} color={compareColor(p, avg)} />
            <b style={{ textAlign: 'right' }}>{fmtPct(p)}</b>
          </div>
        )
      })}
      {footer && <p style={note}>{footer}</p>}
    </div>
  )
}

function TouchPanel({ data, gate }: { data: CorongData, gate: Gate }) {
  const ob = gate.touch.onboarding
  const since = data.followup_since ? `Catatan daily tracker baru ada sejak ${fmtDate(data.followup_since)}; customer yang masuk tahap sebelumnya bisa tercatat Tidak ada.` : 'Belum ada catatan daily tracker.'
  return (
    <>
      <div>
        <h3 id="touch-h" style={h3}>Sempat disentuh CS atau tidak?</h3>
        <p style={{ ...note, marginTop: 2 }}>Persen naik per kelompok. Ini hubungan, belum tentu sebab: CS bisa saja lebih rajin ke customer yang memang responsif.</p>
      </div>
      {ob ? (
        <TouchRows title="Onboarding order pertama" rows={ob.rows} avg={gate.pct}
          labels={{ dijalankan: 'Onboarding dijalankan', terjadwal: 'Jadwal ada, belum dijalankan', tanpa_jadwal: 'Tanpa jadwal onboarding' }}
          footer={ob.ignored > 0 ? `${fmtNum(ob.ignored)} customer tidak dihitung: onboarding-nya di-skip, kebanyakan karena sudah order lagi sebelum jadwal.` : undefined} />
      ) : (
        <p style={note}>Onboarding hanya dijadwalkan untuk order pertama, jadi gerbang ini tidak punya data onboarding.</p>
      )}
      <TouchRows title="Catatan follow-up di daily tracker (dalam 90 hari, sebelum order berikutnya)" rows={gate.touch.followup.rows} avg={gate.pct}
        labels={{ ada: 'Ada follow-up', tidak: 'Tidak ada' }} footer={since} />
    </>
  )
}

function TimingPanel({ gate }: { gate: Gate }) {
  const bins = gate.timing.bins
  const total = bins.reduce((a, b) => a + b, 0)
  const max = Math.max(1, ...bins)
  const late = total ? Math.round((100 * (bins[3] + bins[4] + bins[5])) / total) : 0
  const onboarding = gate.gate === 1
  return (
    <>
      <div>
        <h3 id="timing-h" style={h3}>Kapan yang lanjut beli lagi?</h3>
        <p style={{ ...note, marginTop: 2 }}>
          Jeda hari dari order ke-{gate.entry} ke order ke-{gate.target}, {fmtNum(total)} customer.{gate.timing.median != null && ` Median ${gate.timing.median} hari.`}
        </p>
      </div>
      {total === 0 ? <p style={note}>Belum ada customer yang lanjut di gerbang ini.</p> : (
        <>
          <div role="img" aria-label={`Sebaran jeda: ${bins.map((n, i) => `${BIN_LABELS[i]} hari ${fmtNum(n)}`).join(', ')}`}
            style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 8, alignItems: 'end', height: 150 }}>
            {bins.map((n, i) => (
              <div key={i} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', gap: 4, height: '100%' }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>{Math.round((100 * n) / total)}%</span>
                <span style={{ width: '100%', height: `${Math.round((100 * n) / max)}%`, background: onboarding && i < 2 ? 'var(--color-seg-developing-fg)' : 'var(--color-seg-developing)', borderRadius: '4px 4px 0 0' }} />
              </div>
            ))}
          </div>
          <div aria-hidden="true" style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 8, fontSize: 12, color: 'var(--color-text-secondary)', textAlign: 'center', borderTop: '1px solid var(--color-border-strong)', paddingTop: 6 }}>
            {bins.map((n, i) => <span key={i}>{BIN_LABELS[i]} hr<br /><span style={{ color: 'var(--color-text-muted)' }}>{fmtNum(n)}</span></span>)}
          </div>
          {onboarding && (
            <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5, background: 'var(--color-surface-alt)', borderRadius: 8, padding: '8px 10px' }}>
              Jadwal onboarding sekarang H+0, H+15, H+30 (batang biru tua). {late}% customer yang lanjut baru order setelah H+45, saat onboarding sudah selesai.
            </p>
          )}
        </>
      )}
    </>
  )
}

function TrendPanel({ gate, filter }: { gate: Gate, filter: Filter }) {
  const trend = gate.trend
  const max = Math.max(1, ...trend.map(t => t.pct))
  const fromM = filter.from?.slice(0, 7), toM = filter.to?.slice(0, 7)
  const inPeriod = (m: string) => (fromM || toM) ? (!fromM || m >= fromM) && (!toM || m <= toM) : false
  return (
    <>
      <div>
        <h3 id="trend-h" style={h3}>Tren per bulan {gate.gate === 1 ? 'order pertama' : `masuk order ke-${gate.entry}`}</h3>
        <p style={{ ...note, marginTop: 2 }}>Persen naik dalam 90 hari sejak masuk tahap, hanya customer yang sudah lewat 90 hari, jadi tiap bulan dibandingkan dengan waktu yang sama.{(fromM || toM) && ' Bulan di periode terpilih diberi warna.'}</p>
      </div>
      {trend.length === 0 ? <p style={note}>Belum ada bulan yang customernya sudah lewat 90 hari.</p> : (
        <div tabIndex={0} aria-label="Tren per bulan, geser ke samping" style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: Math.max(trend.length * 40, 280), display: 'grid', gridTemplateColumns: `repeat(${trend.length}, minmax(0, 1fr))`, gap: 8, alignItems: 'end', height: 170 }}>
            {trend.map((t, i) => (
              <div key={t.month} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', gap: 4, height: '100%' }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>{fmtPct(t.pct)}</span>
                <span style={{ width: '100%', height: `${Math.round((80 * t.pct) / max)}%`, background: inPeriod(t.month) ? 'var(--color-primary)' : MUTED_BAR, borderRadius: '4px 4px 0 0' }} />
                <span style={{ fontSize: 12 }}>{monthLabel(t.month)}{i === trend.length - 1 ? '*' : ''}</span>
                <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{fmtNum(t.customers)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      <p style={note}>Angka kecil di bawah bulan = jumlah customer. *Bulan terakhir hanya sebagian customer yang sudah lewat 90 hari.</p>
    </>
  )
}

function ValuePanel({ gate, filter }: { gate: Gate, filter: Filter }) {
  const [step, setStep] = useState(5)
  const [preparing, setPreparing] = useState(false)
  const [list, setList] = useState<{ rows: BlastListCustomer[], skipped: number, capped: number } | null>(null)
  const [exporting, setExporting] = useState(false)
  const [blastError, setBlastError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const names = GATE_NAMES[gate.gate]
  const v = gate.value

  async function prepare() {
    setPreparing(true)
    setBlastError(null)
    setDone(null)
    try {
      const { ids, total } = await fetchDropCustomerIds(filter, gate.gate)
      const details = await getBlastListDetails(ids)
      const rows = details.filter(c => isValidPhone(normalizePhone(c.customer_phone ?? '')))
      setList({ rows, skipped: details.length - rows.length, capped: total - ids.length })
    } catch (e) {
      setBlastError(`List belum bisa disiapkan: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setPreparing(false)
    }
  }

  async function save(segmentName: string, csName: string, record: BroadcastChannel | null) {
    if (!list || list.rows.length === 0) return
    setExporting(true)
    setBlastError(null)
    try {
      const segment = segmentName || 'Segmen', cs = csName || 'CS'
      const filename = await exportCorongBlast(list.rows, segment, cs, filter.brand)
      if (!filename) return
      if (record && filter.brand) {
        const d = new Date()
        const label = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
        const members = list.rows.map(c => ({ phone: normalizePhone(c.customer_phone ?? ''), name: c.customer_name ?? null }))
        try {
          await saveBroadcastList({ brand: filter.brand, name: `${cs} - ${segment} ${label}`, csName: cs, date: todayIso(), channel: record, source: 'blast_builder', filename, members })
        } catch (e) {
          setBlastError(`File ${filename} tersimpan, tapi gagal dicatat ke riwayat broadcast: ${e instanceof Error ? e.message : String(e)}. Upload file ini di Cek Broadcast untuk mencatatnya.`)
          return
        }
      }
      setDone(`File ${filename} tersimpan, ${fmtNum(list.rows.length)} customer.${list.skipped ? ` ${fmtNum(list.skipped)} customer tanpa nomor HP valid tidak dimasukkan.` : ''}${list.capped ? ` ${fmtNum(list.capped)} customer drop paling lama tidak masuk karena batas export 100.000; pilih periode yang lebih pendek untuk list sisanya.` : ''}`)
      setList(null)
    } catch (e) {
      setBlastError(`Gagal menyimpan file: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <div>
        <h3 id="value-h" style={h3}>Berapa nilainya</h3>
        {v && <p style={{ ...note, marginTop: 2 }}>Perkiraan satu order berikutnya, pakai rata-rata nilai order customer yang lanjut di gerbang ini (Rp{fmtNum(v.avg_target_value)}). Belum termasuk order setelahnya.</p>}
      </div>
      {!v ? (
        <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>Belum dihitung: gerbang ini belum bisa dinilai karena sebagian besar customer masih berjalan.</p>
      ) : (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Order yang tidak terjadi dari {fmtNum(v.drop)} customer drop</span>
            <span style={{ fontSize: 28, fontWeight: 700, color: DOWN_TEXT }}>{fmtRpShort(v.drop * v.avg_target_value)}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--color-border)', paddingTop: 12 }}>
            <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Kalau persen naik bertambah</span>
            <div role="group" aria-label="Tambahan poin" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {STEPS.map(p => {
                const on = p === step
                return (
                  <button key={p} type="button" aria-pressed={on} onClick={() => setStep(p)} style={{
                    minHeight: 44, padding: '0 12px', borderRadius: 8, fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer',
                    background: on ? 'var(--color-primary-subtle)' : 'var(--color-surface)', border: on ? '2px solid var(--color-primary)' : '1px solid var(--color-border-strong)',
                    color: 'var(--color-text-primary)',
                  }}>+{p} poin</button>
                )
              })}
            </div>
            <span style={{ fontSize: 14 }}>≈ <b>{fmtNum(simulate(v, step).customers)}</b> customer lanjut, <b>{fmtRpShort(simulate(v, step).value)}</b></span>
          </div>
          <button type="button" onClick={prepare} disabled={!filter.brand || preparing || v.drop === 0} style={{
            minHeight: 44, padding: '0 14px', border: 0, borderRadius: 8, fontFamily: 'inherit', fontSize: 13, fontWeight: 600,
            background: 'var(--color-primary)', color: '#FFFFFF', cursor: filter.brand && !preparing ? 'pointer' : 'not-allowed', opacity: filter.brand ? 1 : 0.55,
          }}>{preparing ? 'Menyiapkan list...' : `Buat list blast: ${fmtNum(v.drop)} customer drop`}</button>
          {!filter.brand && <p style={note}>Pilih workspace Amura atau Reglow dulu: list broadcast dicatat per brand.</p>}
          {blastError && <p role="alert" style={{ ...note, color: 'var(--color-danger-text)' }}>{blastError}</p>}
          {done && <p role="status" style={{ ...note, color: 'var(--color-success-text)' }}>{done}</p>}
          {list && (
            list.rows.length === 0 ? (
              <p role="status" style={note}>Tidak ada customer drop dengan nomor HP valid.</p>
            ) : (
              <BlastExportDialog count={list.rows.length} defaultSegment={`Drop ${names.from} ke ${names.to}`} defaultCs=""
                exporting={exporting} error={blastError} onCancel={() => setList(null)} onSave={save} />
            )
          )}
        </>
      )}
    </>
  )
}

function CsAndProducts({ gate, filter, narrow }: { gate: Gate, filter: Filter, narrow: boolean }) {
  const [cs, setCs] = useState<string | null>(null)
  const [csSku, setCsSku] = useState<SkuLists | null>(null)
  const [skuError, setSkuError] = useState<string | null>(null)
  const names = GATE_NAMES[gate.gate]
  const avg = gate.pct

  const load = useCallback(async (name: string) => {
    setCsSku(null)
    setSkuError(null)
    try { setCsSku(await fetchCsSku(filter, gate.gate, name)) } catch (e) { setSkuError(e instanceof Error ? e.message : String(e)) }
  }, [filter, gate.gate])

  useEffect(() => { if (cs) load(cs) }, [cs, load])

  const sku = cs ? csSku : gate.sku
  const th: CSSProperties = { padding: '8px 6px', fontWeight: 600, textAlign: 'right' }
  const td: CSSProperties = { padding: '8px 6px', textAlign: 'right' }

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
      <section aria-labelledby="cs-h" style={{ ...card, flex: '999 1 560px', gap: 10 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <h2 id="cs-h" style={h3}>Per CS: {names.from} → {names.to}</h2>
          <p style={note}>{names.csRule} {narrow ? 'Ketuk' : 'Klik'} nama CS untuk menyaring produk.</p>
        </div>
        <CardTable>
          <div style={{ overflowX: narrow ? 'visible' : 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: narrow ? undefined : 560 }}>
              <thead>
                <tr style={{ color: 'var(--color-text-secondary)', fontSize: 12, borderBottom: '1px solid var(--color-border)' }}>
                  <th scope="col" style={{ ...th, textAlign: 'left' }}>CS</th>
                  <th scope="col" style={th}>Masuk</th>
                  <th scope="col" style={th}>Naik</th>
                  <th scope="col" style={th}>Drop</th>
                  <th scope="col" style={th}>Berjalan</th>
                  <th scope="col" style={th}>% naik</th>
                  <th scope="col" style={{ ...th, textAlign: 'left', width: 150 }}>vs rata-rata {avg == null ? '(belum dinilai)' : fmtPct(avg)}</th>
                </tr>
              </thead>
              <tbody>
                {gate.cs.map(r => {
                  const small = r.masuk < 30
                  const p = ratedPct(r)
                  const on = cs === r.cs
                  const unassigned = r.cs.startsWith('(')
                  return (
                    <tr key={r.cs} style={{ borderBottom: '1px solid var(--color-surface-alt)', background: on ? 'var(--color-primary-subtle)' : undefined }}>
                      <td style={{ padding: 0 }}>
                        <button type="button" aria-pressed={on} onClick={() => setCs(on ? null : r.cs)} style={{
                          display: 'block', width: '100%', minHeight: 44, padding: '10px 6px', border: 0, background: 'transparent', textAlign: 'left', cursor: 'pointer',
                          fontFamily: 'inherit', fontSize: 13, fontWeight: 500, fontStyle: unassigned ? 'italic' : undefined,
                          color: unassigned || small ? 'var(--color-text-secondary)' : 'var(--color-text-primary)',
                        }}>{r.cs}{small ? ' · sampel kecil' : ''}</button>
                      </td>
                      <td style={td}>{fmtNum(r.masuk)}</td>
                      <td style={td}>{fmtNum(r.naik)}</td>
                      <td style={{ ...td, color: DOWN_TEXT, fontWeight: 600 }}>{fmtNum(r.drop)}</td>
                      <td style={{ ...td, color: 'var(--color-text-secondary)' }}>{fmtNum(r.jalan)}</td>
                      <td style={{ ...td, fontWeight: 600 }}>{fmtPct(p)}</td>
                      <td style={{ padding: '8px 6px', minWidth: 100 }}>
                        <div style={{ position: 'relative', width: narrow ? 140 : undefined, marginLeft: narrow ? 'auto' : undefined }}>
                          <Bar pct={p ?? 0} color={compareColor(p, avg)} height={8} />
                          {avg != null && <span aria-hidden="true" style={{ position: 'absolute', top: -3, bottom: -3, left: `${avg}%`, width: 2, background: 'var(--color-text-primary)' }} />}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </CardTable>
        <p style={note}>Garis gelap = rata-rata gerbang. "–" = lebih dari separuh customer CS ini masih berjalan, atau masuk di bawah 30.</p>
      </section>

      <section aria-labelledby="sku-h" style={{ ...card, flex: '1 1 380px', gap: 14 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <h2 id="sku-h" style={h3}>Produk di order {gate.gate === 1 ? 'pertama' : `ke-${gate.entry}`}</h2>
          <p style={note}>{cs ? `CS: ${cs}.` : 'Semua CS.'} Peluang naik per SKU dibanding rata-rata {avg == null ? '(belum dinilai)' : fmtPct(avg)}. Tanpa SKU FREE- dan hadiah, minimal 30 customer yang sudah jelas hasilnya.</p>
        </div>
        {cs && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', padding: '6px 10px', background: 'var(--color-primary-subtle)', borderRadius: 8, fontSize: 12 }}>
            <span>Disaring untuk {cs}.</span>
            <button type="button" onClick={() => setCs(null)} style={{ ...smallBtn, minHeight: 36, fontSize: 12 }}>Semua CS</button>
          </div>
        )}
        {skuError ? <p role="alert" style={{ ...note, color: 'var(--color-danger-text)' }}>Produk belum bisa dimuat: {skuError}</p>
          : !sku ? <p role="status" style={note}>Memuat produk...</p>
          : <SkuPanel sku={sku} />}
      </section>
    </div>
  )
}

function SkuPanel({ sku }: { sku: SkuLists }) {
  const all = [...sku.up, ...sku.down]
  const maxD = Math.max(1, ...all.map(s => Math.abs(s.delta)))
  const list = (rows: typeof sku.up, color: string, text: string) => rows.map(s => (
    <div key={s.sku} style={{ display: 'grid', gridTemplateColumns: '110px minmax(0, 1fr) 72px', gap: 10, alignItems: 'center', fontSize: 13, minHeight: 28 }}>
      <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, overflowWrap: 'anywhere' }}>{s.sku}</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <span style={{ height: 8, width: `${Math.max(4, (60 * Math.abs(s.delta)) / maxD)}%`, background: color, borderRadius: 3, flex: 'none' }} />
        <span style={{ fontSize: 12, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{fmtPct(s.pct)} · {fmtNum(s.customers)} cust</span>
      </span>
      <span style={{ textAlign: 'right', fontWeight: 600, color: text }}>{s.delta >= 0 ? '+' : '−'}{Math.abs(s.delta).toFixed(1).replace('.', ',')} poin</span>
    </div>
  ))
  return (
    <>
      {all.length === 0 ? (
        <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>Belum ada SKU yang bisa dinilai di sini: customernya kurang dari 30 atau sebagian besar masih berjalan.</p>
      ) : (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <h3 style={{ ...h3, fontSize: 13, color: UP_TEXT }}>Bikin beli lagi</h3>
            {sku.up.length ? list(sku.up, UP, UP_TEXT) : <p style={note}>Tidak ada SKU di atas rata-rata.</p>}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, borderTop: '1px solid var(--color-border)', paddingTop: 12 }}>
            <h3 style={{ ...h3, fontSize: 13, color: DOWN_TEXT }}>Sebelum drop</h3>
            {sku.down.length ? list(sku.down, DOWN, DOWN_TEXT) : <p style={note}>Tidak ada SKU di bawah rata-rata.</p>}
          </div>
        </>
      )}
      {sku.hidden.length > 0 && (
        <p style={{ ...note, borderTop: '1px solid var(--color-border)', paddingTop: 10 }}>
          Belum dinilai (lebih dari separuh masih berjalan): {sku.hidden.map(h => `${h.sku} (${fmtNum(h.jalan)} dari ${fmtNum(h.customers)} masih berjalan)`).join(', ')}.
        </p>
      )}
    </>
  )
}
