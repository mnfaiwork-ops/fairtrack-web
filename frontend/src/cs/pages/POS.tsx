import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Plus, Upload, Download, Trash2, ShoppingCart, ChevronUp, X } from 'lucide-react'
import { getActiveBrand, subscribeActiveBrand } from '../../lib/brandStore'
import {
  getCatalog, addProduct, deactivateProduct, readCatalogFile, importCatalog,
  addBundle, deactivateBundle,
  type Product, type ProductInput, type Bundle,
} from '../lib/posQueries'
import {
  formatRupiah, sumBundleOriginalPrice, buildOrderRecapText, parseNonNegative,
  PRICE_TIERS, type PriceTier,
} from '../lib/posPure'
import { classifyProduct, classifyBundleItems, KIND_RULES, type ProductKind } from '../lib/posIcons'
import { exportCatalogTemplate } from '../lib/posTemplate'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle, labelStyle } from '../../lib/styles'
import Select from '../../components/Select'
import PosProductCard, { kindToIcon } from '../components/PosProductCard'
import PosCartLine from '../components/PosCartLine'
import { posDraftStore, nextCartLineId, type PosTab } from '../lib/posDraftStore'
import { useNarrow } from '../lib/useNarrow'
import { MSegmented } from '../components/mobile/ui'

type Tab = PosTab
const TABS: { id: Tab, label: string }[] = [
  { id: 'pesanan', label: 'Buat Pesanan' },
  { id: 'produk', label: 'Katalog Produk' },
  { id: 'bundle', label: 'Katalog Bundle' },
]

const BRAND_LABEL: Record<string, string> = { amura: 'Amura', reglow: 'Reglow' }
function brandLabel(brand: string): string {
  return BRAND_LABEL[brand] ?? brand
}

type Notice = { text: string, tone: 'info' | 'warning' | 'error' }
const NOTICE_COLOR: Record<Notice['tone'], string> = {
  info: 'var(--color-text-secondary)', warning: 'var(--color-warning)', error: 'var(--color-danger)',
}

