import { useEffect, useState, useSyncExternalStore } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { getFollowUpBulanan, FOLLOW_UP_BULANAN_PAGE_SIZE, type FollowUpBulananRow, type FollowUpBulananMode } from '../lib/followUpBulananQueries'
import { exportToXLSX } from '../lib/laporanQueries'
import { getDB } from '../lib/db'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import Select from '../components/Select'
import CustomerDrawer from '../components/CustomerDrawer'
import { SkeletonTableRows } from '../components/Skeleton'
import { cardStyle } from '../lib/styles'
import ExportXlsxButton from '../components/ExportXlsxButton'
import CardTable from '../components/mobile/CardTable'
// khusus web: tab Jatuh Tempo Siklus, kolom Segmen dan CP Terakhir
import {
  FollowUpViewTabs, SegmenCell, CpCell, SiklusCell, JatuhTempoCell, exportExtra, jatuhTempoSubtitle, todayYmd,
  getLeadJatuhTempo, withLeadExtra, type FollowUpView, type FollowUpBulananSubMode, type FollowUpExtraFields,
} from '../lib/followUpBulananExtra' // khusus web

type Row = FollowUpBulananRow & FollowUpExtraFields
type ViewMode = FollowUpBulananMode | 'jatuh_tempo'

// khusus web: data per tab, baris desktop ditempeli segmen + CP terakhir
async function loadRows(mode: ViewMode, month: string, brand: 'amura' | 'reglow' | undefined, cs: string | undefined, page: number, pageSize = FOLLOW_UP_BULANAN_PAGE_SIZE): Promise<{ rows: Row[], total: number }> {
  if (mode === 'jatuh_tempo') return getLeadJatuhTempo(month, brand, cs, page, pageSize)
  const r = await getFollowUpBulanan(mode, month, brand, cs, page, pageSize)
  return { rows: await withLeadExtra(r.rows, brand), total: r.total }
}

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
]

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${MONTH_NAMES[m - 1]} ${y}`
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`
}

