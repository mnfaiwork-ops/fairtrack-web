import { useEffect, useState } from 'react'
import { Info, X, ChevronLeft, ChevronRight, Search, Download } from 'lucide-react'
import {
  getWinbackList, markWinbackDone, markWinbackSkip, winbackKey,
  type WinbackRow, type WinbackKey,
} from '../lib/winbackQueries'
import type { ScheduleStatus } from '../lib/scheduleQueries'
import type { TrackerStatus } from '../lib/trackerQueries'
import { WINBACK_DAYS } from '../lib/checkpoints'
import MarkDoneDialog from './MarkDoneDialog'
import SkipDialog from './SkipDialog'
import PhoneCopyButton from './PhoneCopyButton'
import { FilterBar, StatusFilter, ResetFilterButton, FILTER_HEIGHT } from './ListFilters'
import { cardStyle, infoBoxStyle, inputStyle, ghostBtnStyle } from '../../lib/styles'
import { exportToXLSX } from '../../lib/laporanQueries'
import { getCurrentUser } from '../../lib/db'
import { todayStr } from '../lib/trackerQueries'

const PAGE_SIZE = 50

const STATUS_BADGE: Record<ScheduleStatus, { label: string, bg: string, color: string }> = {
  belum: { label: 'Belum', bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' },
  sudah: { label: 'Sudah', bg: 'var(--color-success-subtle)', color: 'var(--color-success)' },
  skip: { label: 'Skip', bg: 'var(--color-warning-subtle)', color: 'var(--color-warning)' },
}

function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

function brandLabel(b: string | null): string {
  if (b === 'amura') return 'Amura'
  if (b === 'reglow') return 'Reglow'
  return b ?? '—'
}

const th = { padding: '8px 10px', fontWeight: 600, whiteSpace: 'nowrap' as const }
const td = { padding: '10px' }
const tdSub = { padding: '10px', color: 'var(--color-text-secondary)' }

export default function WinbackTab() {
  const [statuses, setStatuses] = useState<ScheduleStatus[]>(['belum'])
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState<WinbackRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [markDone, setMarkDone] = useState<WinbackKey[] | null>(null)
  const [skip, setSkip] = useState<WinbackKey[] | null>(null)
  const [exporting, setExporting] = useState(false)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      setRows(await getWinbackList())
    } catch (e) {
      setError(String(e))
      setRows([])
    }
    setSelected(new Set())
    setPage(1)
    setLoading(false)
  }

  useEffect(() => { load() }, [])
  useEffect(() => { setPage(1) }, [search, statuses.join(',')])

  const filteredRows = (() => {
    const wanted = statuses.length > 0 ? statuses : (['belum', 'sudah', 'skip'] as ScheduleStatus[])
    const q = search.trim().toLowerCase()
    const qDigits = q.replace(/\D/g, '')
    return rows.filter(r => {
      if (!wanted.includes(r.status)) return false
      if (!q) return true
      const nameMatch = !!r.customer_name && r.customer_name.toLowerCase().includes(q)
      const phoneMatch = qDigits.length > 0 && !!r.customer_phone && r.customer_phone.replace(/\D/g, '').includes(qDigits)
      return nameMatch || phoneMatch
    })
  })()

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE))
  const pagedRows = filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const allSelected = pagedRows.length > 0 && pagedRows.every(r => selected.has(winbackKey(r)))
  const filtersAtDefault = statuses.length === 1 && statuses[0] === 'belum'

  function toggleSelect(r: WinbackRow) {
    setSelected(prev => {
      const next = new Set(prev)
      const k = winbackKey(r)
      if (next.has(k)) next.delete(k); else next.add(k)
      return next
    })
  }

  function toggleSelectAll() {
    setSelected(allSelected ? new Set() : new Set(pagedRows.map(winbackKey)))
  }

  function selectedKeys(): WinbackKey[] {
    return rows.filter(r => selected.has(winbackKey(r))).map(r => ({ customer_id: r.customer_id, last_order_id: r.last_order_id }))
  }

  async function handleMarkDoneConfirm(channel: 'organic_wa' | 'everpro', status: TrackerStatus, note: string) {
    if (markDone) await markWinbackDone(markDone, channel, status, note)
    setMarkDone(null)
    await load()
  }

  async function handleSkipConfirm(reason: string) {
    if (skip) await markWinbackSkip(skip, reason)
    setSkip(null)
    await load()
  }

  async function handleExport() {
    setExporting(true)
    try {
      const sheetRows = filteredRows.map(r => ({
        Nama: r.customer_name ?? '',
        HP: r.customer_phone ?? '',
        Brand: brandLabel(r.brand),
        'Produk Terakhir': r.product_summary ?? '',
        'Order Terakhir': r.last_order_at.slice(0, 10),
        'Hari Sejak Order': r.days_since_order,
        'Jumlah Beli': r.total_orders,
        'Total Beli': r.total_spend,
        Segmen: r.rfm_segment ?? '',
        Status: STATUS_BADGE[r.status].label,
        Channel: r.channel ?? '',
        'Status Kontak': r.contact_status ?? '',
        Catatan: r.note ?? '',
      }))
      const user = getCurrentUser()
      const slug = (user?.display_name || user?.username || 'cs').trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '')
      await exportToXLSX(sheetRows, `CS_${slug}_Winback_${todayStr().replace(/-/g, '')}.xlsx`, 'Winback')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={infoBoxStyle}>
        <Info size={16} color="var(--color-info)" style={{ flexShrink: 0, marginTop: 1 }} />
        <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
          Customer yang order terakhirnya {WINBACK_DAYS} hari lalu atau lebih. Begitu customer order lagi, dia keluar dari daftar ini.
        </span>
      </div>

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
        {!filtersAtDefault && <ResetFilterButton onClick={() => setStatuses(['belum'])} />}
        <button onClick={handleExport} disabled={exporting || filteredRows.length === 0} style={{ ...ghostBtnStyle, marginLeft: 'auto', height: FILTER_HEIGHT, fontSize: 13, opacity: exporting || filteredRows.length === 0 ? 0.6 : 1 }}>
          <Download size={14} /> {exporting ? 'Mengekspor...' : 'Export .xlsx'}
        </button>
      </FilterBar>

      <div style={{ ...cardStyle, minWidth: 0, padding: 4 }}>
        {loading ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-secondary)', fontSize: 13 }}>Memuat daftar winback...</div>
        ) : error ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-danger)', fontSize: 13 }}>
            Daftar winback gagal dimuat: {error}
            <div style={{ marginTop: 12 }}>
              <button onClick={load} style={{ ...ghostBtnStyle, height: 36, fontSize: 13, margin: '0 auto' }}>Coba lagi</button>
            </div>
          </div>
        ) : filteredRows.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-secondary)', fontSize: 13 }}>
            {rows.length === 0
              ? `Belum ada customer yang lewat ${WINBACK_DAYS} hari tanpa order.`
              : 'Tidak ada customer yang cocok dengan filter ini. Coba ubah Status atau pencarian.'}
          </div>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <th style={th}><input type="checkbox" checked={allSelected} onChange={toggleSelectAll} aria-label="Pilih semua di halaman ini" /></th>
                    <th style={th}>Customer</th>
                    <th style={th}>Brand</th>
                    <th style={th}>Produk Terakhir</th>
                    <th style={th}>Order Terakhir</th>
                    <th style={th}>Hari Sejak Order</th>
                    <th style={th}>Jumlah Beli</th>
                    <th style={th}>Total Beli</th>
                    <th style={th}>Segmen</th>
                    <th style={th}>Status</th>
                    <th style={th}></th>
                  </tr>
                </thead>
                <tbody>
                  {pagedRows.map(r => {
                    const k = winbackKey(r)
                    const badge = STATUS_BADGE[r.status]
                    const key = { customer_id: r.customer_id, last_order_id: r.last_order_id }
                    return (
                      <tr key={k} style={{ borderTop: '1px solid var(--color-border)' }}>
                        <td style={td}><input type="checkbox" checked={selected.has(k)} onChange={() => toggleSelect(r)} aria-label={`Pilih ${r.customer_name ?? 'customer'}`} /></td>
                        <td style={td}>
                          <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.customer_name ?? '—'}</div>
                          {r.customer_phone && <PhoneCopyButton phone={r.customer_phone} />}
                        </td>
                        <td style={tdSub}>{brandLabel(r.brand)}</td>
                        <td style={{ ...tdSub, maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.product_summary ?? ''}>{r.product_summary ?? '—'}</td>
                        <td style={{ ...tdSub, whiteSpace: 'nowrap' }}>{r.last_order_at.slice(0, 10)}</td>
                        <td style={{ ...td, fontWeight: 600, whiteSpace: 'nowrap' }}>{r.days_since_order} hari</td>
                        <td style={td}>{r.total_orders}</td>
                        <td style={{ ...td, whiteSpace: 'nowrap' }}>{rupiah(r.total_spend)}</td>
                        <td style={{ ...tdSub, textTransform: 'capitalize' }}>{r.rfm_segment?.replace('_', ' ') ?? '—'}</td>
                        <td style={td}>
                          <span style={{ fontSize: 11, fontWeight: 600, padding: '3px 8px', borderRadius: 6, background: badge.bg, color: badge.color, whiteSpace: 'nowrap' }}>{badge.label}</span>
                        </td>
                        <td style={{ ...td, whiteSpace: 'nowrap' }}>
                          {r.status === 'belum' && (
                            <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                              <button onClick={() => setMarkDone([key])} style={{
                                height: 32, padding: '0 10px', border: 'none', borderRadius: 8, background: 'var(--color-primary)',
                                color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                              }}>Tandai sudah</button>
                              <button onClick={() => setSkip([key])} style={{
                                height: 32, padding: '0 10px', border: '1px solid var(--color-border)', borderRadius: 8,
                                background: 'var(--color-surface)', color: 'var(--color-text-primary)', fontSize: 12, fontWeight: 600,
                                cursor: 'pointer', fontFamily: 'inherit',
                              }}>Skip</button>
                            </div>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '12px 14px', borderTop: '1px solid var(--color-border)',
            }}>
              <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                Menampilkan {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filteredRows.length)} dari {filteredRows.length}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} aria-label="Halaman sebelumnya" style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30,
                  border: '1px solid var(--color-border)', borderRadius: 8, background: 'var(--color-surface)',
                  color: 'var(--color-text-secondary)', cursor: page === 1 ? 'not-allowed' : 'pointer', opacity: page === 1 ? 0.5 : 1,
                }}><ChevronLeft size={14} /></button>
                <span style={{ fontSize: 12, color: 'var(--color-text-secondary)', minWidth: 70, textAlign: 'center' }}>Hal {page} / {totalPages}</span>
                <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages} aria-label="Halaman berikutnya" style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30,
                  border: '1px solid var(--color-border)', borderRadius: 8, background: 'var(--color-surface)',
                  color: 'var(--color-text-secondary)', cursor: page === totalPages ? 'not-allowed' : 'pointer', opacity: page === totalPages ? 0.5 : 1,
                }}><ChevronRight size={14} /></button>
              </div>
            </div>
          </>
        )}
      </div>

      {selected.size > 0 && (
        <div style={{
          position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)',
          background: 'var(--color-text-primary)', color: '#fff', borderRadius: 12,
          padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 14, boxShadow: 'var(--shadow)', zIndex: 100,
        }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{selected.size} dipilih</span>
          <button onClick={() => setMarkDone(selectedKeys())} style={{
            border: 'none', background: 'var(--color-primary)', color: '#fff', borderRadius: 8, padding: '7px 14px',
            fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
          }}>Tandai Selesai</button>
          <button onClick={() => setSkip(selectedKeys())} style={{
            border: 'none', background: 'var(--color-warning)', color: '#fff', borderRadius: 8, padding: '7px 14px',
            fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
          }}>Skip</button>
          <button onClick={() => setSelected(new Set())} style={{
            border: 'none', background: 'transparent', color: '#fff', display: 'flex', alignItems: 'center', gap: 4,
            fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', opacity: 0.8,
          }}><X size={13} /> Batalkan</button>
        </div>
      )}

      {markDone && (
        <MarkDoneDialog everproInfo={null} onConfirm={handleMarkDoneConfirm} onCancel={() => setMarkDone(null)} />
      )}
      {skip && (
        <SkipDialog onConfirm={handleSkipConfirm} onCancel={() => setSkip(null)} />
      )}
    </div>
  )
}
