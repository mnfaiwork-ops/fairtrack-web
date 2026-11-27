import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { open, save } from '@tauri-apps/plugin-dialog'
import { readFile, writeFile } from '@tauri-apps/plugin-fs'
import { FileUp, Loader2, Search, Trash2, X } from 'lucide-react'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import {
  readSheet, detectPhoneColumn, detectNameColumn, guessListMeta, scanMembers, splitByHistory,
  windowFromDays, todayIso, bisaTable, sudahTable, tableBytes,
  type Sheet, type SplitResult, type SplitRow, type BroadcastHit, type Window, type ListMember,
} from '../lib/broadcastFile'
import {
  saveBroadcastList, deleteBroadcastList, getBroadcastLists, getBroadcastHits, searchBroadcastHistory, CHANNEL_TEXT,
  type BroadcastChannel, type BroadcastListRow, type BroadcastSearchRow,
} from '../lib/broadcastQueries'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle, labelStyle } from '../lib/styles'
import Select from '../components/Select'
import DatePicker from '../components/DatePicker'
import CardTable from '../components/mobile/CardTable'

type Brand = 'amura' | 'reglow'
type Tab = 'cek' | 'riwayat' | 'cari'

const TABS: { id: Tab, label: string }[] = [
  { id: 'cek', label: 'Cek file' },
  { id: 'riwayat', label: 'Riwayat broadcast' },
  { id: 'cari', label: 'Cari nomor' },
]

const BRAND_TEXT: Record<Brand, string> = { amura: 'Amura', reglow: 'Reglow' }
const FILE_FILTERS = [{ name: 'Excel atau CSV', extensions: ['xlsx', 'xls', 'csv'] }]
const PREVIEW_LIMIT = 100

const cardTitle = { margin: 0, fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' } as const
const muted = { fontSize: 13, color: 'var(--color-text-secondary)' } as const
const th = { padding: '8px 10px', fontWeight: 600, textAlign: 'left' as const, whiteSpace: 'nowrap' as const }
const td = { padding: '8px 10px', borderTop: '1px solid var(--color-border)' }
const compactBtn = { height: 40, fontSize: 13 }

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function dateID(iso: string | null | undefined): string {
  if (!iso) return '-'
  const [y, m, d] = iso.slice(0, 10).split('-')
  return d && m && y ? `${d}/${m}/${y}` : iso
}

interface LoadedFile {
  path: string
  filename: string
  sheet: Sheet
  phoneCol: number
  nameCol: number
}

async function loadFile(path: string): Promise<LoadedFile> {
  const filename = baseName(path)
  const data = await readFile(path)
  const sheet = readSheet(data, /\.csv$/i.test(filename) ? 'csv' : 'xlsx')
  const phoneCol = detectPhoneColumn(sheet)
  return { path, filename, sheet, phoneCol, nameCol: detectNameColumn(sheet, phoneCol) }
}

export default function CekBroadcast() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand) as Brand | null
  const [tab, setTab] = useState<Tab>('cek')
  // Bumped after any list is saved or deleted, so the other tabs re-read instead of showing stale history.
  const [version, setVersion] = useState(0)

  if (!brand) {
    return <div style={{ ...cardStyle, padding: 20, ...muted }}>Pilih workspace Amura atau Reglow dulu. Riwayat broadcast disimpan per brand.</div>
  }

  return (
    <div className="focus-scope" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div role="tablist" aria-label="Cek Broadcast" style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--color-border)', overflowX: 'auto' }}>
        {TABS.map(t => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} style={{
            border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap',
            padding: '12px 16px', fontSize: 13, fontWeight: 600,
            color: tab === t.id ? 'var(--color-primary)' : 'var(--color-text-secondary)',
            borderBottom: tab === t.id ? '2px solid var(--color-primary)' : '2px solid transparent',
          }}>{t.label}</button>
        ))}
      </div>
      {tab === 'cek' && <CekFileTab brand={brand} version={version} onSaved={() => setVersion(v => v + 1)} />}
      {tab === 'riwayat' && <RiwayatTab brand={brand} version={version} onChanged={() => setVersion(v => v + 1)} />}
      {tab === 'cari' && <CariTab brand={brand} version={version} />}
    </div>
  )
}

// ── Cek file ───────────────────────────────────────────────────────────────────────────────────

interface WindowState {
  mode: 'days' | 'range'
  days: number
  from: string
  to: string
}

