import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import * as XLSX from 'xlsx'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { ChevronRight, Download, X } from 'lucide-react'
import {
  getActiveCsRetentionOptions, getBlastListBreakdownByCs, getBlastListDetails,
  logBlastListExport, getBlastListExportHistory,
  type BlastListCustomer, type BlastListBreakdown, type BlastListExportHistoryRow, type BlastSort,
} from '../lib/blastListEngine'
import {
  BLAST_TEMPLATES, emptyBlastForm, toConditions, setRow, clearCondition, applyTemplate, isPeluangField, setPeluangMode,
  type BlastFormState,
} from '../lib/blastListForm'
import { useLiveBlastList } from '../lib/useLiveBlastList'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import { getBlastRates, getEverproMarketingRate } from '../lib/roasEngine'
import { sendLimit, capturedShare, type LimitMode, type BlastChannel } from '../lib/btyd/blastLimit'
import { getBtydModelHistory, modeBadgeText, LABEL_TEXT, type BtydModelRow } from '../lib/btyd/btydQueries'
import { subscribeBtydStatus, getBtydStatus } from '../lib/btyd/btydEngine'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle, labelStyle } from '../lib/styles'
import { ConditionControls, defaultConditionFor, fieldLabel } from '../components/SegmentConditionRow'
import BlastAddFilter from '../components/BlastAddFilter'
import BlastExportDialog from '../components/BlastExportDialog'
import { saveBroadcastList, type BroadcastChannel } from '../lib/broadcastQueries'
import { isValidPhone, todayIso } from '../lib/broadcastFile'
import { normalizePhone } from '../lib/parser'
import MultiSelect from '../components/MultiSelect'
import Select from '../components/Select'
import CardTable from '../components/mobile/CardTable'

function formatDateID(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  return `${dd}/${mm}/${d.getFullYear()}`
}

function daysSince(dateStr: string | null): number | null {
  if (!dateStr) return null
  return Math.floor((Date.now() - new Date(dateStr).getTime()) / 86400000)
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

async function exportBlastList(customers: BlastListCustomer[], segmentName: string, csNameForLabel: string, brand: string | null): Promise<string | null> {
  const today = formatDateID(new Date())
  const rows = customers.map(c => {
    const lastContactDays = daysSince(c.last_followup_at)
    const lastOrderDays = daysSince(c.last_order_at)
    return {
      'Nama pembeli (wajib diisi)': c.customer_name ?? '',
      'No. Telp, contoh: 628123456789 (wajib diisi)': c.customer_phone ?? '',
      'Email': '',
      'Label 1': `${csNameForLabel} - ${segmentName} ${today}`,
      'Label 2': c.brand === 'amura' ? 'Amura' : c.brand === 'reglow' ? 'Reglow' : '-',
      'Label 3': lastContactDays != null ? `${lastContactDays} hari lalu` : 'Belum pernah',
      'Label 4': lastOrderDays != null ? `${lastOrderDays} hari lalu` : '-',
      'Label 5': c.last_everpro_status ? capitalize(c.last_everpro_status) : '-',
    }
  })

  const ws = XLSX.utils.json_to_sheet(rows)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Blast List')
  // For the CRM team only: Everpro/Kirimdev read the first sheet, whose columns stay unchanged.
  const ref = customers.map((c, i) => ({
    Urutan: i + 1,
    Nama: c.customer_name ?? '',
    'No. Telp': c.customer_phone ?? '',
    'Peluang beli lagi': c.btyd_label ? LABEL_TEXT[c.btyd_label] : '-',
  }))
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ref), 'Peluang Beli Lagi')

  const safeSegment = segmentName.trim().replace(/\s+/g, '_') || 'Segmen'
  const safeCsName = csNameForLabel.trim().replace(/\s+/g, '_') || 'CS'
  const filename = `${safeCsName}_-_${safeSegment}_${today.replace(/\//g, '_')}.xlsx`

  const dest = await save({ defaultPath: filename, filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
  if (!dest) return null
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
  await writeFile(dest, new Uint8Array(out))

  await logBlastListExport(filename, customers.length, segmentName, brand)
  return filename
}

function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>
      {children}
    </div>
  )
}

