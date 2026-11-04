import { useEffect, useState } from 'react'
import { Info, X, ChevronLeft, ChevronRight, Search, Download } from 'lucide-react'
import {
  getAllCltvLists, countCltvCustomers, markCltvDone, markCltvSkip, type CltvBrand,
} from '../lib/cltvListsQueries'
import {
  CLTV_LIST_ORDER, OWN_CUSTOMERS_ONLY_KINDS, CONTACT_WINDOW_DAYS, listMeta, filterListRows, actionableCount,
  rowInfo, cltvRowKey, rupiah,
  type CltvListKind, type CltvListRow, type CltvListKey, type CltvContactStatus,
} from '../lib/cltvLists'
import type { TrackerStatus } from '../lib/trackerQueries'
import MarkDoneDialog from '../components/MarkDoneDialog'
import SkipDialog from '../components/SkipDialog'
import PhoneCopyButton from '../components/PhoneCopyButton'
import Select from '../../components/Select'
import { SectionTabs, FilterBar, StatusFilter, ResetFilterButton, FILTER_HEIGHT } from '../components/ListFilters'
import { cardStyle, infoBoxStyle, inputStyle, ghostBtnStyle } from '../../lib/styles'
import { exportToXLSX } from '../../lib/laporanQueries'
import { getCurrentUser } from '../../lib/db'
import { getActiveBrand } from '../../lib/brandStore'
import { todayStr } from '../lib/trackerQueries'

const PAGE_SIZE = 50

