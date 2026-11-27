import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Package, Upload, Trash2, LineChart } from 'lucide-react'
import { open } from '@tauri-apps/plugin-dialog'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import {
  getStockWithDaysRemaining, getStockHistory, getStockImports, deleteStockImport,
  restockQty, promoSurplus, warehouseIssues, isGiftSku,
  STOCK_WAREHOUSES, STOCK_FLAG_LABEL, RESTOCK_TARGET_DAYS, PROMO_RESERVE_DAYS, LOW_UP_TO_DAYS, OVERSTOCK_ABOVE_DAYS,
  type StockRow, type StockImportRow, type StockHistoryPoint, type StockFlag, type WarehouseIssue,
} from '../lib/stockQueries'
import { importStockFile } from '../lib/stockImporter'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle } from '../lib/styles'
import Select from '../components/Select'
import { Skeleton } from '../components/Skeleton'
import StockHistoryChart from '../components/StockHistoryChart'
import CardTable from '../components/mobile/CardTable'

const RANGE_OPTIONS = [
  { value: '7', label: 'Laju jual 7 hari' },
  { value: '30', label: 'Laju jual 30 hari' },
  { value: '90', label: 'Laju jual 90 hari' },
]

type Lens = 'restock' | 'promo' | 'gudang' | 'tren'

