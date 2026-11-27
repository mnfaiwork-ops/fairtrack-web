import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  AlertCircle, ArrowLeft, CheckCircle2, Hash, Info, Lock, Plus, RotateCcw, Send, Trash2, User, XCircle, Minus, Loader2,
} from 'lucide-react'
import type { Brand } from '../lib/brandStore'
import {
  emptyTemplateForm, slugifyTemplateName, extractVariables, nextVariableNumber, insertAt, substituteCsName, validateTemplateForm,
  computeCsTargets, selectableCs, parseDraft, isDraftEmpty, planBatch, runTemplateBatch, retryFailed, batchSummary, newBatchId,
  BODY_MAX, HEADER_TEXT_MAX, FOOTER_MAX, BUTTON_TEXT_MAX, BUTTONS_MAX, CS_NAME_TOKEN,
  type CsAccount, type StoredTemplate, type TemplateFormState, type TemplateButton, type ButtonType, type BatchItem, type HeaderType,
} from '../lib/kirimdevTemplateForm'
import { submitTemplate, storeSubmittedTemplate } from '../lib/kirimdevTemplateQueries'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle, textareaStyle, labelStyle, infoBoxStyle } from '../lib/styles'
import Select from './Select'
import PillToggle from './PillToggle'
import WhatsAppPreview from './WhatsAppPreview'
import CardTable from './mobile/CardTable'

export interface TemplatePrefill { form: TemplateFormState, note: string }

const BRAND_LABEL: Record<Brand, string> = { amura: 'Amura', reglow: 'Reglow' }
const draftKey = (brand: Brand) => `ft-kirimdev-template-draft-${brand}`

function readStorage(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}
function writeStorage(key: string, value: string | null) {
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value) } catch { /* storage unavailable: the form still works */ }
}

const small: CSSProperties = { ...ghostBtnStyle, height: 30, padding: '0 10px', fontSize: 12, gap: 5, borderRadius: 8 }
const field: CSSProperties = { ...inputStyle, height: 38, fontSize: 14 }
const helper: CSSProperties = { fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 6 }
const errorText: CSSProperties = { fontSize: 12, color: 'var(--color-stock-critical)', marginTop: 6 }
const mono = "'JetBrains Mono', monospace"

function Section({ n, title, sub, children, aside }: { n: number, title: string, sub?: string, children: ReactNode, aside?: ReactNode }) {
  return (
    <div style={{ ...cardStyle, padding: 18 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 16 }}>
        <span style={{ width: 22, height: 22, borderRadius: 999, background: 'var(--color-primary-subtle)', color: 'var(--color-text-primary)', fontSize: 12, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{n}</span>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>{title}</div>
          {sub && <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2 }}>{sub}</div>}
        </div>
        {aside}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>{children}</div>
    </div>
  )
}

function Counter({ n, max }: { n: number, max: number }) {
  return <span style={{ fontSize: 11, color: n > max ? 'var(--color-stock-critical)' : 'var(--color-text-secondary)', fontVariantNumeric: 'tabular-nums' }}>{n} / {max}</span>
}

const BUTTON_TYPES: { value: ButtonType, label: string }[] = [
  { value: 'QUICK_REPLY', label: 'Balas cepat' },
  { value: 'URL', label: 'Buka URL' },
  { value: 'PHONE_NUMBER', label: 'Telepon' },
]

