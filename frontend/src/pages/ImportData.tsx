import { useEffect, useState, useSyncExternalStore } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { Upload, FileSpreadsheet, FileText, Database, CheckCircle2, XCircle, AlertTriangle, Loader2, Trash2 } from 'lucide-react'
import { deleteImportBatch } from '../lib/importWarehouse'
import { deleteEverproBatch } from '../lib/importEverpro'
import { verifyDbFile, deleteDbImportRecord, type VerifyResult } from '../lib/importCsDb'
import {
  subscribeWarehouseImport, getWarehouseImportState, startWarehouseImport,
  subscribeEverproImport, getEverproImportState, startEverproImport,
  subscribeDbImportBatch, getDbImportBatchState, startDbImportBatch, resetDbImportBatch,
  isAnyImportRunning, type DbBatchItem,
} from '../lib/importStore'
import { getDB } from '../lib/db'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, infoBoxStyle } from '../lib/styles'
import CardTable from '../components/mobile/CardTable'

const TABS = ['Warehouse', 'Everpro', 'Import .db dari CS'] as const
// Web: order masuk lewat sinkron Soscom dan CS input langsung di server, jadi kedua tab ini dinonaktifkan sementara.
const WEB_DISABLED_TABS: readonly string[] = ['Warehouse', 'Import .db dari CS']
type Tab = typeof TABS[number]

interface HistoryRow {
  batchId: number | null
  dbImportId: number | null
  type: string
  filename: string
  cs_name: string | null
  date: string
  status: string
  rows: number
}

const BRAND_LABEL: Record<string, string> = { amura: 'Amura', reglow: 'Reglow' }
function brandLabel(b: string): string { return BRAND_LABEL[b] ?? b }

function statusLabel(status: string): string {
  if (status === 'running') return 'Importing...'
  if (status === 'partial') return 'Sebagian Gagal'
  if (status === 'failed') return 'Gagal'
  return 'Berhasil'
}

// Warehouse batches are tagged with their dominant brand at import time (see importWarehouse.ts);
// batches with no brand (pre-migration, or non-warehouse types) show regardless of active brand.
async function loadHistory(brand: 'amura' | 'reglow' | null): Promise<HistoryRow[]> {
  const d = getDB()
  const batches = await d.select<{ id: number, import_type: string, filename: string, imported_at: string, success_rows: number, status: string | null }[]>(
    `SELECT id, import_type, filename, imported_at, success_rows, status FROM import_batches
     WHERE CAST($1 AS TEXT) IS NULL OR brand IS NULL OR brand = $1
     ORDER BY imported_at DESC LIMIT 30`,
    [brand]
  )
  const dbImports = await d.select<{ id: number, cs_name: string | null, filename: string, imported_at: string, is_valid: number, rows_merged: number }[]>(
    'SELECT id, cs_name, filename, imported_at, is_valid, rows_merged FROM cs_db_imports ORDER BY imported_at DESC LIMIT 30'
  )
  const rows: HistoryRow[] = [
    ...batches.map(b => ({ batchId: b.import_type === 'warehouse' || b.import_type === 'everpro' ? b.id : null, dbImportId: null, type: b.import_type, filename: b.filename, cs_name: null, date: b.imported_at, status: statusLabel(b.status ?? 'success'), rows: b.success_rows })),
    ...dbImports.map(b => ({ batchId: null, dbImportId: b.id, type: 'db', filename: b.filename, cs_name: b.cs_name, date: b.imported_at, status: b.is_valid ? 'Berhasil' : 'Gagal Verifikasi', rows: b.rows_merged })),
  ]
  return rows.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30)
}

