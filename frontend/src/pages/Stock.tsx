import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Package, Upload, Trash2 } from 'lucide-react'
import { open } from '@tauri-apps/plugin-dialog'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import {
  getStockWithDaysRemaining, getStockHistory, getStockImports, deleteStockImport,
  STOCK_WAREHOUSES, STOCK_FLAG_LABEL,
  type StockRow, type StockImportRow, type StockHistoryPoint, type StockFlag,
} from '../lib/stockQueries'
import { importStockFile } from '../lib/stockImporter'
import { cardStyle } from '../lib/styles'
import Select from '../components/Select'
import { Skeleton } from '../components/Skeleton'
import StockHistoryChart from '../components/StockHistoryChart'

const RANGE_OPTIONS = [
  { value: '7', label: '7 hari terakhir' },
  { value: '30', label: '30 hari terakhir' },
  { value: '90', label: '90 hari terakhir' },
]

const FLAG_OPTIONS: { value: StockFlag | 'all', label: string }[] = [
  { value: 'all', label: 'Semua' },
  { value: 'critical', label: 'Kritis' },
  { value: 'low', label: 'Rendah' },
  { value: 'ok', label: 'OK' },
  { value: 'no_sales', label: 'No Data' },
]

const FLAG_COLOR: Record<StockFlag, string> = {
  critical: 'var(--color-danger, #d33)',
  low: 'var(--color-warning, #b7791f)',
  ok: 'var(--color-success, #1a7f37)',
  no_sales: 'var(--color-text-muted)',
}

