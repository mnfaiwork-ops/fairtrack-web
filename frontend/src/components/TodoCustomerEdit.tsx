// khusus web: tambah, keluarkan, dan pindah customer To Do Program dari Control Room (Lead).
import { useEffect, useState, type CSSProperties } from 'react'
import {
  addProgramCustomers,
  listLeadPrograms,
  markProgramCustomersDead,
  moveProgramCustomers,
  removeProgramCustomers,
  searchProgramCustomers,
  type AddCustomersResponse,
  type CsUserOption,
  type LeadProgramListItem,
  type MoveCustomersResponse,
  type ProgramCustomerSearchRow,
  type RemoveCustomersResponse,
} from '../lib/todoProgram'

const panel: CSSProperties = { background: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: 12, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }
const field: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600, color: '#475569' }
const input: CSSProperties = { height: 36, padding: '0 8px', borderRadius: 6, border: '1px solid #CBD5E1', fontSize: 13, fontFamily: 'inherit', background: '#FFFFFF' }
const btn: CSSProperties = { height: 36, padding: '0 14px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', fontWeight: 600, fontSize: 13, color: '#0F172A', cursor: 'pointer', fontFamily: 'inherit' }
const btnPrimary: CSSProperties = { ...btn, border: 0, background: '#4F46E5', color: '#FFFFFF' }
const btnDanger: CSSProperties = { ...btn, color: '#B91C1C' }
const note: CSSProperties = { fontSize: 12, color: '#475569' }

const FLAG_LABELS: { key: 'include_overlap_cp' | 'include_duplicates' | 'include_order_problem' | 'include_repeated'; label: string }[] = [
  { key: 'include_overlap_cp', label: 'Ikutkan yang ada di antrean CP' },
  { key: 'include_duplicates', label: 'Ikutkan yang ada di program aktif lain' },
  { key: 'include_order_problem', label: 'Ikutkan order terakhir bermasalah' },
  { key: 'include_repeated', label: 'Ikutkan yang sudah order lagi' },
]

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function SkippedList({ rows }: { rows: { label: string; keterangan: string }[] }) {
  if (rows.length === 0) return null
  return (
    <details style={{ fontSize: 12, color: '#475569' }}>
      <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{rows.length} dilewati, lihat alasannya</summary>
      <ul style={{ margin: '6px 0 0', paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 2 }}>
        {rows.slice(0, 200).map((r, i) => <li key={i}><strong>{r.label}</strong>: {r.keterangan}</li>)}
      </ul>
    </details>
  )
}

interface PickedCustomer {
  customer_id?: number
  customer_phone?: string
  label: string
}

