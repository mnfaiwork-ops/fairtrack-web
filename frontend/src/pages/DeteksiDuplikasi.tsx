import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import * as XLSX from 'xlsx'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { ShieldCheck, Phone, X, Search, Loader2, Square, ChevronLeft, ChevronRight } from 'lucide-react'
import {
  getDuplicateDetections, getActiveCount, confirmViolation, dismissViolation,
  DUPLICATE_DETECTIONS_PAGE_SIZE, type DuplicateRow, type DuplicateFilters,
} from '../lib/deteksiDuplikasiQueries'
import { getUnscannedOrderCount } from '../lib/duplicateDetection'
import { subscribeDuplicateAnalysis, getDuplicateAnalysisState, startDuplicateAnalysis, cancelDuplicateAnalysis } from '../lib/duplicateDetectionStore'
import { getDB } from '../lib/db'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import DetectionPulse from '../components/DetectionPulse'
import Select from '../components/Select'
import DatePicker from '../components/DatePicker'
import { SkeletonCards } from '../components/Skeleton'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, textareaStyle, labelStyle } from '../lib/styles'
import ExportXlsxButton from '../components/ExportXlsxButton'

// Default to the last 3 months so the list opens on what's actually actionable — a full
// historical backlog scan detects everything the same day regardless of how old the underlying
// order is, so without this the list opens dominated by old, likely-already-resolved cases.
function threeMonthsAgo(): string {
  const d = new Date()
  d.setMonth(d.getMonth() - 3)
  return d.toISOString().slice(0, 10)
}

const CRITERIA_META: Record<string, { label: string, bg: string, color: string }> = {
  phone: { label: 'NOMOR HP', bg: 'var(--color-primary-subtle)', color: 'var(--color-primary)' },
  name_address: { label: 'NAMA + ALAMAT', bg: '#F5F3FF', color: '#8B5CF6' },
  same_cs_new: { label: 'BALIK KE CS NEW SAMA', bg: 'var(--color-danger-subtle)', color: 'var(--color-danger)' },
  different_cs_new: { label: 'CS NEW BEDA (IKLAN)', bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' },
}

function rupiah(n: number | null): string {
  if (n == null) return '—'
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

function highlightMatchedTokens(a: string | null, b: string | null): string[] {
  if (!a || !b) return []
  const tokensA = a.toLowerCase().split(/\s+/).filter(t => t.length > 2)
  const tokensB = new Set(b.toLowerCase().split(/\s+/).filter(t => t.length > 2))
  return tokensA.filter(t => tokensB.has(t))
}

function HighlightedAddress({ address, matchedTokens }: { address: string | null, matchedTokens: string[] }) {
  if (!address) return <span>—</span>
  const words = address.split(/(\s+)/)
  return (
    <span>
      {words.map((w, i) => matchedTokens.includes(w.toLowerCase()) ? (
        <span key={i} style={{ background: 'var(--color-warning-subtle)', borderRadius: 3, padding: '0 2px' }}>{w}</span>
      ) : <span key={i}>{w}</span>)}
    </span>
  )
}

function DismissDialog({ onConfirm, onCancel }: { onConfirm: (reason: string) => void, onCancel: () => void }) {
  const [reason, setReason] = useState('')
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }} onClick={onCancel}>
      <div style={{ ...cardStyle, width: 400, padding: 24 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 18 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>Dismiss Deteksi</h2>
          <button onClick={onCancel} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}><X size={18} /></button>
        </div>
        <label style={labelStyle}>Alasan (wajib)</label>
        <textarea value={reason} onChange={e => setReason(e.target.value)} style={{ ...textareaStyle, marginBottom: 20 }} placeholder="Kenapa ini bukan pelanggaran?" />
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCancel} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center' }}>Batal</button>
          <button onClick={() => onConfirm(reason)} disabled={!reason.trim()} style={{ ...primaryBtnStyle, flex: 1, opacity: reason.trim() ? 1 : 0.5 }}>Dismiss</button>
        </div>
      </div>
    </div>
  )
}