function WarehouseTab() {
  const { importing, step, progress, result, error } = useSyncExternalStore(subscribeWarehouseImport, getWarehouseImportState)

  async function handlePick() {
    const selected = await open({ multiple: false, filters: [{ name: 'Excel', extensions: ['xlsx', 'xls'] }] })
    if (!selected || Array.isArray(selected)) return
    const filename = selected.split(/[/\\]/).pop() ?? selected
    try {
      await startWarehouseImport(selected, filename, async mismatch => {
        const lines = mismatch.counts.map(c =>
          `• ${brandLabel(c.brand)}: ${c.rows.toLocaleString('id-ID')} baris` +
          (c.sampleSkus.length > 0 ? ` (contoh SKU: ${c.sampleSkus.join(', ')})` : '')
        )
        if (mismatch.undetectedRows > 0) {
          lines.push(`• Brand tidak terdeteksi: ${mismatch.undetectedRows.toLocaleString('id-ID')} baris`)
        }
        return window.confirm(
          `File ini berisi data dari brand lain.\n\n` +
          `Workspace aktif: ${brandLabel(mismatch.activeBrand)}\n\n` +
          `Isi file berdasarkan SKU:\n${lines.join('\n')}\n\n` +
          `Order tetap masuk ke brand-nya masing-masing sesuai SKU, jadi datanya tidak akan tertukar. ` +
          `Tapi kalau kamu salah pilih file, batalkan sekarang — belum ada satu baris pun yang ditulis.\n\n` +
          `Lanjutkan import?`
        )
      })
    } catch (e) {
      // startWarehouseImport already records the error in the shared store when it runs;
      // this catch only fires for the "another import is already running" guard.
      window.alert(String(e))
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...cardStyle, padding: 40, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, border: '2px dashed var(--color-border)' }}>
        <Upload size={32} color="var(--color-text-secondary)" />
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--color-text-primary)' }}>Import file warehouse (.xlsx)</div>
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Tanpa filter CS — semua data warehouse diproses</div>
        <button onClick={handlePick} disabled={importing} style={primaryBtnStyle}><FileSpreadsheet size={16} /> Pilih File</button>
      </div>

      {importing && step && (
        <div style={{ ...infoBoxStyle }}>
          <Loader2 size={15} className="spin" color="var(--color-primary)" />
          <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
            {step}{progress ? ` (${progress.current}/${progress.total})` : ''}...
          </span>
        </div>
      )}
      {error && (
        <div style={{ ...infoBoxStyle, background: 'var(--color-danger-subtle)' }}>
          <XCircle size={15} color="var(--color-danger)" />
          <span style={{ fontSize: 13, color: 'var(--color-danger)' }}>{error}</span>
        </div>
      )}
      {result && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
          <StatCard label="Total" value={result.total} color="var(--color-text-primary)" />
          <StatCard label="Berhasil" value={result.success + result.updated} color="var(--color-success)" />
          <StatCard label="Dilewati" value={result.skipped} color="var(--color-text-secondary)" />
          <StatCard label="Gagal" value={result.errors} color="var(--color-danger)" />
        </div>
      )}
      {result && result.brandRows.length > 0 && (
        <div style={{ ...infoBoxStyle }}>
          <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
            Baris per brand:{' '}
            {result.brandRows.map(b => `${brandLabel(b.brand)} ${b.rows.toLocaleString('id-ID')}`).join(' · ')}
            {result.undetectedRows > 0 && ` · brand tidak terdeteksi ${result.undetectedRows.toLocaleString('id-ID')}`}
          </span>
        </div>
      )}
    </div>
  )
}

