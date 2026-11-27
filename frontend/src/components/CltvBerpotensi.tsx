import { useEffect, useState, useSyncExternalStore } from 'react'
import { ListTodo, Save, X } from 'lucide-react'
import { executeSegmentBuilder, countSegmentBuilder, saveSegment, type CustomerRow } from '../lib/segmentasiQueries'
import {
  UPSIDE_KINDS, UPSIDE_LISTS, upsideCondition, sortUpsideRows, applyLimit, type UpsideKind,
} from '../lib/cltvUpside'
import { UPSIDE_ORDER, UPSIDE_PLAIN, LIMIT_CHOICES, upsideReason, berpotensiSheet } from '../lib/cltvPresent'
import { saveXlsx, fileDateStamp } from '../lib/xlsxSave'
import ExportXlsxButton from './ExportXlsxButton'
import Select from './Select'
import { buildCsTodoExportPayload, buildCsTodoExportFilename, loadCsTodoReferenceData, type CsTodoPriority } from '../lib/csTodoExport'
import { saveCsTodoFile } from '../lib/csTodoFile'
import { subscribeCltvStatus, getCltvStatus } from '../lib/cltvEngine'
import { rupiah } from '../lib/cltvFormat'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle, labelStyle } from '../lib/styles'
import CreateCsTodoDialog from './CreateCsTodoDialog'
import Pager, { pageSlice } from './Pager'
import { Skeleton } from './Skeleton'
import CardTable from './mobile/CardTable'