function Disclosure({ title, open, onToggle, children }: { title: string, open: boolean, onToggle: () => void, children: ReactNode }) {
  return (
    <div style={{ borderBottom: '1px solid var(--color-border)' }}>
      <button type="button" onClick={onToggle} aria-expanded={open} style={{
        width: '100%', height: 44, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 0,
        border: 'none', background: 'transparent', fontFamily: 'inherit', fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', cursor: 'pointer',
      }}>
        {title}
        <ChevronRight size={16} color="var(--color-text-secondary)" style={{ transform: open ? 'rotate(90deg)' : 'none' }} />
      </button>
      {open && <div style={{ paddingBottom: 12 }}>{children}</div>}
    </div>
  )
}

const cardTitle = { margin: 0, fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' } as const

export default function BlastListBuilder() {
  const activeBrand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [form, setForm] = useState<BlastFormState>(emptyBlastForm())
  const [templateId, setTemplateId] = useState<string | null>(null)
  const [csOptions, setCsOptions] = useState<string[]>([])
  const [top, setTop] = useState<BlastListCustomer[]>([])
  const [breakdown, setBreakdown] = useState<BlastListBreakdown[]>([])
  const [showTop, setShowTop] = useState(false)
  const [showPerCs, setShowPerCs] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [history, setHistory] = useState<BlastListExportHistoryRow[]>([])
  const [sortBy, setSortBy] = useState<BlastSort>('peluang')
  const [limitMode, setLimitMode] = useState<LimitMode>('none')
  const [limitAmount, setLimitAmount] = useState<number | null>(null)
  const [channel, setChannel] = useState<BlastChannel>('everpro')
  const [rates, setRates] = useState({ kirimdev: 650, everpro: 677.1 })
  const [model, setModel] = useState<BtydModelRow | null>(null)
  const btydStatus = useSyncExternalStore(subscribeBtydStatus, getBtydStatus)

  const conditions = toConditions(form)
  const { rows, loading, error, retry } = useLiveBlastList(conditions, activeBrand, sortBy)
  const matched = rows ?? []
  const limit = sendLimit(limitMode, limitAmount, channel === 'everpro' ? rates.everpro : rates.kirimdev)
  const sendRows = limit === null ? matched : matched.slice(0, limit)
  const share = limit === null ? null : capturedShare(matched.map(r => r.btyd_pred_gmv ?? 0), sendRows.length)
  const topKey = showTop ? sendRows.slice(0, 10).map(r => r.id).join(',') : ''
  const template = BLAST_TEMPLATES.find(t => t.id === templateId) ?? null

  useEffect(() => {
    (async () => {
      const [blast, everpro] = await Promise.all([getBlastRates(), getEverproMarketingRate()])
      setRates({ kirimdev: blast.marketing, everpro })
      setHistory(await getBlastListExportHistory())
    })()
  }, [])

  // CS names are per brand: a name picked in Amura matches nothing in Reglow, so a workspace
  // switch drops them instead of silently zeroing the list.
  useEffect(() => {
    setForm(f => ({ ...f, csRetention: [] }))
    setCsOptions([])
    if (activeBrand) getActiveCsRetentionOptions(activeBrand).then(setCsOptions)
  }, [activeBrand])

  useEffect(() => {
    if (!activeBrand) { setModel(null); return }
    getBtydModelHistory(activeBrand, 1).then(r => setModel(r[0] ?? null))
  }, [activeBrand, btydStatus.version])

  // Top 10 and the per-CS split load only while their section is open: both cost a query per change.
  useEffect(() => {
    if (!topKey) { setTop([]); return }
    let cancelled = false
    getBlastListDetails(topKey.split(',').map(Number)).then(r => { if (!cancelled) setTop(r) })
    return () => { cancelled = true }
  }, [topKey])

  useEffect(() => {
    if (!showPerCs || sendRows.length === 0) { setBreakdown([]); return }
    let cancelled = false
    getBlastListBreakdownByCs(sendRows.map(r => r.id)).then(b => { if (!cancelled) setBreakdown(b) })
    return () => { cancelled = true }
  }, [rows, limit, showPerCs])

  function chooseTemplate(id: string | null) {
    const t = BLAST_TEMPLATES.find(x => x.id === id)
    setForm(f => (t ? applyTemplate(f, t) : { ...f, rows: {} }))
    setTemplateId(t ? t.id : null)
  }

  // Any hand edit means the list is no longer the template as offered; the chip stops claiming it.
  function editForm(next: (f: BlastFormState) => BlastFormState) {
    setForm(next)
    setTemplateId(null)
  }

  async function handleSave(segmentName: string, csName: string, record: BroadcastChannel | null) {
    if (sendRows.length === 0) return
    setExporting(true)
    setExportError(null)
    try {
      const details = await getBlastListDetails(sendRows.map(r => r.id))
      const segment = segmentName || 'Segmen', cs = csName || 'CS'
      const filename = await exportBlastList(details, segment, cs, activeBrand)
      if (filename && record && activeBrand) {
        // Named exactly like Label 1, so uploading this same file later replaces the record instead of doubling it.
        const members = details
          .map(c => ({ phone: normalizePhone(c.customer_phone ?? ''), name: c.customer_name ?? null }))
          .filter(m => isValidPhone(m.phone))
        try {
          await saveBroadcastList({
            brand: activeBrand, name: `${cs} - ${segment} ${formatDateID(new Date())}`, csName: cs, date: todayIso(),
            channel: record, source: 'blast_builder', filename, members,
          })
        } catch (e) {
          setHistory(await getBlastListExportHistory())
          setExportError(`File ${filename} tersimpan, tapi gagal dicatat ke riwayat broadcast: ${e instanceof Error ? e.message : String(e)}. Upload file ini di Cek Broadcast untuk mencatatnya.`)
          return
        }
      }
      if (filename) {
        setHistory(await getBlastListExportHistory())
        setExportOpen(false)
      }
    } catch (e) {
      setExportError(`Gagal menyimpan file: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setExporting(false)
    }
  }

  const count = sendRows.length.toLocaleString('id-ID')
  const activeRows = Object.values(form.rows).filter((r): r is NonNullable<typeof r> => r != null)
  const chip = (active: boolean, dashed = false) => ({
    height: 36, padding: '0 14px', borderRadius: 9, fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer',
    border: active ? 'none' : `1px ${dashed ? 'dashed var(--color-border-strong)' : 'solid var(--color-border)'}`,
    background: active ? 'var(--color-primary-subtle)' : 'var(--color-surface)',
    color: active ? 'var(--color-primary)' : dashed ? 'var(--color-text-secondary)' : 'var(--color-text-primary)',
  })

  return (
    <div className="blast-page" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' }}>
        <div style={{ flex: '999 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>

          <section style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h2 style={cardTitle}>Mulai dari template</h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {BLAST_TEMPLATES.map(t => (
                <button key={t.id} type="button" aria-pressed={templateId === t.id} onClick={() => chooseTemplate(t.id)} style={chip(templateId === t.id)}>
                  {t.label}
                </button>
              ))}
              <button type="button" onClick={() => chooseTemplate(null)} style={chip(false, true)}>Mulai kosong</button>
            </div>
          </section>

          <section style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <h2 style={cardTitle}>Siapa yang dikirimi</h2>

            <div>
              <div style={labelStyle}>CS Retention</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <MultiSelect values={form.csRetention} options={csOptions} placeholder="Semua CS"
                  onChange={v => setForm(f => ({ ...f, csRetention: v }))} />
              </div>
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 6 }}>
                {csOptions.length > 0
                  ? `${csOptions.length} CS ${activeBrand === 'reglow' ? 'Reglow' : 'Amura'} punya order dalam 90 hari terakhir. Kosongkan untuk semua CS.`
                  : 'Belum ada CS dengan order dalam 90 hari terakhir.'}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' }}>Filter</div>
              {activeRows.length === 0 && (
                <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
                  Belum ada filter. Semua pelanggan {activeBrand === 'reglow' ? 'Reglow' : 'Amura'} ikut. Pilih template di atas atau tambah filter.
                </div>
              )}
              {activeRows.map(row => (
                <div key={row.field} className="blast-row">
                  {isPeluangField(row.field) ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                      <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>Peluang beli lagi</span>
                      <div role="radiogroup" aria-label="Cara memilih peluang beli lagi" style={{ display: 'flex', padding: 3, borderRadius: 9, background: 'var(--color-border)', gap: 2 }}>
                        {(['label', 'persen'] as const).map(mode => {
                          const on = (mode === 'persen') === (row.field === 'btyd_p_alive')
                          return (
                            <button key={mode} type="button" role="radio" aria-checked={on}
                              onClick={() => { if (!on) editForm(f => setPeluangMode(f, mode)) }}
                              style={{
                                height: 28, padding: '0 10px', borderRadius: 7, border: 'none', fontFamily: 'inherit', fontSize: 12, fontWeight: 600, cursor: 'pointer',
                                background: on ? 'var(--color-surface)' : 'transparent', color: on ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                              }}>{mode === 'label' ? 'Label' : 'Persen'}</button>
                          )
                        })}
                      </div>
                    </div>
                  ) : (
                    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{fieldLabel(row.field)}</span>
                  )}
                  <ConditionControls condition={row} brand={activeBrand ?? undefined} withStatus
                    onChange={c => editForm(f => setRow(f, row.field, c))} />
                  <button type="button" aria-label={`Hapus filter ${fieldLabel(row.field)}`} onClick={() => editForm(f => clearCondition(f, row.field))} style={{
                    width: 36, height: 36, border: 'none', borderRadius: 9, background: 'transparent', color: 'var(--color-text-secondary)',
                    cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}><X size={16} /></button>
                </div>
              ))}
              <BlastAddFilter form={form} onAdd={field => editForm(f => setRow(f, field, defaultConditionFor(field)))} />
            </div>
          </section>

          <section style={{ ...cardStyle, padding: 16, display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-end' }}>
            <div style={{ flex: '1 1 200px' }}>
              <div style={labelStyle}>Urutkan</div>
              <Select value={sortBy} onChange={v => setSortBy(v as BlastSort)}>
                <option value="peluang">Peluang beli lagi</option>
                <option value="last_order">Order terakhir</option>
              </Select>
            </div>
            <div style={{ flex: '2 1 320px' }}>
              <div style={labelStyle}>Batas kirim</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Select value={limitMode} onChange={v => { setLimitMode(v as LimitMode); setLimitAmount(null) }} style={{ width: 170 }}>
                  <option value="none">Tanpa batas</option>
                  <option value="count">Jumlah pesan</option>
                  <option value="budget">Anggaran (Rp)</option>
                </Select>
                {limitMode !== 'none' && (
                  <input type="number" min={1} style={{ ...inputStyle, width: 150 }} aria-label={limitMode === 'budget' ? 'Anggaran dalam rupiah' : 'Jumlah pesan'}
                    value={limitAmount ?? ''} onChange={e => setLimitAmount(e.target.value ? Number(e.target.value) : null)} />
                )}
                {limitMode === 'budget' && (
                  <Select value={channel} onChange={v => setChannel(v as BlastChannel)} style={{ width: 210 }}>
                    <option value="everpro">Everpro (Rp {rates.everpro.toLocaleString('id-ID')}/pesan)</option>
                    <option value="kirimdev">Kirimdev (Rp {rates.kirimdev.toLocaleString('id-ID')}/pesan)</option>
                  </Select>
                )}
              </div>
            </div>
          </section>
        </div>

        <aside style={{ flex: '1 1 300px', maxWidth: 380, position: 'sticky', top: 16, ...cardStyle, padding: 20, display: 'flex', flexDirection: 'column', gap: 16, boxSizing: 'border-box' }}>
          <div aria-live="polite">
            <Eyebrow>Siap dikirim</Eyebrow>
            {!activeBrand ? (
              <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Pilih workspace Amura atau Reglow dulu.</div>
            ) : error ? (
              <div style={{ fontSize: 13, color: 'var(--color-danger)', display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
                Gagal menghitung: {error}
                <button type="button" onClick={retry} style={{ ...ghostBtnStyle, height: 34, fontSize: 13 }}>Coba lagi</button>
              </div>
            ) : (
              <>
                <div style={{ fontSize: 40, fontWeight: 700, lineHeight: 1, letterSpacing: '-0.02em', color: 'var(--color-text-primary)', opacity: loading && rows ? 0.45 : 1 }}>
                  {rows ? count : '…'}
                </div>
                <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginTop: 6 }}>
                  {loading ? 'Menghitung…'
                    : matched.length === 0 ? 'Tidak ada yang cocok. Hapus salah satu filter.'
                    : limit !== null ? `dari ${matched.length.toLocaleString('id-ID')} pelanggan cocok${share !== null ? `, menangkap ±${Math.round(share * 100)}% perkiraan belanja 90 hari` : ''}`
                    : 'pelanggan cocok'}
                </div>
                <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 4 }}>
                  {sortBy === 'last_order' ? 'Diurutkan dari order terakhir' : modeBadgeText(model)}
                </div>
              </>
            )}
          </div>

          <div style={{ borderTop: '1px solid var(--color-border)' }}>
            <Disclosure title="Jumlah per CS" open={showPerCs} onToggle={() => setShowPerCs(o => !o)}>
              {breakdown.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{sendRows.length === 0 ? 'Belum ada pelanggan.' : 'Menghitung…'}</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {breakdown.map(b => (
                    <div key={b.cs_name} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                      <span>{b.cs_name}</span><span>{b.count.toLocaleString('id-ID')}</span>
                    </div>
                  ))}
                </div>
              )}
            </Disclosure>
            <Disclosure title="Lihat 10 teratas" open={showTop} onToggle={() => setShowTop(o => !o)}>
              {top.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{sendRows.length === 0 ? 'Belum ada pelanggan.' : 'Memuat…'}</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {top.map(r => (
                    <div key={r.id} style={{ padding: '8px 10px', borderRadius: 8, background: 'var(--color-surface-alt)' }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.customer_name}</div>
                      <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }} className="font-mono">{r.customer_phone}</div>
                      <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>
                        Kontak terakhir: {daysSince(r.last_followup_at) != null ? `${daysSince(r.last_followup_at)} hari lalu` : 'belum pernah'} · Order terakhir: {daysSince(r.last_order_at) != null ? `${daysSince(r.last_order_at)} hari lalu` : '-'}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Disclosure>
          </div>

          <button type="button" onClick={() => { setExportError(null); setExportOpen(true) }} disabled={loading || sendRows.length === 0}
            style={{ ...primaryBtnStyle, width: '100%', opacity: sendRows.length === 0 ? 0.5 : 1 }}>
            <Download size={16} /> Export {count} customer
          </button>
        </aside>
      </div>

      <div style={{ ...cardStyle, padding: 16 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', marginBottom: 12 }}>Riwayat Export</div>
        {history.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Belum ada riwayat export.</div>
        ) : (
          <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ color: 'var(--color-text-secondary)', textAlign: 'left' }}>
                <th style={{ padding: '6px 8px', fontWeight: 600 }}>Filename</th>
                <th style={{ padding: '6px 8px', fontWeight: 600 }}>Tanggal</th>
                <th style={{ padding: '6px 8px', fontWeight: 600 }}>Jumlah Customer</th>
                <th style={{ padding: '6px 8px', fontWeight: 600 }}>Segmen</th>
                <th style={{ padding: '6px 8px', fontWeight: 600 }}>Brand</th>
              </tr>
            </thead>
            <tbody>
              {history.map(h => (
                <tr key={h.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '8px' }}>{h.filename}</td>
                  <td style={{ padding: '8px', color: 'var(--color-text-secondary)' }}>{h.exported_at}</td>
                  <td style={{ padding: '8px' }}>{h.customer_count}</td>
                  <td style={{ padding: '8px', color: 'var(--color-text-secondary)' }}>{h.segment_name ?? '-'}</td>
                  <td style={{ padding: '8px', color: 'var(--color-text-secondary)' }}>{h.brand ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table></CardTable>
        )}
      </div>

      {exportOpen && (
        <BlastExportDialog
          count={sendRows.length}
          defaultSegment={template?.segmentName ?? ''}
          defaultCs={form.csRetention.length === 1 ? form.csRetention[0].split(' ')[0] : ''}
          exporting={exporting}
          error={exportError}
          onCancel={() => setExportOpen(false)}
          onSave={handleSave}
        />
      )}
    </div>
  )
}