function EverproTab({ onImported }: { onImported: () => void }) {
  const { importing, count, files, result, error } = useSyncExternalStore(subscribeEverproImport, getEverproImportState)

  async function handlePick() {
    const selected = await open({ multiple: true, filters: [{ name: 'CSV', extensions: ['csv'] }] })
    if (!selected) return
    const paths = Array.isArray(selected) ? selected : [selected]
    if (paths.length === 0) return
    try {
      await startEverproImport(paths.map(path => ({ path, filename: path.split(/[/\\]/).pop() ?? path })))
    } catch (e) {
      window.alert(String(e))
    }
    onImported()
  }

  const current = files.findIndex(f => f.status === 'importing')

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...infoBoxStyle, background: 'var(--color-warning-subtle)' }}>
        <AlertTriangle size={15} color="var(--color-warning)" />
        <span style={{ fontSize: 13, color: 'var(--color-warning)' }}>File bisa sangat besar (&gt;70MB). Proses mungkin beberapa menit per file.</span>
      </div>

      <div style={{ ...cardStyle, padding: 40, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, border: '2px dashed var(--color-border)' }}>
        <FileText size={32} color="var(--color-text-secondary)" />
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--color-text-primary)' }}>Import Everpro Broadcast (.csv)</div>
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Bisa pilih beberapa file sekaligus</div>
        <button onClick={handlePick} disabled={importing} style={primaryBtnStyle}>{importing ? <Loader2 size={16} className="spin" /> : <FileText size={16} />} Pilih File</button>
      </div>

      {importing && (
        <div style={infoBoxStyle}>
          <Loader2 size={15} className="spin" color="var(--color-primary)" />
          <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
            {files.length > 1 && current >= 0 ? `File ${current + 1} dari ${files.length}: ` : ''}{count} baris diproses...
          </span>
        </div>
      )}
      {files.length > 1 && (
        <div style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {files.map((f, i) => (
            <BatchItemRow
              key={i}
              item={f}
              detail={f.status === 'success' && f.result ? `${f.result.total.toLocaleString('id-ID')} baris, ${f.result.matched.toLocaleString('id-ID')} cocok` : undefined}
            />
          ))}
        </div>
      )}
      {error && (
        <div style={{ ...infoBoxStyle, background: 'var(--color-danger-subtle)' }}>
          <XCircle size={15} color="var(--color-danger)" />
          <span style={{ fontSize: 13, color: 'var(--color-danger)' }}>{error}</span>
        </div>
      )}
      {result && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
          <StatCard label="Total" value={result.total} color="var(--color-text-primary)" />
          <StatCard label="Cocok ke Customer" value={result.matched} color="var(--color-success)" />
          <StatCard label="Tidak Cocok" value={result.unmatched} color="var(--color-text-secondary)" />
        </div>
      )}
    </div>
  )
}

interface PickedDbFile { path: string, filename: string, verify: VerifyResult }

// Module-level (not React state): persists across DbImportTab mounts/unmounts for the whole app
// session, mirroring the lifetime of the module-level batch store in importStore.ts. Tracks which
// completed batch's `items` array has already triggered onImported(), so a batch is reported
// exactly once — including one that finished while the tab was switched away — no matter how many
// times the component remounts afterward (a React ref would reset on every remount and re-fire).
let lastNotifiedBatchItems: DbBatchItem[] | null = null