function todayISO(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function rangeStart(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function Stock() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)

  const [imports, setImports] = useState<StockImportRow[]>([])
  const [snapshotId, setSnapshotId] = useState<number | null>(null)
  const [rangeDays, setRangeDays] = useState('30')
  const [rows, setRows] = useState<StockRow[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [actionMsg, setActionMsg] = useState<string | null>(null)
  const [filterFlag, setFilterFlag] = useState<StockFlag | 'all'>('all')
  const [search, setSearch] = useState('')

  // import dialog state
  const [showImport, setShowImport] = useState(false)
  const [importDate, setImportDate] = useState(todayISO())
  const [importing, setImporting] = useState(false)
  const [importMsg, setImportMsg] = useState<string | null>(null)

  const [selectedSku, setSelectedSku] = useState<string | null>(null)
  const [history, setHistory] = useState<StockHistoryPoint[]>([])

  async function reloadImports() {
    if (!brand) return
    const list = await getStockImports(brand)
    setImports(list)
    setSnapshotId(list[0]?.id ?? null)
  }

  useEffect(() => {
    if (!brand) return
    let alive = true
    // Reset dulu: kalau tidak, snapshotId milik brand lama sempat dipakai untuk brand baru
    // (efek rows jalan sebelum daftar impor baru selesai) → tabel kosong/salah sesaat.
    setSnapshotId(null)
    setImports([])
    setRows(null)
    setHistory([])
    setSelectedSku(null)
    setLoadError(false)
    setActionMsg(null)
    getStockImports(brand).then(list => {
      if (!alive) return
      setImports(list)
      setSnapshotId(list[0]?.id ?? null)
    }).catch(() => { if (alive) setImports([]) })
    return () => { alive = false }
  }, [brand])

  useEffect(() => {
    if (!brand) return
    let alive = true
    setLoading(true)
    setLoadError(false)
    const from = rangeStart(Number(rangeDays))
    const to = todayISO()
    getStockWithDaysRemaining(brand, from, to, snapshotId)
      .then(r => { if (alive) { setRows(r); setLoading(false) } })
      .catch(() => { if (alive) { setRows([]); setLoadError(true); setLoading(false) } })
    return () => { alive = false }
  }, [brand, rangeDays, snapshotId])

  useEffect(() => {
    if (!brand || !selectedSku) { setHistory([]); return }
    let alive = true
    getStockHistory(brand, selectedSku).then(h => { if (alive) setHistory(h) }).catch(() => { if (alive) setHistory([]) })
    return () => { alive = false }
  }, [brand, selectedSku])

  const filtered = useMemo(() => {
    const base = rows ?? []
    const byFlag = filterFlag === 'all' ? base : base.filter(r => r.flag === filterFlag)
    const q = search.trim().toLowerCase()
    if (!q) return byFlag
    return byFlag.filter(r => r.sku.toLowerCase().includes(q) || r.productName.toLowerCase().includes(q))
  }, [rows, filterFlag, search])

  const counts = useMemo(() => {
    const base = rows ?? []
    return {
      critical: base.filter(r => r.flag === 'critical').length,
      low: base.filter(r => r.flag === 'low').length,
      ok: base.filter(r => r.flag === 'ok').length,
    }
  }, [rows])

  const snapshotDate = imports.find(i => i.id === snapshotId)?.snapshotDate
    ?? rows?.[0]?.snapshotDate ?? '—'

  async function handleImport() {
    if (!brand) return
    const selected = await open({ multiple: false, filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
    if (!selected || Array.isArray(selected)) return
    setImporting(true)
    setImportMsg(null)
    try {
      const res = await importStockFile(selected, brand, importDate)
      setImportMsg(`Selesai: ${res.importedCount} baris diimpor, ${res.ignoredCount} diabaikan. Snapshot ${res.snapshotDate}.`)
      await reloadImports()
      setShowImport(false)
    } catch (e) {
      setImportMsg(`Gagal: ${String(e)}`)
    } finally {
      setImporting(false)
    }
  }

  async function handleDelete() {
    if (snapshotId === null) return
    if (!window.confirm('Hapus snapshot ini? Data stok akan dihapus permanen.')) return
    setActionMsg(null)
    try {
      await deleteStockImport(snapshotId)
      await reloadImports()
    } catch (e) {
      setActionMsg(`Gagal menghapus: ${String(e)}`)
    }
  }

  if (!brand) {
    return <div style={{ padding: 24, color: 'var(--color-text-secondary)' }}>Pilih workspace dulu.</div>
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Toolbar */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Snapshot:</span>
          <Select
            value={snapshotId === null ? '' : String(snapshotId)}
            onChange={v => setSnapshotId(v ? Number(v) : null)}
            style={{ width: 260 }}
          >
            {imports.length === 0 && <option value="">(belum ada data)</option>}
            {imports.map(i => (
              <option key={i.id} value={i.id}>{i.snapshotDate} · {i.filename} ({i.skuCount} baris)</option>
            ))}
          </Select>
        </div>
        <button
          onClick={handleDelete}
          disabled={snapshotId === null}
          style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 12px', borderRadius: 9, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: 600, border: '1px solid var(--color-border)', background: 'transparent', color: 'var(--color-danger, #d33)' }}
        ><Trash2 size={14} /> Hapus Snapshot</button>
        <button
          onClick={() => { setShowImport(true); setImportMsg(null); setImportDate(todayISO()) }}
          style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 9, cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, fontWeight: 600, border: 'none', background: 'var(--color-primary)', color: '#fff' }}
        ><Upload size={15} /> Import Stock</button>
      </div>

      {importMsg && (
        <div style={{ ...cardStyle, padding: '10px 14px', fontSize: 13, color: 'var(--color-text-secondary)' }}>{importMsg}</div>
      )}

      {showImport && (
        <div style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>Import Stock (.xlsx)</div>
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
            Kolom wajib: Product SKU, Warehouse, Available, On Order, Reserved, Total. SKU harus
            sudah terdaftar di Pengaturan &gt; Harga SKU untuk brand ini.
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Tanggal Snapshot:</span>
            <input
              type="date"
              value={importDate}
              onChange={e => setImportDate(e.target.value)}
              style={{ height: 36, padding: '0 10px', border: '1px solid var(--color-border)', borderRadius: 9, fontSize: 13, fontFamily: 'inherit', color: 'var(--color-text-primary)', background: 'var(--color-surface)' }}
            />
            <button
              onClick={handleImport}
              disabled={importing}
              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 9, cursor: importing ? 'default' : 'pointer', fontFamily: 'inherit', fontSize: 13, fontWeight: 600, border: 'none', background: 'var(--color-primary)', color: '#fff', opacity: importing ? 0.6 : 1 }}
            ><Upload size={15} /> {importing ? 'Mengimpor…' : 'Pilih File & Import'}</button>
            <button
              onClick={() => setShowImport(false)}
              style={{ padding: '8px 14px', borderRadius: 9, cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, border: '1px solid var(--color-border)', background: 'transparent', color: 'var(--color-text-secondary)' }}
            >Batal</button>
          </div>
          {importing && <Skeleton style={{ width: '100%', height: 6, borderRadius: 3 }} />}
        </div>
      )}

      {/* KPIs */}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <KpiCard title="Kritis (< 7 hari)" value={String(counts.critical)} color={FLAG_COLOR.critical} />
        <KpiCard title="Rendah (7–14 hari)" value={String(counts.low)} color={FLAG_COLOR.low} />
        <KpiCard title="OK (> 14 hari)" value={String(counts.ok)} color={FLAG_COLOR.ok} />
        <KpiCard title="Snapshot" value={snapshotDate} />
      </div>

      {/* Filters */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Filter:</span>
        <Select value={filterFlag} onChange={v => setFilterFlag(v as StockFlag | 'all')} style={{ width: 140 }}>
          {FLAG_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
        <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Penjualan:</span>
        <Select value={rangeDays} onChange={setRangeDays} style={{ width: 170 }}>
          {RANGE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Cari SKU atau nama produk…"
          style={{ flex: 1, minWidth: 180, height: 38, padding: '0 12px', border: '1px solid var(--color-border)', borderRadius: 9, fontSize: 13, fontFamily: 'inherit', color: 'var(--color-text-primary)', background: 'var(--color-surface)', outline: 'none' }}
        />
      </div>

      {/* Table */}
      {actionMsg && (
        <div style={{ ...cardStyle, padding: '10px 14px', color: 'var(--color-danger, #d33)', fontSize: 13 }}>
          {actionMsg}
        </div>
      )}
      {loadError ? (
        <div style={{ ...cardStyle, padding: 24, color: 'var(--color-danger, #d33)' }}>
          Gagal memuat data stok. Coba pilih brand lain lalu kembali.
        </div>
      ) : loading || rows === null ? (
        <Skeleton style={{ width: '100%', height: 260, borderRadius: 12 }} />
      ) : imports.length === 0 ? (
        <div style={{ ...cardStyle, padding: 40, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, color: 'var(--color-text-secondary)' }}>
          <Package size={30} />
          <div style={{ fontSize: 14 }}>Belum ada data stok. Klik “Import Stock” untuk mulai.</div>
        </div>
      ) : filtered.length === 0 ? (
        <div style={{ ...cardStyle, padding: 24, color: 'var(--color-text-secondary)' }}>Tidak ada SKU yang cocok dengan filter.</div>
      ) : (
        <div style={{ ...cardStyle, maxHeight: 460, overflowY: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ position: 'sticky', top: 0, background: 'var(--color-surface)' }}>
                <th style={{ ...th, textAlign: 'left' }}>SKU</th>
                <th style={{ ...th, textAlign: 'left' }}>Produk</th>
                {STOCK_WAREHOUSES.map(w => <th key={w} style={th}>{w.replace('Gudang ', '')}</th>)}
                <th style={th}>Total</th>
                <th style={th}>On Order</th>
                <th style={th}>Hari</th>
                <th style={th}>Status</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(r => (
                <tr
                  key={r.sku}
                  onClick={() => setSelectedSku(r.sku === selectedSku ? null : r.sku)}
                  style={{ borderTop: '1px solid var(--color-border)', cursor: 'pointer', background: r.sku === selectedSku ? 'var(--color-surface-hover, rgba(0,0,0,0.03))' : undefined }}
                >
                  <td style={{ ...td, textAlign: 'left', fontWeight: 600 }}>{r.sku}</td>
                  <td style={{ ...td, textAlign: 'left', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.productName}</td>
                  {STOCK_WAREHOUSES.map(w => {
                    const v = r.byWarehouse[w] ?? 0
                    return <td key={w} style={{ ...td, color: v === 0 ? 'var(--color-text-muted)' : undefined }}>{v === 0 ? '—' : v}</td>
                  })}
                  <td style={{ ...td, fontWeight: 600 }}>{r.availableTotal}</td>
                  <td style={td}>{r.onOrderTotal || '—'}</td>
                  <td style={td}>{r.daysRemaining === null ? '—' : r.daysRemaining.toFixed(1)}</td>
                  <td style={{ ...td, color: FLAG_COLOR[r.flag], fontWeight: 600 }}>{STOCK_FLAG_LABEL[r.flag]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Selected SKU: breakdown + history */}
      {selectedSku && (
        <div style={{ ...cardStyle, padding: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>Riwayat Stok: {selectedSku}</div>
            <button
              onClick={() => setSelectedSku(null)}
              style={{ border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, color: 'var(--color-text-secondary)' }}
            >Tutup</button>
          </div>
          <StockHistoryChart points={history} />
        </div>
      )}
    </div>
  )
}

function KpiCard({ title, value, color }: { title: string, value: string, color?: string }) {
  return (
    <div style={{ ...cardStyle, padding: '14px 16px', flex: 1, minWidth: 150 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>{title}</div>
      <div style={{ fontSize: 20, fontWeight: 700, color: color ?? 'var(--color-text-primary)', letterSpacing: '-0.01em' }}>{value}</div>
    </div>
  )
}

const th: React.CSSProperties = { textAlign: 'right', padding: '6px 8px', fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }
const td: React.CSSProperties = { textAlign: 'right', padding: '5px 8px', fontSize: 12 }