/** The window the user picked, or null while the "rentang tanggal" start date is still empty. */
function resolveWindow(w: WindowState): Window | null {
  if (w.mode === 'days') return w.days > 0 ? windowFromDays(w.days) : null
  if (!w.from) return null
  return { from: w.from, to: w.to || null }
}

function windowText(w: Window): string {
  return w.to ? `${dateID(w.from)} s.d. ${dateID(w.to)}` : `sejak ${dateID(w.from)}`
}

function CekFileTab({ brand, version, onSaved }: { brand: Brand, version: number, onSaved: () => void }) {
  const [file, setFile] = useState<LoadedFile | null>(null)
  const [fileLoading, setFileLoading] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  const [win, setWin] = useState<WindowState>({ mode: 'days', days: 14, from: '', to: '' })
  const [split, setSplit] = useState<SplitResult | null>(null)
  const [checking, setChecking] = useState(false)
  const [checkError, setCheckError] = useState<string | null>(null)
  const [retryKey, setRetryKey] = useState(0)
  const [preview, setPreview] = useState<'bisa' | 'sudah' | 'invalid'>('bisa')
  const [format, setFormat] = useState<'xlsx' | 'csv'>('xlsx')
  const [saveMsg, setSaveMsg] = useState<string | null>(null)
  const [recordOpen, setRecordOpen] = useState(false)

  const resolved = resolveWindow(win)
  const windowKey = resolved ? `${resolved.from}|${resolved.to ?? ''}` : ''

  async function pickFile() {
    const selected = await open({ multiple: false, filters: FILE_FILTERS })
    if (!selected || Array.isArray(selected)) return
    setFileLoading(true)
    setFileError(null)
    setSplit(null)
    setSaveMsg(null)
    try {
      const f = await loadFile(selected)
      if (f.sheet.rows.length === 0) throw new Error('File kosong atau hanya berisi judul kolom.')
      setFile(f)
      setPreview('bisa')
    } catch (e) {
      setFile(null)
      setFileError(errorText(e))
    } finally {
      setFileLoading(false)
    }
  }

  useEffect(() => {
    setSplit(null)
    setCheckError(null)
    if (!file || file.phoneCol < 0 || !resolved) return
    let cancelled = false
    setChecking(true)
    const phones = scanMembers(file.sheet, file.phoneCol, -1).members.map(m => m.phone)
    getBroadcastHits(brand, phones, resolved)
      .then(hits => { if (!cancelled) setSplit(splitByHistory(file.sheet, file.phoneCol, hits)) })
      .catch(e => { if (!cancelled) setCheckError(errorText(e)) })
      .finally(() => { if (!cancelled) setChecking(false) })
    return () => { cancelled = true }
  }, [file, windowKey, brand, version, retryKey])

  async function download(kind: 'bisa' | 'sudah') {
    if (!file || !split) return
    const table = kind === 'bisa' ? bisaTable(file.sheet, split) : sudahTable(file.sheet, split)
    const base = file.filename.replace(/\.(xlsx|xls|csv)$/i, '')
    const name = `${base} - ${kind === 'bisa' ? 'bisa dibroadcast' : 'sudah dibroadcast'}.${format}`
    setSaveMsg(null)
    try {
      const dest = await save({ defaultPath: name, filters: [format === 'csv' ? { name: 'CSV', extensions: ['csv'] } : { name: 'Excel', extensions: ['xlsx'] }] })
      if (!dest) return
      await writeFile(dest, tableBytes(table, format))
      setSaveMsg(`Tersimpan: ${baseName(dest)} (${(table.length - 1).toLocaleString('id-ID')} nomor).`)
    } catch (e) {
      setSaveMsg(`Gagal menyimpan file: ${errorText(e)}`)
    }
  }

  // Both walk every row; on a big file they would run again on each keystroke in the day box.
  const meta = useMemo(() => (file ? guessListMeta(file.sheet, file.filename) : null), [file])
  const bisaMembers: ListMember[] = useMemo(() => (split && file
    ? split.bisa.map(r => ({ phone: r.phone, name: file.nameCol >= 0 ? r.cells[file.nameCol] || null : null }))
    : []), [split, file])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'stretch' }}>
        <section style={{ ...cardStyle, padding: 16, flex: '1 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h2 style={cardTitle}>File yang mau dicek</h2>
          <div style={muted}>File .xlsx atau .csv berisi nomor yang mau dibroadcast. Kolom nomor HP dicari otomatis.</div>
          <button type="button" onClick={pickFile} disabled={fileLoading} style={{ ...ghostBtnStyle, alignSelf: 'flex-start' }}>
            {fileLoading ? <Loader2 size={16} className="spin" /> : <FileUp size={16} />} {file ? 'Ganti file' : 'Pilih file'}
          </button>
          {fileError && <div role="alert" style={{ fontSize: 13, color: 'var(--color-danger)' }}>Gagal membaca file: {fileError}</div>}
          {file && (
            <>
              <div style={{ fontSize: 13, color: 'var(--color-text-primary)', wordBreak: 'break-all' }}>
                <strong>{file.filename}</strong> · {file.sheet.rows.length.toLocaleString('id-ID')} baris
              </div>
              <div>
                <label style={labelStyle}>Kolom nomor HP</label>
                <Select value={String(file.phoneCol)} onChange={v => setFile({ ...file, phoneCol: Number(v) })}>
                  {file.phoneCol < 0 && <option value="-1">Pilih kolom</option>}
                  {file.sheet.headers.map((h, i) => <option key={i} value={String(i)}>{h}</option>)}
                </Select>
                {file.phoneCol < 0 && (
                  <div role="alert" style={{ fontSize: 12, color: 'var(--color-danger)', marginTop: 6 }}>
                    Tidak ada kolom yang isinya nomor HP. Pilih kolomnya di atas.
                  </div>
                )}
              </div>
            </>
          )}
        </section>

        <section style={{ ...cardStyle, padding: 16, flex: '1 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h2 style={cardTitle}>Dianggap sudah dibroadcast kalau</h2>
          <div role="radiogroup" aria-label="Jarak dari broadcast terakhir" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 14, color: 'var(--color-text-primary)' }}>
              <input type="radio" name="cek-window" checked={win.mode === 'days'} onChange={() => setWin({ ...win, mode: 'days' })} />
              ada di list broadcast dalam
              <input type="number" min={1} aria-label="Jumlah hari" value={win.days || ''} onFocus={() => setWin({ ...win, mode: 'days' })}
                onChange={e => setWin({ ...win, mode: 'days', days: Number(e.target.value) })}
                style={{ ...inputStyle, width: 80, height: 40, fontSize: 14 }} />
              hari terakhir
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: 'var(--color-text-primary)' }}>
              <input type="radio" name="cek-window" checked={win.mode === 'range'} onChange={() => setWin({ ...win, mode: 'range' })} />
              ada di list broadcast pada tanggal
            </label>
            {win.mode === 'range' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', paddingLeft: 24 }}>
                <DatePicker value={win.from} onChange={from => setWin({ ...win, from })} placeholder="Dari tanggal" style={{ height: 40, width: 150 }} />
                <span style={muted}>s.d.</span>
                <DatePicker value={win.to} onChange={to => setWin({ ...win, to })} placeholder="Hari ini" style={{ height: 40, width: 150 }} />
              </div>
            )}
          </div>
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
            {resolved
              ? `Dicek ke list broadcast ${BRAND_TEXT[brand]} ${windowText(resolved)}.`
              : win.mode === 'range' ? 'Isi tanggal mulai dulu.' : 'Isi jumlah hari dulu.'}
          </div>
        </section>
      </div>

      {!file && !fileLoading && !fileError && (
        <div style={{ ...cardStyle, padding: 20, ...muted }}>
          Pilih file untuk mulai. Hasilnya dua file: nomor yang masih bisa dibroadcast, dan nomor yang sudah ada di list broadcast pada periode di atas.
        </div>
      )}

      {file && file.phoneCol >= 0 && resolved && (
        <section aria-live="polite" style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {checkError ? (
            <div role="alert" style={{ fontSize: 13, color: 'var(--color-danger)', display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
              Gagal mengecek riwayat broadcast: {checkError}
              <button type="button" onClick={() => setRetryKey(k => k + 1)} style={{ ...ghostBtnStyle, ...compactBtn }}>Coba lagi</button>
            </div>
          ) : checking || !split ? (
            <div style={{ ...muted, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Loader2 size={16} className="spin" /> Mengecek {file.sheet.rows.length.toLocaleString('id-ID')} nomor ke riwayat broadcast…
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                <ResultCount tone="success" count={split.bisa.length} label="masih bisa dibroadcast" />
                <ResultCount tone="warning" count={split.sudah.length} label="sudah dibroadcast" />
                {(split.invalid.length > 0 || split.duplicates > 0) && (
                  <div style={{ flex: '1 1 200px', alignSelf: 'center', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                    {split.invalid.length > 0 && <div>{split.invalid.length.toLocaleString('id-ID')} baris nomornya tidak valid, tidak masuk ke dua file.</div>}
                    {split.duplicates > 0 && <div>{split.duplicates.toLocaleString('id-ID')} nomor dobel di file, diambil sekali.</div>}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
                <div style={{ width: 130 }}>
                  <label style={labelStyle}>Format file</label>
                  <Select value={format} onChange={v => setFormat(v as 'xlsx' | 'csv')}>
                    <option value="xlsx">.xlsx</option>
                    <option value="csv">.csv</option>
                  </Select>
                </div>
                <button type="button" onClick={() => download('bisa')} disabled={split.bisa.length === 0}
                  style={{ ...primaryBtnStyle, opacity: split.bisa.length === 0 ? 0.5 : 1 }}>
                  Simpan file bisa dibroadcast
                </button>
                <button type="button" onClick={() => download('sudah')} disabled={split.sudah.length === 0}
                  style={{ ...ghostBtnStyle, opacity: split.sudah.length === 0 ? 0.5 : 1 }}>
                  Simpan file sudah dibroadcast
                </button>
                <button type="button" onClick={() => setRecordOpen(true)} disabled={split.bisa.length === 0}
                  style={{ ...ghostBtnStyle, opacity: split.bisa.length === 0 ? 0.5 : 1 }}>
                  Catat file bisa sebagai broadcast
                </button>
              </div>
              {saveMsg && <div role="status" style={{ fontSize: 13, color: saveMsg.startsWith('Gagal') ? 'var(--color-danger)' : 'var(--color-text-secondary)' }}>{saveMsg}</div>}

              <PreviewTable file={file} split={split} preview={preview} onPreview={setPreview} />
            </>
          )}
        </section>
      )}

      {recordOpen && meta && (
        <RecordDialog
          brand={brand}
          initialName={meta.name}
          initialCs={meta.csName}
          initialDate={todayIso()}
          filename={file?.filename ?? null}
          members={bisaMembers}
          onClose={() => setRecordOpen(false)}
          onSaved={msg => { setRecordOpen(false); setSaveMsg(msg); onSaved() }}
        />
      )}
    </div>
  )
}

function ResultCount({ tone, count, label }: { tone: 'success' | 'warning', count: number, label: string }) {
  return (
    <div style={{ flex: '1 1 200px', padding: '14px 16px', borderRadius: 12, background: `var(--color-${tone}-subtle)` }}>
      <div style={{ fontSize: 32, fontWeight: 700, lineHeight: 1.1, color: 'var(--color-text-primary)' }}>{count.toLocaleString('id-ID')}</div>
      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', marginTop: 4 }}>{label}</div>
    </div>
  )
}

function PreviewTable({ file, split, preview, onPreview }: {
  file: LoadedFile, split: SplitResult, preview: 'bisa' | 'sudah' | 'invalid', onPreview: (p: 'bisa' | 'sudah' | 'invalid') => void
}) {
  // The invalid tab disappears when another phone column leaves no invalid row; fall back to "bisa".
  if (preview === 'invalid' && split.invalid.length === 0) preview = 'bisa'
  const options: { id: 'bisa' | 'sudah' | 'invalid', label: string, n: number }[] = [
    { id: 'bisa', label: 'Bisa dibroadcast', n: split.bisa.length },
    { id: 'sudah', label: 'Sudah dibroadcast', n: split.sudah.length },
    ...(split.invalid.length > 0 ? [{ id: 'invalid' as const, label: 'Nomor tidak valid', n: split.invalid.length }] : []),
  ]
  const rows: (SplitRow & { hit?: BroadcastHit })[] = preview === 'bisa' ? split.bisa : preview === 'sudah' ? split.sudah : split.invalid
  const name = (cells: string[]) => (file.nameCol >= 0 ? cells[file.nameCol] : '') || '-'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div role="tablist" aria-label="Preview" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {options.map(o => (
          <button key={o.id} type="button" role="tab" aria-selected={preview === o.id} onClick={() => onPreview(o.id)} style={{
            height: 36, padding: '0 12px', borderRadius: 9, fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer',
            border: preview === o.id ? 'none' : '1px solid var(--color-border)',
            background: preview === o.id ? 'var(--color-primary-subtle)' : 'var(--color-surface)',
            color: preview === o.id ? 'var(--color-primary)' : 'var(--color-text-primary)',
          }}>{o.label} ({o.n.toLocaleString('id-ID')})</button>
        ))}
      </div>
      {rows.length === 0 ? (
        <div style={muted}>{preview === 'sudah' ? 'Tidak ada nomor di file ini yang sudah dibroadcast pada periode tersebut.' : 'Semua nomor di file ini sudah dibroadcast pada periode tersebut.'}</div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ color: 'var(--color-text-secondary)' }}>
                <th style={th}>Nama</th>
                <th style={th}>No. HP</th>
                {preview === 'sudah' && <><th style={th}>Broadcast terakhir</th><th style={th}>Nama broadcast</th><th style={th}>Di periode</th></>}
                {preview === 'invalid' && <th style={th}>Isi kolom nomor</th>}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, PREVIEW_LIMIT).map((r, i) => (
                <tr key={`${r.phone}-${i}`}>
                  <td style={td}>{name(r.cells)}</td>
                  <td style={td} className="font-mono">{r.phone || '-'}</td>
                  {r.hit && <>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>{dateID(r.hit.date)}</td>
                    <td style={td}>{r.hit.name}</td>
                    <td style={td}>{r.hit.count}x</td>
                  </>}
                  {preview === 'invalid' && <td style={td}>{r.cells[file.phoneCol] || '(kosong)'}</td>}
                </tr>
              ))}
            </tbody>
          </table></CardTable>
          {rows.length > PREVIEW_LIMIT && (
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', padding: '8px 10px' }}>
              Menampilkan {PREVIEW_LIMIT} dari {rows.length.toLocaleString('id-ID')} baris. Semua baris ikut di file yang disimpan.
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Catat list ─────────────────────────────────────────────────────────────────────────────────

function RecordDialog({ brand, initialName, initialCs, initialDate, filename, members, onClose, onSaved }: {
  brand: Brand
  initialName: string
  initialCs: string | null
  initialDate: string
  filename: string | null
  members: ListMember[]
  onClose: () => void
  onSaved: (msg: string) => void
}) {
  const [name, setName] = useState(initialName)
  const [date, setDate] = useState(initialDate)
  const [channel, setChannel] = useState<BroadcastChannel>('everpro')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    if (!name.trim() || !date) return
    setSaving(true)
    setError(null)
    try {
      const cs = name.includes(' - ') ? name.slice(0, name.indexOf(' - ')).trim() : initialCs
      const res = await saveBroadcastList({ brand, name: name.trim(), csName: cs, date, channel, source: 'upload', filename, members })
      onSaved(`${members.length.toLocaleString('id-ID')} nomor dicatat sebagai broadcast "${name.trim()}" tanggal ${dateID(date)}${res.replaced ? ', menggantikan list dengan nama dan tanggal yang sama' : ''}.`)
    } catch (e) {
      setError(errorText(e))
      setSaving(false)
    }
  }

  return (
    <div onKeyDown={e => { if (e.key === 'Escape' && !saving) onClose() }} style={{
      position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
    }}>
      <div role="dialog" aria-modal="true" aria-labelledby="record-title" className="focus-scope" style={{
        width: 520, maxWidth: '100%', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 16,
        padding: 24, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 16,
      }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <h2 id="record-title" style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 700, color: 'var(--color-text-primary)' }}>
              Catat {members.length.toLocaleString('id-ID')} nomor sebagai broadcast
            </h2>
            <div style={muted}>Setelah dicatat, nomor ini terhitung sudah dibroadcast {BRAND_TEXT[brand]} pada tanggal di bawah.</div>
          </div>
          <button type="button" aria-label="Tutup" onClick={onClose} disabled={saving} style={{
            width: 40, height: 40, borderRadius: 9, border: 'none', background: 'transparent', color: 'var(--color-text-secondary)',
            cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
          }}><X size={18} /></button>
        </div>
        <div>
          <label htmlFor="record-name" style={labelStyle}>Nama broadcast</label>
          <input id="record-name" autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="cth. Dwi - Gold Serum 12/10/2026" style={inputStyle} />
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 180px' }}>
            <div style={labelStyle}>Tanggal broadcast</div>
            <DatePicker value={date} onChange={setDate} />
          </div>
          <div style={{ flex: '1 1 180px' }}>
            <div style={labelStyle}>Dikirim lewat</div>
            <Select value={channel} onChange={v => setChannel(v as BroadcastChannel)}>
              {(Object.keys(CHANNEL_TEXT) as BroadcastChannel[]).map(c => <option key={c} value={c}>{CHANNEL_TEXT[c]}</option>)}
            </Select>
          </div>
        </div>
        {error && <div role="alert" style={{ fontSize: 13, color: 'var(--color-danger)' }}>Gagal mencatat: {error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" onClick={onClose} disabled={saving} style={ghostBtnStyle}>Batal</button>
          <button type="button" onClick={submit} disabled={saving || !name.trim() || !date} style={{ ...primaryBtnStyle, opacity: !name.trim() || !date ? 0.5 : 1 }}>
            {saving ? <Loader2 size={16} className="spin" /> : 'Catat broadcast'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Riwayat ────────────────────────────────────────────────────────────────────────────────────

interface PendingList {
  key: string
  filename: string
  name: string
  csName: string | null
  date: string
  channel: BroadcastChannel
  members: ListMember[]
  invalid: number
  duplicates: number
  error: string | null
}

async function toPending(path: string): Promise<PendingList> {
  const filename = baseName(path)
  const base: PendingList = { key: path, filename, name: filename, csName: null, date: '', channel: 'everpro', members: [], invalid: 0, duplicates: 0, error: null }
  try {
    const f = await loadFile(path)
    if (f.phoneCol < 0) return { ...base, error: 'Tidak ada kolom nomor HP yang dikenali.' }
    const meta = guessListMeta(f.sheet, filename)
    const scan = scanMembers(f.sheet, f.phoneCol, f.nameCol)
    if (scan.members.length === 0) return { ...base, error: 'Tidak ada nomor HP yang valid di file ini.' }
    // A Google Sheets CSV is the Kirimdev list; the Everpro template is always .xlsx.
    const channel: BroadcastChannel = /\.csv$/i.test(filename) ? 'kirimdev' : 'everpro'
    return { ...base, name: meta.name, csName: meta.csName, date: meta.date ?? '', channel, members: scan.members, invalid: scan.invalid, duplicates: scan.duplicates }
  } catch (e) {
    return { ...base, error: `Gagal membaca file: ${errorText(e)}` }
  }
}

function RiwayatTab({ brand, version, onChanged }: { brand: Brand, version: number, onChanged: () => void }) {
  const [lists, setLists] = useState<BroadcastListRow[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [pending, setPending] = useState<PendingList[]>([])
  const [reading, setReading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLists(null)
    setLoadError(null)
    getBroadcastLists(brand)
      .then(r => { if (!cancelled) setLists(r) })
      .catch(e => { if (!cancelled) setLoadError(errorText(e)) })
    return () => { cancelled = true }
  }, [brand, version, reloadKey])

  async function addFiles() {
    const selected = await open({ multiple: true, filters: FILE_FILTERS })
    if (!selected) return
    const paths = Array.isArray(selected) ? selected : [selected]
    setReading(true)
    setMsg(null)
    const read = await Promise.all(paths.map(toPending))
    setPending(prev => [...prev.filter(p => !paths.includes(p.key)), ...read])
    setReading(false)
  }

  function edit(key: string, patch: Partial<PendingList>) {
    setPending(prev => prev.map(p => (p.key === key ? { ...p, ...patch } : p)))
  }

  const ready = pending.filter(p => !p.error && p.members.length > 0)
  const missingDate = ready.filter(p => !p.date || !p.name.trim())

  async function saveAll() {
    if (ready.length === 0 || missingDate.length > 0) return
    setSaving(true)
    setMsg(null)
    const failed: PendingList[] = []
    let saved = 0, numbers = 0
    for (const p of ready) {
      try {
        await saveBroadcastList({ brand, name: p.name.trim(), csName: p.csName, date: p.date, channel: p.channel, source: 'upload', filename: p.filename, members: p.members })
        saved++
        numbers += p.members.length
      } catch (e) {
        failed.push({ ...p, error: `Gagal menyimpan: ${errorText(e)}` })
      }
    }
    setPending([...pending.filter(p => p.error || p.members.length === 0), ...failed])
    setSaving(false)
    setMsg(`${saved} list tersimpan (${numbers.toLocaleString('id-ID')} nomor).${failed.length ? ` ${failed.length} gagal, lihat di bawah.` : ''}`)
    onChanged()
  }

  async function remove(row: BroadcastListRow) {
    if (!window.confirm(`Hapus list "${row.name}" (${dateID(row.broadcast_date)})? ${row.phone_count} nomornya tidak lagi terhitung sudah dibroadcast.`)) return
    try {
      await deleteBroadcastList(row.id)
      onChanged()
    } catch (e) {
      setMsg(`Gagal menghapus: ${errorText(e)}`)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <section style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ minWidth: 0, flex: '1 1 280px' }}>
            <h2 style={cardTitle}>Tambah list broadcast</h2>
            <div style={{ ...muted, marginTop: 4 }}>
              File yang dikirim ke Everpro atau Kirimdev, .xlsx atau .csv, boleh beberapa sekaligus. Nama dan tanggal diambil dari Label 1 atau nama file; cek sebelum disimpan.
            </div>
          </div>
          <button type="button" onClick={addFiles} disabled={reading || saving} style={ghostBtnStyle}>
            {reading ? <Loader2 size={16} className="spin" /> : <FileUp size={16} />} Pilih file
          </button>
        </div>

        {pending.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {pending.map(p => (
              <div key={p.key} style={{ border: '1px solid var(--color-border)', borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                  <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', wordBreak: 'break-all' }}>
                    {p.filename}{!p.error && ` · ${p.members.length.toLocaleString('id-ID')} nomor`}
                    {p.invalid > 0 && ` · ${p.invalid} tidak valid`}{p.duplicates > 0 && ` · ${p.duplicates} dobel`}
                  </div>
                  <button type="button" aria-label={`Batalkan ${p.filename}`} onClick={() => setPending(prev => prev.filter(x => x.key !== p.key))} style={{
                    width: 40, height: 40, flexShrink: 0, border: 'none', borderRadius: 9, background: 'transparent', color: 'var(--color-text-secondary)', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}><X size={16} /></button>
                </div>
                {p.error ? (
                  <div role="alert" style={{ fontSize: 13, color: 'var(--color-danger)' }}>{p.error}</div>
                ) : (
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                    <div style={{ flex: '3 1 260px', minWidth: 0 }}>
                      <label htmlFor={`name-${p.key}`} style={labelStyle}>Nama broadcast</label>
                      <input id={`name-${p.key}`} value={p.name} onChange={e => edit(p.key, { name: e.target.value })} style={{ ...inputStyle, height: 44, fontSize: 14 }} />
                    </div>
                    <div style={{ flex: '1 1 160px' }}>
                      <div style={labelStyle}>Tanggal broadcast</div>
                      <DatePicker value={p.date} onChange={date => edit(p.key, { date })} style={{ height: 44 }} />
                    </div>
                    <div style={{ flex: '1 1 140px' }}>
                      <div style={labelStyle}>Dikirim lewat</div>
                      <Select value={p.channel} onChange={v => edit(p.key, { channel: v as BroadcastChannel })} style={{ height: 44 }}>
                        {(Object.keys(CHANNEL_TEXT) as BroadcastChannel[]).map(c => <option key={c} value={c}>{CHANNEL_TEXT[c]}</option>)}
                      </Select>
                    </div>
                  </div>
                )}
                {!p.error && !p.date && <div style={{ fontSize: 12, color: 'var(--color-danger)' }}>Tanggal tidak ditemukan di nama list atau file. Isi tanggalnya.</div>}
              </div>
            ))}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <button type="button" onClick={saveAll} disabled={saving || ready.length === 0 || missingDate.length > 0}
                style={{ ...primaryBtnStyle, opacity: ready.length === 0 || missingDate.length > 0 ? 0.5 : 1 }}>
                {saving ? <Loader2 size={16} className="spin" /> : `Simpan ${ready.length} list`}
              </button>
              {missingDate.length > 0 && <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{missingDate.length} list belum punya nama atau tanggal.</span>}
            </div>
          </div>
        )}
        {msg && <div role="status" style={{ fontSize: 13, color: msg.includes('Gagal') || msg.includes('gagal') ? 'var(--color-danger)' : 'var(--color-text-secondary)' }}>{msg}</div>}
      </section>

      <section style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 style={cardTitle}>List broadcast {BRAND_TEXT[brand]}</h2>
        {loadError ? (
          <div role="alert" style={{ fontSize: 13, color: 'var(--color-danger)', display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
            Gagal memuat riwayat: {loadError}
            <button type="button" onClick={() => setReloadKey(k => k + 1)} style={{ ...ghostBtnStyle, ...compactBtn }}>Coba lagi</button>
          </div>
        ) : !lists ? (
          <div style={{ ...muted, display: 'flex', alignItems: 'center', gap: 8 }}><Loader2 size={16} className="spin" /> Memuat riwayat…</div>
        ) : lists.length === 0 ? (
          <div style={muted}>
            Belum ada list broadcast {BRAND_TEXT[brand]}. Tambah file di atas, atau export dari Blast List Builder dengan pilihan "Catat ke riwayat broadcast".
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ color: 'var(--color-text-secondary)' }}>
                  <th style={th}>Tanggal</th>
                  <th style={th}>Nama broadcast</th>
                  <th style={th}>Lewat</th>
                  <th style={{ ...th, textAlign: 'right' }}>Nomor</th>
                  <th style={{ ...th, textAlign: 'right' }}>Customer {BRAND_TEXT[brand]}</th>
                  <th style={th}>Sumber</th>
                  <th style={th}><span className="sr-only">Hapus</span></th>
                </tr>
              </thead>
              <tbody>
                {lists.map(l => (
                  <tr key={l.id}>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>{dateID(l.broadcast_date)}</td>
                    <td style={td}>{l.name}</td>
                    <td style={td}>{l.channel ? CHANNEL_TEXT[l.channel] : '-'}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{l.phone_count.toLocaleString('id-ID')}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{l.customer_count.toLocaleString('id-ID')}</td>
                    <td style={{ ...td, color: 'var(--color-text-secondary)' }}>{l.source === 'blast_builder' ? 'Blast List Builder' : 'Upload'}</td>
                    <td style={{ ...td, width: 44 }}>
                      <button type="button" aria-label={`Hapus list ${l.name}`} onClick={() => remove(l)} style={{
                        width: 40, height: 40, border: 'none', borderRadius: 9, background: 'transparent', color: 'var(--color-text-secondary)', cursor: 'pointer',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}><Trash2 size={16} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></CardTable>
          </div>
        )}
      </section>
    </div>
  )
}

// ── Cari ───────────────────────────────────────────────────────────────────────────────────────

function CariTab({ brand, version }: { brand: Brand, version: number }) {
  const [query, setQuery] = useState('')
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState<BroadcastSearchRow[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Typing settles for 300 ms before a query runs, so a long number is not searched digit by digit.
  useEffect(() => {
    const t = setTimeout(() => setTerm(query.trim()), 300)
    return () => clearTimeout(t)
  }, [query])

  useEffect(() => {
    if (term.length < 3) { setRows(null); setError(null); return }
    let cancelled = false
    setLoading(true)
    setError(null)
    searchBroadcastHistory(brand, term)
      .then(r => { if (!cancelled) setRows(r) })
      .catch(e => { if (!cancelled) setError(errorText(e)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [term, brand, version])

  const phones = useMemo(() => new Set((rows ?? []).map(r => r.phone)).size, [rows])

  return (
    <section style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, height: 48, padding: '0 14px', borderRadius: 11, border: '1px solid var(--color-border)', background: 'var(--color-surface)' }}>
        <Search size={16} color="var(--color-text-secondary)" />
        <span className="sr-only">Cari nomor HP atau nama</span>
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Nomor HP (0812… atau 62812…) atau nama"
          style={{ ...inputStyle, border: 'none', height: 44, padding: 0 }} />
      </label>
      {error ? (
        <div role="alert" style={{ fontSize: 13, color: 'var(--color-danger)' }}>Gagal mencari: {error}</div>
      ) : term.length < 3 ? (
        <div style={muted}>Ketik minimal 3 karakter. Hasilnya semua list broadcast {BRAND_TEXT[brand]} yang memuat nomor itu, terbaru di atas.</div>
      ) : loading && !rows ? (
        <div style={{ ...muted, display: 'flex', alignItems: 'center', gap: 8 }}><Loader2 size={16} className="spin" /> Mencari…</div>
      ) : rows && rows.length === 0 ? (
        <div style={muted}>Tidak ada di list broadcast {BRAND_TEXT[brand]} mana pun. Nomor ini belum pernah dicatat dibroadcast.</div>
      ) : rows && (
        <>
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
            {rows.length.toLocaleString('id-ID')} broadcast, {phones.toLocaleString('id-ID')} nomor{rows.length >= 200 ? ' (200 teratas, persempit pencarian)' : ''}.
          </div>
          <div style={{ overflowX: 'auto', opacity: loading ? 0.6 : 1 }}>
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ color: 'var(--color-text-secondary)' }}>
                  <th style={th}>Tanggal</th>
                  <th style={th}>Nama</th>
                  <th style={th}>No. HP</th>
                  <th style={th}>Nama broadcast</th>
                  <th style={th}>Lewat</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={`${r.phone}-${r.list_name}-${i}`}>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>{dateID(r.broadcast_date)}</td>
                    <td style={td}>{r.customer_name || r.member_name || '-'}</td>
                    <td style={td} className="font-mono">{r.phone}</td>
                    <td style={td}>{r.list_name}</td>
                    <td style={td}>{r.channel ? CHANNEL_TEXT[r.channel] : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table></CardTable>
          </div>
        </>
      )}
    </section>
  )
}
