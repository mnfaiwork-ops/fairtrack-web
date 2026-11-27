import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  Plus, Trash2, ChevronUp, ChevronDown, RotateCw,
  Save, Bookmark, ChevronLeft, ChevronRight, FolderOpen, Loader2, GripVertical,
} from 'lucide-react'
import { getActiveBrand, subscribeActiveBrand } from '../../lib/brandStore'
import {
  MAX_IMAGES, SIZE_WARN_BYTES, MODE_PRESETS, WA_PHOTO_EDGE,
  estimateBytes, serializePreset, parsePreset, normalizeSettings, formatBytes,
  normalizeRotation, moveItem, type ImgItem, type Settings, type QualityMode, type OutputKind, type Columns,
} from '../lib/gabungGambarPure'
import { getPresets, savePreset, deletePreset, type GambarPreset } from '../lib/gabungGambarQueries'
import { gabungGambarDraftStore, newItem, newPresetItem, type GambarMeta } from '../lib/gabungGambarDraftStore'
import { buildCollage, buildPdf, downloadBlob, inspectImage, pdfPreview } from '../lib/imagePdf'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle, labelStyle, infoBoxStyle } from '../../lib/styles'

const IMAGE_ACCEPT = '.jpg,.jpeg,.png,.webp'
const isImageFile = (f: File) => /\.(jpe?g|png|webp)$/i.test(f.name)
const SETTINGS_KEY = 'ft_image_pdf_settings'
const BRAND_LABEL: Record<string, string> = { amura: 'Amura', reglow: 'Reglow' }
const MISSING_FILE = 'pilih ulang file ini lewat Tambah'