/** Tambah customer ke program: cari satu per satu atau tempel daftar nomor, pilih CS, pratinjau, simpan. */
export function AddCustomersPanel({ programId, csOptions, onClose, onSaved }: {
  programId: number
  csOptions: CsUserOption[]
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const [mode, setMode] = useState<'cari' | 'tempel'>('cari')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<ProgramCustomerSearchRow[]>([])
  const [searching, setSearching] = useState(false)
  const [searched, setSearched] = useState('')
  const [picked, setPicked] = useState<PickedCustomer[]>([])
  const [pasted, setPasted] = useState('')
  const [csUserId, setCsUserId] = useState<number | ''>('')
  const [flags, setFlags] = useState<Record<string, boolean>>({})
  const [preview, setPreview] = useState<AddCustomersResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (mode !== 'cari' || query.trim().length < 2) {
      setResults([])
      return
    }
    const t = setTimeout(() => {
      setSearching(true)
      searchProgramCustomers(programId, query.trim())
        .then(res => { setResults(res.customers); setSearched(query.trim()) })
        .catch(err => setError(errText(err)))
        .finally(() => setSearching(false))
    }, 300)
    return () => clearTimeout(t)
  }, [mode, query, programId])

  const items: PickedCustomer[] = mode === 'cari'
    ? picked
    : pasted.split(/[\n,;]+/).map(s => s.trim()).filter(s => s.replace(/\D/g, '').length >= 8)
        .map(s => ({ customer_phone: s, label: s }))

  // Pratinjau lama tidak berlaku lagi kalau isian berubah.
  useEffect(() => { setPreview(null) }, [mode, picked, pasted, csUserId, flags])

  async function run(apply: boolean) {
    if (!csUserId || items.length === 0) return
    setBusy(true)
    setError(null)
    try {
      const res = await addProgramCustomers(programId, {
        apply,
        ...flags,
        items: items.map(it => ({ customer_id: it.customer_id, customer_phone: it.customer_phone, user_id: Number(csUserId) })),
      })
      if (apply) {
        onSaved(`${res.added} customer ditambahkan${res.todos_baru ? `, ${res.todos_baru} To Do CS baru dibuat` : ''}.`)
      } else {
        setPreview(res)
      }
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section style={panel} aria-label="Tambah customer ke program">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16 }}>Tambah customer</h3>
          <div style={note}>Customer yang sudah ada di program ini atau tercatat dead selalu dilewati. Customer baru masuk ke To Do CS di program ini; kalau CS belum punya To Do di sini, To Do dibuat.</div>
        </div>
        <button type="button" onClick={onClose} style={btn}>Tutup</button>
      </div>

      <div role="tablist" style={{ display: 'flex', gap: 6 }}>
        {(['cari', 'tempel'] as const).map(m => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => setMode(m)}
            style={{ ...btn, height: 32, background: mode === m ? '#EEF2FF' : '#FFFFFF', borderColor: mode === m ? '#A5B4FC' : '#CBD5E1', color: mode === m ? '#3730A3' : '#0F172A' }}
          >
            {m === 'cari' ? 'Cari customer' : 'Tempel daftar nomor'}
          </button>
        ))}
      </div>

      {mode === 'cari' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <label style={field}>
            Nama, nomor HP, atau ID customer
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Minimal 2 huruf" style={{ ...input, maxWidth: 360 }} />
          </label>
          {searching && <div style={note}>Mencari customer...</div>}
          {!searching && results.length === 0 && searched !== '' && searched === query.trim() && (
            <div style={note}>Tidak ada customer brand ini yang cocok dengan "{searched}". Coba nomor HP lengkap, atau pakai tab Tempel daftar nomor.</div>
          )}
          {results.length > 0 && (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, border: '1px solid #E2E8F0', borderRadius: 8, maxHeight: 220, overflowY: 'auto' }}>
              {results.map(c => {
                const already = picked.some(p => p.customer_id === c.id)
                return (
                  <li key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', borderBottom: '1px solid #F1F5F9', fontSize: 13 }}>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      {c.customer_name ?? '-'} <span style={{ color: '#64748B' }}>· {c.customer_phone ?? '-'} · #{c.id}</span>
                    </span>
                    {c.in_program ? (
                      <span style={{ fontSize: 12, color: '#64748B' }}>Sudah di program</span>
                    ) : (
                      <button
                        type="button"
                        disabled={already}
                        onClick={() => setPicked(prev => [...prev, { customer_id: c.id, label: `${c.customer_name ?? '-'} (${c.customer_phone ?? c.id})` }])}
                        style={{ ...btn, height: 28, padding: '0 10px', fontSize: 12 }}
                      >
                        {already ? 'Dipilih' : 'Pilih'}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {picked.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {picked.map(p => (
                <span key={p.customer_id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 4px 2px 10px', borderRadius: 999, background: '#F1F5F9', fontSize: 12 }}>
                  {p.label}
                  <button
                    type="button"
                    aria-label={`Batalkan ${p.label}`}
                    onClick={() => setPicked(prev => prev.filter(x => x.customer_id !== p.customer_id))}
                    style={{ border: 0, background: 'transparent', cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: '2px 6px', color: '#475569' }}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      ) : (
        <label style={field}>
          Satu nomor per baris (koma juga boleh)
          <textarea rows={5} value={pasted} onChange={e => setPasted(e.target.value)} placeholder={'0812xxxxxxx\n62813xxxxxxx'} style={{ padding: 8, borderRadius: 6, border: '1px solid #CBD5E1', fontSize: 13, fontFamily: 'inherit', maxWidth: 360 }} />
          <span style={{ fontWeight: 400 }}>{items.length} nomor terbaca</span>
        </label>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
        <label style={field}>
          Ke CS
          <select value={csUserId} onChange={e => setCsUserId(e.target.value ? Number(e.target.value) : '')} style={input}>
            <option value="">-- Pilih CS --</option>
            {csOptions.map(u => <option key={u.id} value={u.id}>{u.display_name}</option>)}
          </select>
        </label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {FLAG_LABELS.map(f => (
            <label key={f.key} style={{ fontSize: 12, color: '#334155', display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={!!flags[f.key]} onChange={e => setFlags(prev => ({ ...prev, [f.key]: e.target.checked }))} />
              {f.label}
            </label>
          ))}
        </div>
      </div>

      {preview && (
        <div style={{ padding: 10, borderRadius: 8, background: '#F8FAFC', border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <div>
            <strong>{preview.added}</strong> akan ditambahkan
            {preview.per_cs.map(p => <span key={p.user_id}> · {p.cs}: {p.ditambah} ke {p.todo_id ? `To Do #${p.todo_id}` : 'To Do baru'}</span>)}
          </div>
          <SkippedList rows={preview.skipped.map(s => ({ label: s.nama ?? s.no_wa ?? String(s.customer_id ?? '-'), keterangan: s.keterangan }))} />
        </div>
      )}

      {error && <div role="alert" style={{ fontSize: 13, color: '#B91C1C' }}>{error}</div>}

      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button type="button" disabled={busy || !csUserId || items.length === 0} onClick={() => run(false)} style={btn}>
          Cek dulu
        </button>
        <button type="button" disabled={busy || !preview || preview.added === 0} onClick={() => run(true)} style={btnPrimary}>
          {preview ? `Tambahkan ${preview.added} customer` : 'Tambahkan'}
        </button>
      </div>
    </section>
  )
}

/** Aksi untuk baris terpilih: keluarkan dari program, atau pindah ke program aktif lain di brand yang sama. */
export function SelectedRowsActions({ programId, brand, selectedIds, csOptions, onDone }: {
  programId: number
  brand: string
  selectedIds: number[]
  csOptions: CsUserOption[]
  onDone: (message: string) => void
}) {
  const [open, setOpen] = useState<'none' | 'remove' | 'move'>('none')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [removePreview, setRemovePreview] = useState<RemoveCustomersResponse | null>(null)
  const [deadNote, setDeadNote] = useState('')
  const [programs, setPrograms] = useState<LeadProgramListItem[]>([])
  const [programsLoaded, setProgramsLoaded] = useState(false)
  const [targetProgram, setTargetProgram] = useState<number | ''>('')
  const [targetUser, setTargetUser] = useState<number | ''>('')
  const [closeEmpty, setCloseEmpty] = useState(true)
  const [movePreview, setMovePreview] = useState<MoveCustomersResponse | null>(null)

  useEffect(() => {
    setOpen('none')
    setRemovePreview(null)
    setMovePreview(null)
  }, [selectedIds])

  useEffect(() => { setMovePreview(null) }, [targetProgram, targetUser, closeEmpty])

  useEffect(() => {
    if (open !== 'move' || programsLoaded) return
    ;(async () => {
      const all: LeadProgramListItem[] = []
      for (let page = 1; page <= 10; page++) {
        const res = await listLeadPrograms({ status: 'aktif', brand, page })
        all.push(...res.programs)
        if (page >= res.last_page) break
      }
      setPrograms(all.filter(p => p.id !== programId))
      setProgramsLoaded(true)
    })().catch(err => setError(errText(err)))
  }, [open, programsLoaded, brand, programId])

  async function step<T>(fn: () => Promise<T>): Promise<T | null> {
    setBusy(true)
    setError(null)
    try {
      return await fn()
    } catch (err) {
      setError(errText(err))
      return null
    } finally {
      setBusy(false)
    }
  }

  async function openRemove() {
    setOpen('remove')
    const res = await step(() => removeProgramCustomers(programId, { mode: 'remove', todo_customer_ids: selectedIds, apply: false }))
    if (res) setRemovePreview(res)
  }

  const contactedIds = (removePreview?.skipped ?? []).filter(s => s.status === 'sudah_dihubungi').map(s => s.todo_customer_id)
  const freshCount = removePreview?.removed.length ?? 0

  async function doRemove(force: boolean) {
    const res = await step(() => removeProgramCustomers(programId, { mode: 'remove', todo_customer_ids: selectedIds, force_contacted: force }))
    if (res) onDone(`${res.removed.length} customer dikeluarkan dari program.`)
  }

  async function doMarkDead() {
    const res = await step(async () => {
      const removed = freshCount > 0
        ? await removeProgramCustomers(programId, { mode: 'remove', todo_customer_ids: selectedIds.filter(id => !contactedIds.includes(id)) })
        : null
      const dead = await markProgramCustomersDead(programId, { todo_customer_ids: contactedIds, note: deadNote.trim() || undefined })
      return { removed: removed?.removed.length ?? 0, dead: dead.marked_dead }
    })
    if (res) onDone(`${res.dead} customer ditandai dead${res.removed ? `, ${res.removed} yang belum dichat dikeluarkan` : ''}.`)
  }

  async function runMove(apply: boolean) {
    if (!targetProgram) return
    const res = await step(() => moveProgramCustomers(programId, {
      todo_customer_ids: selectedIds,
      target_program_id: Number(targetProgram),
      target_user_id: targetUser ? Number(targetUser) : undefined,
      close_empty_source: closeEmpty,
      apply,
    }))
    if (!res) return
    if (!apply) {
      setMovePreview(res)
      return
    }
    const extra = res.program_sumber_kosong.length > 0 ? ' Program ini kosong dan sudah ditutup.' : ''
    onDone(`${res.moved.length} customer dipindah ke ${res.program_tujuan.name}.${extra}`)
  }

  return (
    <>
      <button type="button" disabled={busy} onClick={openRemove} style={{ ...btnDanger, height: 34 }}>Keluarkan</button>
      <button type="button" disabled={busy} onClick={() => setOpen(o => (o === 'move' ? 'none' : 'move'))} style={{ ...btn, height: 34 }}>Pindah ke program lain</button>

      {open === 'remove' && removePreview && (
        <div role="dialog" aria-label="Keluarkan customer" style={{ flexBasis: '100%', ...panel, padding: 12 }}>
          {contactedIds.length === 0 ? (
            <>
              <div style={{ fontSize: 13 }}>Keluarkan {freshCount} customer yang belum dichat dari program ini? Baris dan riwayatnya ikut terhapus.</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" disabled={busy || freshCount === 0} onClick={() => doRemove(false)} style={{ ...btnPrimary, background: '#B91C1C' }}>Keluarkan {freshCount}</button>
                <button type="button" onClick={() => setOpen('none')} style={btn}>Batal</button>
              </div>
            </>
          ) : (
            <>
              <div style={{ fontSize: 13 }}>
                <strong>{contactedIds.length} customer sudah dihubungi CS.</strong> Sebaiknya tandai dead: baris tetap ada, riwayat chat dan atribusi order tidak hilang, dan CS tidak menindaklanjuti lagi.
                {freshCount > 0 && ` ${freshCount} yang belum dichat tetap dikeluarkan.`}
              </div>
              <label style={field}>
                Catatan untuk CS (opsional)
                <input value={deadNote} onChange={e => setDeadNote(e.target.value)} placeholder="Contoh: salah sasaran, sudah ikut program G1" style={{ ...input, maxWidth: 420 }} />
              </label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <button type="button" disabled={busy} onClick={doMarkDead} style={btnPrimary}>Tandai dead</button>
                <button type="button" disabled={busy} onClick={() => doRemove(true)} style={btnDanger}>Tetap hapus semua</button>
                <button type="button" onClick={() => setOpen('none')} style={btn}>Batal</button>
              </div>
            </>
          )}
        </div>
      )}

      {open === 'move' && (
        <div role="dialog" aria-label="Pindah ke program lain" style={{ flexBasis: '100%', ...panel, padding: 12 }}>
          <div style={note}>Baris pindah utuh: catatan, naskah, status, dan riwayat chat ikut. Customer yang sudah ada di program tujuan dilewati.</div>
          {programsLoaded && programs.length === 0 && (
            <div style={{ fontSize: 13, color: '#B45309' }}>Belum ada program aktif lain di brand ini. Buat program tujuan dulu lewat Buat Program.</div>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
            <label style={field}>
              Program tujuan
              <select value={targetProgram} onChange={e => setTargetProgram(e.target.value ? Number(e.target.value) : '')} style={{ ...input, maxWidth: 320 }}>
                <option value="">-- Pilih program aktif --</option>
                {programs.map(p => <option key={p.id} value={p.id}>#{p.id} {p.name}</option>)}
              </select>
            </label>
            <label style={field}>
              CS tujuan
              <select value={targetUser} onChange={e => setTargetUser(e.target.value ? Number(e.target.value) : '')} style={input}>
                <option value="">CS yang sama</option>
                {csOptions.map(u => <option key={u.id} value={u.id}>{u.display_name}</option>)}
              </select>
            </label>
            <label style={{ fontSize: 12, color: '#334155', display: 'flex', gap: 6, alignItems: 'center', height: 36 }}>
              <input type="checkbox" checked={closeEmpty} onChange={e => setCloseEmpty(e.target.checked)} />
              Hapus To Do yang kosong dan tutup program ini kalau kosong
            </label>
          </div>
          {movePreview && (
            <div style={{ padding: 10, borderRadius: 8, background: '#F8FAFC', border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
              <div>
                <strong>{movePreview.moved.length}</strong> akan dipindah ke {movePreview.program_tujuan.name}
                {movePreview.per_cs.map(p => <span key={p.user_id}> · {p.cs}: {p.dipindah} ke {p.todo_tujuan === 'baru' ? 'To Do baru' : `To Do #${p.todo_tujuan}`}</span>)}
              </div>
              {closeEmpty && movePreview.program_sumber_kosong.includes(programId) && <div>Program ini akan kosong lalu ditutup.</div>}
              {movePreview.warnings.length > 0 && <div style={{ color: '#B45309' }}>{movePreview.warnings.length} baris memakai kode naskah yang tidak ada di program tujuan.</div>}
              <SkippedList rows={movePreview.skipped.map(s => ({ label: `Baris #${s.todo_customer_id}`, keterangan: s.keterangan }))} />
            </div>
          )}
          {error && <div role="alert" style={{ fontSize: 13, color: '#B91C1C' }}>{error}</div>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" disabled={busy || !targetProgram} onClick={() => runMove(false)} style={btn}>Cek dulu</button>
            <button type="button" disabled={busy || !movePreview || movePreview.moved.length === 0} onClick={() => runMove(true)} style={btnPrimary}>
              {movePreview ? `Pindahkan ${movePreview.moved.length}` : 'Pindahkan'}
            </button>
            <button type="button" onClick={() => setOpen('none')} style={btn}>Batal</button>
          </div>
        </div>
      )}
      {open === 'remove' && error && <div role="alert" style={{ flexBasis: '100%', fontSize: 13, color: '#B91C1C' }}>{error}</div>}
    </>
  )
}
