// Retur Harian per CS (khusus web, tidak ada di desktop): tabel review harian di tab Analitik
// Return Alert. Definisi: docs/superpowers/specs/2026-12-05-retur-harian-per-cs-design.md.
import { useEffect, useState, type CSSProperties } from 'react'
import { ChevronLeft, ChevronRight, TrendingUp, X } from 'lucide-react'
import DatePicker from './DatePicker'
import { Skeleton } from './Skeleton'
import { cardStyle } from '../lib/styles'
import { useNarrow } from '../lib/useNarrow'
import type { Brand } from '../lib/brandStore'
import {
  getReturnDailyOrders, getReturnDailyPerCs, dayLabel, fmtBaseline, fmtRpShort, shiftDate, wibDate, PART_LABEL,
  type DailyCell, type DailyCsRow, type DailyOrders, type DailyPart, type DailyPerCs,
} from '../lib/returnDailyPerCs'

const COLS: { part: DailyPart, key: 'total' | 'own' | 'csNew' }[] = [
  { part: 'total', key: 'total' },
  { part: 'own', key: 'own' },
  { part: 'csnew', key: 'csNew' },
]

const navBtn: CSSProperties = {
  width: 34, height: 34, display: 'flex', alignItems: 'center', justifyContent: 'center',
  border: '1px solid var(--color-border)', borderRadius: 9, background: 'var(--color-surface)',
  color: 'var(--color-text-secondary)', cursor: 'pointer',
}

const th: CSSProperties = {
  textAlign: 'left', padding: '8px 10px', fontSize: 11.5, fontWeight: 600, color: 'var(--color-text-muted)',
  borderBottom: '1px solid var(--color-border)', whiteSpace: 'nowrap',
}

const td: CSSProperties = { padding: '8px 10px', borderBottom: '1px solid var(--color-border)', verticalAlign: 'top' }

function rupiah(n: number | null): string {
  return n === null ? '-' : 'Rp ' + Math.round(n).toLocaleString('id-ID')
}