function readStoredSettings(): Settings | null {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    return raw ? normalizeSettings(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

function storeSettings(settings: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch { /* setting tidak ikut tersimpan; halaman tetap jalan */ }
}

export default function GabungGambar() {
  const draft = useSyncExternalStore(gabungGambarDraftStore.subscribe, gabungGambarDraftStore.get)
  const items = draft.items
  const settings = draft.settings
  const meta = draft.meta
  const badItems = draft.badItems
  const dragId = draft.dragId
  const setItems = (updater: (prev: ImgItem[]) => ImgItem[]) =>
    gabungGambarDraftStore.update(prev => ({ ...prev, items: updater(prev.items) }))
  const setSettings = (updater: (prev: Settings) => Settings) =>
    gabungGambarDraftStore.update(prev => ({ ...prev, settings: updater(prev.settings) }))
  const setDragId = (next: string | null) =>
    gabungGambarDraftStore.update(prev => ({ ...prev, dragId: next }))
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand) ?? ''
  const [previewUrl, setPreviewUrl] = useState('')
  const [previewError, setPreviewError] = useState('')
  const [previewPages, setPreviewPages] = useState(0)
  const [previewPage, setPreviewPage] = useState(1)
  const [zoom, setZoom] = useState(1)
  const [rendering, setRendering] = useState(false)
  const [estBytes, setEstBytes] = useState(0)
  const [collage, setCollage] = useState<{ images: number, columns: number, width: number, height: number, bytes: number } | null>(null)
  const [presets, setPresets] = useState<GambarPreset[]>([])
  const [saveOpen, setSaveOpen] = useState(false)
  const [presetNameOpen, setPresetNameOpen] = useState(false)
  const [notice, setNotice] = useState<{ text: string, error: boolean } | null>(null)
  const previewSeq = useRef(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const [fileHover, setFileHover] = useState(false)
  const [overId, setOverId] = useState<string | null>(null)

  // Muat setting terakhir + daftar preset sekali.
  useEffect(() => {
    const stored = readStoredSettings()
    if (stored && gabungGambarDraftStore.get().items.length === 0) {
      gabungGambarDraftStore.update(prev => ({ ...prev, settings: stored }))
    }
    reloadPresets().catch(e => setNotice({ text: `Gagal memuat preset: ${errorText(e)}`, error: true }))
    // Drag yang terputus di tengah jangan ikut terbawa saat kembali ke halaman ini.
    if (gabungGambarDraftStore.get().dragId) setDragId(null)
  }, [])

  async function reloadPresets() { setPresets(await getPresets()) }

  const isGambar = settings.output === 'gambar'
  const liveEstimate = useMemo(() => estimateBytes(items, meta, settings), [items, meta, settings])
  // Ukuran kolase hanya diketahui setelah dirender; estimasi PDF tidak berlaku untuknya.
  const shownBytes = isGambar ? (collage?.bytes ?? 0) : (estBytes || liveEstimate)
  const overWarn = shownBytes > SIZE_WARN_BYTES
  const needsHd = isGambar && !!collage && Math.max(collage.width, collage.height) > WA_PHOTO_EDGE
  const missingCount = items.filter(i => !i.file).length

  /** File baru mengisi dulu baris preset yang namanya sama, sisanya ditambahkan di bawah. */
  async function addFiles(files: File[]) {
    const current = gabungGambarDraftStore.get().items
    const next = [...current]
    const touched: ImgItem[] = []
    for (const file of files) {
      const slot = next.findIndex(it => !it.file && it.name === file.name)
      if (slot >= 0) {
        next[slot] = { ...next[slot], file }
        touched.push(next[slot])
      } else if (next.length < MAX_IMAGES) {
        const fresh = newItem(file)
        next.push(fresh)
        touched.push(fresh)
      }
    }
    if (touched.length === 0) return
    setItems(() => next)
    const results = await Promise.all(touched.map(async it => {
      try {
        return { id: it.id, dims: await inspectImage(it.file!), error: '' }
      } catch {
        return { id: it.id, dims: null, error: 'gambar tidak valid' }
      }
    }))
    gabungGambarDraftStore.update(prev => {
      const nextMeta: GambarMeta = { ...prev.meta }
      const nextBad = { ...prev.badItems }
      for (const r of results) {
        if (r.dims) nextMeta[r.id] = r.dims
        if (r.error) nextBad[r.id] = r.error
        else delete nextBad[r.id]
      }
      return { ...prev, meta: nextMeta, badItems: nextBad }
    })
  }

  function removeItem(id: string) {
    setItems(prev => prev.filter(it => it.id !== id))
  }

  function move(id: string, dir: -1 | 1) {
    setItems(prev => {
      const i = prev.findIndex(it => it.id === id)
      const j = i + dir
      if (i < 0 || j < 0 || j >= prev.length) return prev
      const next = [...prev]
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })
  }

  function rotate(id: string) {
    setItems(prev => prev.map(it => it.id === id ? { ...it, rotation: normalizeRotation(it.rotation + 90) } : it))
  }

  /** Pindahkan baris `dragId` ke slot baris `targetId`. */
  function dropOn(targetId: string) {
    setItems(prev => {
      const from = prev.findIndex(it => it.id === dragId)
      const to = prev.findIndex(it => it.id === targetId)
      if (from < 0 || to < 0) return prev
      return moveItem(prev, from, to)
    })
  }

  useEffect(() => {
    if (!dragId) return
    const finish = () => {
      if (overId && overId !== dragId) dropOn(overId)
      setDragId(null)
      setOverId(null)
    }
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    return () => {
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
    }
  }, [dragId, overId])

  // Object URL pratinjau dilepas saat diganti atau halaman ditutup.
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])

  // Render ulang pratinjau saat item/setting/halaman berubah. Nomor urut membuang hasil basi.
  useEffect(() => {
    if (items.length === 0) {
      previewSeq.current++
      setPreviewUrl(''); setPreviewError(''); setPreviewPages(0); setCollage(null); setRendering(false); setEstBytes(0)
      return
    }
    const s = ++previewSeq.current
    setRendering(true)
    const t = setTimeout(async () => {
      try {
        if (settings.output === 'gambar') {
          const res = await buildCollage(items, settings)
          if (s !== previewSeq.current) return
          setPreviewUrl(res ? URL.createObjectURL(res.blob) : '')
          setPreviewError('')
          setCollage(res ? { images: res.images, columns: res.columns, width: res.width, height: res.height, bytes: res.blob.size } : null)
          return
        }
        const res = await pdfPreview(items, settings, previewPage)
        if (s !== previewSeq.current) return
        setPreviewUrl(res.jpeg ? URL.createObjectURL(res.jpeg) : '')
        setPreviewError('')
        setPreviewPages(res.pages)
        setPreviewPage(p => Math.min(Math.max(1, p), Math.max(1, res.pages)))
        setEstBytes(0)
      } catch (e) {
        if (s === previewSeq.current) { setPreviewUrl(''); setPreviewError(errorText(e)) }
      } finally {
        if (s === previewSeq.current) setRendering(false)
      }
    }, 250)
    return () => clearTimeout(t)
  }, [items, settings, previewPage])

  function changeMode(mode: QualityMode) {
    setSettings(prev => ({ ...prev, mode, ...(mode !== 'manual' ? MODE_PRESETS[mode] : {}) }))
  }

  function changeOutput(output: OutputKind) {
    setSettings(prev => ({ ...prev, output }))
    setPreviewPage(1)
    setNotice(null)
  }

  function changeManual(field: 'maxEdge' | 'quality', value: number) {
    setSettings(prev => ({ ...prev, mode: 'manual', [field]: value }))
  }

  const [saving, setSaving] = useState(false)
  const baseName = `Gabung Gambar - ${BRAND_LABEL[brand] ?? 'CS'}`

  async function handleSave() {
    setSaving(true)
    setNotice(null)
    try {
      if (isGambar) await saveGambar()
      else await savePdf()
    } catch (e) {
      setNotice({ text: `Gagal menyimpan: ${errorText(e)}`, error: true })
    } finally {
      setSaving(false)
    }
  }

  async function saveGambar() {
    const res = await buildCollage(items, settings)
    if (!res) {
      setNotice({ text: 'Gagal menyimpan gambar: tidak ada gambar yang bisa dibuka', error: true })
      return
    }
    downloadBlob(res.blob, `${baseName}.jpg`)
    const hd = Math.max(res.width, res.height) > WA_PHOTO_EDGE ? ' Kirim pakai HD di WhatsApp supaya tulisan tetap tajam.' : ''
    setNotice({ text: `Gambar terunduh: ${res.images} gambar · ${res.width}×${res.height}px · ${formatBytes(res.blob.size)}.${hd}`, error: false })
  }

  async function savePdf() {
    const res = await buildPdf(items, settings)
    if (!res) {
      setNotice({ text: 'Gagal menyimpan PDF: tidak ada gambar yang bisa dibuka', error: true })
      return
    }
    downloadBlob(res.blob, `${baseName}.pdf`)
    setEstBytes(res.blob.size)
    const slow = res.blob.size > SIZE_WARN_BYTES ? ' Ukuran di atas 2 MB, customer bisa lambat mengunduh.' : ''
    setNotice({ text: `PDF terunduh: ${res.pages} halaman · ${formatBytes(res.blob.size)}.${slow}`, error: false })
  }

  // Simpan setting terakhir di browser ini (lintas sesi).
  useEffect(() => {
    const t = setTimeout(() => storeSettings(settings), 400)
    return () => clearTimeout(t)
  }, [settings])

  function applyPreset(p: GambarPreset) {
    const parsed = parsePreset(p.content)
    if (!parsed) {
      setNotice({ text: `Preset ${p.name} tidak bisa dibaca.`, error: true })
      return
    }
    const nextItems = parsed.items.map(i => newPresetItem(i.name, i.rotation))
    gabungGambarDraftStore.update(prev => ({ ...prev, items: nextItems, settings: parsed.settings, meta: {}, badItems: {} }))
    setPreviewPage(1)
    setNotice({ text: `Preset ${p.name} dimuat. Tekan Tambah lalu pilih ${nextItems.length} file yang sama; baris akan terisi sesuai nama file.`, error: false })
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...infoBoxStyle }}>
        <span style={{ fontSize: 12.5, color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
          Gabungkan beberapa gambar jadi <strong>satu PDF</strong> atau <strong>satu gambar</strong> supaya
          hemat biaya per-bubble WhatsApp API. Pilih Gambar untuk customer yang bingung membuka PDF.
          Semua diproses di browser ini, gambarnya <strong>tidak diunggah</strong> ke server.
        </span>
      </div>

      {notice && (
        <div role={notice.error ? 'alert' : 'status'} style={{ fontSize: 13, color: notice.error ? 'var(--color-danger)' : 'var(--color-text-secondary)' }}>{notice.text}</div>
      )}

      {/* Toolbar */}
      <div style={{ ...cardStyle, padding: 12, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div role="group" aria-label="Hasil" style={{ display: 'flex', gap: 6 }}>
          {(['pdf', 'gambar'] as const).map(o => (
            <button key={o} aria-pressed={settings.output === o} onClick={() => changeOutput(o)} style={chipStyle(settings.output === o)}>
              {o === 'pdf' ? 'PDF' : 'Gambar'}
            </button>
          ))}
        </div>
        {isGambar && (
          <select aria-label="Kolom" value={settings.columns}
            onChange={e => setSettings(prev => ({ ...prev, columns: Number(e.target.value) as Columns }))}
            style={{ ...inputStyle, width: 150, height: 38, fontSize: 13 }}>
            <option value={0}>Kolom: otomatis</option>
            <option value={1}>1 kolom</option>
            <option value={2}>2 kolom</option>
            <option value={3}>3 kolom</option>
          </select>
        )}
        <select value={settings.mode} onChange={e => changeMode(e.target.value as QualityMode)}
          style={{ ...inputStyle, width: 170, height: 38, fontSize: 13 }}>
          <option value="hemat">Hemat ({MODE_PRESETS.hemat.maxEdge}px · q{MODE_PRESETS.hemat.quality})</option>
          <option value="seimbang">Seimbang ({MODE_PRESETS.seimbang.maxEdge}px · q{MODE_PRESETS.seimbang.quality})</option>
          <option value="tajam">Tajam ({MODE_PRESETS.tajam.maxEdge}px · q{MODE_PRESETS.tajam.quality})</option>
          <option value="manual">Manual</option>
        </select>
        {settings.mode === 'manual' && (
          <>
            <NumField label="max px" value={settings.maxEdge} onChange={v => changeManual('maxEdge', v)} min={800} max={3000} />
            <NumField label="quality" value={settings.quality} onChange={v => changeManual('quality', v)} min={50} max={95} />
          </>
        )}
        <span style={{ fontSize: 12.5, color: overWarn ? 'var(--color-warning, #b45309)' : 'var(--color-text-muted)' }}>
          {isGambar
            ? collage
              ? `${formatBytes(collage.bytes)} · ${collage.width}×${collage.height}px · ${collage.columns} kolom`
              : rendering ? 'Menghitung ukuran…' : 'Ukuran muncul setelah pratinjau'
            : `Estimasi: ${formatBytes(estBytes || liveEstimate)} · ${previewPages} halaman`}
          {overWarn && ' · kemungkinan lambat di-download customer'}
        </span>
        <div style={{ flex: 1 }} />
        <button onClick={() => setSaveOpen(true)} disabled={items.length === missingCount || saving}
          style={{ ...primaryBtnStyle, height: 38, padding: '0 16px', fontSize: 13, opacity: items.length > missingCount && !saving ? 1 : 0.5 }}>
          {saving ? <Loader2 size={15} className="spin" /> : <Save size={15} />} {isGambar ? 'Simpan Gambar' : 'Simpan PDF'}
        </button>
        <button onClick={() => setPresetNameOpen(true)} disabled={items.length === 0}
          style={{ ...ghostBtnStyle, height: 38, padding: '0 14px', fontSize: 13, opacity: items.length ? 1 : 0.5 }}>
          <Bookmark size={15} /> Simpan Preset
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16, alignItems: 'start' }}>
        {/* KIRI */}
        <div
          onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setFileHover(true) } }}
          onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFileHover(false) }}
          onDrop={e => {
            e.preventDefault()
            setFileHover(false)
            const images = Array.from(e.dataTransfer.files).filter(isImageFile)
            if (images.length) addFiles(images)
          }}
          style={{
            display: 'flex', flexDirection: 'column', gap: 10, userSelect: dragId ? 'none' : undefined,
            outline: fileHover ? '2px dashed var(--color-primary, #2563eb)' : 'none', outlineOffset: 6, borderRadius: 12,
          }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <h2 style={{ fontSize: 14, fontWeight: 700, margin: 0 }}>
              Gambar ({items.length}/{MAX_IMAGES})
            </h2>
            <button onClick={() => fileInput.current?.click()} disabled={items.length >= MAX_IMAGES && missingCount === 0}
              style={{ ...ghostBtnStyle, height: 34, padding: '0 12px', fontSize: 12.5, opacity: items.length >= MAX_IMAGES && missingCount === 0 ? 0.5 : 1 }}>
              <Plus size={14} /> Tambah
            </button>
            <input ref={fileInput} type="file" accept={IMAGE_ACCEPT} multiple hidden onChange={e => {
              const picked = Array.from(e.target.files ?? [])
              e.target.value = ''
              if (picked.length) addFiles(picked)
            }} />
          </div>

          {items.length >= MAX_IMAGES && (
            <p style={{ fontSize: 11.5, color: 'var(--color-warning, #b45309)', margin: 0 }}>
              Sudah {MAX_IMAGES} gambar (batas aman). Kurangi dulu supaya PDF tidak terlalu besar.
            </p>
          )}

          {items.length === 0 ? (
            <div style={{ ...cardStyle, padding: 28, textAlign: 'center', fontSize: 13, color: 'var(--color-text-muted)' }}>
              Seret gambar ke sini, atau tekan <strong>Tambah</strong>.
            </div>
          ) : items.map((it, i) => (
            <div key={it.id}
              onPointerDown={e => {
                if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return
                setDragId(it.id); setOverId(it.id)
              }}
              onPointerEnter={() => { if (dragId) setOverId(it.id) }}
              style={{
                ...cardStyle, padding: 10, display: 'flex', alignItems: 'center', gap: 10,
                cursor: dragId ? 'grabbing' : 'grab', opacity: dragId === it.id ? 0.5 : 1,
                borderColor: badItems[it.id] || !it.file ? 'var(--color-danger, #dc2626)'
                  : dragId && overId === it.id && overId !== dragId ? 'var(--color-primary, #2563eb)' : 'var(--color-border)',
              }}>
              <GripVertical size={14} color="var(--color-text-muted)" style={{ flexShrink: 0 }} />
              <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-text-muted)', width: 22, textAlign: 'center' }}>{i + 1}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {it.name}
                </div>
                <div style={{ fontSize: 11, color: badItems[it.id] || !it.file ? 'var(--color-danger, #dc2626)' : 'var(--color-text-muted)' }}>
                  {!it.file ? MISSING_FILE : badItems[it.id] || (meta[it.id] ? `${meta[it.id]!.width}×${meta[it.id]!.height}px` : 'memeriksa…')}
                  {it.rotation ? ` · ${it.rotation}°` : ''}
                </div>
              </div>
              <IconBtn title="Naik" onClick={() => move(it.id, -1)}><ChevronUp size={14} /></IconBtn>
              <IconBtn title="Turun" onClick={() => move(it.id, 1)}><ChevronDown size={14} /></IconBtn>
              <IconBtn title="Rotasi 90°" onClick={() => rotate(it.id)}><RotateCw size={14} /></IconBtn>
              <IconBtn title="Hapus" danger onClick={() => removeItem(it.id)}><Trash2 size={14} /></IconBtn>
            </div>
          ))}
          <p style={{ fontSize: 11.5, color: 'var(--color-text-muted)', margin: 0 }}>
            {isGambar
              ? 'Seret baris untuk mengubah urutan. Gambar disusun dari kiri ke kanan, lalu ke bawah.'
              : 'Seret baris untuk mengubah urutan halaman. Nomor = urutan halaman di PDF.'}
          </p>
        </div>

        {/* KANAN */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, position: 'sticky', top: 0 }}>
          <h2 style={{ fontSize: 14, fontWeight: 700, margin: 0 }}>{isGambar ? 'Pratinjau Gambar' : 'Pratinjau PDF'}</h2>
          {/* margin:auto (bukan justify/align center) supaya gambar yang di-zoom melebihi kotak tetap bisa di-scroll dari tepi kiri/atas. */}
          <div style={{ ...cardStyle, padding: 12, minHeight: 320, maxHeight: 500, overflow: 'auto', display: 'flex', background: 'var(--color-surface-alt)' }}>
            {rendering ? <Loader2 size={22} className="spin" style={{ margin: 'auto' }} /> :
              previewUrl ? <img src={previewUrl} alt="pratinjau" style={{ margin: 'auto', maxWidth: `${zoom * 100}%`, maxHeight: 460 * zoom, boxShadow: '0 2px 8px rgba(0,0,0,0.15)' }} /> :
                <span style={{ margin: 'auto', fontSize: 13, textAlign: 'center', color: previewError ? 'var(--color-danger, #dc2626)' : 'var(--color-text-muted)' }}>
                  {previewError ? `Pratinjau gagal: ${previewError}` : 'Tambah gambar untuk melihat pratinjau.'}
                </span>}
          </div>
          {needsHd && (
            <p style={{ fontSize: 11.5, color: 'var(--color-warning, #b45309)', margin: 0, lineHeight: 1.5 }}>
              Sisi terpanjang {Math.max(collage!.width, collage!.height)}px. Kirim pakai <strong>HD</strong> di WhatsApp,
              kalau tidak WhatsApp memperkecilnya ke sekitar {WA_PHOTO_EDGE}px dan tulisan kecil jadi buram.
            </p>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {!isGambar && (
              <>
                <IconBtn title="Sebelumnya" onClick={() => setPreviewPage(p => Math.max(1, p - 1))}><ChevronLeft size={16} /></IconBtn>
                <span style={{ fontSize: 12.5, color: 'var(--color-text-muted)', minWidth: 110, textAlign: 'center' }}>
                  Halaman {previewPage} / {Math.max(1, previewPages)}
                </span>
                <IconBtn title="Berikutnya" onClick={() => setPreviewPage(p => Math.min(previewPages || 1, p + 1))}><ChevronRight size={16} /></IconBtn>
              </>
            )}
            <div style={{ flex: 1 }} />
            <IconBtn title="Zoom keluar" onClick={() => setZoom(z => Math.max(0.5, +(z - 0.1).toFixed(2)))}>−</IconBtn>
            <IconBtn title="Zoom masuk" onClick={() => setZoom(z => Math.min(2, +(z + 0.1).toFixed(2)))}>+</IconBtn>
          </div>
        </div>
      </div>

      {/* Preset */}
      {presets.length > 0 && (
        <div style={{ ...cardStyle, padding: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 8 }}>
            <Bookmark size={14} color="var(--color-text-muted)" />
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-muted)' }}>Preset tersimpan</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {presets.map(p => (
              <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, border: '1px solid var(--color-border)', borderRadius: 10, padding: '8px 10px' }}>
                <span style={{ flex: 1, fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</span>
                <button onClick={() => applyPreset(p)} style={{ ...ghostBtnStyle, height: 30, padding: '0 10px', fontSize: 12 }}><FolderOpen size={13} /> Pakai</button>
                <IconBtn title="Hapus" danger onClick={async () => {
                  try {
                    await deletePreset(p.id)
                    await reloadPresets()
                  } catch (e) {
                    setNotice({ text: `Gagal menghapus preset: ${errorText(e)}`, error: true })
                  }
                }}><Trash2 size={13} /></IconBtn>
              </div>
            ))}
          </div>
        </div>
      )}

      {presetNameOpen && (
        <NameDialog title="Simpan preset" onCancel={() => setPresetNameOpen(false)}
          onSave={async name => {
            try {
              await savePreset(name, serializePreset(items, settings), brand || null)
              await reloadPresets()
            } catch (e) {
              setNotice({ text: `Gagal menyimpan preset: ${errorText(e)}`, error: true })
            }
            setPresetNameOpen(false)
          }} />
      )}
      {saveOpen && (
        <SaveDialog output={settings.output} count={items.length} est={shownBytes ? formatBytes(shownBytes) : ''}
          onCancel={() => setSaveOpen(false)} onConfirm={async () => { setSaveOpen(false); await handleSave() }} />
      )}
    </div>
  )
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function chipStyle(active: boolean): React.CSSProperties {
  return {
    height: 38, padding: '0 14px', borderRadius: 9, fontSize: 13, fontWeight: 600, cursor: 'pointer',
    fontFamily: 'inherit', display: 'flex', alignItems: 'center',
    border: `1px solid ${active ? 'var(--color-primary)' : 'var(--color-border)'}`,
    background: active ? 'var(--color-primary-subtle)' : 'var(--color-surface)',
    color: active ? 'var(--color-primary)' : 'var(--color-text-secondary)',
  }
}