export default function DeteksiDuplikasi() {
  const [activeCount, setActiveCount] = useState(0)
  const [status, setStatus] = useState<'aktif' | 'dismissed'>('aktif')
  const [csNew, setCsNew] = useState('')
  const [csRetention, setCsRetention] = useState('')
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [criteria, setCriteria] = useState('')
  const [purchaseGap, setPurchaseGap] = useState<'' | '1-10' | '11-60' | '60+'>('')
  const [dateFrom, setDateFrom] = useState(threeMonthsAgo())
  const [dateTo, setDateTo] = useState('')
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const [rows, setRows] = useState<DuplicateRow[]>([])
  const [loading, setLoading] = useState(true)
  const [dismissingId, setDismissingId] = useState<number | null>(null)
  const [csNewOptions, setCsNewOptions] = useState<string[]>([])
  const [csRetentionOptions, setCsRetentionOptions] = useState<string[]>([])
  const [unscannedCount, setUnscannedCount] = useState(0)
  const { running: analyzing, result: analyzeResult, error: analyzeError, progress: analyzeProgress } = useSyncExternalStore(subscribeDuplicateAnalysis, getDuplicateAnalysisState)
  const prevAnalyzing = useRef(analyzing)

  function currentFilters(): DuplicateFilters {
    return {
      csNew: csNew || undefined, csRetention: csRetention || undefined,
      brand: brand ?? undefined, criteria: criteria || undefined,
      isDismissed: status === 'dismissed',
      dateFrom: dateFrom || undefined, dateTo: dateTo || undefined,
      purchaseGap: purchaseGap || undefined,
    }
  }

  async function load() {
    if (!brand) return
    setLoading(true)
    const { rows: r, total: t } = await getDuplicateDetections(currentFilters(), page)
    setRows(r)
    setTotal(t)
    setActiveCount(await getActiveCount(brand))
    setUnscannedCount(await getUnscannedOrderCount())
    setLoading(false)
  }

  function handleAnalyze() {
    startDuplicateAnalysis(unscannedCount)
  }

  // Reload once the store-driven analysis transitions from running to finished — covers both
  // "I clicked it and I'm still on this page" and "I clicked it, left, came back after it finished".
  useEffect(() => {
    if (prevAnalyzing.current && !analyzing) load()
    prevAnalyzing.current = analyzing
  }, [analyzing])

  useEffect(() => {
    if (!brand) return
    (async () => {
      const d = getDB()
      const csNewRows = await d.select<{ name: string }[]>('SELECT DISTINCT cs_new_name as name FROM duplicate_detections WHERE cs_new_name IS NOT NULL AND brand=$1', [brand])
      const csRetentionRows = await d.select<{ name: string }[]>('SELECT DISTINCT cs_retention_name as name FROM duplicate_detections WHERE cs_retention_name IS NOT NULL AND brand=$1', [brand])
      setCsNewOptions(csNewRows.map(r => r.name).sort())
      setCsRetentionOptions(csRetentionRows.map(r => r.name).sort())
    })()
  }, [brand])

  useEffect(() => { setPage(0) }, [status, csNew, csRetention, brand, criteria, purchaseGap, dateFrom, dateTo])
  useEffect(() => { load() }, [status, csNew, csRetention, brand, criteria, purchaseGap, dateFrom, dateTo, page])

  async function handleConfirmViolation(id: number, isInfoOnly: boolean) {
    await confirmViolation(id, isInfoOnly)
    await load()
  }

  async function handleDismissConfirm(reason: string) {
    if (dismissingId == null) return
    await dismissViolation(dismissingId, reason)
    setDismissingId(null)
    await load()
  }

  async function handleExport() {
    const { rows: allRows } = await getDuplicateDetections(currentFilters(), 0, Math.max(total, 1))
    const data = allRows.map(r => ({
      'Customer Baru': r.new_customer_name, 'HP Baru': r.new_customer_phone,
      'Customer Cocok': r.matched_customer_name, 'HP Cocok': r.matched_customer_phone,
      Kriteria: r.match_criteria, Skor: Math.round(r.match_score * 100),
      'CS New': r.cs_new_name, 'CS Retention': r.cs_retention_name, Brand: r.brand,
      'No Order Awal': r.matched_first_order_no, 'Tanggal Pembelian Awal': r.matched_first_order_at?.slice(0, 10) ?? '',
      'No Order Duplikasi': r.new_order_no, 'Tanggal Duplikasi': r.order_at?.slice(0, 10) ?? '',
      'Besaran Order Duplikasi': r.total ?? 0,
      'Terdeteksi': r.detected_at,
    }))
    const ws = XLSX.utils.json_to_sheet(data)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Duplikasi')
    const dest = await save({ defaultPath: 'deteksi_duplikasi.xlsx', filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
    if (!dest) return
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
    await writeFile(dest, new Uint8Array(out))
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...cardStyle, padding: 16, display: 'flex', alignItems: 'center', gap: 12 }}>
        <Search size={18} color="var(--color-text-secondary)" />
        <span style={{ flex: 1, fontSize: 13, color: 'var(--color-text-secondary)' }}>
          {analyzing
            ? `Analisis sedang berjalan${analyzeProgress ? ` — ${analyzeProgress.processed}/${analyzeProgress.total} order` : ''}. Aman ditinggal ke halaman lain, hasilnya nempel di sini pas lu balik.`
            : unscannedCount > 0 ? `${unscannedCount} order belum dianalisis (upload warehouse baru & data lama).` : 'Semua order sudah dianalisis.'}
          {analyzeResult && <div style={{ marginTop: 2, color: 'var(--color-text-primary)', fontWeight: 500 }}>{analyzeResult}</div>}
          {analyzeError && <div style={{ marginTop: 2, color: 'var(--color-danger)', fontWeight: 500 }}>Gagal: {analyzeError}</div>}
        </span>
        {analyzing && (
          <button onClick={cancelDuplicateAnalysis} style={{ ...ghostBtnStyle, border: '1px solid var(--color-danger)', color: 'var(--color-danger)' }}>
            <Square size={14} /> Stop
          </button>
        )}
        <button onClick={handleAnalyze} disabled={analyzing || unscannedCount === 0} style={{ ...primaryBtnStyle, opacity: unscannedCount === 0 ? 0.5 : 1 }}>
          {analyzing ? <Loader2 size={16} className="spin" /> : <Search size={16} />} Analisis Duplikasi
        </button>
      </div>

      {activeCount > 0 && (
        <div style={{ ...cardStyle, padding: 16, display: 'flex', alignItems: 'center', gap: 12, background: 'var(--color-danger-subtle)' }}>
          <DetectionPulse count={activeCount} />
          <span style={{ flex: 1, fontSize: 14, fontWeight: 600, color: 'var(--color-danger)' }}>{activeCount} pelanggaran belum ditangani</span>
          <ExportXlsxButton onExport={handleExport} style={{}} />
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Select value={status} onChange={v => setStatus(v as 'aktif' | 'dismissed')} style={{ width: 150 }}>
          <option value="aktif">Aktif</option>
          <option value="dismissed">Dismissed</option>
        </Select>
        <Select value={csNew} onChange={setCsNew} style={{ width: 180 }} searchable allowCustom placeholder="Semua CS New">
          {csNewOptions.map(c => <option key={c} value={c}>{c}</option>)}
        </Select>
        <Select value={csRetention} onChange={setCsRetention} style={{ width: 180 }} searchable allowCustom placeholder="Semua CS Retention">
          {csRetentionOptions.map(c => <option key={c} value={c}>{c}</option>)}
        </Select>
        <Select value={criteria} onChange={setCriteria} style={{ width: 200 }}>
          <option value="">Semua Kriteria</option>
          <option value="same_cs_new">Balik ke CS New Sama</option>
          <option value="different_cs_new">CS New Beda (Iklan)</option>
          <option value="phone">Nomor HP</option>
          <option value="name_address">Nama + Alamat</option>
        </Select>
        <Select value={purchaseGap} onChange={v => setPurchaseGap(v as typeof purchaseGap)} style={{ width: 200 }}>
          <option value="">Semua Jarak Pembelian</option>
          <option value="1-10">1–10 hari</option>
          <option value="11-60">11–60 hari</option>
          <option value="60+">&gt;60 hari</option>
        </Select>
        <DatePicker value={dateFrom} onChange={setDateFrom} style={{ height: 38, width: 150 }} placeholder="Order dari" />
        <DatePicker value={dateTo} onChange={setDateTo} style={{ height: 38, width: 150 }} placeholder="Order s.d." />
        {dateFrom && (
          <button onClick={() => { setDateFrom(''); setDateTo('') }} style={{ ...ghostBtnStyle, height: 38 }}>Semua Tanggal</button>
        )}
      </div>

      {loading ? (
        <SkeletonCards />
      ) : rows.length === 0 ? (
        <div style={{ ...cardStyle, padding: 56, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
          <ShieldCheck size={40} color="var(--color-success)" />
          <span style={{ fontSize: 14, color: 'var(--color-text-secondary)' }}>Tidak ada duplikasi terdeteksi.</span>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {rows.map(r => {
            const meta = CRITERIA_META[r.match_criteria] ?? CRITERIA_META.name_address
            const matchedTokens = r.match_criteria === 'name_address' ? highlightMatchedTokens(r.new_customer_address, r.matched_customer_address) : []
            const isInfoOnly = r.match_criteria === 'different_cs_new'
            const isCsFlag = isInfoOnly || r.match_criteria === 'same_cs_new'

            if (r.is_dismissed) {
              return (
                <div key={r.id} style={{ ...cardStyle, padding: 14, background: 'var(--color-surface-alt)' }}>
                  <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
                    <strong style={{ color: 'var(--color-text-primary)' }}>{r.new_customer_name}</strong> — {r.dismiss_reason} ({r.dismissed_at?.slice(0, 10)})
                  </div>
                </div>
              )
            }

            return (
              <div key={r.id} style={{ ...cardStyle, padding: 18 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <span style={{ fontSize: 18, fontWeight: 700, color: 'var(--color-text-primary)' }}>{r.new_customer_name}</span>
                      {r.new_customer_phone && (
                        <span className="font-mono" style={{ fontSize: 12, color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', gap: 4 }}>
                          <Phone size={11} />{r.new_customer_phone}
                        </span>
                      )}
                    </div>
                    <span style={{ padding: '4px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700, background: meta.bg, color: meta.color }}>{meta.label}{isCsFlag ? '' : ` (${Math.round(r.match_score * 100)}%)`}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button onClick={() => handleConfirmViolation(r.id, isInfoOnly)} style={isInfoOnly ? { ...ghostBtnStyle, height: 36, fontSize: 12 } : {
                      height: 36, padding: '0 12px', borderRadius: 9, border: 'none', background: 'var(--color-danger)',
                      color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                    }}>{isInfoOnly ? 'Tandai Dilihat' : 'Konfirmasi Pelanggaran'}</button>
                    <button onClick={() => setDismissingId(r.id)} style={{ ...ghostBtnStyle, height: 36, fontSize: 12 }}>Dismiss</button>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 12 }}>
                  <div style={{ padding: '10px 12px', background: 'var(--color-danger-subtle)', borderRadius: 9 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-danger)', marginBottom: 4 }}>DITANGANI CS NEW</div>
                    <div style={{ fontSize: 13, color: 'var(--color-text-primary)' }}>{r.cs_new_name ?? '—'}</div>
                  </div>
                  <div style={{ padding: '10px 12px', background: 'var(--color-success-subtle)', borderRadius: 9 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-success)', marginBottom: 4 }}>SEHARUSNYA CS RETENTION</div>
                    <div style={{ fontSize: 13, color: 'var(--color-text-primary)' }}>{r.cs_retention_name ?? 'Belum ada mapping'}</div>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, fontSize: 12, marginBottom: 12 }}>
                  <div>
                    <div style={{ color: 'var(--color-text-muted)', marginBottom: 2 }}>Produk</div>
                    <div style={{ color: 'var(--color-text-primary)' }}>{r.product_summary ?? '—'}</div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--color-text-muted)', marginBottom: 2 }}>Total</div>
                    <div style={{ color: 'var(--color-text-primary)' }}>{rupiah(r.total)}</div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--color-text-muted)', marginBottom: 2 }}>Status Order</div>
                    <div style={{ color: 'var(--color-text-primary)' }}>{r.status_order ?? '—'}</div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--color-text-muted)', marginBottom: 2 }}>Pembelian Awal</div>
                    <div style={{ color: 'var(--color-text-primary)' }}>{r.matched_first_order_at?.slice(0, 10) ?? '—'} · <span className="font-mono">{r.matched_first_order_no ?? '—'}</span></div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--color-text-muted)', marginBottom: 2 }}>Duplikasi</div>
                    <div style={{ color: 'var(--color-text-primary)' }}>{r.order_at?.slice(0, 10) ?? '—'} · <span className="font-mono">{r.new_order_no ?? '—'}</span></div>
                  </div>
                </div>

                <div style={{ fontSize: 12 }}>
                  <div style={{ color: 'var(--color-text-muted)', marginBottom: 2 }}>Alamat Baru</div>
                  <div style={{ color: 'var(--color-text-secondary)', marginBottom: 8 }}><HighlightedAddress address={r.new_customer_address} matchedTokens={matchedTokens} /></div>
                  <div style={{ color: 'var(--color-text-muted)', marginBottom: 2 }}>Alamat Customer Cocok</div>
                  <div style={{ color: 'var(--color-text-secondary)' }}><HighlightedAddress address={r.matched_customer_address} matchedTokens={matchedTokens} /></div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {!loading && rows.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, color: 'var(--color-text-secondary)' }}>
          <span>{page * DUPLICATE_DETECTIONS_PAGE_SIZE + 1}–{page * DUPLICATE_DETECTIONS_PAGE_SIZE + rows.length} dari {total}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0} style={{
              display: 'flex', alignItems: 'center', gap: 4, height: 32, padding: '0 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
              cursor: page === 0 ? 'default' : 'pointer', fontFamily: 'inherit',
              border: '1px solid var(--color-border)', background: 'var(--color-surface)',
              color: page === 0 ? 'var(--color-text-muted)' : 'var(--color-text-primary)', opacity: page === 0 ? 0.5 : 1,
            }}><ChevronLeft size={14} />Prev</button>
            <span>Hal {page + 1} / {Math.max(1, Math.ceil(total / DUPLICATE_DETECTIONS_PAGE_SIZE))}</span>
            <button onClick={() => setPage(p => p + 1)} disabled={(page + 1) * DUPLICATE_DETECTIONS_PAGE_SIZE >= total} style={{
              display: 'flex', alignItems: 'center', gap: 4, height: 32, padding: '0 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
              cursor: (page + 1) * DUPLICATE_DETECTIONS_PAGE_SIZE >= total ? 'default' : 'pointer', fontFamily: 'inherit',
              border: '1px solid var(--color-border)', background: 'var(--color-surface)',
              color: (page + 1) * DUPLICATE_DETECTIONS_PAGE_SIZE >= total ? 'var(--color-text-muted)' : 'var(--color-text-primary)',
              opacity: (page + 1) * DUPLICATE_DETECTIONS_PAGE_SIZE >= total ? 0.5 : 1,
            }}>Next<ChevronRight size={14} /></button>
          </div>
        </div>
      )}

      {dismissingId != null && (
        <DismissDialog onConfirm={handleDismissConfirm} onCancel={() => setDismissingId(null)} />
      )}
    </div>
  )
}