function Cell({ cell, active, onClick, label }: { cell: DailyCell, active: boolean, onClick: () => void, label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${label}: ${cell.count} retur senilai ${fmtRpShort(cell.value)}, biasanya ${fmtBaseline(cell.baseline)} per hari${cell.rising ? ', naik' : ''}`}
      style={{
        display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2, width: '100%',
        padding: '6px 8px', borderRadius: 9, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
        border: `1px solid ${active ? 'var(--color-primary)' : 'transparent'}`,
        background: active ? 'var(--color-primary-subtle)' : cell.rising ? 'var(--color-danger-subtle)' : 'transparent',
      }}
    >
      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ fontSize: 17, fontWeight: 700, color: cell.count ? 'var(--color-text-primary)' : 'var(--color-text-muted)' }}>{cell.count}</span>
        {cell.rising && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, fontWeight: 700, color: 'var(--color-danger-text)' }}>
            <TrendingUp size={12} /> Naik
          </span>
        )}
      </span>
      {cell.count > 0 && (
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>{fmtRpShort(cell.value)}</span>
      )}
      <span style={{ fontSize: 11, color: cell.rising ? 'var(--color-text-secondary)' : 'var(--color-text-muted)', whiteSpace: 'nowrap' }}>biasa {fmtBaseline(cell.baseline)}/hari</span>
    </button>
  )
}

function Ratio({ r }: { r: DailyCsRow['ratio30'] }) {
  return (
    <span
      title={`Order 14–44 hari sebelum tanggal ini: ${r.returns} retur dari ${r.orders} order`}
      style={{ fontSize: 13, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}
    >
      {r.pct === null ? '-' : `${r.pct.toFixed(1).replace('.', ',')}%`}
    </span>
  )
}

function Chips({ title, items }: { title: string, items: { label: string, count: number }[] }) {
  if (!items.length) return null
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
      <span style={{ fontSize: 12, color: 'var(--color-text-muted)', minWidth: 92 }}>{title}</span>
      {items.map(i => (
        <span key={i.label} style={{ fontSize: 12, padding: '3px 9px', borderRadius: 999, background: 'var(--color-surface-alt)', color: 'var(--color-text-primary)', border: '1px solid var(--color-border)' }}>
          {i.label} · <b>{i.count}</b>
        </span>
      ))}
    </div>
  )
}

function Detail({ brand, date, cs, part, onClose }: { brand: Brand, date: string, cs: string, part: DailyPart, onClose: () => void }) {
  const narrow = useNarrow()
  const [data, setData] = useState<DailyOrders | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let live = true
    setData(null)
    setError(false)
    getReturnDailyOrders(brand, date, cs, part)
      .then(d => { if (live) setData(d) })
      .catch(() => { if (live) setError(true) })
    return () => { live = false }
  }, [brand, date, cs, part])

  return (
    <div style={{ marginTop: 14, padding: 14, borderRadius: 12, border: '1px solid var(--color-border)', background: 'var(--color-bg)' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>{cs} · {PART_LABEL[part]}</div>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
            Retur yang pertama tercatat: {dayLabel(date)}
            {data && data.orders.length > 0 && <> · {data.orders.length} order senilai <b style={{ color: 'var(--color-text-primary)' }}>{rupiah(data.orders.reduce((a, o) => a + (o.total ?? 0), 0))}</b></>}
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Tutup detail" style={{ ...navBtn, width: 30, height: 30 }}><X size={15} /></button>
      </div>

      {error ? (
        <div style={{ fontSize: 13, color: 'var(--color-danger-text)' }}>Gagal memuat daftar order.</div>
      ) : !data ? (
        <Skeleton style={{ height: 120, borderRadius: 10 }} />
      ) : data.orders.length === 0 ? (
        <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Tidak ada retur di sel ini.</div>
      ) : (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
            <Chips title="Alasan terbanyak" items={data.top_reasons} />
            <Chips title="Kurir terbanyak" items={data.top_couriers} />
          </div>
          {narrow ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {data.orders.map((o, i) => (
                <div key={`${o.order_id}-${i}`} style={{ padding: 10, borderRadius: 10, background: 'var(--color-surface)', border: '1px solid var(--color-border)', fontSize: 12.5, color: 'var(--color-text-secondary)', display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <b style={{ color: 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>{o.customer_name ?? '-'}</b>
                    <span style={{ whiteSpace: 'nowrap' }}>{rupiah(o.total)}</span>
                  </div>
                  <div style={{ overflowWrap: 'anywhere' }}>{o.order_id ?? '-'} · order {o.order_date ?? '-'} · {o.courier}</div>
                  <div>{PART_LABEL[o.part]} · CS New {o.cs_new_name || '-'} · Retensi {o.cs_retention_name || '-'}</div>
                  <div style={{ color: 'var(--color-text-primary)' }}>{o.reason ?? '(tanpa alasan)'} <span style={{ color: 'var(--color-text-muted)' }}>· {o.categories}</span></div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5, color: 'var(--color-text-secondary)' }}>
                <thead>
                  <tr>
                    {['Order', 'Pelanggan', 'Bagian', 'CS New', 'CS Retensi', 'Kurir', 'Alasan', 'Status alert', 'Tgl order', 'Alert pertama', 'Total'].map(h => <th key={h} style={th}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {data.orders.map((o, i) => (
                    <tr key={`${o.order_id}-${i}`}>
                      <td style={{ ...td, whiteSpace: 'nowrap' }}>{o.order_id ?? '-'}</td>
                      <td style={{ ...td, color: 'var(--color-text-primary)' }}>{o.customer_name ?? '-'}</td>
                      <td style={{ ...td, whiteSpace: 'nowrap' }}>{PART_LABEL[o.part]}</td>
                      <td style={td}>{o.cs_new_name || '-'}</td>
                      <td style={td}>{o.cs_retention_name || '-'}</td>
                      <td style={td}>{o.courier}</td>
                      <td style={{ ...td, color: 'var(--color-text-primary)' }}>{o.reason ?? '(tanpa alasan)'}</td>
                      <td style={td}>{o.categories}</td>
                      <td style={{ ...td, whiteSpace: 'nowrap' }}>{o.order_date ?? '-'}</td>
                      <td style={{ ...td, whiteSpace: 'nowrap' }}>{o.first_alert_at}</td>
                      <td style={{ ...td, whiteSpace: 'nowrap', textAlign: 'right' }}>{rupiah(o.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default function ReturnDailyPerCs({ brand }: { brand: Brand }) {
  const narrow = useNarrow()
  const today = wibDate(0)
  const [date, setDate] = useState(() => wibDate(-1))
  const [data, setData] = useState<DailyPerCs | null>(null)
  const [error, setError] = useState(false)
  const [pick, setPick] = useState<{ cs: string, part: DailyPart } | null>(null)

  useEffect(() => {
    let live = true
    setData(null)
    setError(false)
    setPick(null)
    getReturnDailyPerCs(brand, date)
      .then(d => { if (live) setData(d) })
      .catch(() => { if (live) setError(true) })
    return () => { live = false }
  }, [brand, date])

  function choose(cs: string, part: DailyPart) {
    setPick(p => (p && p.cs === cs && p.part === part ? null : { cs, part }))
  }

  const dayCount = data?.rows.reduce((a, r) => a + r.total.count, 0) ?? 0
  const dayValue = data?.rows.reduce((a, r) => a + r.total.value, 0) ?? 0
  const rising = data?.rows.filter(r => r.total.rising || r.own.rising || r.csNew.rising).length ?? 0

  return (
    <div style={{ ...cardStyle, padding: narrow ? 14 : 18, marginBottom: 14 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 6 }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)' }}>Retur harian per CS</div>
          <div style={{ fontSize: 12.5, color: 'var(--color-text-secondary)' }}>
            {dayLabel(date)}
            {data && dayValue > 0 && <> · {dayCount} retur senilai <b style={{ color: 'var(--color-text-primary)' }}>{fmtRpShort(dayValue)}</b></>}
            {data && rising > 0 && <span style={{ color: 'var(--color-danger-text)', fontWeight: 600 }}> · {rising} CS naik</span>}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button type="button" style={navBtn} aria-label="Hari sebelumnya" onClick={() => setDate(d => shiftDate(d, -1))}><ChevronLeft size={16} /></button>
          <DatePicker value={date} onChange={v => v && setDate(v > today ? today : v)} style={{ height: 34, width: 168 }} />
          <button
            type="button"
            style={{ ...navBtn, opacity: date >= today ? 0.4 : 1, cursor: date >= today ? 'default' : 'pointer' }}
            aria-label="Hari berikutnya"
            disabled={date >= today}
            onClick={() => setDate(d => shiftDate(d, 1))}
          ><ChevronRight size={16} /></button>
        </div>
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--color-text-muted)', marginBottom: 12 }}>
        Hari = tanggal retur pertama tercatat. Naik = minimal 3 retur dan minimal 2× rata-rata harian 30 hari sebelumnya. Klik angka untuk melihat ordernya.
      </div>

      {error ? (
        <div style={{ fontSize: 13, color: 'var(--color-danger-text)' }}>Gagal memuat retur harian.</div>
      ) : !data ? (
        <Skeleton style={{ height: 180, borderRadius: 12 }} />
      ) : data.rows.length === 0 ? (
        <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Belum ada akun CS aktif untuk brand ini.</div>
      ) : narrow ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {data.rows.map(r => (
            <div key={r.cs} style={{ padding: 10, borderRadius: 12, border: '1px solid var(--color-border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>{r.cs}</span>
                <span style={{ fontSize: 11.5, color: 'var(--color-text-muted)', whiteSpace: 'nowrap' }}>Rasio 30 hari <Ratio r={r.ratio30} /></span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 4 }}>
                {COLS.map(c => (
                  <div key={c.part}>
                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)', paddingLeft: 8 }}>{PART_LABEL[c.part]}</div>
                    <Cell cell={r[c.key]} label={`${r.cs} ${PART_LABEL[c.part]}`} active={pick?.cs === r.cs && pick.part === c.part} onClick={() => choose(r.cs, c.part)} />
                  </div>
                ))}
              </div>
              {pick?.cs === r.cs && <Detail brand={brand} date={date} cs={pick.cs} part={pick.part} onClose={() => setPick(null)} />}
            </div>
          ))}
        </div>
      ) : (
        <>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={th}>CS</th>
                  {COLS.map(c => <th key={c.part} style={th}>{PART_LABEL[c.part]}</th>)}
                  <th style={th} title="Persen retur order 14–44 hari sebelum tanggal ini (paket sudah selesai dikirim)">Rasio 30 hari</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map(r => (
                  <tr key={r.cs}>
                    <td style={{ ...td, fontSize: 13.5, fontWeight: 600, color: 'var(--color-text-primary)', verticalAlign: 'middle' }}>{r.cs}</td>
                    {COLS.map(c => (
                      <td key={c.part} style={{ ...td, padding: '4px 6px', width: '20%' }}>
                        <Cell cell={r[c.key]} label={`${r.cs} ${PART_LABEL[c.part]}`} active={pick?.cs === r.cs && pick.part === c.part} onClick={() => choose(r.cs, c.part)} />
                      </td>
                    ))}
                    <td style={{ ...td, verticalAlign: 'middle' }}><Ratio r={r.ratio30} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pick && <Detail brand={brand} date={date} cs={pick.cs} part={pick.part} onClose={() => setPick(null)} />}
        </>
      )}
    </div>
  )
}