function IconBtn({ title, onClick, children, danger }: { title: string; onClick: () => void; children: React.ReactNode; danger?: boolean }) {
  return (
    <button title={title} onClick={onClick} style={{
      width: 30, height: 30, borderRadius: 8, border: '1px solid var(--color-border)', flexShrink: 0,
      background: 'var(--color-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center',
      cursor: 'pointer', color: danger ? 'var(--color-danger, #dc2626)' : 'var(--color-text-secondary)',
    }}>{children}</button>
  )
}

function NumField({ label, value, onChange, min, max }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--color-text-muted)' }}>
      {label}
      <input type="number" value={value} min={min} max={max}
        onChange={e => onChange(Math.max(min, Math.min(max, Number(e.target.value) || min)))}
        style={{ ...inputStyle, width: 78, height: 38, fontSize: 13 }} />
    </label>
  )
}

function NameDialog({ title, onSave, onCancel }: { title: string; onSave: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState('')
  return (
    <Modal onClose={onCancel}>
      <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 16px' }}>{title}</h2>
      <label style={labelStyle}>Nama preset</label>
      <input value={name} onChange={e => setName(e.target.value)} autoFocus placeholder="mis. Katalog Amura" style={{ ...inputStyle, marginBottom: 18 }} />
      <div style={{ display: 'flex', gap: 10 }}>
        <button onClick={onCancel} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center' }}>Batal</button>
        <button onClick={() => name.trim() && onSave(name.trim())} disabled={!name.trim()} style={{ ...primaryBtnStyle, flex: 1, opacity: name.trim() ? 1 : 0.5 }}>Simpan</button>
      </div>
    </Modal>
  )
}

function SaveDialog({ output, count, est, onConfirm, onCancel }: { output: OutputKind; count: number; est: string; onConfirm: () => void; onCancel: () => void }) {
  return (
    <Modal onClose={onCancel}>
      <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 12px' }}>{output === 'gambar' ? 'Simpan Gambar' : 'Simpan PDF'}</h2>
      <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '0 0 18px' }}>
        {output === 'gambar'
          ? <>{count} gambar jadi satu JPG{est && <> · {est}</>}. Customer menerimanya sebagai <strong>satu foto (satu bubble)</strong>.</>
          : <>{count} halaman · estimasi {est}. PDF akan dikirim customer sebagai <strong>satu dokumen (satu bubble)</strong>.</>}
      </p>
      <div style={{ display: 'flex', gap: 10 }}>
        <button onClick={onCancel} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center' }}>Batal</button>
        <button onClick={onConfirm} style={{ ...primaryBtnStyle, flex: 1 }}>Unduh</button>
      </div>
    </Modal>
  )
}

function Modal({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
      <div onClick={e => e.stopPropagation()} style={{ ...cardStyle, width: 'min(440px, calc(100vw - 32px))', padding: 24 }}>{children}</div>
    </div>
  )
}