// Next month is included (i = -1) so the team can already look at next month's cohort while
// still in the current one — e.g. checking Agustus while bulan berjalan is Juli.
function last12Months(): { value: string, label: string }[] {
  const now = new Date()
  const out: { value: string, label: string }[] = []
  for (let i = -1; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const value = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`
    out.push({ value, label: monthLabel(value) })
  }
  return out
}

function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

export default function FollowUpBulanan() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [view, setView] = useState<FollowUpView>('bulanan')
  const [sub, setSub] = useState<FollowUpBulananSubMode>('berjalan')
  const mode: ViewMode = view === 'jatuh_tempo' ? 'jatuh_tempo' : sub
  const today = todayYmd()
  const [month, setMonth] = useState(() => {
    const now = new Date()
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`
  })
  const [cs, setCs] = useState<string | null>(null)
  const started = cs !== null
  const [csOptions, setCsOptions] = useState<string[]>([])
  const [rows, setRows] = useState<Row[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(false)
  const [detailId, setDetailId] = useState<number | null>(null)

  useEffect(() => {
    setCs(null)
    if (!brand) { setCsOptions([]); return }
    (async () => {
      const d = getDB()
      const result = await d.select<{ name: string }[]>(
        `SELECT cs_retention_name as name FROM orders WHERE cs_retention_name IS NOT NULL AND brand=$1 AND order_at >= date('now','-12 months')
         GROUP BY cs_retention_name HAVING COUNT(*) >= 5
         UNION SELECT DISTINCT cs_retention_name as name FROM cs_new_mappings WHERE is_active=1 AND brand=$1`,
        [brand]
      )
      setCsOptions(result.map(r => r.name).filter(Boolean).sort())
    })()
  }, [brand])

  useEffect(() => { setPage(0) }, [mode, month, brand, cs])

  useEffect(() => {
    if (cs === null) return
    let cancelled = false
    setLoading(true)
    loadRows(mode, month, brand ?? undefined, cs || undefined, page).then(r => {
      if (cancelled) return
      setRows(r.rows)
      setTotal(r.total)
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [mode, month, brand, cs, page])

  const pageCount = Math.max(1, Math.ceil(total / FOLLOW_UP_BULANAN_PAGE_SIZE))

  async function handleExport() {
    if (cs === null) return
    const { rows: allRows } = await loadRows(mode, month, brand ?? undefined, cs || undefined, 0, Math.max(total, 1))
    const data = allRows.map(r => ({
      Nama: r.customer_name, HP: r.customer_phone, CS: r.cs,
      ...(mode === 'berjalan' ? { Tipe: r.tipe === 'lama' ? 'Lama' : '1x Beli' } : {}),
      'Tanggal Beli': r.tanggal_beli?.slice(0, 10) ?? '—',
      ...(mode !== 'sebelumnya' ? { Status: r.closing_date ? `Sudah Beli (${r.closing_date.slice(0, 10)})` : 'Belum Beli' } : {}),
      ...exportExtra(r, view),
      'Jenis Barang': r.jenis_barang,
      'Harga Terakhir': r.harga_terakhir,
    }))
    await exportToXLSX(data, `follow_up_bulanan_${mode}_${month}.xlsx`, mode)
  }

  const months = last12Months()
  const subtitle = mode === 'jatuh_tempo' ? jatuhTempoSubtitle(monthLabel(month)) : mode === 'berjalan'
    ? `Semua yang beli di ${monthLabel(shiftMonth(month, -1))} — status pembelian di ${monthLabel(month)}`
    : `Terakhir beli di ${monthLabel(shiftMonth(month, -2))}`

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <FollowUpViewTabs view={view} setView={setView} sub={sub} setSub={setSub} />

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <Select value={month} onChange={setMonth} style={{ width: 170 }}>
          {months.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
        </Select>
        <Select value={cs ?? '__unselected__'} onChange={setCs} style={{ width: 200 }} searchable placeholder="Pilih CS">
          <option value="">Semua CS</option>
          {csOptions.map(c => <option key={c} value={c}>{c}</option>)}
        </Select>
      </div>

      {started && <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{subtitle}</div>}

      <div style={{ ...cardStyle, padding: 4, overflowX: 'auto' }}>
        {!started ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Pilih CS dulu untuk memuat data.</div>
        ) : !loading && rows.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Tidak ada data.</div>
        ) : (
          <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Nama</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>HP</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>CS</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Segmen</th>
                {mode === 'berjalan' && <th style={{ padding: '8px 10px', fontWeight: 600 }}>Tipe</th>}
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>{mode === 'jatuh_tempo' ? 'Beli Terakhir' : 'Tanggal Beli'}</th>
                {mode === 'jatuh_tempo' && <th style={{ padding: '8px 10px', fontWeight: 600 }}>Siklus</th>}
                {mode === 'jatuh_tempo' && <th style={{ padding: '8px 10px', fontWeight: 600 }}>Jatuh Tempo</th>}
                {mode === 'berjalan' && <th style={{ padding: '8px 10px', fontWeight: 600 }}>Status</th>}
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>CP Terakhir</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Jenis Barang</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Harga Terakhir</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}></th>
              </tr>
            </thead>
            <tbody>
              {loading ? <SkeletonTableRows cols={mode === 'sebelumnya' ? 8 : 10} /> : rows.map(r => (
                <tr key={r.customer_id} style={{ borderTop: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '10px', fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.customer_name}</td>
                  <td className="font-mono" style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.customer_phone}</td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.cs ?? '—'}</td>
                  <SegmenCell r={r} />
                  {mode === 'berjalan' && (
                    <td style={{ padding: '10px' }}>
                      <span style={{
                        padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700,
                        background: r.tipe === 'lama' ? 'var(--color-primary-subtle)' : 'var(--color-success-subtle)',
                        color: r.tipe === 'lama' ? 'var(--color-primary)' : 'var(--color-success)',
                      }}>{r.tipe === 'lama' ? 'Lama' : '1x Beli'}</span>
                    </td>
                  )}
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>{r.tanggal_beli?.slice(0, 10) ?? '—'}</td>
                  {mode === 'jatuh_tempo' && <SiklusCell r={r} />}
                  {mode === 'jatuh_tempo' && <JatuhTempoCell r={r} today={today} />}
                  {mode === 'berjalan' && (
                    <td style={{ padding: '10px' }}>
                      <span style={{
                        padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700,
                        background: r.closing_date ? 'var(--color-success-subtle)' : 'var(--color-warning-subtle)',
                        color: r.closing_date ? 'var(--color-success)' : 'var(--color-warning)',
                      }}>{r.closing_date ? `Sudah Beli (${r.closing_date.slice(0, 10)})` : 'Belum Beli'}</span>
                    </td>
                  )}
                  <CpCell r={r} />
                  <td style={{ padding: '10px', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.jenis_barang ?? ''}>{r.jenis_barang}</td>
                  <td style={{ padding: '10px' }}>{r.harga_terakhir != null ? rupiah(r.harga_terakhir) : '—'}</td>
                  <td style={{ padding: '10px' }}>
                    <button onClick={() => setDetailId(r.customer_id)} style={{
                      border: '1px solid var(--color-border)', background: 'var(--color-surface)', borderRadius: 8, padding: '5px 10px',
                      fontSize: 12, fontWeight: 600, color: 'var(--color-text-primary)', cursor: 'pointer', fontFamily: 'inherit',
                    }}>Detail</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></CardTable>
        )}
      </div>

      {started && !loading && rows.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--color-text-secondary)' }}>
          <span>
            {page * FOLLOW_UP_BULANAN_PAGE_SIZE + 1}–{page * FOLLOW_UP_BULANAN_PAGE_SIZE + rows.length} dari {total}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0} style={{
              display: 'flex', alignItems: 'center', gap: 4, height: 32, padding: '0 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
              cursor: page === 0 ? 'default' : 'pointer', fontFamily: 'inherit',
              border: '1px solid var(--color-border)', background: 'var(--color-surface)',
              color: page === 0 ? 'var(--color-text-muted)' : 'var(--color-text-primary)', opacity: page === 0 ? 0.5 : 1,
            }}><ChevronLeft size={14} />Prev</button>
            <span>Hal</span>
            <input
              type="number" min={1} max={pageCount} value={page + 1}
              onChange={e => {
                const n = Number(e.target.value)
                if (n >= 1 && n <= pageCount) setPage(n - 1)
              }}
              style={{
                width: 48, height: 32, textAlign: 'center', borderRadius: 8, fontSize: 12, fontFamily: 'inherit',
                border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text-primary)',
              }}
            />
            <span>/ {pageCount}</span>
            <button onClick={() => setPage(p => Math.min(pageCount - 1, p + 1))} disabled={page >= pageCount - 1} style={{
              display: 'flex', alignItems: 'center', gap: 4, height: 32, padding: '0 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
              cursor: page >= pageCount - 1 ? 'default' : 'pointer', fontFamily: 'inherit',
              border: '1px solid var(--color-border)', background: 'var(--color-surface)',
              color: page >= pageCount - 1 ? 'var(--color-text-muted)' : 'var(--color-text-primary)', opacity: page >= pageCount - 1 ? 0.5 : 1,
            }}>Next<ChevronRight size={14} /></button>
          </div>
        </div>
      )}

      <ExportXlsxButton onExport={handleExport} disabled={rows.length === 0} style={{}} />

      {detailId && <CustomerDrawer id={detailId} onClose={() => setDetailId(null)} />}
    </div>
  )
}
