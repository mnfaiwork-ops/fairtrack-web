import { useEffect, useState } from 'react'
import { Download, Calendar } from 'lucide-react'
import {
  getLaporanOnboarding, getLaporanFollowUp, getLaporanTracker, getLaporanReturnAlert,
  getLaporanSegmentasi, getLaporanTodo, exportToXLSX, getCompletionRate,
} from '../lib/laporanQueries'
import Select from '../../components/Select'
import DatePicker from '../../components/DatePicker'
import { cardStyle, ghostBtnStyle } from '../../lib/styles'
import CardTable from '../components/mobile/CardTable'

const REPORTS = [
  { key: 'onboarding', label: 'A. Onboarding' },
  { key: 'followup', label: 'B. Follow Up Manual' },
  { key: 'tracker', label: 'C. Daily Tracker' },
  { key: 'return_alert', label: 'D. Return Alert' },
  { key: 'segmentasi', label: 'E. Segmentasi & RFM' },
  { key: 'todo', label: 'F. To Do' },
] as const
type ReportKey = typeof REPORTS[number]['key']
// Web: "Export .db ke Lead" tidak dibawa. Data CS sudah ada di server yang sama dengan Lead.
type ActiveKey = ReportKey

function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

function Chip({ label, value }: { label: string, value: string | number }) {
  return (
    <div style={{ padding: '8px 14px', borderRadius: 10, background: 'var(--color-surface-alt)' }}>
      <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--color-text-primary)' }}>{value}</div>
    </div>
  )
}

function ReportPanel({ report, dateFrom, dateTo, brand }: { report: ReportKey, dateFrom: string, dateTo: string, brand: 'amura' | 'reglow' | '' }) {
  const [rows, setRows] = useState<unknown[]>([])
  const [completion, setCompletion] = useState<{ total: number, done: number, rate: number } | null>(null)
  const [loading, setLoading] = useState(true)
  const filters = { dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, brand: brand || undefined }

  useEffect(() => {
    setLoading(true)
    ;(async () => {
      if (report === 'onboarding') { setRows(await getLaporanOnboarding(filters)); setCompletion(await getCompletionRate('onboarding')) }
      else if (report === 'followup') { setRows(await getLaporanFollowUp(filters)); setCompletion(await getCompletionRate('follow_ups')) }
      else if (report === 'tracker') { setRows(await getLaporanTracker(filters)); setCompletion(null) }
      else if (report === 'return_alert') { setRows(await getLaporanReturnAlert(filters)); setCompletion(null) }
      else if (report === 'segmentasi') { setRows(await getLaporanSegmentasi(filters)); setCompletion(null) }
      else { setRows(await getLaporanTodo(filters)); setCompletion(null) }
      setLoading(false)
    })()
  }, [report, dateFrom, dateTo, brand])

  async function handleExport() {
    const filename = `laporan_${report}_${new Date().toISOString().slice(0, 10)}.xlsx`
    await exportToXLSX(rows as Record<string, unknown>[], filename, report)
  }

  if (loading) return <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-secondary)' }}>Memuat...</div>

  return (
    <div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
        <Chip label="Total" value={rows.length} />
        {completion && <Chip label="Completion Rate" value={`${completion.rate}%`} />}
        {completion && <Chip label="Selesai" value={completion.done} />}
      </div>

      <div style={{ ...cardStyle, padding: 4, marginBottom: 12, overflowX: 'auto' }}>
        {rows.length === 0 ? (
          <div style={{ padding: 32, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Tidak ada data.</div>
        ) : report === 'onboarding' || report === 'followup' ? (
          <Table headers={['Customer', 'HP', 'Stage', 'Jatuh Tempo', 'Status']} rows={(rows as any[]).map(r => [r.customer_name, r.customer_phone, `Day ${r.stage}`, r.scheduled_date?.slice(0, 10), r.status])} />
        ) : report === 'tracker' ? (
          <Table headers={['Tanggal', 'Customer', 'HP', 'Channel', 'Status']} rows={(rows as any[]).map(r => [r.track_date, r.customer_name, r.customer_phone, r.channel, r.status])} />
        ) : report === 'return_alert' ? (
          <Table headers={['Customer', 'HP', 'Kategori', 'Total', 'Ditangani']} rows={(rows as any[]).map(r => [r.customer_name, r.customer_phone, r.category, rupiah(r.total ?? 0), r.is_handled ? 'Ya' : 'Belum'])} />
        ) : report === 'segmentasi' ? (
          <Table headers={['Segmen', 'Jumlah', 'Persentase', 'Avg Spend']} rows={(rows as any[]).map(r => [r.segment, r.count, `${r.percentage}%`, rupiah(r.avg_spend)])} />
        ) : (
          <Table headers={['Judul', 'Deadline', 'Prioritas', 'Status', 'Jumlah Customer']} rows={(rows as any[]).map(r => [r.title, r.deadline ?? '—', r.priority, r.status, r.customer_count])} />
        )}
      </div>

      <button onClick={handleExport} disabled={rows.length === 0} style={{ ...ghostBtnStyle, opacity: rows.length === 0 ? 0.5 : 1 }}>
        <Download size={14} /> Export .xlsx
      </button>
    </div>
  )
}

function Table({ headers, rows }: { headers: string[], rows: unknown[][] }) {
  return (
    <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
      <thead>
        <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
          {headers.map(h => <th key={h} style={{ padding: '8px 10px', fontWeight: 600 }}>{h}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} style={{ borderTop: '1px solid var(--color-border)' }}>
            {row.map((cell, j) => <td key={j} style={{ padding: '10px' }}>{String(cell)}</td>)}
          </tr>
        ))}
      </tbody>
    </table></CardTable>
  )
}