// CLTV > Berpotensi (redesign "CLTV sederhana", 2026-10-06). Every list is the segment condition
// `cltv_upside`, run through the same executeSegmentBuilder as Segmentasi, so the count, the table,
// the saved segment, the To Do file and the .xlsx hold the same customers (dead customers excluded
// by the usual setting).
export default function CltvBerpotensi({ brand, kind, onKind }: {
  brand: 'amura' | 'reglow'
  kind: UpsideKind
  onKind: (k: UpsideKind) => void
}) {
  const [counts, setCounts] = useState<Partial<Record<UpsideKind, number>>>({})
  const [rows, setRows] = useState<CustomerRow[] | null>(null)
  const [page, setPage] = useState(1)
  const [limit, setLimit] = useState<number | null>(100)
  const [error, setError] = useState<string | null>(null)
  const [todoOpen, setTodoOpen] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [noticeIsError, setNoticeIsError] = useState(false)
  const [todoBusy, setTodoBusy] = useState(false)
  const { version } = useSyncExternalStore(subscribeCltvStatus, getCltvStatus)

  useEffect(() => {
    let cancelled = false
    setCounts({})
    Promise.all(UPSIDE_KINDS.map(k => countSegmentBuilder([upsideCondition(k)], 'AND', brand)))
      .then(ns => { if (!cancelled) setCounts(Object.fromEntries(UPSIDE_KINDS.map((k, i) => [k, ns[i]]))) })
      .catch(err => console.error('Failed to count Berpotensi lists:', err))
    return () => { cancelled = true }
  }, [brand, version])

  useEffect(() => {
    let cancelled = false
    setRows(null)
    setError(null)
    setPage(1)
    setNotice(null)
    executeSegmentBuilder([upsideCondition(kind)], 'AND', brand)
      .then(r => { if (!cancelled) setRows(sortUpsideRows(kind, r)) })
      .catch(err => {
        if (cancelled) return
        console.error('Failed to load Berpotensi list:', err)
        setError(err instanceof Error ? err.message : String(err))
      })
    return () => { cancelled = true }
  }, [brand, kind, version])

  const plain = UPSIDE_PLAIN[kind]
  const picked = rows ? applyLimit(rows, limit) : []
  const total = rows?.length ?? counts[kind] ?? null

  async function handleTodo(fields: { title: string, deadline: string, priority: CsTodoPriority }) {
    if (picked.length === 0 || todoBusy) return
    setTodoBusy(true)
    try {
      const createdAt = new Date().toISOString().slice(0, 10)
      const { skuPrices, csTargets, kirimdevBlasts } = await loadCsTodoReferenceData(brand)
      const payload = buildCsTodoExportPayload({
        exportId: crypto.randomUUID(),
        title: fields.title,
        brand,
        logic: 'AND',
        conditions: [upsideCondition(kind)],
        priority: fields.priority,
        deadline: fields.deadline,
        createdAt,
        customers: picked,
        skuPrices,
        csTargets,
        kirimdevBlasts,
      })
      if (await saveCsTodoFile(payload, buildCsTodoExportFilename(fields.title, createdAt, fields.deadline))) {
        setTodoOpen(false)
        setNotice(`File To Do berisi ${picked.length.toLocaleString('id-ID')} pelanggan tersimpan. Import di FairTrack CS.`)
        setNoticeIsError(false)
      }
    } catch (err) {
      console.error('Failed to save To Do file:', err)
      setNotice(`Gagal menyimpan file To Do: ${err instanceof Error ? err.message : String(err)}`)
      setNoticeIsError(true)
    } finally {
      setTodoBusy(false)
    }
  }

  async function handleSave(name: string) {
    await saveSegment(name, UPSIDE_LISTS[kind].description, JSON.stringify({ logic: 'AND', conditions: [upsideCondition(kind)] }), brand)
    setSaveOpen(false)
    setNotice(`Segmen "${name}" tersimpan. Buka di Segmentasi > Saved Segments.`)
    setNoticeIsError(false)
  }

  async function handleExport() {
    const saved = await saveXlsx(`${plain.title.replace(/\s+/g, '_')}_${fileDateStamp()}.xlsx`, [
      { name: plain.title, rows: berpotensiSheet(kind, picked) },
    ])
    if (saved) {
      setNotice(`File .xlsx berisi ${picked.length.toLocaleString('id-ID')} pelanggan tersimpan.`)
      setNoticeIsError(false)
    }
  }

  const th = { padding: '10px 16px', fontWeight: 600 } as const
  const td = { padding: '10px 16px' } as const

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h2 style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)' }}>Siapa yang paling layak dihubungi minggu ini</h2>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--color-text-secondary)' }}>Pilih satu daftar, cek alasannya per pelanggan, lalu kirim ke CS.</p>
      </div>

      <div role="radiogroup" aria-label="Daftar pelanggan" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
        {UPSIDE_ORDER.map(k => {
          const on = k === kind
          const p = UPSIDE_PLAIN[k]
          return (
            <button key={k} type="button" role="radio" aria-checked={on} onClick={() => onKind(k)} style={{
              textAlign: 'left', padding: 16, borderRadius: 16, cursor: 'pointer', fontFamily: 'inherit', color: 'var(--color-text-primary)',
              background: 'var(--color-surface)', border: on ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
              display: 'flex', flexDirection: 'column', gap: 6,
            }}>
              <span style={{ fontSize: 14, fontWeight: 700 }}>{p.title}</span>
              <span style={{ fontSize: 28, fontWeight: 700, lineHeight: 1 }}>{counts[k] != null ? counts[k]!.toLocaleString('id-ID') : '…'}</span>
              <span style={{ fontSize: 12, color: 'var(--color-text-secondary)', lineHeight: 1.45 }}>{p.who}</span>
              <span style={{ fontSize: 12, lineHeight: 1.45, paddingTop: 6, borderTop: '1px solid var(--color-border)' }}><b>Saran:</b> {p.saran}</span>
            </button>
          )
        })}
      </div>

      <section style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '14px 16px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderBottom: '1px solid var(--color-border)' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700 }}>{plain.title}{total != null ? ` · ${total.toLocaleString('id-ID')} pelanggan` : ''}</h3>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2 }}>{plain.sortText}</div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 40 }}>
              <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Kirim</span>
              <div style={{ width: 150 }}>
                <Select value={limit == null ? '' : String(limit)} onChange={v => { setLimit(v ? Number(v) : null); setNotice(null) }} style={{ height: 40 }}>
                  {LIMIT_CHOICES.map(c => <option key={c.label} value={c.value == null ? '' : String(c.value)}>{c.label}</option>)}
                </Select>
              </div>
            </div>
            <button type="button" onClick={() => setTodoOpen(true)} disabled={!rows || picked.length === 0}
              style={{ ...primaryBtnStyle, height: 40, fontSize: 14, opacity: rows && picked.length > 0 ? 1 : 0.5 }}>
              <ListTodo size={16} /> Kirim ke To Do CS
            </button>
            <button type="button" onClick={() => setSaveOpen(true)} style={{ ...ghostBtnStyle, height: 40, fontSize: 14 }}>
              <Save size={16} /> Simpan sebagai segmen
            </button>
            <ExportXlsxButton onExport={handleExport} disabled={!rows || picked.length === 0} />
          </div>
        </div>

        {notice && <div role="status" style={{ padding: '8px 16px', fontSize: 12, color: noticeIsError ? 'var(--color-danger)' : 'var(--color-success)' }}>{notice}</div>}
        {error && <div style={{ padding: 16, fontSize: 13, color: 'var(--color-danger)' }}>Gagal memuat daftar: {error}</div>}
        {!error && rows === null && <div style={{ padding: 16 }}><Skeleton style={{ width: '100%', height: 200 }} /></div>}
        {!error && rows !== null && rows.length === 0 && (
          <div style={{ padding: 16, fontSize: 13, color: 'var(--color-text-secondary)' }}>
            {kind === 'bawah_kelompok'
              ? 'Belum ada pelanggan di daftar ini. Daftar ini butuh pelanggan yang sudah 12 bulan sejak order pertama dan punya minimal 30 pelanggan sejenis sebagai pembanding.'
              : 'Tidak ada pelanggan di daftar ini hari ini.'}
          </div>
        )}
        {!error && rows !== null && rows.length > 0 && (
          <>
            <div style={{ overflowX: 'auto' }}>
              <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse', minWidth: 860 }}>
                <thead>
                  <tr style={{ color: 'var(--color-text-secondary)', textAlign: 'left' }}>
                    <th style={th}>Pelanggan</th>
                    <th style={th}>CS</th>
                    <th style={th}>Kenapa masuk daftar</th>
                    <th style={{ ...th, textAlign: 'right' }}>Total belanja</th>
                    <th style={{ ...th, textAlign: 'right' }}>Order terakhir</th>
                  </tr>
                </thead>
                <tbody>
                  {pageSlice(rows, page).map(r => (
                    <tr key={r.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td style={td}>
                        <div style={{ fontWeight: 600 }}>{r.customer_name ?? '-'}</div>
                        <div className="font-mono" style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{r.customer_phone ?? '-'}</div>
                      </td>
                      <td style={{ ...td, color: 'var(--color-text-secondary)' }}>{r.cs_retention_name ?? '-'}</td>
                      <td style={td}>{upsideReason(kind, r)}</td>
                      <td style={{ ...td, textAlign: 'right' }}>{rupiah(r.cltv_to_date)}</td>
                      <td style={{ ...td, textAlign: 'right', color: 'var(--color-text-secondary)' }}>{r.days_since_last != null ? `${r.days_since_last} hari lalu` : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table></CardTable>
            </div>
            <Pager page={page} total={rows.length} onPage={setPage} />
          </>
        )}
      </section>

      {todoOpen && (
        <CreateCsTodoDialog
          defaultTitle={`${plain.title}, ${new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}`}
          customerCount={picked.length}
          sourceText={`Dari daftar "${plain.title}"${limit != null && rows && rows.length > limit ? `, ${limit} teratas` : ''}.`}
          onConfirm={handleTodo}
          onCancel={() => setTodoOpen(false)}
        />
      )}
      {saveOpen && (
        <SaveSegmentDialog defaultName={`Berpotensi: ${plain.title}`} onSave={handleSave} onCancel={() => setSaveOpen(false)} />
      )}
    </div>
  )
}

function SaveSegmentDialog({ defaultName, onSave, onCancel }: {
  defaultName: string
  onSave: (name: string) => Promise<void>
  onCancel: () => void
}) {
  const [name, setName] = useState(defaultName)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      await onSave(name.trim())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }} onClick={onCancel}>
      <div style={{ ...cardStyle, width: 'min(400px, calc(100vw - 32px))', padding: 24 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 18 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>Simpan sebagai segmen</h2>
          <button onClick={onCancel} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}><X size={18} /></button>
        </div>
        <label style={labelStyle}>Nama segmen</label>
        <input value={name} onChange={e => setName(e.target.value)} style={{ ...inputStyle, marginBottom: 10 }} />
        <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '0 0 18px', lineHeight: 1.5 }}>
          Segmen menyimpan aturannya, bukan daftar hari ini: isinya ikut berubah setiap CLTV dihitung ulang. Batas "Ambil N teratas" tidak ikut tersimpan.
        </p>
        {error && <div style={{ fontSize: 12, color: 'var(--color-danger)', marginBottom: 10 }}>Gagal menyimpan: {error}</div>}
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCancel} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center' }}>Batal</button>
          <button onClick={submit} disabled={!name.trim() || busy}
            style={{ ...primaryBtnStyle, flex: 1, opacity: name.trim() && !busy ? 1 : 0.5 }}>Simpan</button>
        </div>
      </div>
    </div>
  )
}