export default function KirimdevTemplateForm({ brand, cs, templates, access, prefill, onSubmitted, onBack }: {
  brand: Brand
  cs: CsAccount[]
  templates: StoredTemplate[]
  access: { allowed: boolean, key: string | null, reason: string | null } | null
  prefill: TemplatePrefill | null
  onSubmitted: () => Promise<void> | void
  onBack: () => void
}) {
  const [form, setForm] = useState<TemplateFormState>(() => {
    const saved = parseDraft(readStorage(draftKey(brand)))
    if (prefill) {
      if (saved && !isDraftEmpty(saved)) writeStorage(`${draftKey(brand)}-prev`, JSON.stringify(saved))
      return prefill.form
    }
    return saved ?? emptyTemplateForm()
  })
  const [replacedDraft, setReplacedDraft] = useState(() => !!prefill && !!readStorage(`${draftKey(brand)}-prev`))
  const [previewCs, setPreviewCs] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [batch, setBatch] = useState<{ id: string, form: TemplateFormState, items: BatchItem[], running: boolean, current: number, total: number } | null>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => { writeStorage(draftKey(brand), JSON.stringify(form)) }, [form, brand])

  const slug = slugifyTemplateName(form.baseName)
  const targets = useMemo(() => computeCsTargets(cs, form.baseName, templates), [cs, form.baseName, templates])
  // A CS whose name became taken (typing the base name) drops out of the selection on its own.
  const selected = useMemo(() => selectableCs(form.selectedCs, targets), [form.selectedCs, targets])
  const effective = useMemo(() => ({ ...form, selectedCs: selected }), [form, selected])
  const issues = useMemo(() => validateTemplateForm(effective, cs), [effective, cs])
  const issueFor = (f: string) => issues.find(i => i.field === f)?.message
  const vars = extractVariables(form.body)
  const previewTarget = cs.find(c => c.phoneNumberId === previewCs) ?? cs.find(c => selected.includes(c.phoneNumberId)) ?? cs[0]
  const canSubmit = issues.length === 0 && !!access?.allowed

  const set = (patch: Partial<TemplateFormState>) => setForm(f => ({ ...f, ...patch }))

  function insertToken(token: string) {
    const el = bodyRef.current
    const start = el?.selectionStart ?? form.body.length
    const end = el?.selectionEnd ?? start
    const r = insertAt(form.body, token, start, end)
    set({ body: r.text })
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(r.cursor, r.cursor) })
  }

  function setButton(i: number, patch: Partial<TemplateButton>) {
    set({ buttons: form.buttons.map((b, j) => (j === i ? { ...b, ...patch } : b)) })
  }

  function toggleCs(id: string) {
    set({ selectedCs: selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id] })
  }

  function resetDraft() {
    setForm(emptyTemplateForm()); writeStorage(`${draftKey(brand)}-prev`, null); setReplacedDraft(false)
  }

  function restorePrevDraft() {
    const prev = parseDraft(readStorage(`${draftKey(brand)}-prev`))
    if (prev) setForm(prev)
    writeStorage(`${draftKey(brand)}-prev`, null); setReplacedDraft(false)
  }

  async function run(items: BatchItem[], id: string, snapshot: TemplateFormState, retry: boolean) {
    const key = access?.key
    if (!key) return
    setBatch({ id, form: snapshot, items, running: true, current: 0, total: items.filter(i => (retry ? i.state === 'failed' : i.state === 'queued')).length })
    const opts = {
      batchId: id,
      submit: (item: BatchItem, idem: string) => submitTemplate(key, snapshot, item, idem),
      onSubmitted: async (item: BatchItem) => { await storeSubmittedTemplate(brand, snapshot, item); await onSubmitted() },
      onUpdate: (rows: BatchItem[], current: number, total: number) => setBatch(b => (b ? { ...b, items: rows, current, total } : b)),
    }
    const out = retry ? await retryFailed(items, opts) : await runTemplateBatch(items, opts)
    setBatch(b => (b ? { ...b, items: out, running: false } : b))
    if (batchSummary(out).failed === 0) writeStorage(draftKey(brand), null)
  }

  function startSubmit() {
    setConfirming(false)
    const snapshot = { ...effective }
    run(planBatch(targets, selected), newBatchId(), snapshot, false)
  }

  if (batch) {
    return <BatchResult batch={batch} brand={brand} onRetry={() => run(batch.items, batch.id, batch.form, true)} onBack={onBack} />
  }

  const headerOptions: { value: HeaderType, label: string }[] = [
    { value: 'none', label: 'Tidak ada' }, { value: 'text', label: 'Teks' }, { value: 'image', label: 'Gambar (URL HTTPS)' },
  ]

  return (
    <div className="focus-scope" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <button onClick={onBack} style={{ ...ghostBtnStyle, height: 38 }}><ArrowLeft size={14} aria-hidden /> Daftar Template</button>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)' }}>Template baru</div>
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Tulis sekali, ajukan ke satu atau beberapa CS {BRAND_LABEL[brand]}. Draft tersimpan otomatis.</div>
        </div>
        <button onClick={resetDraft} style={{ ...ghostBtnStyle, height: 38 }}><RotateCcw size={14} aria-hidden /> Reset draft</button>
      </div>

      {prefill && (
        <div style={infoBoxStyle}>
          <Info size={14} color="var(--color-info)" style={{ flexShrink: 0, marginTop: 2 }} aria-hidden />
          <span style={{ fontSize: 12, color: 'var(--color-text-primary)', flex: 1 }}>
            {prefill.note}
            {replacedDraft && <> Draft yang sedang ditulis disimpan dulu. <button onClick={restorePrevDraft} style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', color: 'var(--color-text-primary)', fontWeight: 700, textDecoration: 'underline', fontFamily: 'inherit', fontSize: 12 }}>Kembalikan draft itu</button></>}
          </span>
        </div>
      )}

      <div className="tpl-form-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
          <Section n={1} title="Isi Pesan" sub="Body wajib. Header, footer, dan tombol opsional.">
            <div>
              <label htmlFor="tpl-base" style={labelStyle}>Nama dasar template</label>
              <input id="tpl-base" value={form.baseName} onChange={e => set({ baseName: e.target.value })} placeholder="Contoh: Lost Megasale Serum Nov" style={field} />
              <div style={{ ...helper, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                Nama di Kirimdev:
                <code style={{ fontFamily: mono, fontSize: 12, color: 'var(--color-text-primary)', background: 'var(--color-surface-alt)', padding: '1px 6px', borderRadius: 5 }}>
                  {slug ? `<cs>_${slug}` : '—'}
                </code>
              </div>
              {issueFor('baseName') && form.baseName && <div style={errorText}>{issueFor('baseName')}</div>}
            </div>

            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
              <div>
                <span style={labelStyle}>Kategori</span>
                <PillToggle value={form.category} onChange={v => set({ category: v })} height={34}
                  options={[{ value: 'MARKETING', label: 'MARKETING' }, { value: 'UTILITY', label: 'UTILITY' }]} />
              </div>
              <div>
                <span style={labelStyle}>Bahasa</span>
                <span title="Selalu dikirim dengan language: id" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 34, padding: '0 12px', borderRadius: 9, border: '1px solid var(--color-border)', background: 'var(--color-surface-alt)', fontSize: 12, color: 'var(--color-text-primary)' }}>
                  <Lock size={12} color="var(--color-text-secondary)" aria-hidden />
                  <span style={{ fontFamily: mono, fontWeight: 500 }}>id</span> — Bahasa Indonesia
                </span>
              </div>
            </div>

            <div>
              <span style={labelStyle}>Header</span>
              <PillToggle value={form.headerType} onChange={v => set({ headerType: v })} height={34} options={headerOptions} />
              {form.headerType === 'text' && (
                <div style={{ marginTop: 10 }}>
                  <input value={form.headerText} onChange={e => set({ headerText: e.target.value })} placeholder="Judul singkat, contoh: Promo Akhir Bulan" aria-label="Teks header" style={field} />
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span style={issueFor('headerText') ? errorText : helper}>{issueFor('headerText') ?? `Boleh pakai ${CS_NAME_TOKEN}.`}</span>
                    <span style={{ marginTop: 6 }}><Counter n={form.headerText.trim().length} max={HEADER_TEXT_MAX} /></span>
                  </div>
                </div>
              )}
              {form.headerType === 'image' && (
                <div style={{ marginTop: 10 }}>
                  <input value={form.headerUrl} onChange={e => set({ headerUrl: e.target.value })} placeholder="https://…/banner.jpg" aria-label="URL gambar header" style={{ ...field, fontFamily: mono, fontSize: 13 }} />
                  <div style={form.headerUrl && issueFor('headerUrl') ? errorText : helper}>
                    {form.headerUrl && issueFor('headerUrl') ? issueFor('headerUrl') : 'Link gambar JPG/PNG yang bisa dibuka publik, diawali https://. Dipakai Meta sebagai contoh saat review.'}
                  </div>
                </div>
              )}
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                <label htmlFor="tpl-body" style={{ ...labelStyle, marginBottom: 0 }}>Body</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" onClick={() => insertToken(`{{${nextVariableNumber(form.body)}}}`)} style={small} title="Sisipkan variabel berikutnya di posisi kursor">
                    <Hash size={12} aria-hidden /> Variabel <span style={{ fontFamily: mono }}>{`{{${nextVariableNumber(form.body)}}}`}</span>
                  </button>
                  <button type="button" onClick={() => insertToken(CS_NAME_TOKEN)} style={small} title="Diganti nama tiap CS sebelum diajukan">
                    <User size={12} aria-hidden /> Nama CS <span style={{ fontFamily: mono }}>{CS_NAME_TOKEN}</span>
                  </button>
                </div>
              </div>
              <textarea id="tpl-body" ref={bodyRef} value={form.body} onChange={e => set({ body: e.target.value })} rows={8}
                placeholder={'Halo Kak {{1}}, ini {nama_cs} dari Amura 👋\n\nAda promo spesial buat Kakak minggu ini…'}
                style={{ ...textareaStyle, minHeight: 170, lineHeight: 1.5 }} />
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span style={helper}>{`${CS_NAME_TOKEN} diganti nama CS masing-masing. Format WhatsApp: *tebal*, _miring_.`}</span>
                <span style={{ marginTop: 6 }}><Counter n={form.body.length} max={BODY_MAX} /></span>
              </div>
              {form.body.trim() && issues.filter(i => i.field === 'body').map(i => <div key={i.message} style={errorText}>{i.message}</div>)}
            </div>

            {vars.length > 0 && (
              <div style={{ padding: 14, borderRadius: 12, background: 'var(--color-surface-alt)' }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>Contoh isi variabel</div>
                <div style={{ fontSize: 12, color: 'var(--color-text-primary)', margin: '2px 0 10px' }}>Wajib untuk review Meta. Tidak dikirim ke customer.</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10 }}>
                  {vars.map(v => (
                    <label key={v} style={{ display: 'block' }}>
                      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-primary)' }}>Contoh <span style={{ fontFamily: mono }}>{`{{${v}}}`}</span></span>
                      <input value={form.examples[String(v)] ?? ''} onChange={e => set({ examples: { ...form.examples, [String(v)]: e.target.value } })}
                        placeholder={v === 1 ? 'Bunda Rina' : 'isi contoh'} style={{ ...field, marginTop: 6, borderColor: (form.examples[String(v)] ?? '').trim() ? 'var(--color-border)' : 'var(--color-border-strong)' }} />
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label htmlFor="tpl-footer" style={labelStyle}>Footer <span style={{ fontWeight: 400, color: 'var(--color-text-secondary)' }}>(opsional)</span></label>
              <input id="tpl-footer" value={form.footer} onChange={e => set({ footer: e.target.value })} placeholder="Contoh: Balas STOP untuk berhenti" style={field} />
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span style={issueFor('footer') ? errorText : helper}>{issueFor('footer') ?? 'Teks kecil abu-abu di bawah pesan.'}</span>
                <span style={{ marginTop: 6 }}><Counter n={form.footer.trim().length} max={FOOTER_MAX} /></span>
              </div>
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <span style={{ ...labelStyle, marginBottom: 0 }}>Tombol interaktif <span style={{ fontWeight: 400, color: 'var(--color-text-secondary)' }}>(opsional, maks {BUTTONS_MAX})</span></span>
                <button type="button" disabled={form.buttons.length >= BUTTONS_MAX} onClick={() => set({ buttons: [...form.buttons, { type: 'QUICK_REPLY', text: '', url: '', phone: '' }] })}
                  style={{ ...small, opacity: form.buttons.length >= BUTTONS_MAX ? 0.5 : 1, cursor: form.buttons.length >= BUTTONS_MAX ? 'not-allowed' : 'pointer' }}>
                  <Plus size={12} aria-hidden /> Tambah tombol
                </button>
              </div>
              {form.buttons.length === 0 && <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Belum ada tombol.</div>}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {form.buttons.map((b, i) => (
                  <div key={i}>
                    <div className="tpl-button-row">
                      <Select value={b.type} onChange={v => setButton(i, { type: v as ButtonType })} style={{ height: 38 }} ariaLabel={`Jenis tombol ${i + 1}`}>
                        {BUTTON_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                      </Select>
                      <div style={{ position: 'relative' }}>
                        <input value={b.text} onChange={e => setButton(i, { text: e.target.value })} placeholder="Label tombol" aria-label={`Label tombol ${i + 1}`} style={{ ...field, paddingRight: 54 }} />
                        <span style={{ position: 'absolute', right: 10, top: 11 }}><Counter n={b.text.trim().length} max={BUTTON_TEXT_MAX} /></span>
                      </div>
                      {b.type === 'URL' ? (
                        <input value={b.url} onChange={e => setButton(i, { url: e.target.value })} placeholder="https://amura.id/promo" aria-label={`URL tombol ${i + 1}`} style={{ ...field, fontFamily: mono, fontSize: 13 }} />
                      ) : b.type === 'PHONE_NUMBER' ? (
                        <input value={b.phone} onChange={e => setButton(i, { phone: e.target.value })} placeholder="+6281234567890" aria-label={`Nomor telepon tombol ${i + 1}`} style={{ ...field, fontFamily: mono, fontSize: 13 }} />
                      ) : <span />}
                      <button type="button" onClick={() => set({ buttons: form.buttons.filter((_, j) => j !== i) })} aria-label={`Hapus tombol ${i + 1}`}
                        style={{ ...ghostBtnStyle, height: 38, width: 38, padding: 0, justifyContent: 'center' }}><Trash2 size={14} aria-hidden /></button>
                    </div>
                    {issueFor(`button-${i}`) && (b.text || b.url || b.phone) && <div style={errorText}>{issueFor(`button-${i}`)}</div>}
                  </div>
                ))}
              </div>
              {issueFor('buttons') && <div style={errorText}>{issueFor('buttons')}</div>}
            </div>
          </Section>

          <Section n={2} title="Pilih CS Tujuan" sub="Satu template terpisah dibuat untuk tiap CS yang dicentang."
            aside={
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" onClick={() => set({ selectedCs: targets.filter(t => !t.existing).map(t => t.phoneNumberId) })} style={small}>Pilih semua CS {BRAND_LABEL[brand]}</button>
                <button type="button" onClick={() => set({ selectedCs: [] })} style={small}>Kosongkan</button>
              </div>
            }>
            <div style={{ display: 'flex', flexDirection: 'column', border: '1px solid var(--color-border)', borderRadius: 12, overflow: 'hidden' }}>
              {targets.map((t, i) => {
                const disabled = !!t.existing
                const checked = selected.includes(t.phoneNumberId)
                return (
                  <label key={t.phoneNumberId} style={{
                    display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', cursor: disabled ? 'not-allowed' : 'pointer',
                    borderTop: i ? '1px solid var(--color-border)' : 'none', background: checked ? 'var(--color-primary-subtle)' : 'transparent',
                  }}>
                    <input type="checkbox" checked={checked} disabled={disabled} onChange={() => toggleCs(t.phoneNumberId)} style={{ width: 16, height: 16, accentColor: 'var(--color-primary)' }} />
                    <span style={{ width: 110, fontSize: 13, fontWeight: 600, color: disabled ? 'var(--color-text-secondary)' : 'var(--color-text-primary)', flexShrink: 0 }}>{t.csName}</span>
                    <span style={{ flex: 1, minWidth: 0, fontFamily: mono, fontSize: 12, color: 'var(--color-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={t.finalName}>
                      {t.finalName || '—'}
                    </span>
                    {disabled && (
                      <span title={`Template ${t.finalName} sudah ada di ${t.csName} (${t.existing})`} style={{ padding: '2px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: 'var(--color-stock-none-subtle)', color: 'var(--color-stock-none)', whiteSpace: 'nowrap' }}>
                        Sudah ada{t.existing === 'rejected' ? ' · ditolak' : t.existing === 'pending' ? ' · pending' : ''}
                      </span>
                    )}
                  </label>
                )
              })}
              {targets.length === 0 && <div style={{ padding: 14, fontSize: 13, color: 'var(--color-text-secondary)' }}>Belum ada nomor CS untuk brand ini.</div>}
            </div>
          </Section>
        </div>

        <div className="tpl-form-aside">
          <div style={{ ...cardStyle, padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ width: 22, height: 22, borderRadius: 999, background: 'var(--color-primary-subtle)', color: 'var(--color-text-primary)', fontSize: 12, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>3</span>
              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', flex: 1 }}>Preview & Ajukan</div>
            </div>
            <div>
              <span style={{ ...labelStyle, fontSize: 12 }}>Preview sebagai CS</span>
              <Select value={previewTarget?.phoneNumberId ?? ''} onChange={setPreviewCs} style={{ height: 38 }} ariaLabel="Preview sebagai CS">
                {cs.map(c => <option key={c.phoneNumberId} value={c.phoneNumberId}>{c.csName}</option>)}
              </Select>
            </div>
            <WhatsAppPreview data={{
              headerType: form.headerType, headerUrl: form.headerUrl, examples: form.examples, buttons: form.buttons,
              headerText: substituteCsName(form.headerText, previewTarget?.csName ?? ''),
              body: substituteCsName(form.body, previewTarget?.csName ?? ''),
              footer: substituteCsName(form.footer, previewTarget?.csName ?? ''),
            }} />

            {issues.length > 0 ? (
              <div style={{ padding: '11px 13px', borderRadius: 10, background: 'var(--color-stock-critical-subtle)' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-stock-critical)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <AlertCircle size={13} aria-hidden /> Belum bisa diajukan ({issues.length})
                </div>
                <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 3 }}>
                  {issues.map(i => <li key={`${i.field}-${i.message}`} style={{ fontSize: 12, color: 'var(--color-text-primary)' }}>{i.message}</li>)}
                </ul>
              </div>
            ) : (
              <div style={{ ...infoBoxStyle, background: 'var(--color-stock-ok-subtle)' }}>
                <CheckCircle2 size={14} color="var(--color-stock-ok)" style={{ flexShrink: 0, marginTop: 2 }} aria-hidden />
                <span style={{ fontSize: 12, color: 'var(--color-text-primary)' }}>Format lolos cek. Siap diajukan.</span>
              </div>
            )}

            <div style={infoBoxStyle}>
              <Info size={14} color="var(--color-info)" style={{ flexShrink: 0, marginTop: 2 }} aria-hidden />
              <span style={{ fontSize: 12, color: 'var(--color-text-primary)', lineHeight: 1.5 }}>
                Akan diajukan <strong>{selected.length} template</strong> ke Meta untuk review. <strong>Tidak ada pesan</strong> yang terkirim ke customer.
              </span>
            </div>

            {access && !access.allowed && (
              <div style={{ ...infoBoxStyle, background: 'var(--color-stock-low-subtle)' }}>
                <Lock size={14} color="var(--color-stock-low)" style={{ flexShrink: 0, marginTop: 2 }} aria-hidden />
                <span style={{ fontSize: 12, color: 'var(--color-text-primary)' }}>{access.reason}</span>
              </div>
            )}

            <button onClick={() => setConfirming(true)} disabled={!canSubmit}
              style={{ ...primaryBtnStyle, width: '100%', opacity: canSubmit ? 1 : 0.55, cursor: canSubmit ? 'pointer' : 'not-allowed' }}>
              <Send size={15} aria-hidden /> Ajukan ke {selected.length} CS
            </button>
          </div>
        </div>
      </div>

      {confirming && (
        <ConfirmDialog
          items={targets.filter(t => selected.includes(t.phoneNumberId)).map(t => ({ csName: t.csName, name: t.finalName }))}
          category={form.category} onCancel={() => setConfirming(false)} onConfirm={startSubmit}
        />
      )}
    </div>
  )
}

function ConfirmDialog({ items, category, onCancel, onConfirm }: { items: { csName: string, name: string }[], category: string, onCancel: () => void, onConfirm: () => void }) {
  const confirmRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    confirmRef.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} role="dialog" aria-modal="true" aria-labelledby="tpl-confirm-title">
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(15,23,42,0.45)' }} onClick={onCancel} />
      <div className="focus-scope" style={{ ...cardStyle, position: 'relative', width: 460, maxWidth: '100%', padding: 22 }}>
        <div id="tpl-confirm-title" style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)' }}>Ajukan {items.length} template ke Meta?</div>
        <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '6px 0 14px' }}>
          Kategori <strong style={{ color: 'var(--color-text-primary)' }}>{category}</strong>, bahasa <span style={{ fontFamily: mono }}>id</span>. Diajukan satu per satu. Tidak ada pesan ke customer.
        </div>
        <div style={{ border: '1px solid var(--color-border)', borderRadius: 10, maxHeight: 260, overflowY: 'auto' }}>
          {items.map((it, i) => (
            <div key={it.name} style={{ display: 'flex', gap: 12, padding: '9px 12px', borderTop: i ? '1px solid var(--color-border)' : 'none', fontSize: 13 }}>
              <span style={{ width: 96, fontWeight: 600, color: 'var(--color-text-primary)', flexShrink: 0 }}>{it.csName}</span>
              <span style={{ fontFamily: mono, fontSize: 12, color: 'var(--color-text-secondary)', overflowWrap: 'anywhere' }}>{it.name}</span>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
          <button onClick={onCancel} style={{ ...ghostBtnStyle, height: 40 }}>Batal</button>
          <button ref={confirmRef} onClick={onConfirm} style={{ ...primaryBtnStyle, height: 40, fontSize: 14 }}><Send size={14} aria-hidden /> Ya, ajukan</button>
        </div>
      </div>
    </div>
  )
}

const RESULT_META = {
  queued: { label: 'Antre', fg: 'var(--color-stock-none)', bg: 'var(--color-stock-none-subtle)', Icon: Minus },
  running: { label: 'Mengajukan…', fg: 'var(--color-text-primary)', bg: 'var(--color-info-subtle)', Icon: Loader2 },
  submitted: { label: 'Diajukan (Menunggu review Meta)', fg: 'var(--color-stock-ok)', bg: 'var(--color-stock-ok-subtle)', Icon: CheckCircle2 },
  failed: { label: 'Gagal', fg: 'var(--color-stock-critical)', bg: 'var(--color-stock-critical-subtle)', Icon: XCircle },
  skipped: { label: 'Dilewati', fg: 'var(--color-stock-none)', bg: 'var(--color-stock-none-subtle)', Icon: Minus },
} as const

function BatchResult({ batch, brand, onRetry, onBack }: {
  batch: { items: BatchItem[], running: boolean, current: number, total: number }, brand: Brand, onRetry: () => void, onBack: () => void
}) {
  const s = batchSummary(batch.items)
  const pct = batch.total ? Math.round(((batch.running ? batch.current - 1 : batch.current) / batch.total) * 100) : 100
  return (
    <div className="focus-scope" style={{ ...cardStyle, padding: 0 }}>
      <div style={{ padding: 18, borderBottom: '1px solid var(--color-border)' }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>
          {batch.running ? `Mengajukan ${batch.current} dari ${batch.total} CS…` : `Selesai: ${s.submitted} diajukan, ${s.failed} gagal, ${s.skipped} dilewati`}
        </div>
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 4 }}>
          {batch.running ? 'Satu CS per permintaan supaya tidak kena batas Kirimdev. Jangan tutup aplikasi.' : `Status review muncul di tab Template setelah sinkron berikutnya (${BRAND_LABEL[brand]}).`}
        </div>
        <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} style={{ height: 6, borderRadius: 999, background: 'var(--color-surface-alt)', marginTop: 12, overflow: 'hidden' }}>
          <div style={{ width: `${Math.max(0, pct)}%`, height: '100%', background: s.failed && !batch.running ? 'var(--color-stock-low)' : 'var(--color-primary)', transition: 'width 0.3s' }} />
        </div>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
              {['CS', 'Nama template', 'Status', 'Keterangan'].map(h => <th key={h} style={{ padding: '10px 18px', fontWeight: 600 }}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {batch.items.map(it => {
              const m = RESULT_META[it.state]
              return (
                <tr key={it.phoneNumberId} style={{ borderTop: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '10px 18px', fontWeight: 600, color: 'var(--color-text-primary)' }}>{it.csName}</td>
                  <td style={{ padding: '10px 18px', fontFamily: mono, fontSize: 12, color: 'var(--color-text-secondary)' }}>{it.templateName}</td>
                  <td style={{ padding: '10px 18px' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: m.bg, color: m.fg, whiteSpace: 'nowrap' }}>
                      <m.Icon size={12} strokeWidth={2.5} className={it.state === 'running' ? 'spin' : undefined} aria-hidden />{m.label}
                    </span>
                  </td>
                  <td style={{ padding: '10px 18px', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                    {it.message ?? (it.state === 'submitted' && it.attempts > 1 ? `Berhasil di percobaan ke-${it.attempts}` : '')}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table></CardTable>
      </div>
      <div style={{ padding: 16, borderTop: '1px solid var(--color-border)', display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
        {s.failed > 0 && (
          <button onClick={onRetry} disabled={batch.running} style={{ ...ghostBtnStyle, height: 40, opacity: batch.running ? 0.55 : 1 }}>
            <RotateCcw size={14} aria-hidden /> Ulangi yang gagal ({s.failed})
          </button>
        )}
        <button onClick={onBack} disabled={batch.running} style={{ ...primaryBtnStyle, height: 40, fontSize: 14, opacity: batch.running ? 0.55 : 1, cursor: batch.running ? 'wait' : 'pointer' }}>
          <ArrowLeft size={14} aria-hidden /> Kembali ke Daftar Template
        </button>
      </div>
    </div>
  )
}