export default function POS() {
  const narrow = useNarrow()
  const draft = useSyncExternalStore(posDraftStore.subscribe, posDraftStore.get)
  const tab = draft.tab
  const setTab = (next: Tab) => posDraftStore.update(prev => ({ ...prev, tab: next }))
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand) ?? ''
  const [uploading, setUploading] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  // Dinaikkan setelah upload supaya kedua tab katalog membaca ulang data.
  const [catalogVersion, setCatalogVersion] = useState(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const notifyError = (text: string) => setNotice({ text, tone: 'error' })

  async function handleCatalogUpload(selected: File) {
    setUploading(true)
    setNotice(null)
    try {
      const file = await readCatalogFile(selected)
      const lines: string[] = []
      let problems = 0

      if (file.legacy) {
        const res = await importCatalog([{ brand: brand as 'amura' | 'reglow', rows: file.legacyProductRows }], [])
        const { inserted, updated } = res.products[0]
        lines.push(`File format lama (satu sheet produk), diterapkan ke brand ${brandLabel(brand)}.`)
        lines.push(`Produk ${brandLabel(brand)}: ${inserted} baru, ${updated} diperbarui.`)
      } else if (file.products.length === 0 && file.bundles.length === 0) {
        setNotice({
          tone: 'warning',
          text: 'Tidak ada sheet yang dikenali. Nama sheet harus persis "Produk Amura", "Produk Reglow", "Bundle Amura", atau "Bundle Reglow".'
            + (file.skippedSheets.length > 0 ? `\n\nSheet yang ditemukan: ${file.skippedSheets.join(', ')}` : ''),
        })
        return
      } else {
        const res = await importCatalog(file.products, file.bundles)
        for (const group of res.products) {
          lines.push(`Produk ${brandLabel(group.brand)}: ${group.inserted} baru, ${group.updated} diperbarui.`)
        }
        for (const group of res.bundles) {
          lines.push(`Bundle ${brandLabel(group.brand)}: ${group.inserted} baru, ${group.updated} diperbarui${group.skipped.length > 0 ? `, ${group.skipped.length} dilewati` : ''}.`)
          for (const reason of group.skipped) lines.push(`   - ${reason}`)
          problems += group.skipped.length
        }
      }

      if (file.bundleErrors.length > 0) {
        lines.push('', 'Baris bundle yang tidak bisa dibaca:')
        for (const err of file.bundleErrors) lines.push(`   - ${err}`)
        problems += file.bundleErrors.length
      }
      if (!file.legacy && file.skippedSheets.length > 0) {
        lines.push('', `Sheet dilewati: ${file.skippedSheets.join(', ')}`)
      }

      setCatalogVersion(v => v + 1)
      setNotice({ text: lines.join('\n'), tone: problems > 0 ? 'warning' : 'info' })
    } catch (e) {
      notifyError(`Gagal mengunggah katalog: ${errorText(e)}`)
    } finally {
      setUploading(false)
    }
  }

  if (!brand) return null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        {narrow ? (
          <div style={{ width: '100%' }}>
            <MSegmented
              label="Tab POS"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'pesanan', label: 'Pesanan' },
                { value: 'produk', label: 'Produk' },
                { value: 'bundle', label: 'Bundle' },
              ]}
            />
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--color-border)', flex: 1 }}>
            {TABS.map(t => (
              <button key={t.id} onClick={() => setTab(t.id)} style={{
                border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
                padding: '10px 16px', fontSize: 13, fontWeight: 600,
                color: tab === t.id ? 'var(--color-primary)' : 'var(--color-text-secondary)',
                borderBottom: tab === t.id ? '2px solid var(--color-primary)' : '2px solid transparent',
              }}>{t.label}</button>
            ))}
          </div>
        )}
        {tab !== 'pesanan' && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={exportCatalogTemplate} style={ghostBtnStyle}>
              <Download size={16} /> Download Template
            </button>
            <button onClick={() => fileInput.current?.click()} disabled={uploading} style={{ ...ghostBtnStyle, opacity: uploading ? 0.6 : 1 }}>
              <Upload size={16} /> {uploading ? 'Mengunggah...' : 'Upload Katalog (.xlsx)'}
            </button>
            <input ref={fileInput} type="file" accept=".xlsx,.xls" hidden onChange={e => {
              const picked = e.target.files?.[0]
              e.target.value = ''
              if (picked) handleCatalogUpload(picked)
            }} />
          </div>
        )}
      </div>

      {tab !== 'pesanan' && (
        <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
          Katalog {brandLabel(brand)} dipakai bersama semua CS. Perubahan di sini langsung terlihat oleh yang lain.
        </div>
      )}

      {notice && (
        <div style={{ ...cardStyle, padding: 14, display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <pre style={{ flex: 1, margin: 0, fontSize: 12.5, fontFamily: 'inherit', whiteSpace: 'pre-wrap', color: NOTICE_COLOR[notice.tone] }}>{notice.text}</pre>
          <button onClick={() => setNotice(null)} title="Tutup" style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}><X size={15} /></button>
        </div>
      )}

      {tab === 'produk' && <ProdukTab brand={brand} refreshKey={catalogVersion} onError={notifyError} />}
      {tab === 'bundle' && <BundleTab brand={brand} refreshKey={catalogVersion} onError={notifyError} />}
      {tab === 'pesanan' && <PesananTab brand={brand} onError={notifyError} />}
    </div>
  )
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

const EMPTY_INPUT: ProductInput = { name: '', display_price: null, end_user_price: null, level_1: null, level_2: null, level_3: null, level_4: null, level_5: null }