export default function Laporan() {
  const [active, setActive] = useState<ActiveKey>('onboarding')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [brand, setBrand] = useState<'amura' | 'reglow' | ''>('')

  return (
    // Web: flexWrap + basis 320 px supaya di HP daftar laporan pindah ke atas, bukan menjepit isi.
    <div style={{ display: 'flex', gap: 20, alignItems: 'flex-start', flexWrap: 'wrap' }}>
      <div style={{ ...cardStyle, width: 'min(220px, calc(100vw - 32px))', flexShrink: 0, padding: 12 }}>
        <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-muted)', padding: '6px 12px 10px' }}>Jenis Laporan</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {REPORTS.map(r => (
            <button key={r.key} onClick={() => setActive(r.key)} style={{
              textAlign: 'left', padding: '10px 12px', borderRadius: 9, border: 'none', cursor: 'pointer', fontFamily: 'inherit',
              fontSize: 13, fontWeight: active === r.key ? 600 : 500,
              background: active === r.key ? 'var(--color-primary-subtle)' : 'transparent',
              color: active === r.key ? 'var(--color-primary)' : 'var(--color-text-secondary)',
            }}>{r.label}</button>
          ))}
        </div>
      </div>

      <div style={{ flex: '1 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ ...cardStyle, padding: 14, display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
              <Calendar size={12} /> Rentang Tanggal
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <DatePicker value={dateFrom} onChange={setDateFrom} style={{ height: 38, width: 150 }} />
              <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>s/d</span>
              <DatePicker value={dateTo} onChange={setDateTo} style={{ height: 38, width: 150 }} />
            </div>
          </div>
          <Select value={brand} onChange={v => setBrand(v as 'amura' | 'reglow' | '')} style={{ height: 38, width: 140 }}>
            <option value="">Semua Brand</option>
            <option value="amura">Amura</option>
            <option value="reglow">Reglow</option>
          </Select>
        </div>

        <ReportPanel report={active} dateFrom={dateFrom} dateTo={dateTo} brand={brand} />
      </div>
    </div>
  )
}