const BAND: Record<StockFlag, { fg: string, bg: string }> = {
  critical: { fg: 'var(--color-stock-critical)', bg: 'var(--color-stock-critical-subtle)' },
  low: { fg: 'var(--color-stock-low)', bg: 'var(--color-stock-low-subtle)' },
  ok: { fg: 'var(--color-stock-ok)', bg: 'var(--color-stock-ok-subtle)' },
  overstock: { fg: 'var(--color-stock-over)', bg: 'var(--color-stock-over-subtle)' },
  no_sales: { fg: 'var(--color-stock-none)', bg: 'var(--color-stock-none-subtle)' },
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
// The cover bar is full at this many days; the marks sit at the band edges.
const BAR_MAX_DAYS = 180
const BAR_MARKS = [14, LOW_UP_TO_DAYS, OVERSTOCK_ABOVE_DAYS]

const int = (n: number) => Math.round(n).toLocaleString('id-ID')
const dec = (n: number) => n.toLocaleString('id-ID', { maximumFractionDigits: 1 })

function daysText(d: number | null): string {
  if (d === null) return '-'
  if (d > 730) return '> 2 tahun'
  return `${d < 100 ? dec(d) : int(d)} hari`
}

function dateText(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : iso
}

/** When stock taken on `snapshotDate` runs out at the current pace. */
function runOutText(snapshotDate: string, d: number | null): string {
  if (d === null || !snapshotDate) return '-'
  if (d > 365) return 'lebih dari setahun'
  const t = new Date(`${snapshotDate}T00:00:00`)
  t.setDate(t.getDate() + Math.floor(d))
  return `${t.getDate()} ${MONTHS[t.getMonth()]} ${t.getFullYear()}`
}

/** Calendar days between the import and today, so an import late yesterday reads "kemarin", not "hari ini". */
function daysAgoText(iso: string): string {
  const days = Math.round((new Date(`${todayISO()}T00:00:00`).getTime() - new Date(`${iso.slice(0, 10)}T00:00:00`).getTime()) / 86_400_000)
  if (!Number.isFinite(days)) return ''
  return days <= 0 ? 'hari ini' : days === 1 ? 'kemarin' : `${days} hari lalu`
}

function todayISO(): string {
  return new Date().toLocaleDateString('sv-SE')
}

function rangeStart(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  return d.toLocaleDateString('sv-SE')
}

interface Insight extends StockRow {
  gift: boolean
  restock: number
  surplus: number
  issues: Partial<Record<string, WarehouseIssue>>
}

const LENSES: { id: Lens, label: string, desc: string, title: string, help: string, match: (r: Insight) => boolean }[] = [
  {
    id: 'restock', label: 'Perlu restock', title: 'Perlu restock',
    desc: `Cukup untuk ${LOW_UP_TO_DAYS} hari atau kurang, yang paling cepat habis di atas.`,
    help: `Saran pesan = jual per hari × ${RESTOCK_TARGET_DAYS} hari − stok 4 gudang − on order, dibulatkan ke atas ke kelipatan 10.`,
    match: r => r.daysRemaining !== null && r.daysRemaining <= LOW_UP_TO_DAYS,
  },
  {
    id: 'promo', label: 'Aman dipromosikan', title: 'Aman dipromosikan',
    desc: `Stok cukup lebih dari ${OVERSTOCK_ABOVE_DAYS} hari. Kandidat bundle, free gift, atau broadcast.`,
    help: `Stok lebih = stok di atas kebutuhan ${PROMO_RESERVE_DAYS} hari jualan normal. Kolom terakhir: berapa lama stok tahan kalau promo menggandakan penjualan.`,
    match: r => (r.daysRemaining === null ? r.availableTotal > 0 : r.daysRemaining > OVERSTOCK_ABOVE_DAYS),
  },
  {
    id: 'gudang', label: 'Gudang timpang', title: 'Distribusi gudang',
    desc: 'Ada gudang utama yang kosong atau tipis padahal SKU-nya laku.',
    help: 'Tipis = stok gudang itu kurang dari 7 hari kalau gudang itu melayani seperempat penjualan nasional. Gudang lain tidak masuk total.',
    match: r => Object.keys(r.issues).length > 0,
  },
  {
    id: 'tren', label: 'Tren stok', title: 'Tren stok',
    desc: 'Stok per gudang dari snapshot ke snapshot untuk SKU yang dipilih.',
    help: 'Pilih SKU di tab lain atau di panel kanan untuk melihat riwayatnya.',
    match: () => false,
  },
]

export default function Stock() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)

  const [imports, setImports] = useState<StockImportRow[]>([])
  const [snapshotId, setSnapshotId] = useState<number | null>(null)
  const [rangeDays, setRangeDays] = useState('30')
  const [rows, setRows] = useState<StockRow[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [actionMsg, setActionMsg] = useState<string | null>(null)
  const [lens, setLens] = useState<Lens>('restock')
  const [search, setSearch] = useState('')
  const [hideGifts, setHideGifts] = useState(false)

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
    setLoadError(null)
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
    setLoadError(null)
    getStockWithDaysRemaining(brand, rangeStart(Number(rangeDays)), todayISO(), snapshotId)
      .then(r => { if (alive) { setRows(r); setLoading(false) } })
      .catch(e => { if (alive) { setRows([]); setLoadError(e instanceof Error ? e.message : String(e)); setLoading(false) } })
    return () => { alive = false }
  }, [brand, rangeDays, snapshotId, reloadKey])

  const insights = useMemo<Insight[]>(() => (rows ?? []).map(r => ({
    ...r,
    gift: isGiftSku(r.sku, r.productName),
    restock: restockQty(r.avgDailySales, r.availableTotal, r.onOrderTotal),
    surplus: promoSurplus(r.avgDailySales, r.availableTotal),
    issues: warehouseIssues(r.byWarehouse, r.avgDailySales),
  })), [rows])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return insights.filter(r => (!hideGifts || !r.gift) && (!q || r.sku.toLowerCase().includes(q) || r.productName.toLowerCase().includes(q)))
  }, [insights, search, hideGifts])

  const activeLens = LENSES.find(l => l.id === lens)!
  const lensRows = useMemo(() => {
    const list = visible.filter(activeLens.match)
    if (lens === 'restock') list.sort((a, b) => (a.daysRemaining ?? 0) - (b.daysRemaining ?? 0))
    if (lens === 'promo') list.sort((a, b) => b.surplus - a.surplus)
    if (lens === 'gudang') list.sort((a, b) => Object.keys(b.issues).length - Object.keys(a.issues).length || b.avgDailySales - a.avgDailySales)
    return list
  }, [visible, activeLens, lens])

  // The detail panel follows the click; before any click it shows the top row of the open tab.
  const selected = insights.find(r => r.sku === selectedSku) ?? lensRows[0] ?? visible[0] ?? null

  useEffect(() => {
    if (!brand || !selected) { setHistory([]); return }
    let alive = true
    getStockHistory(brand, selected.sku).then(h => { if (alive) setHistory(h) }).catch(() => { if (alive) setHistory([]) })
    return () => { alive = false }
  }, [brand, selected?.sku])

  const current = imports.find(i => i.id === snapshotId)
  const snapshotDate = current?.snapshotDate ?? rows?.[0]?.snapshotDate ?? ''
  const snapshotDates = new Set(imports.map(i => i.snapshotDate))
  const giftCount = insights.filter(r => r.gift).length

  async function handleImport() {
    if (!brand || !importDate) return
    const file = await open({ multiple: false, filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
    if (!file || Array.isArray(file)) return
    setImporting(true)
    setImportMsg(null)
    try {
      const res = await importStockFile(file, brand, importDate)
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

  function openImport() {
    setShowImport(true)
    setImportMsg(null)
    setImportDate(todayISO())
  }

  if (!brand) {
    return <div style={{ padding: 24, color: 'var(--color-text-secondary)' }}>Pilih workspace dulu.</div>
  }

  return (
    <div className="focus-scope" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
        <p style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
          {current
            ? `Snapshot ${dateText(current.snapshotDate)}, diimpor ${daysAgoText(current.importedAt)}. ${insights.length} SKU. Total dari 4 gudang utama.`
            : 'Belum ada snapshot stok.'}
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <Select
            value={snapshotId === null ? '' : String(snapshotId)}
            onChange={v => setSnapshotId(v ? Number(v) : null)}
            style={{ width: 240, height: 44 }}
            ariaLabel="Snapshot"
          >
            {imports.length === 0 && <option value="">(belum ada data)</option>}
            {imports.map((i, idx) => (
              <option key={i.id} value={String(i.id)}>{`${dateText(i.snapshotDate)}${idx === 0 ? ' (terbaru)' : ''}`}</option>
            ))}
          </Select>
          <button onClick={handleDelete} disabled={snapshotId === null} style={{ ...ghostBtnStyle, color: 'var(--color-stock-critical)' }}>
            <Trash2 size={14} /> Hapus snapshot
          </button>
          <button onClick={openImport} style={{ ...primaryBtnStyle, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Upload size={15} /> Import snapshot
          </button>
        </div>
      </div>

      {importMsg && (
        <div role="status" style={{ ...cardStyle, padding: '10px 14px', fontSize: 13, color: 'var(--color-text-secondary)' }}>{importMsg}</div>
      )}

      {showImport && (
        <div style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>Import snapshot stok (.xlsx)</div>
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
            Kolom wajib: Product SKU, Warehouse, Available, On Order, Reserved, Total. SKU harus
            sudah terdaftar di Pengaturan &gt; Harga SKU untuk brand ini.
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <label htmlFor="stock-import-date" style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Tanggal snapshot</label>
            <input
              id="stock-import-date" type="date" value={importDate} onChange={e => setImportDate(e.target.value)}
              style={{ ...inputStyle, height: 44, width: 170, fontSize: 13, textAlign: 'left' }}
            />
            {importDate && snapshotDates.has(importDate) && (
              <span style={{ fontSize: 12, color: 'var(--color-stock-low)' }}>Tanggal ini sudah ada. Import baru akan menggantikan yang lama di grafik tren.</span>
            )}
            <button
              onClick={handleImport} disabled={importing || !importDate}
              style={{ ...primaryBtnStyle, display: 'inline-flex', alignItems: 'center', gap: 6, opacity: importing || !importDate ? 0.6 : 1 }}
            ><Upload size={15} /> {importing ? 'Mengimpor…' : 'Pilih file & import'}</button>
            <button onClick={() => setShowImport(false)} style={ghostBtnStyle}>Batal</button>
          </div>
          {importing && <Skeleton style={{ width: '100%', height: 6, borderRadius: 3 }} />}
        </div>
      )}

      {actionMsg && (
        <div role="alert" style={{ ...cardStyle, padding: '10px 14px', color: 'var(--color-stock-critical)', fontSize: 13 }}>{actionMsg}</div>
      )}

      {loadError ? (
        <div role="alert" style={{ ...cardStyle, padding: 24, display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--color-stock-critical)' }}>Data stok gagal dimuat.</div>
          <div className="font-mono" style={{ fontSize: 12, color: 'var(--color-text-secondary)', wordBreak: 'break-word' }}>{loadError}</div>
          <button onClick={() => setReloadKey(k => k + 1)} style={ghostBtnStyle}>Muat ulang</button>
        </div>
      ) : loading || rows === null ? (
        <Skeleton style={{ width: '100%', height: 320, borderRadius: 16 }} />
      ) : imports.length === 0 ? (
        <div style={{ ...cardStyle, padding: 40, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, color: 'var(--color-text-secondary)' }}>
          <Package size={30} aria-hidden="true" />
          <div style={{ fontSize: 14 }}>Belum ada data stok. Import snapshot gudang untuk mulai.</div>
          <button onClick={openImport} style={{ ...primaryBtnStyle, display: 'inline-flex', alignItems: 'center', gap: 6 }}><Upload size={15} /> Import snapshot</button>
        </div>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
            {LENSES.map(l => {
              const on = l.id === lens
              const count = l.id === 'tren' ? `${snapshotDates.size} snapshot` : String(visible.filter(l.match).length)
              return (
                <button
                  key={l.id} onClick={() => setLens(l.id)} aria-pressed={on}
                  style={{
                    ...cardStyle, padding: '14px 16px', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit',
                    display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start',
                    border: on ? '2px solid var(--color-primary)' : '1px solid var(--color-stock-edge)',
                    boxShadow: on ? '0 0 0 3px var(--color-primary-subtle)' : undefined,
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' }}>{l.label}</span>
                  <span style={{ fontSize: 26, fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--color-text-primary)' }}>{count}</span>
                  <span style={{ fontSize: 12, lineHeight: 1.45, color: 'var(--color-text-secondary)' }}>{l.desc}</span>
                </button>
              )
            })}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <input
              value={search} onChange={e => setSearch(e.target.value)} placeholder="Cari SKU atau nama produk"
              aria-label="Cari SKU atau nama produk"
              style={{ ...inputStyle, flex: '1 1 240px', minWidth: 0, height: 44, fontSize: 13, textAlign: 'left' }}
            />
            <Select value={rangeDays} onChange={setRangeDays} style={{ width: 180, height: 44 }} ariaLabel="Periode laju jual">
              {RANGE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 44, fontSize: 13, color: 'var(--color-text-primary)', cursor: 'pointer' }}>
              <input type="checkbox" checked={hideGifts} onChange={e => setHideGifts(e.target.checked)} style={{ width: 16, height: 16, accentColor: 'var(--color-primary)' }} />
              Sembunyikan hadiah &amp; merch ({giftCount})
            </label>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
            <section style={{ ...cardStyle, flex: '999 1 620px', minWidth: 0, overflow: 'hidden' }}>
              <div style={{ padding: '16px 16px 4px' }}>
                <h2 style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)' }}>{activeLens.title}</h2>
                <p style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--color-text-secondary)', marginTop: 4 }}>{activeLens.help}</p>
              </div>
              {lens === 'tren' ? (
                <TrendPanel sku={selected?.sku ?? null} snapshotCount={snapshotDates.size} history={history} onImport={openImport} />
              ) : lensRows.length === 0 ? (
                <div style={{ padding: '24px 16px', fontSize: 13, color: 'var(--color-text-secondary)' }}>
                  {search || hideGifts ? 'Tidak ada SKU yang cocok dengan pencarian ini.' : 'Tidak ada SKU di kelompok ini untuk snapshot dan periode yang dipilih.'}
                </div>
              ) : (
                <LensTable lens={lens} rows={lensRows} snapshotDate={snapshotDate} selectedSku={selected?.sku ?? null} onPick={setSelectedSku} />
              )}
            </section>

            {selected && <DetailPanel row={selected} snapshotDate={snapshotDate} snapshotCount={snapshotDates.size} />}
          </div>
        </>
      )}
    </div>
  )
}

function BandChip({ flag, text }: { flag: StockFlag, text?: string }) {
  return (
    <span style={{ display: 'inline-block', whiteSpace: 'nowrap', padding: '3px 8px', borderRadius: 999, fontSize: 12, fontWeight: 600, color: BAND[flag].fg, background: BAND[flag].bg }}>
      {text ?? STOCK_FLAG_LABEL[flag]}
    </span>
  )
}

function CoverBar({ row }: { row: Insight }) {
  const pct = row.daysRemaining === null ? 0 : Math.min(row.daysRemaining, BAR_MAX_DAYS) / BAR_MAX_DAYS * 100
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 200 }}>
      <div aria-hidden="true" style={{ position: 'relative', flex: 1, height: 8, borderRadius: 4, background: 'var(--color-surface-alt)', boxShadow: 'inset 0 0 0 1px var(--color-stock-edge)' }}>
        <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${pct}%`, borderRadius: 4, background: BAND[row.flag].fg }} />
        {BAR_MARKS.map(m => (
          <div key={m} style={{ position: 'absolute', left: `${m / BAR_MAX_DAYS * 100}%`, top: -3, bottom: -3, width: 1, background: 'var(--color-stock-mark)' }} />
        ))}
      </div>
      <BandChip flag={row.flag} text={daysText(row.daysRemaining)} />
    </div>
  )
}

const th: React.CSSProperties = { padding: '8px', fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', textAlign: 'left', whiteSpace: 'nowrap' }
const thNum: React.CSSProperties = { ...th, textAlign: 'right' }
const td: React.CSSProperties = { padding: '8px', fontSize: 13, color: 'var(--color-text-primary)', verticalAlign: 'middle' }
const tdNum: React.CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }

function LensTable({ lens, rows, snapshotDate, selectedSku, onPick }: {
  lens: Lens, rows: Insight[], snapshotDate: string, selectedSku: string | null, onPick: (sku: string) => void
}) {
  return (
    <div style={{ overflowX: 'auto', padding: '8px 8px 12px' }}>
      <CardTable><table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
        <thead>
          <tr>
            <th style={th}>Produk</th>
            {lens === 'gudang' ? (
              <>
                {STOCK_WAREHOUSES.map(w => <th key={w} style={thNum}>{w.replace('Gudang ', '')}</th>)}
                <th style={thNum}>Gudang lain</th>
                <th style={th}>Perlu dicek</th>
              </>
            ) : (
              <>
                <th style={thNum}>Stok</th>
                <th style={thNum}>Jual/hari</th>
                <th style={th}>Cukup untuk</th>
                {lens === 'restock' ? (
                  <>
                    <th style={th}>Perkiraan habis</th>
                    <th style={thNum}>Saran pesan</th>
                  </>
                ) : (
                  <>
                    <th style={thNum}>Stok lebih</th>
                    <th style={thNum}>Kalau laju 2×</th>
                  </>
                )}
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.sku} style={{ borderTop: '1px solid var(--color-border)', background: r.sku === selectedSku ? 'var(--color-primary-subtle)' : undefined }}>
              <td style={td}>
                <button
                  onClick={() => onPick(r.sku)} aria-label={`Lihat detail ${r.productName}`}
                  style={{ border: 'none', background: 'transparent', padding: 0, textAlign: 'left', fontFamily: 'inherit', cursor: 'pointer', color: 'inherit', display: 'flex', flexDirection: 'column', gap: 2, minHeight: 44, justifyContent: 'center', maxWidth: 240 }}
                >
                  <span title={r.productName} style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 240 }}>{r.productName}</span>
                  <span className="font-mono" style={{ fontSize: 11, color: r.sku === selectedSku ? 'var(--color-text-primary)' : 'var(--color-text-secondary)' }}>{r.sku}</span>
                </button>
              </td>
              {lens === 'gudang' ? (
                <>
                  {STOCK_WAREHOUSES.map(w => <td key={w} style={tdNum}><WarehouseCell qty={r.byWarehouse[w] ?? 0} issue={r.issues[w]} /></td>)}
                  <td style={{ ...tdNum, color: 'var(--color-text-secondary)' }}>{r.otherTotal > 0 ? int(r.otherTotal) : '-'}</td>
                  <td style={{ ...td, fontSize: 12 }}>
                    {Object.entries(r.issues).map(([w, i]) => `${w.replace('Gudang ', '')} ${i === 'empty' ? 'kosong' : 'tipis'}`).join(', ') || '-'}
                  </td>
                </>
              ) : (
                <>
                  <td style={tdNum}>{int(r.availableTotal)}</td>
                  <td style={tdNum}>{r.avgDailySales > 0 ? dec(r.avgDailySales) : '0'}</td>
                  <td style={td}><CoverBar row={r} /></td>
                  {lens === 'restock' ? (
                    <>
                      <td style={{ ...td, whiteSpace: 'nowrap' }}>{runOutText(snapshotDate, r.daysRemaining)}</td>
                      <td style={{ ...tdNum, fontWeight: 600 }}>{r.restock > 0 ? int(r.restock) : '-'}</td>
                    </>
                  ) : (
                    <>
                      <td style={{ ...tdNum, fontWeight: 600 }}>{int(r.surplus)}</td>
                      <td style={tdNum}>{r.avgDailySales > 0 ? daysText(r.availableTotal / (r.avgDailySales * 2)) : '-'}</td>
                    </>
                  )}
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table></CardTable>
      {lens !== 'gudang' && (
        <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '8px 8px 0' }}>
          Garis pada bar: 14, {LOW_UP_TO_DAYS} dan {OVERSTOCK_ABOVE_DAYS} hari. Bar penuh = {BAR_MAX_DAYS} hari atau lebih.
        </p>
      )}
    </div>
  )
}

function WarehouseCell({ qty, issue }: { qty: number, issue: WarehouseIssue | undefined }) {
  const flag: StockFlag | null = issue === 'empty' ? 'critical' : issue === 'thin' ? 'low' : null
  return (
    <span style={{
      display: 'inline-block', minWidth: 56, padding: '3px 6px', borderRadius: 6, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
      fontWeight: flag ? 600 : 400, color: flag ? BAND[flag].fg : 'var(--color-text-primary)', background: flag ? BAND[flag].bg : undefined,
    }}>
      {int(qty)}{issue ? (issue === 'empty' ? ' kosong' : ' tipis') : ''}
    </span>
  )
}

function DetailPanel({ row, snapshotDate, snapshotCount }: { row: Insight, snapshotDate: string, snapshotCount: number }) {
  const others = Object.entries(row.byWarehouse)
    .filter(([w, q]) => !(STOCK_WAREHOUSES as readonly string[]).includes(w) && q > 0)
    .sort((a, b) => b[1] - a[1])
  const bars = [
    ...STOCK_WAREHOUSES.map(w => ({ label: w, qty: row.byWarehouse[w] ?? 0, counted: true })),
    ...others.map(([w, q]) => ({ label: w, qty: q, counted: false })),
  ]
  const max = Math.max(1, ...bars.map(b => b.qty))
  const dl: React.CSSProperties = { fontSize: 13, color: 'var(--color-text-secondary)' }
  const dd: React.CSSProperties = { fontSize: 13, fontWeight: 600, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--color-text-primary)' }

  return (
    <aside aria-label="Detail SKU" style={{ ...cardStyle, flex: '1 1 300px', minWidth: 0, padding: 18, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
        <span className="font-mono" style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{row.sku}</span>
        <h2 style={{ fontSize: 16, fontWeight: 700, lineHeight: 1.35, color: 'var(--color-text-primary)' }}>{row.productName}</h2>
        <BandChip flag={row.flag} />
      </div>
      <div>
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Cukup untuk</div>
        <div style={{ fontSize: 28, fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--color-text-primary)' }}>{daysText(row.daysRemaining)}</div>
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
          {row.daysRemaining === null ? 'Tidak ada penjualan di periode laju jual.' : `Perkiraan habis ${runOutText(snapshotDate, row.daysRemaining)} kalau laju jual tetap.`}
        </div>
      </div>
      <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: '8px 12px' }}>
        <dt style={dl}>Stok 4 gudang</dt><dd style={dd}>{int(row.availableTotal)}</dd>
        <dt style={dl}>Jual per hari</dt><dd style={dd}>{row.avgDailySales > 0 ? dec(row.avgDailySales) : '0'}</dd>
        <dt style={dl}>On order</dt><dd style={dd}>{row.onOrderTotal > 0 ? int(row.onOrderTotal) : '-'}</dd>
        <dt style={dl}>Saran pesan</dt><dd style={dd}>{row.restock > 0 ? int(row.restock) : '-'}</dd>
        <dt style={dl}>Stok lebih untuk promo</dt><dd style={dd}>{int(row.surplus)}</dd>
      </dl>
      <p style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--color-text-secondary)' }}>
        {row.avgDailySales > 0
          ? `Saran pesan: ${dec(row.avgDailySales)} × ${RESTOCK_TARGET_DAYS} hari − ${int(row.availableTotal)} stok${row.onOrderTotal > 0 ? ` − ${int(row.onOrderTotal)} on order` : ''}${row.restock > 0 ? ` = ${int(row.restock)}` : ', stok sudah cukup'}.`
          : 'Tidak laku di periode ini: pertimbangkan jadi free gift atau isi bundle.'}
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>Per gudang</h3>
        {bars.map(b => (
          <div key={b.label} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
              <span style={{ color: b.counted ? 'var(--color-text-primary)' : 'var(--color-text-secondary)' }}>{b.label}{b.counted ? '' : ' (tidak dihitung)'}</span>
              <span style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: 'var(--color-text-primary)' }}>{int(b.qty)}</span>
            </div>
            <div aria-hidden="true" style={{ height: 6, borderRadius: 3, background: 'var(--color-surface-alt)', boxShadow: 'inset 0 0 0 1px var(--color-stock-edge)' }}>
              <div style={{ height: 6, borderRadius: 3, width: `${b.qty / max * 100}%`, background: b.counted ? 'var(--color-primary)' : 'var(--color-stock-mark)' }} />
            </div>
          </div>
        ))}
      </div>
      <p style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>
        Riwayat: {snapshotCount} snapshot.{snapshotCount < 2 ? ' Tren muncul setelah snapshot kedua.' : ' Lihat tab Tren stok.'}
      </p>
    </aside>
  )
}

function TrendPanel({ sku, snapshotCount, history, onImport }: { sku: string | null, snapshotCount: number, history: StockHistoryPoint[], onImport: () => void }) {
  if (snapshotCount < 2) {
    return (
      <div style={{ padding: 16 }}>
        <div style={{ border: '1px dashed var(--color-border-strong)', borderRadius: 12, padding: 24, display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
          <LineChart size={26} aria-hidden="true" color="var(--color-text-secondary)" />
          <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--color-text-primary)' }}>Tren butuh minimal 2 snapshot</p>
          <p style={{ fontSize: 13, lineHeight: 1.55, color: 'var(--color-text-secondary)', maxWidth: 560 }}>
            Baru ada {snapshotCount} snapshot. Import snapshot gudang tiap minggu, misalnya tiap Senin, supaya grafik stok per gudang muncul di sini.
          </p>
          <button onClick={onImport} style={{ ...ghostBtnStyle, marginTop: 4 }}><Upload size={14} /> Import snapshot</button>
        </div>
      </div>
    )
  }
  return (
    <div style={{ padding: 16 }}>
      {sku && <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: 'var(--color-text-primary)' }}>Riwayat stok: <span className="font-mono">{sku}</span></div>}
      <StockHistoryChart points={history} />
    </div>
  )
}