function ProdukTab({ brand, refreshKey, onError }: { brand: string, refreshKey: number, onError: (text: string) => void }) {
  const draft = useSyncExternalStore(posDraftStore.subscribe, posDraftStore.get)
  const form = draft.produkForm
  const setForm = (updater: (prev: typeof form) => typeof form) =>
    posDraftStore.update(prev => ({ ...prev, produkForm: updater(prev.produkForm) }))
  const [products, setProducts] = useState<Product[]>([])

  useEffect(() => { refresh().catch(e => onError(`Gagal memuat katalog: ${errorText(e)}`)) }, [brand, refreshKey])

  async function refresh() {
    setProducts((await getCatalog(brand)).products)
  }

  function numField(value: string): number | null {
    return value.trim() === '' ? null : Number(value)
  }

  async function handleAdd() {
    if (!form.name.trim()) return
    try {
      await addProduct(brand, form)
      setForm(() => EMPTY_INPUT)
      await refresh()
    } catch (e) {
      onError(`Gagal menambah produk: ${errorText(e)}`)
    }
  }

  async function handleDeactivate(p: Product) {
    if (!window.confirm(`Hapus ${p.name} dari katalog semua CS?`)) return
    try {
      await deactivateProduct(p.id)
      await refresh()
    } catch (e) {
      onError(`Gagal menghapus produk: ${errorText(e)}`)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...cardStyle, padding: 20 }}>
        <h2 style={{ fontSize: 15, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 14px' }}>Tambah Produk</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
          <div>
            <label style={labelStyle}>Nama Produk</label>
            <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Display Price</label>
            <input type="number" value={form.display_price ?? ''} onChange={e => setForm(f => ({ ...f, display_price: numField(e.target.value) }))} style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>End User Price</label>
            <input type="number" value={form.end_user_price ?? ''} onChange={e => setForm(f => ({ ...f, end_user_price: numField(e.target.value) }))} style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Level 1</label>
            <input type="number" value={form.level_1 ?? ''} onChange={e => setForm(f => ({ ...f, level_1: numField(e.target.value) }))} style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Level 2</label>
            <input type="number" value={form.level_2 ?? ''} onChange={e => setForm(f => ({ ...f, level_2: numField(e.target.value) }))} style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Level 3</label>
            <input type="number" value={form.level_3 ?? ''} onChange={e => setForm(f => ({ ...f, level_3: numField(e.target.value) }))} style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Level 4</label>
            <input type="number" value={form.level_4 ?? ''} onChange={e => setForm(f => ({ ...f, level_4: numField(e.target.value) }))} style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Level 5</label>
            <input type="number" value={form.level_5 ?? ''} onChange={e => setForm(f => ({ ...f, level_5: numField(e.target.value) }))} style={inputStyle} />
          </div>
        </div>
        <button onClick={handleAdd} style={{ ...primaryBtnStyle, marginTop: 14 }}><Plus size={16} /> Tambah Produk</button>
      </div>

      <div style={{ ...cardStyle, padding: 20 }}>
        <h2 style={{ fontSize: 15, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 14px' }}>Daftar Produk ({products.length})</h2>
        {products.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Belum ada produk untuk brand ini.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {products.map(p => (
              <div key={p.id}
                style={{
                  display: 'flex', alignItems: 'center', gap: 12,
                  padding: '10px 12px', border: '1px solid var(--color-border)', borderRadius: 10,
                  background: 'var(--color-surface)',
                }}
                onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--color-accent)' }}
                onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--color-border)' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', color: 'var(--color-accent)', minWidth: 24, justifyContent: 'center' }}>
                  <span style={{ display: 'flex' }}>{kindToIcon(classifyProduct(p.name))}</span>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{p.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>
                    Display: {p.display_price != null ? formatRupiah(p.display_price) : '-'} · End User: {p.end_user_price != null ? formatRupiah(p.end_user_price) : '-'} · L1-L5: {[p.level_1, p.level_2, p.level_3, p.level_4, p.level_5].map(v => v != null ? formatRupiah(v) : '-').join(', ')}
                  </div>
                </div>
                <button onClick={() => handleDeactivate(p)} title="Hapus" style={{
                  border: 'none', background: 'transparent', color: 'var(--color-danger)', cursor: 'pointer', padding: 6, display: 'flex',
                }}><Trash2 size={15} /></button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function BundleTab({ brand, refreshKey, onError }: { brand: string, refreshKey: number, onError: (text: string) => void }) {
  const draft = useSyncExternalStore(posDraftStore.subscribe, posDraftStore.get)
  const name = draft.bundleName
  const totalPrice = draft.bundleTotalPrice
  const draftItems = draft.bundleDraftItems
  const expandedId = draft.bundleExpandedId
  const [bundles, setBundles] = useState<Bundle[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [pickProductId, setPickProductId] = useState('')
  const [pickQty, setPickQty] = useState('1')

  useEffect(() => {
    // Upload bisa menulis ulang isi bundle yang sedang terbuka, jadi ditutup dulu.
    posDraftStore.update(prev => ({ ...prev, bundleExpandedId: null }))
    refresh().catch(e => onError(`Gagal memuat katalog: ${errorText(e)}`))
  }, [brand, refreshKey])

  async function refresh() {
    const catalog = await getCatalog(brand)
    setBundles(catalog.bundles)
    setProducts(catalog.products)
  }

  function addDraftItem() {
    const productId = Number(pickProductId)
    const qty = Number(pickQty)
    if (!productId || qty <= 0) return
    posDraftStore.update(prev => ({ ...prev, bundleDraftItems: [...prev.bundleDraftItems, { productId, qty }] }))
    setPickProductId('')
    setPickQty('1')
  }

  function removeDraftItem(index: number) {
    posDraftStore.update(prev => ({ ...prev, bundleDraftItems: prev.bundleDraftItems.filter((_, i) => i !== index) }))
  }

  async function handleAddBundle() {
    const price = Number(totalPrice)
    if (!name.trim() || !(price > 0) || draftItems.length === 0) return
    try {
      await addBundle(brand, name, price, draftItems.map(i => ({ productId: i.productId, qty: i.qty })))
      posDraftStore.update(prev => ({ ...prev, bundleName: '', bundleTotalPrice: '', bundleDraftItems: [] }))
      await refresh()
    } catch (e) {
      onError(`Gagal menyimpan bundle: ${errorText(e)}`)
    }
  }

  async function handleDeactivate(b: Bundle) {
    if (!window.confirm(`Hapus ${b.name} dari katalog semua CS?`)) return
    try {
      await deactivateBundle(b.id)
      if (expandedId === b.id) posDraftStore.update(prev => ({ ...prev, bundleExpandedId: null }))
      await refresh()
    } catch (e) {
      onError(`Gagal menghapus bundle: ${errorText(e)}`)
    }
  }

  function toggleExpand(id: number) {
    posDraftStore.update(prev => ({ ...prev, bundleExpandedId: expandedId === id ? null : id }))
  }

  function productName(id: number): string {
    return products.find(p => p.id === id)?.name ?? `#${id}`
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...cardStyle, padding: 20 }}>
        <h2 style={{ fontSize: 15, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 14px' }}>Tambah Bundle</h2>
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10, marginBottom: 12 }}>
          <div>
            <label style={labelStyle}>Nama Bundle</label>
            <input value={name} onChange={e => posDraftStore.update(prev => ({ ...prev, bundleName: e.target.value }))} style={inputStyle} placeholder="cth. Paket Lengkap Anti-Penuaan - Beli 3 Dapat 5" />
          </div>
          <div>
            <label style={labelStyle}>Harga Total Paket</label>
            <input type="number" min={0} value={totalPrice} onChange={e => posDraftStore.update(prev => ({ ...prev, bundleTotalPrice: e.target.value }))} style={inputStyle} />
          </div>
        </div>

        <label style={labelStyle}>Isi Bundle</label>
        <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
          <Select value={pickProductId} onChange={setPickProductId} searchable placeholder="Pilih produk" style={{ flex: 1 }}>
            {products.map(p => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
          </Select>
          <input type="number" min={1} value={pickQty} onChange={e => setPickQty(e.target.value)} style={{ ...inputStyle, width: 80 }} />
          <button onClick={addDraftItem} style={ghostBtnStyle}><Plus size={16} /></button>
        </div>

        {draftItems.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14 }}>
            {draftItems.map((item, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '6px 10px', border: '1px solid var(--color-border)', borderRadius: 8 }}>
                <span>{productName(item.productId)} × {item.qty}</span>
                <button onClick={() => removeDraftItem(i)} style={{ border: 'none', background: 'transparent', color: 'var(--color-danger)', cursor: 'pointer' }}><Trash2 size={14} /></button>
              </div>
            ))}
          </div>
        )}

        <button onClick={handleAddBundle} style={primaryBtnStyle}><Plus size={16} /> Tambah Bundle</button>
      </div>

      <div style={{ ...cardStyle, padding: 20 }}>
        <h2 style={{ fontSize: 15, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 14px' }}>Daftar Bundle ({bundles.length})</h2>
        {bundles.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Belum ada bundle untuk brand ini.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {bundles.map(b => (
              <div key={b.id}
                style={{ border: '1px solid var(--color-border)', borderRadius: 10, padding: '10px 12px', background: 'var(--color-surface)' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center', color: 'var(--color-accent)', minWidth: 24, justifyContent: 'center' }}>
                    {(b.items.length > 0
                      ? classifyBundleItems(b.items.map(i => i.product_name))
                      : ['bundle' as ProductKind]
                    ).map((k, i) => <span key={`${k}-${i}`} style={{ display: 'flex' }}>{kindToIcon(k)}</span>)}
                  </div>
                  <button onClick={() => toggleExpand(b.id)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{b.name}</div>
                    <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>Total Paket: {formatRupiah(b.total_price)}</div>
                  </button>
                  <button onClick={() => handleDeactivate(b)} title="Hapus" style={{ border: 'none', background: 'transparent', color: 'var(--color-danger)', cursor: 'pointer', padding: 6, display: 'flex' }}><Trash2 size={15} /></button>
                </div>
                {expandedId === b.id && (
                  <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--color-border)', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                    {b.items.map(item => (
                      <div key={item.id}>{item.product_name} × {item.qty}, harga normal {formatRupiah((item.display_price ?? 0) * item.qty)}</div>
                    ))}
                    <div style={{ marginTop: 6, fontWeight: 600, color: 'var(--color-text-primary)' }}>
                      Harga normal total: {formatRupiah(sumBundleOriginalPrice(b.items))} → Paket: {formatRupiah(b.total_price)}
                    </div>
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

// Kind label for the catalog box's section headings. 'bundle' has no heading here because a
// product whose *name* contains "bundle"/"paket" still classifies as kind 'bundle' (KIND_RULES
// puts that rule first) but belongs in the "Lainnya" catch-all — the real Bundle section is
// rendered separately. productGroupKind() below remaps it to 'default' for that reason.
const KIND_GROUP_LABEL: Partial<Record<ProductKind, string>> = {
  sunscreen: 'Sunscreen', serum: 'Serum', toner: 'Toner', wash: 'Pembersih Wajah',
  cream: 'Cream', moisturizer: 'Moisturizer', mask: 'Masker', peeling: 'Peeling',
  treatment: 'Treatment', eye: 'Eye Care', default: 'Lainnya',
}

/**
 * The section a *product* falls under. A product name containing "bundle"/"paket" classifies as
 * kind 'bundle', but 'bundle' is reserved for the real Bundle section, so it is folded into the
 * 'default' catch-all instead of producing a stray lowercase "bundle" heading.
 */
function productGroupKind(kind: ProductKind): ProductKind {
  return kind === 'bundle' ? 'default' : kind
}

/** A group of catalog cards. `key` is the ProductKind, but only a stable string is required. */
interface CatalogGroup { key: string, label: string, items: { name: string, kinds: ProductKind[], price: number | null }[] }

/**
 * Groups POS catalog entries into ordered sections: one per ProductKind that actually has
 * entries, in KIND_RULES order, with the catch-all 'default' section ("Lainnya") last.
 */
function groupByKind(entries: { name: string, kinds: ProductKind[], price: number | null }[]): CatalogGroup[] {
  const byKind = new Map<ProductKind, CatalogGroup['items']>()
  for (const entry of entries) {
    const kind = productGroupKind(entry.kinds[0] ?? 'default')
    const list = byKind.get(kind)
    if (list) list.push(entry)
    else byKind.set(kind, [entry])
  }
  return KIND_RULES
    .filter(rule => byKind.has(rule.kind))
    .map(rule => ({ key: rule.kind, label: KIND_GROUP_LABEL[rule.kind] ?? 'Lainnya', items: byKind.get(rule.kind)! }))
    .concat(byKind.has('default') ? [{ key: 'default', label: 'Lainnya', items: byKind.get('default')! }] : [])
}

function PesananTab({ brand, onError }: { brand: string, onError: (text: string) => void }) {
  const narrow = useNarrow()
  const [cartOpen, setCartOpen] = useState(false)
  const draft = useSyncExternalStore(posDraftStore.subscribe, posDraftStore.get)
  const lines = draft.lines
  const diskon = draft.diskon
  const ongkir = draft.ongkir
  const diskonOngkir = draft.diskonOngkir
  const biaya = draft.biaya
  const paymentMethod = draft.paymentMethod
  const search = draft.search
  const filter = draft.filter
  const [products, setProducts] = useState<Product[]>([])
  const [bundles, setBundles] = useState<Bundle[]>([])
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let ignore = false
    getCatalog(brand).then(catalog => {
      if (ignore) return
      setProducts(catalog.products)
      setBundles(catalog.bundles)
    }).catch(e => onError(`Gagal memuat katalog: ${errorText(e)}`))
    return () => { ignore = true }
  }, [brand])

  /** De-dups by name: clicking a card already in the cart bumps that line instead of adding a row. */
  function addProductCard(p: Product) {
    posDraftStore.update(prev => ({
      ...prev,
      lines: (() => {
        const existing = prev.lines.find(l => l.kind === 'product' && l.name === p.name)
        if (existing) return prev.lines.map(l => l === existing ? { ...l, qty: l.qty + 1 } : l)
        const priceByTier: Partial<Record<PriceTier, number | null>> = {}
        for (const t of PRICE_TIERS) priceByTier[t.id] = (p as any)[t.id] ?? null
        return [...prev.lines, {
          id: nextCartLineId(), kind: 'product', name: p.name, qty: 1,
          unitPrice: p.end_user_price ?? 0, kinds: [classifyProduct(p.name)], priceByTier,
          tier: 'end_user_price', tierEmpty: p.end_user_price == null,
        }]
      })(),
    }))
    setCopied(false)
  }

  function addBundleCard(b: Bundle) {
    posDraftStore.update(prev => ({
      ...prev,
      lines: (() => {
        const existing = prev.lines.find(l => l.kind === 'bundle' && l.name === b.name)
        if (existing) return prev.lines.map(l => l === existing ? { ...l, qty: l.qty + 1 } : l)
        const items = b.items
        const itemNames = items.map(i => i.product_name)
        return [...prev.lines, {
          id: nextCartLineId(), kind: 'bundle', name: b.name, qty: 1,
          unitPrice: b.total_price,
          kinds: items.length > 0 ? classifyBundleItems(itemNames) : ['bundle'],
          // "Harga normal (referensi)" is the sum of the bundle's *component* rows, not its
          // package price — the package price is what is charged, not what it would cost apart.
          originalTotal: sumBundleOriginalPrice(items.map(i => ({ display_price: i.display_price, qty: i.qty }))),
        }]
      })(),
    }))
    setCopied(false)
  }

  function removeLine(id: number) {
    posDraftStore.update(prev => ({ ...prev, lines: prev.lines.filter(l => l.id !== id) }))
    setCopied(false)
  }

  function changeQty(lineId: number, qty: number) {
    posDraftStore.update(prev => ({ ...prev, lines: prev.lines.map(l => l.id === lineId ? { ...l, qty } : l) }))
    setCopied(false)
  }

  function changePrice(lineId: number, price: number) {
    posDraftStore.update(prev => ({ ...prev, lines: prev.lines.map(l => l.id === lineId ? { ...l, unitPrice: price } : l) }))
    setCopied(false)
  }

  function changeTier(lineId: number, tier: PriceTier) {
    posDraftStore.update(prev => ({
      ...prev,
      lines: prev.lines.map(l => {
        if (l.id !== lineId) return l
        // Blank (0) when the tier has no catalog price, and flag it so the line can say so.
        return { ...l, tier, tierEmpty: (l.priceByTier?.[tier] == null), unitPrice: l.priceByTier?.[tier] ?? 0 }
      }),
    }))
    setCopied(false)
  }

  function handleReset() {
    setCopied(false)
    posDraftStore.update(prev => ({
      ...prev,
      lines: [], diskon: '0', ongkir: '0', diskonOngkir: '0', biaya: '0', paymentMethod: 'Transfer',
    }))
  }

  // Shared construction path for both the live preview and the copied text — only the
  // `now` argument differs between the two call sites below.
  function buildRecap(now: Date) {
    return buildOrderRecapText({
      brand,
      paymentMethod,
      items: lines.map(l => ({ name: l.name, qty: l.qty, lineTotal: l.unitPrice * l.qty })),
      diskon: parseNonNegative(diskon, 0),
      ongkir: parseNonNegative(ongkir, 0),
      diskonOngkir: parseNonNegative(diskonOngkir, 0),
      biayaPenanganan: parseNonNegative(biaya, 0),
      now,
    })
  }

  // Preview is fine using render time — it just needs to look right on screen.
  const recapText = buildRecap(new Date())

  async function handleCopy() {
    // Regenerate with a fresh clock read instead of reusing recapText: recapText is only as
    // current as the last render, so copying it verbatim can stamp the recap with a stale
    // time if the user pauses before hitting Copy.
    const freshText = buildRecap(new Date())
    await navigator.clipboard.writeText(freshText)
    setCopied(true)
  }

  // Display-only mirror of the recap's arithmetic. The recap text stays the source of truth.
  // diskonOngkir is capped at ongkir exactly as buildOrderRecapText does (a shipping discount
  // can cancel the shipping fee, never pay toward the goods) so the on-screen Total can never
  // disagree with the copied recap.
  const ongkirVal = parseNonNegative(ongkir, 0)
  const total = lines.reduce((s, l) => s + l.unitPrice * l.qty, 0)
    - parseNonNegative(diskon, 0)
    + ongkirVal
    - Math.min(parseNonNegative(diskonOngkir, 0), ongkirVal)
    + parseNonNegative(biaya, 0)

  const q = search.trim().toLowerCase()
  const matches = (name: string) => q === '' || name.toLowerCase().includes(q)

  const productEntries = products
    .filter(p => filter !== 'bundle' && matches(p.name))
    .map(p => ({ name: p.name, kinds: [classifyProduct(p.name)] as ProductKind[], price: p.end_user_price }))

  // Bundles are grouped under a single "Bundle" heading — classifyBundleItems only picks the icon.
  const bundleEntries = bundles
    .filter(b => filter !== 'produk' && matches(b.name))
    .map(b => {
      const itemNames = b.items.map(i => i.product_name)
      return {
        name: b.name,
        kinds: (itemNames.length > 0 ? classifyBundleItems(itemNames) : ['bundle']) as ProductKind[],
        price: b.total_price,
      }
    })

  const productGroups = groupByKind(productEntries)
  const nothingMatches = productEntries.length === 0 && bundleEntries.length === 0
  // Three distinct empty states, not one: an empty catalog, a filter that excluded everything,
  // and a search with no hits. Only the last should quote the search term (spec § Kasus tepi).
  const catalogEmpty = products.length + bundles.length === 0
  const emptyMessage = catalogEmpty
    ? 'Belum ada produk untuk brand ini.'
    : q !== ''
      ? `Tidak ada yang cocok dengan '${search.trim()}'.`
      : 'Tidak ada produk pada kategori ini.'

  const totalQty = lines.reduce((s, l) => s + l.qty, 0)

  const cartPanels = (
    <>
      <div style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 style={{ fontSize: 15, fontWeight: 600, color: 'var(--color-text-primary)', margin: 0 }}>
          KERANJANG ({lines.length} item)
        </h2>

        {lines.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>
            {narrow ? 'Belum ada item. Ketuk produk di katalog untuk menambah.' : 'Belum ada item. Klik produk di kanan.'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {lines.map(l => (
              <PosCartLine
                key={l.id}
                line={l}
                onQtyChange={qty => changeQty(l.id, qty)}
                onTierChange={tier => changeTier(l.id, tier)}
                onPriceChange={price => changePrice(l.id, price)}
                onRemove={() => removeLine(l.id)}
              />
            ))}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
          <div>
            <label style={labelStyle}>Diskon Barang</label>
            <input type="number" min={0} value={diskon} onChange={e => { posDraftStore.update(prev => ({ ...prev, diskon: e.target.value })); setCopied(false) }} style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Ongkir</label>
            <input type="number" min={0} value={ongkir} onChange={e => { posDraftStore.update(prev => ({ ...prev, ongkir: e.target.value })); setCopied(false) }} style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Diskon Ongkir</label>
            <input type="number" min={0} value={diskonOngkir} onChange={e => { posDraftStore.update(prev => ({ ...prev, diskonOngkir: e.target.value })); setCopied(false) }} style={inputStyle} />
            <button
              type="button"
              onClick={() => { posDraftStore.update(prev => ({ ...prev, diskonOngkir: ongkir })); setCopied(false) }}
              style={{
                marginTop: 4, border: 'none', background: 'transparent', padding: 0, cursor: 'pointer',
                fontFamily: 'inherit', fontSize: 11, color: 'var(--color-primary)',
              }}
            >Gratis ongkir</button>
          </div>
          <div>
            <label style={labelStyle}>Biaya Penanganan (COD)</label>
            <input type="number" min={0} value={biaya} onChange={e => { posDraftStore.update(prev => ({ ...prev, biaya: e.target.value })); setCopied(false) }} style={inputStyle} />
          </div>
        </div>
      </div>

      <div style={{ ...cardStyle, padding: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)' }}>
            Total: {formatRupiah(total)}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={handleReset} style={ghostBtnStyle}>Reset</button>
            <button onClick={handleCopy} disabled={lines.length === 0} style={{ ...primaryBtnStyle, opacity: lines.length === 0 ? 0.6 : 1 }}>
              {copied ? 'Tersalin!' : 'Copy Teks WA'}
            </button>
          </div>
        </div>
        <pre style={{
          margin: 0, padding: 14, background: 'var(--color-surface-alt)', borderRadius: 10, fontSize: 12,
          fontFamily: 'inherit', whiteSpace: 'pre-wrap', color: 'var(--color-text-primary)',
        }}>{recapText}</pre>
      </div>
    </>
  )

  const catalogPanel = (
    <div style={{ flex: '1', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ width: narrow ? '100%' : 200 }}>
          <label style={labelStyle}>Metode Pembayaran</label>
          <Select value={paymentMethod} onChange={v => { posDraftStore.update(prev => ({ ...prev, paymentMethod: v as 'Transfer' | 'COD' })); setCopied(false) }} style={{ width: '100%', height: narrow ? 44 : undefined }}>
            <option value="Transfer">Transfer</option>
            <option value="COD">COD</option>
          </Select>
        </div>

        <input
          value={search}
          onChange={e => posDraftStore.update(prev => ({ ...prev, search: e.target.value }))}
          placeholder="Cari produk atau bundle..."
          style={{ ...inputStyle, height: narrow ? 44 : undefined }}
        />

        <div style={{ display: 'flex', gap: 6 }}>
          {([['semua', 'Semua'], ['produk', 'Produk'], ['bundle', 'Bundle']] as const).map(([id, label]) => (
            <button key={id} onClick={() => posDraftStore.update(prev => ({ ...prev, filter: id }))} style={{
              padding: narrow ? '0 14px' : '7px 14px', minHeight: narrow ? 40 : undefined, borderRadius: 8, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: 600,
              border: '1px solid var(--color-border)',
              background: filter === id ? 'var(--color-primary)' : 'var(--color-surface)',
              color: filter === id ? '#fff' : 'var(--color-text-primary)',
            }}>{label}</button>
          ))}
        </div>
      </div>

      {nothingMatches ? (
        <div style={{ ...cardStyle, padding: 20, fontSize: 13, color: 'var(--color-text-muted)' }}>
          {emptyMessage}
        </div>
      ) : (
        <>
          {productGroups.map(group => (
            <div key={group.key}>
              <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-secondary)', margin: '0 0 8px' }}>{group.label}</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
                {group.items.map(item => (
                  <PosProductCard
                    key={item.name}
                    name={item.name}
                    kinds={item.kinds}
                    price={item.price}
                    onClick={() => {
                      const p = products.find(pp => pp.name === item.name)
                      if (p) addProductCard(p)
                    }}
                  />
                ))}
              </div>
            </div>
          ))}

          {bundleEntries.length > 0 && (
            <div>
              <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-secondary)', margin: '0 0 8px' }}>Bundle</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
                {bundleEntries.map(item => (
                  <PosProductCard
                    key={item.name}
                    name={item.name}
                    kinds={item.kinds}
                    price={item.price}
                    onClick={() => {
                      const b = bundles.find(bb => bb.name === item.name)
                      if (b) addBundleCard(b)
                    }}
                  />
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )

  if (narrow) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {catalogPanel}

        {/* Bar keranjang menempel di bawah area gulir (di atas nav bar bawah). */}
        <button
          type="button"
          onClick={() => setCartOpen(true)}
          aria-label={`Buka keranjang, ${totalQty} item, total ${formatRupiah(total)}`}
          style={{
            position: 'sticky', bottom: 0, zIndex: 20, width: '100%', minHeight: 56,
            padding: '10px 14px', borderRadius: 14, border: 'none', cursor: 'pointer', fontFamily: 'inherit',
            background: 'var(--color-primary)', color: '#FFFFFF',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
            boxShadow: '0 6px 18px rgba(15, 23, 42, 0.22)',
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <ShoppingCart size={18} style={{ flexShrink: 0 }} />
            <span style={{ textAlign: 'left', minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 12, opacity: 0.9 }}>Keranjang · {totalQty} item</span>
              <span style={{ display: 'block', fontSize: 15, fontWeight: 700 }}>{formatRupiah(total)}</span>
            </span>
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 13, fontWeight: 700, flexShrink: 0 }}>
            Buka <ChevronUp size={16} />
          </span>
        </button>

        {cartOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Keranjang POS"
            onClick={() => setCartOpen(false)}
            style={{
              position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15, 23, 42, 0.5)',
              display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
            }}
          >
            <div
              onClick={e => e.stopPropagation()}
              style={{
                width: '100%', maxWidth: 560, maxHeight: '88dvh', display: 'flex', flexDirection: 'column',
                background: 'var(--color-bg)', borderRadius: '20px 20px 0 0', overflow: 'hidden',
                paddingBottom: 'env(safe-area-inset-bottom)',
              }}
            >
              <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '12px 16px', background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)',
                flexShrink: 0,
              }}>
                <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                  Keranjang ({totalQty} item)
                </span>
                <button
                  type="button"
                  onClick={() => setCartOpen(false)}
                  aria-label="Tutup keranjang"
                  style={{
                    width: 44, height: 44, marginRight: -8, border: 'none', borderRadius: 10,
                    background: 'transparent', color: 'var(--color-text-secondary)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
                  }}
                >
                  <X size={20} />
                </button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
                {cartPanels}
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', flexDirection: 'row' }}>
      <div style={{ flex: '0 0 35%', position: 'sticky', top: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        {cartPanels}
      </div>
      {catalogPanel}
    </div>
  )
}
