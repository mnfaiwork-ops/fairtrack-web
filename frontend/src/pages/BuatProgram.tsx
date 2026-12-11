import { useMemo, useState, useSyncExternalStore } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Upload, CheckCircle2, AlertCircle } from 'lucide-react'
import { getActiveBrand, subscribeActiveBrand } from '../lib/brandStore'
import {
  DEFAULT_PROGRAM_STATUSES,
  appendProgramBatch,
  createTodoProgram,
  parseProgramXlsx,
  previewProgramImport,
  type CreateProgramResponse,
  type ImportPreviewResponse,
  type ParsedWorkbook,
  type ProgramScriptInput,
  type ProgramStepInput,
} from '../lib/todoProgram'

const STEP_LABELS = [
  '1. Sumber customer',
  '2. Cocokkan kolom',
  '3. Langkah & naskah',
  '4. Status alur',
  '5. Cek & buat',
]

function formatRp(v: number | null | undefined): string {
  if (v === null || v === undefined) return '-'
  return 'Rp' + Math.round(v).toLocaleString('id-ID')
}

export default function BuatProgram() {
  const activeBrand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand) ?? 'amura'
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const batchFromId = searchParams.get('batch_from') ? Number(searchParams.get('batch_from')) : null
  const batchFromName = searchParams.get('name') ?? ''
  const [batchMode, setBatchMode] = useState<'new' | 'append'>(batchFromId ? 'append' : 'new')
  const [step, setStep] = useState(1)
  const [parsed, setParsed] = useState<ParsedWorkbook | null>(null)
  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null)
  const [tabMapping, setTabMapping] = useState<Record<string, number | null>>({})
  const [programName, setProgramName] = useState('')
  const [description, setDescription] = useState('')
  const [deadline, setDeadline] = useState('')
  const [sop, setSop] = useState('')
  const [steps, setSteps] = useState<ProgramStepInput[]>([])
  const [scripts, setScripts] = useState<ProgramScriptInput[]>([])
  const [includeDuplicates, setIncludeDuplicates] = useState(false)
  const [includeOrderProblem, setIncludeOrderProblem] = useState(false)
  const [includeShipping, setIncludeShipping] = useState(true)
  const [includeRepeated, setIncludeRepeated] = useState(false)
  const [includeOverlapCp, setIncludeOverlapCp] = useState(false)
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<CreateProgramResponse | null>(null)

  const totalRows = useMemo(
    () => (parsed ? parsed.sheets.reduce((n, s) => n + s.rows.length, 0) : 0),
    [parsed],
  )

  const effectiveReadyCount = useMemo(() => {
    if (!preview) return 0
    return preview.summary.ready
      + (includeShipping ? preview.summary.order_shipping : 0)
      + (includeDuplicates ? preview.summary.duplicate_active : 0)
      + (includeOrderProblem ? preview.summary.order_problem : 0)
      + (includeRepeated ? preview.summary.already_repeated : 0)
      + (includeOverlapCp ? preview.summary.overlap_cp : 0)
  }, [preview, includeShipping, includeDuplicates, includeOrderProblem, includeRepeated, includeOverlapCp])

  const unmappedTabs = useMemo(() => {
    if (!preview) return []
    return preview.sheets.filter(s => {
      const override = tabMapping[s.tab_name]
      return !override && !s.matched_user
    })
  }, [preview, tabMapping])

  async function runPreview(wb: ParsedWorkbook, mapping: Record<string, number | null>) {
    setLoading(true)
    setError(null)
    try {
      const res = await previewProgramImport({
        brand: activeBrand,
        source: wb.fileName,
        sheets: wb.sheets.map(s => ({
          ...s,
          cs_user_id: mapping[s.tab_name] ?? null,
        })),
      })
      setPreview(res)
      const nextMap: Record<string, number | null> = { ...mapping }
      for (const s of res.sheets) {
        if (!(s.tab_name in nextMap) && s.matched_user) {
          nextMap[s.tab_name] = s.matched_user.id
        }
      }
      setTabMapping(nextMap)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setError(null)
    setCreated(null)
    setLoading(true)
    try {
      const wb = await parseProgramXlsx(file)
      if (wb.sheets.length === 0) {
        throw new Error('Tidak ditemukan tab CS dengan kolom No WA di file ini.')
      }
      setParsed(wb)
      setProgramName(batchFromId && batchFromName ? `${batchFromName} · Batch 2` : wb.suggestedName)
      setDescription(wb.description)
      setSop(wb.sop)
      setSteps(wb.steps)
      setScripts(wb.scripts)
      setTabMapping({})
      await runPreview(wb, {})
      setStep(2)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setLoading(false)
    }
  }

  async function handleCreate() {
    if (!parsed || !preview) return
    if (!programName.trim()) {
      setError('Nama program wajib diisi.')
      return
    }
    if (unmappedTabs.length > 0) {
      setError(`Pilih akun CS untuk tab: ${unmappedTabs.map(t => t.tab_name).join(', ')}`)
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const mappedSheets = parsed.sheets.map(s => ({
        ...s,
        cs_user_id: tabMapping[s.tab_name] ?? preview.sheets.find(ps => ps.tab_name === s.tab_name)?.matched_user?.id ?? null,
      }))
      if (batchFromId && batchMode === 'append') {
        const res = await appendProgramBatch(batchFromId, {
          include_duplicates: includeDuplicates,
          include_order_problem: includeOrderProblem,
          include_shipping: includeShipping,
          include_repeated: includeRepeated,
          include_overlap_cp: includeOverlapCp,
          sheets: mappedSheets,
        })
        setCreated({
          id: res.id,
          name: batchFromName || programName.trim(),
          summary: {
            created_todos: mappedSheets.length,
            created_customers: res.added_customers,
            skipped_not_found: preview.summary.not_found,
            skipped_dead: preview.summary.dead,
            skipped_wrong_brand: preview.summary.wrong_brand,
            skipped_duplicate: preview.summary.duplicate_in_file,
            skipped_order_problem: includeOrderProblem ? 0 : preview.summary.order_problem,
            skipped_shipping: includeShipping ? 0 : preview.summary.order_shipping,
            skipped_repeated: includeRepeated ? 0 : preview.summary.already_repeated,
            skipped_overlap_cp: includeOverlapCp ? 0 : preview.summary.overlap_cp,
          },
        })
      } else {
        const res = await createTodoProgram({
          brand: activeBrand,
          name: programName.trim(),
          description: description.trim(),
          sop: sop.trim(),
          source: parsed.fileName,
          deadline: deadline.trim() || null,
          include_duplicates: includeDuplicates,
          include_order_problem: includeOrderProblem,
          include_shipping: includeShipping,
          include_repeated: includeRepeated,
          include_overlap_cp: includeOverlapCp,
          steps,
          scripts,
          statuses: DEFAULT_PROGRAM_STATUSES,
          sheets: mappedSheets,
        })
        setCreated(res)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const groupedScripts = useMemo(() => {
    const map = new Map<string, { code: string; angle: string; p1: string; p2: string }>()
    for (const sc of scripts) {
      const cur = map.get(sc.code) ?? { code: sc.code, angle: sc.angle, p1: '', p2: '' }
      if (sc.step_no === 1) cur.p1 = sc.body
      if (sc.step_no === 2) cur.p2 = sc.body
      if (!cur.angle && sc.angle) cur.angle = sc.angle
      map.set(sc.code, cur)
    }
    return Array.from(map.values())
  }, [scripts])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, color: '#0F172A', fontSize: 14 }}>
      <div>
        <button
          type="button"
          onClick={() => navigate('/todo-control-room')}
          style={{ border: 0, background: 'transparent', padding: 0, color: '#4F46E5', fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}
        >
          ← Kembali ke To Do Control Room
        </button>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
      <ol style={{ flex: '1 1 220px', maxWidth: 260, margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4 }}>
        {STEP_LABELS.map((label, idx) => {
          const num = idx + 1
          const active = step === num
          const canJump = num === 1 || (parsed !== null && preview !== null)
          return (
            <li key={label}>
              <button
                type="button"
                disabled={!canJump}
                onClick={() => canJump && setStep(num)}
                style={{
                  width: '100%', textAlign: 'left', padding: '10px 12px', borderRadius: 8, border: 0,
                  background: active ? '#EEF2FF' : 'transparent',
                  color: active ? '#4338CA' : canJump ? '#475569' : '#94A3B8',
                  fontWeight: active ? 700 : 500, fontSize: 14, cursor: canJump ? 'pointer' : 'default',
                  fontFamily: 'inherit',
                }}
              >
                {label}
              </button>
            </li>
          )
        })}
      </ol>

      <div style={{ flex: '999 1 640px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 20 }}>
        {error && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', borderRadius: 10, background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', fontSize: 13 }}>
            <AlertCircle size={16} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        {created && (
          <section style={{ background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: 12, padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#047857', fontWeight: 700, fontSize: 16 }}>
              <CheckCircle2 size={20} />
              <span>Program berhasil dibuat: {created.name}</span>
            </div>
            <div style={{ fontSize: 13, color: '#065F46' }}>
              {created.summary.created_customers} customer masuk ke {created.summary.created_todos} akun CS.
              {' '}Dilewati: {created.summary.skipped_not_found} No WA tidak ketemu, {created.summary.skipped_dead} Dead Customer, {created.summary.skipped_wrong_brand} beda brand, {created.summary.skipped_duplicate} dobel.
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                onClick={() => navigate('/todo-control-room')}
                style={{ height: 38, padding: '0 14px', borderRadius: 8, border: 0, background: '#047857', color: '#FFFFFF', fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Buka Control Room
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreated(null)
                  setParsed(null)
                  setPreview(null)
                  setStep(1)
                }}
                style={{ height: 38, padding: '0 14px', borderRadius: 8, border: '1px solid #047857', background: '#FFFFFF', color: '#047857', fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Buat program lain
              </button>
            </div>
          </section>
        )}

        {step === 1 && (
          <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
            {batchFromId && (
              <div style={{ padding: 12, borderRadius: 8, background: '#EEF2FF', border: '1px solid #C7D2FE', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
                <strong style={{ color: '#3730A3' }}>Tambah Batch untuk: {batchFromName || `Program #${batchFromId}`}</strong>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input type="radio" checked={batchMode === 'append'} onChange={() => setBatchMode('append')} />
                    <span>Tambahkan customer ke program yang sama</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input type="radio" checked={batchMode === 'new'} onChange={() => setBatchMode('new')} />
                    <span>Buat program baru (Batch 2)</span>
                  </label>
                </div>
              </div>
            )}
            <div>
              <h2 style={{ margin: '0 0 4px', fontSize: 18 }}>Unggah file To Do CS (.xlsx)</h2>
              <p style={{ margin: 0, color: '#475569', fontSize: 13, lineHeight: 1.5 }}>
                File dibaca langsung di browser. Tab <strong>Cara Kerja</strong> dan <strong>Naskah</strong> dipakai otomatis; tab <strong>Semua</strong> dan <strong>Ringkasan</strong> diabaikan supaya tidak dobel. Brand aktif: <strong>{activeBrand.toUpperCase()}</strong>.
              </p>
            </div>
            <label style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10,
              padding: '36px 20px', borderRadius: 12, border: '2px dashed #CBD5E1', background: '#F8FAFC',
              cursor: loading ? 'wait' : 'pointer', textAlign: 'center',
            }}>
              <Upload size={26} color="#4F46E5" />
              <span style={{ fontWeight: 600, color: '#0F172A' }}>
                {loading ? 'Membaca file dan memeriksa data customer...' : 'Pilih file .xlsx dari komputer'}
              </span>
              <span style={{ fontSize: 12, color: '#64748B' }}>
                Format tab per CS (kolom No, Nama, No WA, Kode Naskah, Produk Dibeli, Nilai Order)
              </span>
              <input
                type="file"
                accept=".xlsx,.xls"
                disabled={loading}
                onChange={handleFileChange}
                style={{ display: 'none' }}
              />
            </label>
          </section>
        )}

        {step === 2 && parsed && preview && (
          <>
            <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: '18px 20px', display: 'flex', flexWrap: 'wrap', gap: '16px 32px', alignItems: 'center' }}>
              <div style={{ flex: '1 1 360px', minWidth: 0 }}>
                <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>File yang diunggah</div>
                <div style={{ fontWeight: 700, marginTop: 2, overflowWrap: 'anywhere' }}>{parsed.fileName}</div>
                <div style={{ fontSize: 13, color: '#475569', marginTop: 4 }}>
                  {parsed.sheets.length} tab CS terbaca · {totalRows} baris · tab Cara Kerja dan Naskah dipakai di langkah 3
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 20px' }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600, color: '#475569' }}>
                  Nama program
                  <input
                    value={programName}
                    onChange={e => setProgramName(e.target.value)}
                    style={{ height: 38, width: 300, maxWidth: '100%', padding: '0 10px', border: '1px solid #CBD5E1', borderRadius: 8, fontSize: 14, color: '#0F172A', fontFamily: 'inherit' }}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600, color: '#475569' }}>
                  Deadline Pesan 1 (opsional)
                  <input
                    type="date"
                    value={deadline}
                    onChange={e => setDeadline(e.target.value)}
                    style={{ height: 38, width: 155, padding: '0 10px', border: '1px solid #CBD5E1', borderRadius: 8, fontSize: 14, color: '#0F172A', fontFamily: 'inherit' }}
                  />
                  <span style={{ fontSize: 11, fontWeight: 400, color: '#64748B' }}>
                    Batas kirim Pesan 1. Pesan 2 otomatis H+N setelah Pesan 1.
                  </span>
                </label>
              </div>
            </section>

            <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, overflow: 'hidden' }}>
              <div style={{ padding: '14px 16px' }}>
                <h2 style={{ margin: 0, fontSize: 17 }}>Pemetaan tab CS ke akun FairTrack</h2>
                <p style={{ margin: '4px 0 0', fontSize: 13, color: '#475569' }}>
                  Cocokkan tiap tab ke akun CS. Tab yang belum ketemu otomatis wajib dipilih manual.
                </p>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', borderTop: '1px solid #E2E8F0' }}>
                      <th style={{ textAlign: 'left', padding: '9px 12px', color: '#475569', fontWeight: 600 }}>Tab CS</th>
                      <th style={{ textAlign: 'right', padding: '9px 12px', color: '#475569', fontWeight: 600 }}>Baris</th>
                      <th style={{ textAlign: 'right', padding: '9px 12px', color: '#475569', fontWeight: 600 }}>Siap masuk</th>
                      <th style={{ textAlign: 'left', padding: '9px 12px', color: '#475569', fontWeight: 600 }}>Akun CS FairTrack</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.sheets.map(s => {
                      const selectedId = tabMapping[s.tab_name] ?? s.matched_user?.id ?? ''
                      return (
                        <tr key={s.tab_name} style={{ borderBottom: '1px solid #E2E8F0' }}>
                          <td style={{ padding: '9px 12px', fontWeight: 600 }}>{s.tab_name}</td>
                          <td style={{ padding: '9px 12px', textAlign: 'right' }}>{s.row_count}</td>
                          <td style={{ padding: '9px 12px', textAlign: 'right', color: '#047857', fontWeight: 600 }}>{s.ready}</td>
                          <td style={{ padding: '9px 12px' }}>
                            <select
                              value={selectedId}
                              onChange={e => {
                                const val = e.target.value ? Number(e.target.value) : null
                                setTabMapping(prev => ({ ...prev, [s.tab_name]: val }))
                              }}
                              style={{
                                height: 34, padding: '0 8px', borderRadius: 6, fontSize: 13, fontFamily: 'inherit',
                                border: selectedId ? '1px solid #CBD5E1' : '1px solid #DC2626',
                                background: selectedId ? '#FFFFFF' : '#FEF2F2', color: '#0F172A',
                              }}
                            >
                              <option value="">-- Pilih akun CS --</option>
                              {preview.cs_users.map(u => (
                                <option key={u.id} value={u.id}>{u.display_name} ({u.username})</option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, overflow: 'hidden' }}>
              <div style={{ padding: '14px 16px' }}>
                <h2 style={{ margin: 0, fontSize: 17 }}>Kolom di file dipakai untuk apa?</h2>
                <p style={{ margin: '4px 0 0', fontSize: 13, color: '#475569' }}>
                  CS diambil dari nama tab. Urutan dari kolom No. Kolom yang diisi CS tidak diimpor.
                </p>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', minWidth: 680, borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', borderTop: '1px solid #E2E8F0' }}>
                      <th style={{ width: '28%', textAlign: 'left', padding: '9px 12px', color: '#475569', fontWeight: 600 }}>Kolom di file</th>
                      <th style={{ width: '30%', textAlign: 'left', padding: '9px 12px', color: '#475569', fontWeight: 600 }}>Contoh isi</th>
                      <th style={{ width: '42%', textAlign: 'left', padding: '9px 12px', color: '#475569', fontWeight: 600 }}>Dipakai sebagai</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={{ borderBottom: '1px solid #E2E8F0' }}>
                      <td style={{ padding: '9px 12px', fontWeight: 600 }}>No</td>
                      <td style={{ padding: '9px 12px', color: '#475569' }}>{parsed.sampleRow?.no ?? 1}</td>
                      <td style={{ padding: '9px 12px' }}>Urutan kerja (#1 dulu)</td>
                    </tr>
                    <tr style={{ borderBottom: '1px solid #E2E8F0' }}>
                      <td style={{ padding: '9px 12px', fontWeight: 600 }}>No WA</td>
                      <td style={{ padding: '9px 12px', color: '#475569' }}>{parsed.sampleRow?.no_wa ?? '-'}</td>
                      <td style={{ padding: '9px 12px' }}>Cocokkan ke data customer FT</td>
                    </tr>
                    <tr style={{ borderBottom: '1px solid #E2E8F0' }}>
                      <td style={{ padding: '9px 12px', fontWeight: 600 }}>Kode Naskah</td>
                      <td style={{ padding: '9px 12px', color: '#475569' }}>{parsed.sampleRow?.kode_naskah ?? '-'}</td>
                      <td style={{ padding: '9px 12px' }}>Naskah dari tab Naskah, diisi nama otomatis</td>
                    </tr>
                    <tr style={{ borderBottom: '1px solid #E2E8F0' }}>
                      <td style={{ padding: '9px 12px', fontWeight: 600 }}>Tgl Order, Hari Sejak Order, Produk, Nilai</td>
                      <td style={{ padding: '9px 12px', color: '#475569' }}>
                        {parsed.sampleRow?.tgl_order ?? '-'} · {parsed.sampleRow?.hari_sejak_order ?? '-'} hari · {formatRp(parsed.sampleRow?.nilai_order)}
                      </td>
                      <td style={{ padding: '9px 12px' }}>Konteks order di kartu customer</td>
                    </tr>
                    <tr style={{ borderBottom: '1px solid #E2E8F0' }}>
                      <td style={{ padding: '9px 12px', fontWeight: 600 }}>Kecamatan/Kota, CS New (Asal), Segmen RFM</td>
                      <td style={{ padding: '9px 12px', color: '#475569' }}>
                        {parsed.sampleRow?.kota || '-'} · {parsed.sampleRow?.cs_asal || '-'} · {parsed.sampleRow?.segmen_rfm || '-'}
                      </td>
                      <td style={{ padding: '9px 12px' }}>Konteks customer</td>
                    </tr>
                    <tr>
                      <td style={{ padding: '9px 12px', fontWeight: 600 }}>Status, Tgl Chat, Respon Customer, Catatan CS</td>
                      <td style={{ padding: '9px 12px', color: '#475569' }}>Belum dichat</td>
                      <td style={{ padding: '9px 12px', color: '#475569' }}>Tidak diimpor, diisi CS di FairTrack</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: '16px 20px' }}>
              <h2 style={{ margin: '0 0 12px', fontSize: 16 }}>Hasil cek sebelum dibuat</h2>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                <div style={{ flex: '1 1 150px', padding: 12, borderRadius: 8, background: '#ECFDF5' }}>
                  <div style={{ fontSize: 22, fontWeight: 700, color: '#047857' }}>{effectiveReadyCount}</div>
                  <div style={{ fontSize: 12, color: '#334155' }}>siap masuk program</div>
                </div>
                <div style={{ flex: '1 1 150px', padding: 12, borderRadius: 8, border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: 22, fontWeight: 700, color: preview.summary.order_problem > 0 ? '#B91C1C' : '#0F172A' }}>{preview.summary.order_problem}</div>
                  <div style={{ fontSize: 12, color: '#334155' }}>order bermasalah/batal/retur</div>
                </div>
                <div style={{ flex: '1 1 150px', padding: 12, borderRadius: 8, border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: 22, fontWeight: 700, color: preview.summary.overlap_cp > 0 ? '#B45309' : '#0F172A' }}>{preview.summary.overlap_cp}</div>
                  <div style={{ fontSize: 12, color: '#334155' }}>overlap CP (follow_ups)</div>
                </div>
                <div style={{ flex: '1 1 150px', padding: 12, borderRadius: 8, border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: 22, fontWeight: 700, color: preview.summary.order_shipping > 0 ? '#B45309' : '#0F172A' }}>{preview.summary.order_shipping}</div>
                  <div style={{ fontSize: 12, color: '#334155' }}>order masih shipping</div>
                </div>
                <div style={{ flex: '1 1 150px', padding: 12, borderRadius: 8, border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: 22, fontWeight: 700, color: preview.summary.already_repeated > 0 ? '#B45309' : '#0F172A' }}>{preview.summary.already_repeated}</div>
                  <div style={{ fontSize: 12, color: '#334155' }}>sudah repeat setelah tgl file</div>
                </div>
                <div style={{ flex: '1 1 150px', padding: 12, borderRadius: 8, border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: 22, fontWeight: 700, color: preview.summary.not_found > 0 ? '#B45309' : '#0F172A' }}>{preview.summary.not_found}</div>
                  <div style={{ fontSize: 12, color: '#334155' }}>No WA tidak ketemu, dilewati</div>
                </div>
                <div style={{ flex: '1 1 150px', padding: 12, borderRadius: 8, border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: 22, fontWeight: 700, color: preview.summary.duplicate_active > 0 ? '#B45309' : '#0F172A' }}>{preview.summary.duplicate_active}</div>
                  <div style={{ fontSize: 12, color: '#334155' }}>dobel di program aktif lain</div>
                </div>
                <div style={{ flex: '1 1 150px', padding: 12, borderRadius: 8, border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: 22, fontWeight: 700 }}>{preview.summary.duplicate_in_file}</div>
                  <div style={{ fontSize: 12, color: '#334155' }}>dobel No WA di dalam file</div>
                </div>
                <div style={{ flex: '1 1 150px', padding: 12, borderRadius: 8, border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: 22, fontWeight: 700 }}>{preview.summary.dead}</div>
                  <div style={{ fontSize: 12, color: '#334155' }}>ada di Dead Customer, dilewati</div>
                </div>
                <div style={{ flex: '1 1 150px', padding: 12, borderRadius: 8, border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: 22, fontWeight: 700 }}>{preview.summary.wrong_brand}</div>
                  <div style={{ fontSize: 12, color: '#334155' }}>beda brand, dilewati</div>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
                {preview.summary.order_shipping > 0 && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#334155', cursor: 'pointer' }}>
                    <input type="checkbox" checked={!includeShipping} onChange={e => setIncludeShipping(!e.target.checked)} />
                    <span>Hanya order complete (lewati {preview.summary.order_shipping} order yang masih shipping)</span>
                  </label>
                )}
                {preview.summary.order_problem > 0 && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#334155', cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeOrderProblem} onChange={e => setIncludeOrderProblem(e.target.checked)} />
                    <span>Tetap masukkan {preview.summary.order_problem} order bermasalah/batal/retur (default: dilewati)</span>
                  </label>
                )}
                {preview.summary.overlap_cp > 0 && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#334155', cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeOverlapCp} onChange={e => setIncludeOverlapCp(e.target.checked)} />
                    <span>Tetap masukkan {preview.summary.overlap_cp} customer yang overlap CP / follow_ups (default: dilewati)</span>
                  </label>
                )}
                {preview.summary.already_repeated > 0 && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#334155', cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeRepeated} onChange={e => setIncludeRepeated(e.target.checked)} />
                    <span>Tetap masukkan {preview.summary.already_repeated} customer yang sudah repeat (default: dilewati)</span>
                  </label>
                )}
                {preview.summary.duplicate_active > 0 && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#334155', cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeDuplicates} onChange={e => setIncludeDuplicates(e.target.checked)} />
                    <span>Tetap masukkan {preview.summary.duplicate_active} customer yang sudah ada di program aktif lain</span>
                  </label>
                )}
              </div>

              {preview.issues.not_found.length > 0 && (
                <div style={{ marginTop: 14, padding: 12, borderRadius: 8, background: '#FFFBEB', border: '1px solid #FDE68A', fontSize: 12, color: '#78350F' }}>
                  <strong>Contoh No WA tidak ketemu ({preview.summary.not_found} baris, tidak dibuat otomatis):</strong>
                  <div style={{ marginTop: 4 }}>
                    {preview.issues.not_found.slice(0, 5).map((r, i) => (
                      <div key={i}>{r.tab} #{r.no ?? '-'} · {r.nama} ({r.no_wa})</div>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  style={{ height: 40, padding: '0 16px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#0F172A', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  Kembali
                </button>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  style={{ height: 40, padding: '0 18px', border: 0, borderRadius: 8, background: '#4F46E5', color: '#FFFFFF', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  Lanjut ke langkah &amp; naskah
                </button>
              </div>
            </section>
          </>
        )}

        {step === 3 && parsed && preview && (
          <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: 20, display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div>
              <h2 style={{ margin: '0 0 4px', fontSize: 17 }}>Langkah &amp; naskah</h2>
              <p style={{ margin: 0, fontSize: 13, color: '#475569' }}>
                Placeholder <code>[nama]</code> dan <code>[nama CS]</code> diisi otomatis saat CS membuka detail customer.
              </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              {steps.map(st => (
                <div key={st.step_no} style={{ padding: 12, borderRadius: 8, border: '1px solid #E2E8F0', background: '#F8FAFC' }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>Langkah {st.step_no} · {st.label}</div>
                  <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>
                    {st.offset_days === 0 ? 'Hari pertama (H+0)' : `Jatuh tempo H+${st.offset_days} setelah langkah sebelumnya`}
                  </div>
                </div>
              ))}
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600, color: '#334155' }}>
              Deskripsi singkat program
              <input
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="Contoh: 100 First Buyer paling hangat per CS. Urutan #1 dikerjakan dulu."
                style={{ height: 38, padding: '0 10px', border: '1px solid #CBD5E1', borderRadius: 8, fontSize: 14, fontFamily: 'inherit' }}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600, color: '#334155' }}>
              Cara kerja / SOP (tampil di tombol &ldquo;Cara kerja &amp; naskah&rdquo; layar CS)
              <textarea
                rows={6}
                value={sop}
                onChange={e => setSop(e.target.value)}
                style={{ padding: 10, border: '1px solid #CBD5E1', borderRadius: 8, fontSize: 13, lineHeight: 1.5, fontFamily: 'inherit' }}
              />
            </label>

            <div>
              <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>Naskah terbaca ({groupedScripts.length} kode)</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {groupedScripts.map(sc => (
                  <div key={sc.code} style={{ padding: 12, borderRadius: 8, border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{sc.code} · <span style={{ color: '#475569', fontWeight: 500 }}>{sc.angle}</span></div>
                    <div style={{ fontSize: 12, color: '#334155' }}><strong>Pesan 1:</strong> {sc.p1}</div>
                    {sc.p2 && <div style={{ fontSize: 12, color: '#475569' }}><strong>Pesan 2 (H+3):</strong> {sc.p2}</div>}
                  </div>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => setStep(2)}
                style={{ height: 40, padding: '0 16px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#0F172A', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Kembali
              </button>
              <button
                type="button"
                onClick={() => setStep(4)}
                style={{ height: 40, padding: '0 18px', border: 0, borderRadius: 8, background: '#4F46E5', color: '#FFFFFF', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Lanjut ke status alur
              </button>
            </div>
          </section>
        )}

        {step === 4 && parsed && preview && (
          <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <h2 style={{ margin: '0 0 4px', fontSize: 17 }}>Status alur program</h2>
              <p style={{ margin: 0, fontSize: 13, color: '#475569' }}>
                Status terminal otomatis menutup jadwal Pesan 2. Status Dead / tidak cocok juga mencatat customer ke Dead Customer.
              </p>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {DEFAULT_PROGRAM_STATUSES.map(st => (
                <div key={st.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', borderRadius: 8, border: '1px solid #E2E8F0' }}>
                  <div>
                    <span style={{ fontWeight: 600 }}>{st.label}</span>
                    <span style={{ marginLeft: 8, fontSize: 12, color: '#64748B' }}>({st.key})</span>
                  </div>
                  <span style={{
                    padding: '3px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600,
                    background: st.is_terminal ? '#F1F5F9' : '#EEF2FF',
                    color: st.is_terminal ? '#475569' : '#4338CA',
                  }}>
                    {st.is_terminal ? 'Selesai (terminal)' : 'Aktif'}
                  </span>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => setStep(3)}
                style={{ height: 40, padding: '0 16px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#0F172A', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Kembali
              </button>
              <button
                type="button"
                onClick={() => setStep(5)}
                style={{ height: 40, padding: '0 18px', border: 0, borderRadius: 8, background: '#4F46E5', color: '#FFFFFF', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Lanjut ke cek &amp; buat
              </button>
            </div>
          </section>
        )}

        {step === 5 && parsed && preview && (
          <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <h2 style={{ margin: '0 0 4px', fontSize: 17 }}>Cek &amp; buat program</h2>
              <p style={{ margin: 0, fontSize: 13, color: '#475569' }}>
                Pastikan ringkasan di bawah sudah benar sebelum program dikirim ke antrian CS.
              </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, padding: 14, borderRadius: 10, background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
              <div><div style={{ fontSize: 12, color: '#64748B' }}>Nama program</div><div style={{ fontWeight: 700 }}>{programName}</div></div>
              <div><div style={{ fontSize: 12, color: '#64748B' }}>Brand</div><div style={{ fontWeight: 700 }}>{activeBrand.toUpperCase()}</div></div>
              <div><div style={{ fontSize: 12, color: '#64748B' }}>Deadline Pesan 1</div><div style={{ fontWeight: 700 }}>{deadline || 'Tidak ditentukan'}</div></div>
              <div><div style={{ fontSize: 12, color: '#64748B' }}>Customer masuk</div><div style={{ fontWeight: 700, color: '#047857' }}>{effectiveReadyCount}</div></div>
            </div>

            {unmappedTabs.length > 0 && (
              <div style={{ padding: 12, borderRadius: 8, background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', fontSize: 13 }}>
                Tab belum dipetakan ke akun CS: <strong>{unmappedTabs.map(t => t.tab_name).join(', ')}</strong>. Kembali ke langkah 2 untuk memilih akunnya.
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => setStep(4)}
                style={{ height: 40, padding: '0 16px', border: '1px solid #CBD5E1', borderRadius: 8, background: '#FFFFFF', color: '#0F172A', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Kembali
              </button>
              <button
                type="button"
                disabled={submitting || unmappedTabs.length > 0 || effectiveReadyCount === 0}
                onClick={handleCreate}
                style={{
                  height: 40, padding: '0 20px', border: 0, borderRadius: 8,
                  background: submitting || unmappedTabs.length > 0 ? '#94A3B8' : '#4F46E5',
                  color: '#FFFFFF', fontWeight: 600, fontSize: 14,
                  cursor: submitting || unmappedTabs.length > 0 ? 'not-allowed' : 'pointer', fontFamily: 'inherit',
                }}
              >
                {submitting ? 'Membuat program...' : 'Buat program sekarang'}
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
    </div>
  )
}
