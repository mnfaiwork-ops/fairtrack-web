import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  Plus, Trash2, Copy, Check, Bold, Italic, Strikethrough, Code, Smile,
  Save, Bookmark, X, Search, Pencil, FolderOpen,
} from 'lucide-react'
import { getActiveBrand, subscribeActiveBrand } from '../../lib/brandStore'
import {
  MAX_BOXES, MIN_BOXES, SEPARATOR_PRESETS, joinMessages, wrapSelection, insertAtCaret,
  resolveSeparator, serializeBoxSet, parseBoxSet,
  type WaFormat, type SeparatorPresetId, type MessageBox,
} from '../lib/pesanGabungPure'
import {
  getTemplates, saveTemplate, deleteTemplate, renameTemplate,
  type MessageTemplate,
} from '../lib/pesanGabungQueries'
import { EMOJI_GROUPS, searchEmojis } from '../lib/emojiData'
import { pesanGabungDraftStore, newBox } from '../lib/pesanGabungDraftStore'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, textareaStyle, inputStyle, labelStyle, infoBoxStyle } from '../../lib/styles'

export default function PesanGabung() {
  const draft = useSyncExternalStore(pesanGabungDraftStore.subscribe, pesanGabungDraftStore.get)
  const boxes = draft.boxes
  const separatorId = draft.separatorId
  const customSeparator = draft.customSeparator
  const setBoxes = (updater: (prev: MessageBox[]) => MessageBox[]) =>
    pesanGabungDraftStore.update(prev => ({ ...prev, boxes: updater(prev.boxes) }))
  const setSeparatorId = (next: SeparatorPresetId) =>
    pesanGabungDraftStore.update(prev => ({ ...prev, separatorId: next }))
  const setCustomSeparator = (next: string) =>
    pesanGabungDraftStore.update(prev => ({ ...prev, customSeparator: next }))
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand) ?? ''
  const [copied, setCopied] = useState(false)
  const [templates, setTemplates] = useState<MessageTemplate[]>([])
  const [saveOpen, setSaveOpen] = useState(false)
  const [manageOpen, setManageOpen] = useState(false)

  const textareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({})
  const [focusedBoxId, setFocusedBoxId] = useState<string | null>(null)

  const separator = resolveSeparator(separatorId, customSeparator)
  const result = useMemo(() => joinMessages(boxes.map(b => b.text), separator), [boxes, separator])

  const [error, setError] = useState('')

  async function reloadTemplates() {
    setTemplates(await getTemplates())
  }

  /** Pesan gagal ditampilkan di halaman; draft yang sedang ditulis tetap utuh. */
  async function guarded(action: () => Promise<void>) {
    setError('')
    try {
      await action()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  useEffect(() => { guarded(reloadTemplates) }, [])

  function updateBox(id: string, text: string) {
    setBoxes(prev => prev.map(b => (b.id === id ? { ...b, text } : b)))
  }

  function addBox() {
    if (boxes.length >= MAX_BOXES) return
    setBoxes(prev => [...prev, newBox()])
  }

  function removeBox(id: string) {
    if (boxes.length <= MIN_BOXES) return
    setBoxes(prev => prev.filter(b => b.id !== id))
  }

  /**
   * Apply a formatting marker (or emoji) at the current selection of a box.
   * React controls the textarea value, so after we setState we must restore the caret ourselves —
   * otherwise the cursor jumps to the end on every keystroke of formatting.
   */
  function applyToBox(boxId: string, transform: (text: string, selStart: number, selEnd: number) => { text: string, selStart: number, selEnd: number }) {
    const el = textareaRefs.current[boxId]
    const box = boxes.find(b => b.id === boxId)
    if (!box) return
    const selStart = el ? el.selectionStart : box.text.length
    const selEnd = el ? el.selectionEnd : box.text.length
    const next = transform(box.text, selStart, selEnd)
    updateBox(boxId, next.text)
    // Restore selection after React commits the new value.
    requestAnimationFrame(() => {
      const node = textareaRefs.current[boxId]
      if (node) {
        node.focus()
        node.setSelectionRange(next.selStart, next.selEnd)
      }
    })
  }

  function applyFormat(boxId: string, format: WaFormat) {
    applyToBox(boxId, (text, s, e) => wrapSelection(text, s, e, format))
  }

  function applyEmoji(boxId: string, char: string) {
    applyToBox(boxId, (text, s, e) => insertAtCaret(text, s, e, char))
  }

  async function handleCopy() {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard ditolak browser: teks tetap bisa diseleksi manual */
    }
  }

  /** Load a saved template back into the editor or into the result box. */
  function applyTemplate(t: MessageTemplate) {
    if (t.kind === 'set') {
      const parsed = parseBoxSet(t.content)
      if (parsed) {
        const isPreset = SEPARATOR_PRESETS.some(p => p.id === parsed.separatorId)
        pesanGabungDraftStore.update(prev => ({
          ...prev,
          boxes: parsed.messages.slice(0, MAX_BOXES).map(m => newBox(m)),
          separatorId: parsed.separatorId as SeparatorPresetId,
          customSeparator: isPreset ? '' : parsed.separator,
        }))
      }
    } else {
      // A folded bubble template becomes a single filled box, which is the editable form of it.
      pesanGabungDraftStore.update(prev => ({
        ...prev,
        boxes: [newBox(t.content), newBox()],
        separatorId: 'dash',
        customSeparator: '',
      }))
    }
    setManageOpen(false)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...infoBoxStyle }}>
        <span style={{ fontSize: 12.5, color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
          Gabungkan beberapa pesan jadi <strong>satu bubble</strong> supaya hemat biaya service per-bubble
          WhatsApp API. Pesan tetap bisa dipisah pakai separator di bawah.
        </span>
      </div>

      {error && <div role="alert" style={{ fontSize: 13, color: 'var(--color-danger)' }}>Gagal menyimpan atau memuat template: {error}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16, alignItems: 'start' }}>
        {/* ---------------- LEFT: input boxes ---------------- */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>
              Pesan ({boxes.length}/{MAX_BOXES})
            </h2>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => setManageOpen(true)} style={{ ...ghostBtnStyle, height: 34, padding: '0 12px', fontSize: 12.5 }}>
                <FolderOpen size={14} /> Template
              </button>
              <button
                onClick={addBox}
                disabled={boxes.length >= MAX_BOXES}
                style={{
                  ...ghostBtnStyle, height: 34, padding: '0 12px', fontSize: 12.5,
                  opacity: boxes.length >= MAX_BOXES ? 0.5 : 1,
                  cursor: boxes.length >= MAX_BOXES ? 'not-allowed' : 'pointer',
                }}
              >
                <Plus size={14} /> Tambah
              </button>
            </div>
          </div>

          {boxes.map((box, i) => (
            <div key={box.id} style={{ ...cardStyle, padding: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-muted)' }}>Pesan {i + 1}</span>
                <button
                  onClick={() => removeBox(box.id)}
                  disabled={boxes.length <= MIN_BOXES}
                  title={boxes.length <= MIN_BOXES ? 'Minimal 2 pesan' : 'Hapus pesan'}
                  style={{
                    border: 'none', background: 'transparent', cursor: boxes.length <= MIN_BOXES ? 'not-allowed' : 'pointer',
                    color: 'var(--color-text-muted)', display: 'flex', opacity: boxes.length <= MIN_BOXES ? 0.4 : 1,
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>

              {/* toolbar */}
              <div style={{ display: 'flex', gap: 4, marginBottom: 6, flexWrap: 'wrap' }}>
                <ToolbarBtn label="Bold (*teks*)" onClick={() => applyFormat(box.id, 'bold')}><Bold size={14} /></ToolbarBtn>
                <ToolbarBtn label="Italic (_teks_)" onClick={() => applyFormat(box.id, 'italic')}><Italic size={14} /></ToolbarBtn>
                <ToolbarBtn label="Coret (~teks~)" onClick={() => applyFormat(box.id, 'strike')}><Strikethrough size={14} /></ToolbarBtn>
                <ToolbarBtn label="Kode (`teks`)" onClick={() => applyFormat(box.id, 'code')}><Code size={14} /></ToolbarBtn>
                <ToolbarBtn label="Emoji" onClick={() => setFocusedBoxId(focusedBoxId === box.id ? null : box.id)}><Smile size={14} /></ToolbarBtn>
              </div>

              {focusedBoxId === box.id && (
                <EmojiPicker onPick={char => { applyEmoji(box.id, char); }} onClose={() => setFocusedBoxId(null)} />
              )}

              <textarea
                ref={el => { textareaRefs.current[box.id] = el }}
                value={box.text}
                onChange={e => updateBox(box.id, e.target.value)}
                onFocus={() => setFocusedBoxId(prev => (prev === box.id ? prev : null))}
                placeholder="Tulis pesan di sini..."
                style={{ ...textareaStyle, minHeight: 72 }}
              />
            </div>
          ))}

          {/* separator control */}
          <div style={{ ...cardStyle, padding: 12 }}>
            <label style={{ ...labelStyle, marginBottom: 8 }}>Pemisah antar pesan</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {SEPARATOR_PRESETS.map(p => (
                <button
                  key={p.id}
                  onClick={() => setSeparatorId(p.id)}
                  style={chipStyle(separatorId === p.id)}
                >{p.label}</button>
              ))}
              <button onClick={() => setSeparatorId('custom')} style={chipStyle(separatorId === 'custom')}>Custom</button>
            </div>
            {separatorId === 'custom' && (
              <input
                value={customSeparator}
                onChange={e => setCustomSeparator(e.target.value)}
                placeholder="mis. === atau ( kosong = baris baru )"
                style={{ ...inputStyle, height: 38, fontSize: 14, marginTop: 10 }}
              />
            )}
            <p style={{ fontSize: 11.5, color: 'var(--color-text-muted)', margin: '8px 0 0', lineHeight: 1.5 }}>
              Pemisah ditaruh di barisnya sendiri di antara pesan. Enter memisah pakai satu baris kosong. Kosongkan custom untuk menyambung pakai baris baru saja.
            </p>
          </div>
        </div>

        {/* ---------------- RIGHT: result ---------------- */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, position: 'sticky', top: 0 }}>
          <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>Hasil (1 bubble)</h2>

          <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
            {/* WhatsApp-ish bubble preview */}
            <div style={{ background: 'var(--color-surface-alt)', padding: 16, minHeight: 180 }}>
              {result ? (
                <div style={{
                  background: '#d9fdd3', color: '#111b21', borderRadius: 12, borderTopLeftRadius: 4,
                  padding: '10px 12px', fontSize: 14, lineHeight: 1.5, whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word', maxWidth: '100%', boxShadow: '0 1px 1px rgba(0,0,0,0.1)',
                }}>
                  {result}
                </div>
              ) : (
                <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Isi pesan di kiri untuk melihat hasilnya.</div>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', borderTop: '1px solid var(--color-border)' }}>
              <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                {result.length} karakter · {result.split('\n').length} baris
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => setSaveOpen(true)} disabled={!result} style={{ ...ghostBtnStyle, height: 34, padding: '0 12px', fontSize: 12.5, opacity: result ? 1 : 0.5 }}>
                  <Save size={14} /> Simpan template
                </button>
                <button onClick={handleCopy} disabled={!result} style={{ ...primaryBtnStyle, height: 34, padding: '0 14px', fontSize: 12.5, opacity: result ? 1 : 0.5 }}>
                  {copied ? <><Check size={14} /> Tersalin</> : <><Copy size={14} /> Copy</>}
                </button>
              </div>
            </div>
          </div>

          {templates.length > 0 && (
            <div style={{ ...cardStyle, padding: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 8 }}>
                <Bookmark size={14} color="var(--color-text-muted)" />
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-muted)' }}>Template tersimpan</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {templates.slice(0, 6).map(t => (
                  <button
                    key={t.id}
                    onClick={() => applyTemplate(t)}
                    title={t.kind === 'set' ? 'Muat set pesan' : 'Muat sebagai satu pesan'}
                    style={{
                      textAlign: 'left', border: '1px solid var(--color-border)', background: 'var(--color-surface)',
                      borderRadius: 9, padding: '8px 10px', cursor: 'pointer', fontFamily: 'inherit', display: 'flex',
                      alignItems: 'center', justifyContent: 'space-between', gap: 8,
                    }}
                  >
                    <span style={{ fontSize: 12.5, color: 'var(--color-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {t.name}
                    </span>
                    <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 6, background: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)', flexShrink: 0 }}>
                      {t.kind === 'set' ? 'Set' : 'Bubble'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {saveOpen && (
        <SaveTemplateDialog
          defaultName=""
          onCancel={() => setSaveOpen(false)}
          onSave={async (name, kind) => {
            const content = kind === 'set'
              ? serializeBoxSet(boxes.map(b => b.text), separator, separatorId)
              : result
            await guarded(async () => {
              await saveTemplate(name, kind, content, brand || null)
              await reloadTemplates()
            })
            setSaveOpen(false)
          }}
        />
      )}

      {manageOpen && (
        <ManageTemplatesDialog
          templates={templates}
          onClose={() => setManageOpen(false)}
          onApply={applyTemplate}
          onDelete={id => guarded(async () => { await deleteTemplate(id); await reloadTemplates() })}
          onRename={(id, name) => guarded(async () => { await renameTemplate(id, name); await reloadTemplates() })}
        />
      )}
    </div>
  )
}

function chipStyle(active: boolean): React.CSSProperties {
  return {
    height: 34, padding: '0 14px', borderRadius: 9, fontSize: 12.5, fontWeight: 600, cursor: 'pointer',
    fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 6,
    border: `1px solid ${active ? 'var(--color-primary)' : 'var(--color-border)'}`,
    background: active ? 'var(--color-primary-subtle)' : 'var(--color-surface)',
    color: active ? 'var(--color-primary)' : 'var(--color-text-secondary)',
  }
}

function ToolbarBtn({ label, onClick, children }: { label: string, onClick: () => void, children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      style={{
        width: 30, height: 30, borderRadius: 7, border: '1px solid var(--color-border)',
        background: 'var(--color-surface)', color: 'var(--color-text-secondary)', display: 'flex',
        alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0,
      }}
    >{children}</button>
  )
}

function EmojiPicker({ onPick, onClose }: { onPick: (char: string) => void, onClose: () => void }) {
  const [query, setQuery] = useState('')
  const searching = query.trim().length > 0
  const results = searchEmojis(query)

  return (
    <div style={{
      border: '1px solid var(--color-border)', borderRadius: 10, padding: 10, marginBottom: 8,
      background: 'var(--color-surface)', position: 'relative',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <div style={{ position: 'relative', flex: 1 }}>
          <Search size={13} style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Cari emoji... (mis. terima kasih)"
            style={{ ...inputStyle, height: 32, fontSize: 12.5, paddingLeft: 28 }}
            autoFocus
          />
        </div>
        <button onClick={onClose} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}>
          <X size={15} />
        </button>
      </div>

      <div style={{ maxHeight: 160, overflowY: 'auto' }}>
        {searching ? (
          results.length > 0 ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
              {results.map((e, i) => <EmojiButton key={`${e.char}-${i}`} char={e.char} onPick={onPick} />)}
            </div>
          ) : (
            <div style={{ fontSize: 12, color: 'var(--color-text-muted)', padding: 6 }}>Tidak ada emoji untuk "{query}".</div>
          )
        ) : (
          EMOJI_GROUPS.map(g => (
            <div key={g.label} style={{ marginBottom: 8 }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.03em', marginBottom: 4 }}>
                {g.label}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
                {g.emojis.map((e, i) => <EmojiButton key={`${e.char}-${i}`} char={e.char} onPick={onPick} />)}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}

function EmojiButton({ char, onPick }: { char: string, onPick: (char: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onPick(char)}
      style={{
        width: 30, height: 30, borderRadius: 7, border: 'none', background: 'transparent',
        cursor: 'pointer', fontSize: 18, lineHeight: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
      onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--color-surface-alt)' }}
      onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
    >{char}</button>
  )
}

function SaveTemplateDialog({ defaultName, onSave, onCancel }: {
  defaultName: string
  onSave: (name: string, kind: 'bubble' | 'set') => void
  onCancel: () => void
}) {
  const [name, setName] = useState(defaultName)
  const [kind, setKind] = useState<'bubble' | 'set'>('set')

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex',
      alignItems: 'center', justifyContent: 'center', zIndex: 1000,
    }} onClick={onCancel}>
      <div style={{ ...cardStyle, width: 'min(420px, calc(100vw - 32px))', padding: 24 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>Simpan template</h2>
          <button onClick={onCancel} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}><X size={18} /></button>
        </div>

        <label style={labelStyle}>Nama template</label>
        <input
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="mis. Follow up pembayaran"
          style={{ ...inputStyle, marginBottom: 16 }}
          autoFocus
        />

        <label style={labelStyle}>Simpan sebagai</label>
        <div style={{ display: 'flex', gap: 10, marginBottom: 20 }}>
          {([['set', 'Set pesan', 'Bisa diedit ulang per pesan'], ['bubble', 'Hasil gabungan', 'Teks final siap paste']] as const).map(([k, title, desc]) => (
            <label key={k} style={{
              flex: 1, display: 'flex', flexDirection: 'column', gap: 3, padding: '10px 12px',
              border: `1px solid ${kind === k ? 'var(--color-primary)' : 'var(--color-border)'}`,
              borderRadius: 10, cursor: 'pointer',
              background: kind === k ? 'var(--color-primary-subtle)' : 'var(--color-surface)',
            }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} style={{ accentColor: 'var(--color-primary)' }} />
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{title}</span>
              </span>
              <span style={{ fontSize: 11, color: 'var(--color-text-muted)', marginLeft: 22 }}>{desc}</span>
            </label>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCancel} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center' }}>Batal</button>
          <button
            onClick={() => name.trim() && onSave(name.trim(), kind)}
            disabled={!name.trim()}
            style={{ ...primaryBtnStyle, flex: 1, opacity: name.trim() ? 1 : 0.5 }}
          >Simpan</button>
        </div>
      </div>
    </div>
  )
}

function ManageTemplatesDialog({ templates, onClose, onApply, onDelete, onRename }: {
  templates: MessageTemplate[]
  onClose: () => void
  onApply: (t: MessageTemplate) => void
  onDelete: (id: number) => void
  onRename: (id: number, name: string) => void
}) {
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editName, setEditName] = useState('')
  const sorted = useMemo(() => [...templates].sort((a, b) => a.name.localeCompare(b.name)), [templates])

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex',
      alignItems: 'center', justifyContent: 'center', zIndex: 1000,
    }} onClick={onClose}>
      <div style={{ ...cardStyle, width: 'min(520px, calc(100vw - 32px))', maxHeight: '80vh', display: 'flex', flexDirection: 'column', padding: 24 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>Template pesan</h2>
          <button onClick={onClose} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}><X size={18} /></button>
        </div>

        {sorted.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--color-text-muted)', padding: '20px 0', textAlign: 'center' }}>
            Belum ada template. Tekan "Simpan template" di panel hasil.
          </div>
        ) : (
          <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {sorted.map(t => (
              <div key={t.id} style={{ border: '1px solid var(--color-border)', borderRadius: 10, padding: 10 }}>
                {editingId === t.id ? (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input value={editName} onChange={e => setEditName(e.target.value)} style={{ ...inputStyle, height: 36, fontSize: 13 }} autoFocus />
                    <button onClick={() => { if (editName.trim()) { onRename(t.id, editName.trim()); setEditingId(null) } }} style={{ ...primaryBtnStyle, height: 36, padding: '0 14px', fontSize: 12.5 }}>Simpan</button>
                    <button onClick={() => setEditingId(null)} style={{ ...ghostBtnStyle, height: 36, padding: '0 12px', fontSize: 12.5 }}>Batal</button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--color-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.name}</span>
                        <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 6, background: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)', flexShrink: 0 }}>
                          {t.kind === 'set' ? 'Set pesan' : 'Hasil gabungan'}
                        </span>
                      </div>
                    </div>
                    <button onClick={() => onApply(t)} title="Muat" style={{ ...ghostBtnStyle, height: 32, padding: '0 10px', fontSize: 12 }}>
                      <FolderOpen size={13} /> Pakai
                    </button>
                    <button onClick={() => { setEditingId(t.id); setEditName(t.name) }} title="Ganti nama" style={{ ...ghostBtnStyle, height: 32, width: 32, padding: 0, justifyContent: 'center' }}>
                      <Pencil size={13} />
                    </button>
                    <button onClick={() => onDelete(t.id)} title="Hapus" style={{ ...ghostBtnStyle, height: 32, width: 32, padding: 0, justifyContent: 'center', color: 'var(--color-danger)' }}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