function DbImportTab({ onImported }: { onImported: () => void }) {
  const [pickedFiles, setPickedFiles] = useState<PickedDbFile[] | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const { running, items } = useSyncExternalStore(subscribeDbImportBatch, getDbImportBatchState)
  // Tracks whether THIS pick-round has a batch to show (running or just-finished). The store
  // clears `items` back to [] via resetDbImportBatch() the moment a new pick starts (see
  // handlePick below), so a plain items.length check is enough here — it won't resurrect a
  // previous, already-cleared batch. Initialized from the live store so that remounting mid-batch
  // or right after a batch finished (e.g. the user switched tabs away and back) still shows the
  // in-progress/finished batch instead of the picker.
  const [batchStarted, setBatchStarted] = useState<boolean>(() => getDbImportBatchState().items.length > 0)
  // `items` gets a brand-new array reference each time a batch starts (see startDbImportBatch) and
  // holds a stable reference from the moment the last file finishes until the next batch starts.
  // Comparing against `lastNotifiedBatchItems` (rather than watching a running:true->false edge,
  // which a fresh mount can never observe) both catches completions missed while unmounted and
  // prevents double-firing for the same batch on subsequent remounts.
  useEffect(() => {
    if (!running && items.length > 0 && lastNotifiedBatchItems !== items) {
      lastNotifiedBatchItems = items
      onImported()
    }
  }, [running, items, onImported])

  async function handlePick() {
    // Both extensions stay listed for as long as any CS is still on a pre-gzip build — a .db.gz
    // is not even selectable under a 'db'-only filter, which reads as a missing file rather than
    // as a filter problem.
    const selected = await open({ multiple: true, filters: [{ name: 'Database', extensions: ['db', 'gz'] }] })
    if (!selected) return
    const paths = Array.isArray(selected) ? selected : [selected]
    setVerifying(true)
    setPickedFiles(null)
    setBatchStarted(false)
    resetDbImportBatch()
    const files: PickedDbFile[] = []
    for (const path of paths) {
      const filename = path.split(/[/\\]/).pop() ?? path
      const verify = await verifyDbFile(path)
      files.push({ path, filename, verify })
    }
    setPickedFiles(files)
    setVerifying(false)
  }

  async function handleImport() {
    if (!pickedFiles) return
    const validFiles = pickedFiles.filter(f => f.verify.isValid)
    setConfirming(false)
    setBatchStarted(true)
    try {
      await startDbImportBatch(validFiles.map(f => ({ path: f.path, filename: f.filename })))
    } catch (e) {
      // startDbImportBatch already records per-file errors in the shared store when it runs;
      // this catch only fires for the "another import is already running" guard, which throws
      // before any state write — roll batchStarted back so the picked-file list reappears
      // instead of a stale batch panel from the previous batch's finished data.
      setBatchStarted(false)
      window.alert(String(e))
    }
  }

  const validFiles = pickedFiles?.filter(f => f.verify.isValid) ?? []
  const invalidFiles = pickedFiles?.filter(f => !f.verify.isValid) ?? []
  const successItems = items.filter(it => it.status === 'success')
  const failedItems = items.filter(it => it.status === 'failed')
  const duplicatesFound = successItems.reduce((s, it) => s + (it.result?.duplicatesFound ?? 0), 0)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...cardStyle, padding: 40, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, border: '2px dashed var(--color-border)' }}>
        <Database size={32} color="var(--color-text-secondary)" />
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--color-text-primary)' }}>Upload Data CS (.db)</div>
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Bisa pilih lebih dari satu file sekaligus</div>
        <button onClick={handlePick} disabled={verifying || running} style={primaryBtnStyle}>
          {verifying ? <Loader2 size={16} className="spin" /> : <Database size={16} />} Pilih File .db
        </button>
      </div>

      {pickedFiles && !batchStarted && validFiles.length > 0 && (
        <div style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {validFiles.map((f, i) => (
            <div key={i} style={{ ...infoBoxStyle, background: 'var(--color-success-subtle)' }}>
              <CheckCircle2 size={15} color="var(--color-success)" />
              <span style={{ fontSize: 13, color: 'var(--color-success)' }}>
                Terverifikasi — CS: <strong>{f.verify.csName ?? 'Tidak diketahui'}</strong> · {f.filename}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Kept visible whenever pickedFiles exists — regardless of batchStarted — so a skipped
          file's filename + error is never lost once the batch starts. verifyDbFile never writes
          to cs_db_imports, so this in-memory list is the only record a lead has of which files
          were skipped and why. */}
      {invalidFiles.length > 0 && (
        <div style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {invalidFiles.map((f, i) => (
            <div key={i} style={{ ...infoBoxStyle, background: 'var(--color-danger-subtle)' }}>
              <XCircle size={15} color="var(--color-danger)" />
              <span style={{ fontSize: 13, color: 'var(--color-danger)' }}>
                {f.filename} dilewati — file tidak valid atau bukan database FairTrack.
                {f.verify.errorMessage ? ` (${f.verify.errorMessage})` : ''}
              </span>
            </div>
          ))}
        </div>
      )}

      {validFiles.length > 0 && !batchStarted && (
        <button onClick={() => setConfirming(true)} disabled={running || isAnyImportRunning()} style={ghostBtnStyle}>
          {running ? <Loader2 size={16} className="spin" /> : <Database size={16} />} Import &amp; Merge Semua ({validFiles.length} file)
        </button>
      )}

      {confirming && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }} onClick={() => setConfirming(false)}>
          <div style={{ ...cardStyle, width: 'min(420px, calc(100vw - 32px))', padding: 24 }} onClick={e => e.stopPropagation()}>
            <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 10px', color: 'var(--color-text-primary)' }}>Konfirmasi Import</h2>
            <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '0 0 12px' }}>Import akan merge {validFiles.length} file CS ini ke database Lead:</p>
            <ul style={{ fontSize: 13, color: 'var(--color-text-primary)', margin: '0 0 20px', paddingLeft: 18 }}>
              {validFiles.map((f, i) => <li key={i}>{f.verify.csName ?? 'Tidak diketahui'} — {f.filename}</li>)}
            </ul>
            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={() => setConfirming(false)} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center' }}>Batal</button>
              <button onClick={handleImport} disabled={running} style={{ ...primaryBtnStyle, flex: 1 }}>Lanjut</button>
            </div>
          </div>
        </div>
      )}

      {batchStarted && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {items.map((it, i) => <BatchItemRow key={i} item={it} />)}
          </div>
          {!running && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
              <StatCard label="Customer Baru" value={successItems.reduce((s, it) => s + (it.result?.customersInserted ?? 0), 0)} color="var(--color-success)" />
              <StatCard label="Order Baru" value={successItems.reduce((s, it) => s + (it.result?.ordersInserted ?? 0), 0)} color="var(--color-success)" />
              {/* Its own card rather than being folded into a total: a CS report often brings no
                  new customer and no new order, and return handling is then the only thing it
                  contributed. Shown separately so "0 / 0" can no longer read as "nothing merged". */}
              <StatCard label="Retur Ter-update" value={successItems.reduce((s, it) => s + (it.result?.returnsMerged ?? 0), 0)} color="var(--color-primary)" />
              <StatCard label="Duplikasi Terdeteksi" value={duplicatesFound} color={duplicatesFound > 0 ? 'var(--color-warning)' : 'var(--color-text-secondary)'} />
              <StatCard label="Gagal" value={failedItems.length} color={failedItems.length > 0 ? 'var(--color-danger)' : 'var(--color-text-secondary)'} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function BatchItemRow({ item, detail }: { item: Pick<DbBatchItem, 'filename' | 'status' | 'error'>, detail?: string }) {
  const icon = item.status === 'importing' ? <Loader2 size={15} className="spin" color="var(--color-primary)" />
    : item.status === 'success' ? <CheckCircle2 size={15} color="var(--color-success)" />
    : item.status === 'failed' ? <XCircle size={15} color="var(--color-danger)" />
    : <Database size={15} color="var(--color-text-secondary)" />
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
      {icon}
      <span style={{ color: item.status === 'failed' ? 'var(--color-danger)' : 'var(--color-text-primary)' }}>{item.filename}</span>
      {item.status === 'failed' && item.error && <span style={{ color: 'var(--color-text-secondary)', fontSize: 12 }}>— {item.error}</span>}
      {detail && <span style={{ color: 'var(--color-text-secondary)', fontSize: 12 }}>· {detail}</span>}
    </div>
  )
}

function StatCard({ label, value, color }: { label: string, value: number, color: string }) {
  return (
    <div style={{ ...cardStyle, padding: 16 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 700, color }}>{value}</div>
    </div>
  )
}

export default function ImportData() {
  const [tab, setTab] = useState<Tab>('Everpro')
  const [history, setHistory] = useState<HistoryRow[]>([])
  const [deletingKey, setDeletingKey] = useState<string | null>(null)
  const activeBrand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)

  async function refreshHistory() {
    setHistory(await loadHistory(activeBrand))
  }

  useEffect(() => { refreshHistory() }, [activeBrand])

  async function handleDeleteBatch(batchId: number, type: string) {
    setDeletingKey(`batch:${batchId}`)
    try {
      if (type === 'everpro') await deleteEverproBatch(batchId)
      else await deleteImportBatch(batchId)
      await refreshHistory()
    } finally {
      setDeletingKey(null)
    }
  }

  async function handleDeleteDbImport(id: number) {
    setDeletingKey(`db:${id}`)
    try {
      await deleteDbImportRecord(id)
      await refreshHistory()
    } finally {
      setDeletingKey(null)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--color-border)' }}>
        {TABS.map(t => {
          const disabled = WEB_DISABLED_TABS.includes(t)
          return (
            <button key={t} onClick={() => setTab(t)} disabled={disabled}
              title={disabled ? 'Belum tersedia di versi web' : undefined} style={{
              border: 'none', background: 'transparent', cursor: disabled ? 'not-allowed' : 'pointer', fontFamily: 'inherit',
              padding: '10px 16px', fontSize: 13, fontWeight: 600, opacity: disabled ? 0.5 : 1,
              color: tab === t ? 'var(--color-primary)' : 'var(--color-text-secondary)',
              borderBottom: tab === t ? '2px solid var(--color-primary)' : '2px solid transparent',
            }}>{t}</button>
          )
        })}
      </div>

      {tab === 'Warehouse' && !WEB_DISABLED_TABS.includes(tab) && <WarehouseTab />}
      {tab === 'Everpro' && <EverproTab onImported={refreshHistory} />}
      {tab === 'Import .db dari CS' && !WEB_DISABLED_TABS.includes(tab) && <DbImportTab onImported={refreshHistory} />}

      <div style={{ ...cardStyle, padding: 16 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', marginBottom: 12 }}>Riwayat Import</div>
        {history.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Belum ada riwayat import.</div>
        ) : (
          <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                <th style={{ padding: '6px 8px', fontWeight: 600 }}>Tipe</th>
                <th style={{ padding: '6px 8px', fontWeight: 600 }}>Filename</th>
                <th style={{ padding: '6px 8px', fontWeight: 600 }}>CS</th>
                <th style={{ padding: '6px 8px', fontWeight: 600 }}>Tanggal</th>
                <th style={{ padding: '6px 8px', fontWeight: 600 }}>Status</th>
                <th style={{ padding: '6px 8px', fontWeight: 600 }}>Rows</th>
                <th style={{ padding: '6px 8px', fontWeight: 600 }}></th>
              </tr>
            </thead>
            <tbody>
              {history.map((h, i) => (
                <tr key={i} style={{ borderTop: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '8px' }}>
                    <span style={{ padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: 'var(--color-surface-alt)', textTransform: 'capitalize' }}>{h.type}</span>
                  </td>
                  <td style={{ padding: '8px' }}>{h.filename}</td>
                  <td style={{ padding: '8px', color: 'var(--color-text-secondary)' }}>{h.cs_name ?? '—'}</td>
                  <td style={{ padding: '8px', color: 'var(--color-text-secondary)' }}>{h.date}</td>
                  <td style={{ padding: '8px', color: h.status === 'Berhasil' ? 'var(--color-success)' : 'var(--color-danger)' }}>{h.status}</td>
                  <td style={{ padding: '8px' }}>{h.rows}</td>
                  <td style={{ padding: '8px', textAlign: 'right' }}>
                    {h.batchId != null && (
                      <button
                        onClick={() => handleDeleteBatch(h.batchId!, h.type)}
                        disabled={deletingKey === `batch:${h.batchId}`}
                        title="Hapus import ini"
                        style={{ border: 'none', background: 'transparent', cursor: deletingKey === `batch:${h.batchId}` ? 'wait' : 'pointer', color: 'var(--color-danger)', display: 'flex', padding: 4 }}
                      >
                        {deletingKey === `batch:${h.batchId}` ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                      </button>
                    )}
                    {h.dbImportId != null && (
                      <button
                        onClick={() => handleDeleteDbImport(h.dbImportId!)}
                        disabled={deletingKey === `db:${h.dbImportId}`}
                        title="Hapus catatan import ini (data yang sudah tergabung tidak ikut terhapus)"
                        style={{ border: 'none', background: 'transparent', cursor: deletingKey === `db:${h.dbImportId}` ? 'wait' : 'pointer', color: 'var(--color-danger)', display: 'flex', padding: 4 }}
                      >
                        {deletingKey === `db:${h.dbImportId}` ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></CardTable>
        )}
      </div>
    </div>
  )
}