const STATUS_BADGE: Record<CltvContactStatus, { label: string, bg: string, color: string }> = {
  belum: { label: 'Belum', bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' },
  sudah: { label: 'Sudah', bg: 'var(--color-success-subtle)', color: 'var(--color-success)' },
  skip: { label: 'Skip', bg: 'var(--color-warning-subtle)', color: 'var(--color-warning)' },
}

const th = { padding: '8px 10px', fontWeight: 600, whiteSpace: 'nowrap' as const }
const td = { padding: '10px' }
const tdSub = { padding: '10px', color: 'var(--color-text-secondary)' }

function emptyLists(): Record<CltvListKind, CltvListRow[]> {
  return Object.fromEntries(CLTV_LIST_ORDER.map(k => [k, []])) as unknown as Record<CltvListKind, CltvListRow[]>
}

export default function Cltv() {
  const [identityBrand, setIdentityBrand] = useState<CltvBrand | 'both' | null>(null)
  const [brand, setBrand] = useState<CltvBrand>('amura')
  const [kind, setKind] = useState<CltvListKind>(CLTV_LIST_ORDER[0])
  const [lists, setLists] = useState<Record<CltvListKind, CltvListRow[]>>(emptyLists)
  const [cltvCustomers, setCltvCustomers] = useState<number | null>(null)
  const [statuses, setStatuses] = useState<CltvContactStatus[]>(['belum'])
  const [hideContacted, setHideContacted] = useState(true)
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [markDone, setMarkDone] = useState<CltvListKey[] | null>(null)
  const [skip, setSkip] = useState<CltvListKey[] | null>(null)
  const [exporting, setExporting] = useState(false)
  // Dihitung server tiap malam, jadi halaman ini tidak pernah menunggu perhitungan.
  const running = false
  const version = 0

  // The CS's brand from Identitas CS; a CS who handles both brands picks one here.
  useEffect(() => {
    const b = getActiveBrand()
    if (b) { setIdentityBrand(b); setBrand(b) } else setIdentityBrand('both')
  }, [])

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const [n, all] = await Promise.all([countCltvCustomers(brand), getAllCltvLists(brand)])
      setCltvCustomers(n)
      setLists(all)
    } catch (e) {
      setError(String(e))
      setLists(emptyLists())
    }
    setSelected(new Set())
    setPage(1)
    setLoading(false)
  }

  // Wait for the brand from config before the first load, then reload after every CLTV refresh.
  useEffect(() => { if (identityBrand !== null) load() }, [brand, version, identityBrand])
  useEffect(() => { setPage(1); setSelected(new Set()) }, [kind, search, statuses.join(','), hideContacted])

  const rows = lists[kind]
  const filteredRows = filterListRows(rows, { statuses, hideContacted, search })
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE))
  const pagedRows = filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const allSelected = pagedRows.length > 0 && pagedRows.every(r => selected.has(cltvRowKey(kind, r)))
  const filtersAtDefault = statuses.length === 1 && statuses[0] === 'belum' && hideContacted && search === ''
  const meta = listMeta(kind)

  function keyOf(r: CltvListRow): CltvListKey {
    return { customer_id: r.customer_id, brand: r.brand, list_kind: kind, anchor_at: r.anchor_at }
  }

  function toggleSelect(r: CltvListRow) {
    setSelected(prev => {
      const next = new Set(prev)
      const k = cltvRowKey(kind, r)
      if (next.has(k)) next.delete(k); else next.add(k)
      return next
    })
  }

  function toggleSelectAll() {
    setSelected(allSelected ? new Set() : new Set(pagedRows.map(r => cltvRowKey(kind, r))))
  }

  function selectedKeys(): CltvListKey[] {
    return rows.filter(r => selected.has(cltvRowKey(kind, r))).map(keyOf)
  }

  async function handleMarkDoneConfirm(channel: 'organic_wa' | 'everpro', status: TrackerStatus, note: string) {
    if (markDone) await markCltvDone(markDone, channel, status, note)
    setMarkDone(null)
    await load()
  }

  async function handleSkipConfirm(reason: string) {
    if (skip) await markCltvSkip(skip, reason)
    setSkip(null)
    await load()
  }

  function resetFilters() {
    setStatuses(['belum'])
    setHideContacted(true)
    setSearch('')
  }

  async function handleExport() {
    setExporting(true)
    try {
      const sheetRows = filteredRows.map(r => ({
        Daftar: meta.label,
        Nama: r.customer_name ?? '',
        HP: r.customer_phone ?? '',
        Brand: r.brand === 'amura' ? 'Amura' : 'Reglow',
        'Order Terakhir': r.last_order_at.slice(0, 10),
        'Hari Sejak Order': r.days_since_last ?? '',
        'Jumlah Beli': r.purchase_count ?? '',
        'CLTV s.d. Hari Ini': r.cltv_to_date ?? '',
        Info: rowInfo(kind, r),
        'Kontak Terakhir': r.last_contact_at ? r.last_contact_at.slice(0, 10) : '',
        Status: STATUS_BADGE[r.status].label,
        Channel: r.channel ?? '',
        'Status Kontak': r.contact_status ?? '',
        Catatan: r.note ?? '',
      }))
      const user = getCurrentUser()
      const slug = (user?.display_name || user?.username || 'cs').trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '')
      await exportToXLSX(sheetRows, `CS_${slug}_CLTV_${kind}_${todayStr().replace(/-/g, '')}.xlsx`, 'CLTV')
    } finally {
      setExporting(false)
    }
  }

  const tabs = CLTV_LIST_ORDER.map(k => ({ key: k, label: listMeta(k).label, cp: String(actionableCount(lists[k])) }))
  const noCltvYet = kind !== 'order_pertama_retur' && cltvCustomers === 0

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--color-text-secondary)', flex: '1 1 320px' }}>
          Customer yang layak dihubungi, dikelompokkan dari data CLTV customer-mu. Angka di tiap tab: belum dihubungi dan belum dikontak {CONTACT_WINDOW_DAYS} hari terakhir.
        </p>
        {identityBrand === 'both' && (
          <Select value={brand} onChange={v => setBrand(v as CltvBrand)} style={{ width: 160 }}>
            <option value="amura">Amura</option>
            <option value="reglow">Reglow</option>
          </Select>
        )}
      </div>

      <SectionTabs tabs={tabs} active={kind} onChange={setKind} />

      <div style={infoBoxStyle}>
        <Info size={16} color="var(--color-info)" style={{ flexShrink: 0, marginTop: 1 }} />
        <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
          {meta.description} Urutan: {meta.sortLabel}.
          {OWN_CUSTOMERS_ONLY_KINDS.includes(kind) && ' Peringkat dan pembandingnya hanya customer di data CS-mu, jadi bisa beda dengan FT Lead.'}
          {running && ' CLTV sedang dihitung ulang, daftar akan diperbarui otomatis.'}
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
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--color-text-secondary)', cursor: 'pointer', height: FILTER_HEIGHT }}>
          <input type="checkbox" checked={hideContacted} onChange={e => setHideContacted(e.target.checked)} />
          Sembunyikan yang dihubungi {CONTACT_WINDOW_DAYS} hari terakhir
        </label>
        {!filtersAtDefault && <ResetFilterButton onClick={resetFilters} />}
        <button onClick={handleExport} disabled={exporting || filteredRows.length === 0} style={{ ...ghostBtnStyle, marginLeft: 'auto', height: FILTER_HEIGHT, fontSize: 13, opacity: exporting || filteredRows.length === 0 ? 0.6 : 1 }}>
          <Download size={14} /> {exporting ? 'Mengekspor...' : 'Export .xlsx'}
        </button>
      </FilterBar>

      <div style={{ ...cardStyle, minWidth: 0, padding: 4 }}>
        {loading ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-secondary)', fontSize: 13 }}>Memuat daftar CLTV...</div>
        ) : error ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-danger)', fontSize: 13 }}>
            Daftar CLTV gagal dimuat: {error}
            <div style={{ marginTop: 12 }}>
              <button onClick={load} style={{ ...ghostBtnStyle, height: 36, fontSize: 13, margin: '0 auto' }}>Coba lagi</button>
            </div>
          </div>
        ) : noCltvYet ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-secondary)', fontSize: 13 }}>
            {running ? 'CLTV sedang dihitung…' : 'Belum ada data CLTV untuk brand ini. Import file warehouse dulu.'}
          </div>
        ) : filteredRows.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-secondary)', fontSize: 13 }}>
            {rows.length === 0
              ? 'Belum ada customer di daftar ini.'
              : 'Tidak ada customer yang cocok dengan filter ini. Coba ubah Status, pencarian, atau matikan "Sembunyikan yang dihubungi".'}
          </div>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <th style={th}><input type="checkbox" checked={allSelected} onChange={toggleSelectAll} aria-label="Pilih semua di halaman ini" /></th>
                    <th style={th}>Customer</th>
                    <th style={th}>Order Terakhir</th>
                    <th style={th}>Hari Sejak Order</th>
                    <th style={th}>Jumlah Beli</th>
                    <th style={th}>CLTV s.d. Hari Ini</th>
                    <th style={th}>Info</th>
                    <th style={th}>Kontak Terakhir</th>
                    <th style={th}>Status</th>
                    <th style={th}></th>
                  </tr>
                </thead>
                <tbody>
                  {pagedRows.map(r => {
                    const k = cltvRowKey(kind, r)
                    const badge = STATUS_BADGE[r.status]
                    return (
                      <tr key={k} style={{ borderTop: '1px solid var(--color-border)' }}>
                        <td style={td}><input type="checkbox" checked={selected.has(k)} onChange={() => toggleSelect(r)} aria-label={`Pilih ${r.customer_name ?? 'customer'}`} /></td>
                        <td style={td}>
                          <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.customer_name ?? '—'}</div>
                          {r.customer_phone && <PhoneCopyButton phone={r.customer_phone} />}
                        </td>
                        <td style={{ ...tdSub, whiteSpace: 'nowrap' }}>{r.last_order_at.slice(0, 10)}</td>
                        <td style={{ ...td, fontWeight: 600, whiteSpace: 'nowrap' }}>{r.days_since_last == null ? '—' : `${r.days_since_last} hari`}</td>
                        <td style={td}>{r.purchase_count ?? '—'}</td>
                        <td style={{ ...td, whiteSpace: 'nowrap' }}>{r.cltv_to_date == null ? '—' : rupiah(r.cltv_to_date)}</td>
                        <td style={{ ...tdSub, whiteSpace: 'nowrap' }}>{rowInfo(kind, r)}</td>
                        <td style={{ ...tdSub, whiteSpace: 'nowrap' }}>{r.last_contact_at ? r.last_contact_at.slice(0, 10) : 'Belum pernah'}</td>
                        <td style={td}>
                          <span style={{ fontSize: 11, fontWeight: 600, padding: '3px 8px', borderRadius: 6, background: badge.bg, color: badge.color, whiteSpace: 'nowrap' }}>{badge.label}</span>
                        </td>
                        <td style={{ ...td, whiteSpace: 'nowrap' }}>
                          {r.status === 'belum' && (
                            <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                              <button onClick={() => setMarkDone([keyOf(r)])} style={{
                                height: 32, padding: '0 10px', border: 'none', borderRadius: 8, background: 'var(--color-primary)',
                                color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                              }}>Tandai sudah</button>
                              <button onClick={() => setSkip([keyOf(r)])} style={{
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
