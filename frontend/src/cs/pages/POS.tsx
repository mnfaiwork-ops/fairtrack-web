import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  Plus, Upload, Download, ShoppingCart, ChevronUp, X, Search,
  Pencil, Check, RotateCcw, Image as ImageIcon,
} from 'lucide-react'
import { getActiveBrand, subscribeActiveBrand } from '../../lib/brandStore'
import {
  getCatalog, getCachedCatalog, addProduct, updateProduct, deactivateProduct, readCatalogFile, importCatalog,
  addBundle, updateBundle, deactivateBundle, uploadPosImage,
  type Product, type ProductInput, type Bundle, type BundleInput,
} from '../lib/posQueries'
import {
  formatRupiah, sumBundleOriginalPrice, buildOrderRecapText, parseNonNegative,
  calculateAutoCodFee, resolveTierPrice, PRICE_TIERS, type PriceTier, type TierPrices,
} from '../lib/posPure'
import { classifyProduct, classifyBundleItems } from '../lib/posIcons'
import { exportCatalogTemplate } from '../lib/posTemplate'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle, labelStyle } from '../../lib/styles'
import Select from '../../components/Select'
import PosProductCard, { BundleCollage, kindToIcon } from '../components/PosProductCard'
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

function brandPalette(brand: string): { accent: string, subtle: string } {
  if (brand === 'amura') return { accent: 'var(--color-ws-amura)', subtle: 'var(--color-ws-amura-subtle)' }
  if (brand === 'reglow') return { accent: 'var(--color-ws-reglow)', subtle: 'var(--color-ws-reglow-subtle)' }
  return { accent: 'var(--color-primary)', subtle: 'var(--color-primary-subtle)' }
}

function errorText(e: unknown): string {
  if (e instanceof Error) return e.message
  return String(e)
}

type Notice = { text: string, tone: 'info' | 'warning' | 'error' }
const NOTICE_COLOR: Record<Notice['tone'], string> = {
  info: 'var(--color-text-secondary)',
  warning: 'var(--color-warning-text)',
  error: 'var(--color-danger-text)',
}

const EMPTY_TIER_PRICES: TierPrices = {
  display_price: null, end_user_price: null,
  level_1: null, level_2: null, level_3: null, level_4: null, level_5: null,
}

const ALL_PRICE_COLS: { key: keyof TierPrices, label: string, short: string }[] = [
  { key: 'display_price', label: 'Display Price', short: 'Display' },
  { key: 'end_user_price', label: 'End User Price', short: 'End User' },
  { key: 'level_1', label: 'Level 1', short: 'L1' },
  { key: 'level_2', label: 'Level 2', short: 'L2' },
  { key: 'level_3', label: 'Level 3', short: 'L3' },
  { key: 'level_4', label: 'Level 4', short: 'L4' },
  { key: 'level_5', label: 'Level 5', short: 'L5' },
]

function extractTierMap(item: TierPrices): Partial<Record<PriceTier, number | null>> {
  return {
    end_user_price: item.end_user_price,
    level_1: item.level_1,
    level_2: item.level_2,
    level_3: item.level_3,
    level_4: item.level_4,
    level_5: item.level_5,
  }
}

export default function POS() {
  const narrow = useNarrow()
  const draft = useSyncExternalStore(posDraftStore.subscribe, posDraftStore.get)
  const tab = draft.tab
  const setTab = (next: Tab) => posDraftStore.update(prev => ({ ...prev, tab: next }))
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand) ?? ''
  const initialCache = brand ? getCachedCatalog(brand) : null
  const [products, setProducts] = useState<Product[]>(initialCache?.products ?? [])
  const [bundles, setBundles] = useState<Bundle[]>(initialCache?.bundles ?? [])
  const [loading, setLoading] = useState(!initialCache)
  const [uploading, setUploading] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [catalogVersion, setCatalogVersion] = useState(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const notifyError = (text: string) => setNotice({ text, tone: 'error' })

  const palette = brandPalette(brand)

  useEffect(() => {
    if (!brand) return
    let alive = true
    const cached = getCachedCatalog(brand)
    if (cached) {
      setProducts(cached.products)
      setBundles(cached.bundles)
      setLoading(false)
    } else {
      setLoading(true)
    }
    getCatalog(brand)
      .then(res => {
        if (!alive) return
        setProducts(res.products)
        setBundles(res.bundles)
      })
      .catch(e => { if (alive) notifyError(`Gagal memuat katalog: ${errorText(e)}`) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [brand, catalogVersion])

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
      {/* Header POS + Sub-Tabs */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: narrow ? 18 : 20, fontWeight: 700, color: 'var(--color-text-primary)' }}>
            POS &amp; Katalog {brandLabel(brand)}
          </h1>
          <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--color-text-secondary)' }}>
            Harga level SKU &amp; bundle · hitung otomatis biaya COD 3,33%
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', width: narrow ? '100%' : 'auto' }}>
          {narrow ? (
            <div style={{ width: '100%' }}>
              <MSegmented
                label="Tab POS"
                value={tab}
                onChange={setTab}
                options={[
                  { value: 'pesanan', label: 'Pesanan' },
                  { value: 'produk', label: `Produk (${products.length})` },
                  { value: 'bundle', label: `Bundle (${bundles.length})` },
                ]}
              />
            </div>
          ) : (
            <div style={{
              display: 'inline-flex', gap: 2, padding: 3, borderRadius: 10,
              background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)',
            }}>
              {TABS.map(t => {
                const active = tab === t.id
                const suffix = t.id === 'produk' ? ` (${products.length})` : t.id === 'bundle' ? ` (${bundles.length})` : ''
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    style={{
                      border: active ? '1px solid var(--color-border)' : '1px solid transparent',
                      background: active ? 'var(--color-surface)' : 'transparent',
                      color: active ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                      fontWeight: active ? 600 : 500, fontSize: 12, padding: '6px 12px', borderRadius: 7,
                      cursor: 'pointer', fontFamily: 'inherit', boxShadow: active ? 'var(--shadow-sm)' : 'none',
                    }}
                  >
                    {t.label}{suffix}
                  </button>
                )
              })}
            </div>
          )}

          {tab !== 'pesanan' && (
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={exportCatalogTemplate} style={ghostBtnStyle}>
                <Download size={15} /> Template
              </button>
              <button type="button" onClick={() => fileInput.current?.click()} disabled={uploading} style={{ ...ghostBtnStyle, opacity: uploading ? 0.6 : 1 }}>
                <Upload size={15} /> {uploading ? 'Mengunggah...' : 'Upload .xlsx'}
              </button>
              <input ref={fileInput} type="file" accept=".xlsx,.xls" hidden onChange={e => {
                const picked = e.target.files?.[0]
                e.target.value = ''
                if (picked) handleCatalogUpload(picked)
              }} />
            </div>
          )}
        </div>
      </div>

      {notice && (
        <div style={{
          ...cardStyle, padding: '10px 14px', fontSize: 12, whiteSpace: 'pre-line',
          color: NOTICE_COLOR[notice.tone], display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10,
        }}>
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'inherit', padding: 2 }}>
            <X size={14} />
          </button>
        </div>
      )}

      {tab === 'pesanan' && (
        <PesananTab
          brand={brand}
          products={products}
          bundles={bundles}
          loading={loading}
          palette={palette}
          narrow={narrow}
        />
      )}

      {tab === 'produk' && (
        <ProdukCatalogTab
          brand={brand}
          products={products}
          loading={loading}
          palette={palette}
          onChanged={() => setCatalogVersion(v => v + 1)}
          onError={notifyError}
        />
      )}

      {tab === 'bundle' && (
        <BundleCatalogTab
          brand={brand}
          products={products}
          bundles={bundles}
          loading={loading}
          palette={palette}
          onChanged={() => setCatalogVersion(v => v + 1)}
          onError={notifyError}
        />
      )}
    </div>
  )
}

/* ============================================================================
 * TAB 1: BUAT PESANAN (Split View Desktop + Sticky Bottom Drawer Mobile)
 * ========================================================================== */

function PesananTab({
  brand, products, bundles, loading, palette, narrow,
}: {
  brand: string
  products: Product[]
  bundles: Bundle[]
  loading: boolean
  palette: { accent: string, subtle: string }
  narrow: boolean
}) {
  const draft = useSyncExternalStore(posDraftStore.subscribe, posDraftStore.get)
  const [copied, setCopied] = useState(false)
  const [mobileCartOpen, setMobileCartOpen] = useState(false)
  const [editingCod, setEditingCod] = useState(false)

  const update = (fn: (prev: typeof draft) => typeof draft) => posDraftStore.update(fn)

  // Daftar kategori dinamis sesuai mode aktif (Produk vs Bundle Campaign)
  const categories = useMemo(() => {
    const list = draft.viewMode === 'produk' ? products : bundles
    const counts = new Map<string, number>()
    for (const item of list) {
      const cat = item.category?.trim()
      if (cat) counts.set(cat, (counts.get(cat) ?? 0) + 1)
    }
    return [['Semua', list.length] as const, ...[...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))]
  }, [draft.viewMode, products, bundles])

  const filteredProducts = useMemo(() => {
    const q = draft.search.trim().toLowerCase()
    return products.filter(p => {
      if (draft.categoryFilter !== 'Semua' && (p.category ?? '') !== draft.categoryFilter) return false
      if (!q) return true
      return p.name.toLowerCase().includes(q)
        || (p.sku ?? '').toLowerCase().includes(q)
        || (p.category ?? '').toLowerCase().includes(q)
    })
  }, [products, draft.search, draft.categoryFilter])

  const filteredBundles = useMemo(() => {
    const q = draft.search.trim().toLowerCase()
    return bundles.filter(b => {
      if (draft.categoryFilter !== 'Semua' && (b.category ?? '') !== draft.categoryFilter) return false
      if (!q) return true
      return b.name.toLowerCase().includes(q)
        || (b.sku ?? '').toLowerCase().includes(q)
        || (b.category ?? '').toLowerCase().includes(q)
        || b.items.some(i => i.product_name.toLowerCase().includes(q))
    })
  }, [bundles, draft.search, draft.categoryFilter])

  // Qty per item di keranjang untuk highlight kartu aktif
  const qtyByKey = useMemo(() => {
    const map = new Map<string, number>()
    for (const l of draft.lines) {
      const k = `${l.kind}:${l.sourceId ?? l.name}`
      map.set(k, (map.get(k) ?? 0) + l.qty)
    }
    return map
  }, [draft.lines])

  function addProductToCart(p: Product) {
    const tierMap = extractTierMap(p)
    const price = resolveTierPrice(tierMap, draft.priceLevel)
    const key = `product:${p.id}`
    update(prev => {
      const existing = prev.lines.find(l => `${l.kind}:${l.sourceId ?? l.name}` === key)
      if (existing) {
        return { ...prev, lines: prev.lines.map(l => l.id === existing.id ? { ...l, qty: l.qty + 1 } : l) }
      }
      return {
        ...prev,
        lines: [...prev.lines, {
          id: nextCartLineId(),
          sourceId: p.id,
          kind: 'product',
          name: p.name,
          sku: p.sku,
          imagePath: p.image_path,
          qty: 1,
          unitPrice: price ?? 0,
          kinds: [classifyProduct(p.name)],
          priceByTier: tierMap,
          tier: prev.priceLevel,
          tierEmpty: price == null,
        }],
      }
    })
  }

  function addBundleToCart(b: Bundle) {
    const tierMap = extractTierMap(b)
    const price = resolveTierPrice(tierMap, draft.priceLevel, b.total_price)
    const key = `bundle:${b.id}`
    const thumb = b.image_path ?? b.items.find(i => i.product_image_path)?.product_image_path ?? null
    const originalTotal = b.display_price ?? sumBundleOriginalPrice(b.items)
    update(prev => {
      const existing = prev.lines.find(l => `${l.kind}:${l.sourceId ?? l.name}` === key)
      if (existing) {
        return { ...prev, lines: prev.lines.map(l => l.id === existing.id ? { ...l, qty: l.qty + 1 } : l) }
      }
      return {
        ...prev,
        lines: [...prev.lines, {
          id: nextCartLineId(),
          sourceId: b.id,
          kind: 'bundle',
          name: b.name,
          sku: b.sku,
          imagePath: thumb,
          qty: 1,
          unitPrice: price ?? b.total_price,
          kinds: classifyBundleItems(b.items.map(i => i.product_name)),
          priceByTier: tierMap,
          originalTotal,
          tier: prev.priceLevel,
          tierEmpty: price == null,
        }],
      }
    })
  }

  function handlePriceLevelChange(nextTier: PriceTier) {
    update(prev => ({
      ...prev,
      priceLevel: nextTier,
      lines: prev.lines.map(l => {
        if (!l.priceByTier) return { ...l, tier: nextTier }
        const nextPrice = resolveTierPrice(l.priceByTier, nextTier, l.kind === 'bundle' ? l.unitPrice : null)
        return {
          ...l,
          tier: nextTier,
          unitPrice: nextPrice ?? 0,
          tierEmpty: nextPrice == null,
        }
      }),
    }))
  }

  function handlePaymentMethodChange(method: 'Transfer' | 'COD') {
    setEditingCod(false)
    update(prev => ({
      ...prev,
      paymentMethod: method,
      codFeeManual: false,
      biaya: method === 'Transfer' ? '0' : prev.biaya,
    }))
  }

  // Kalkulasi subtotal, ongkir bersih, auto COD fee 3,33% gross-up, dan total
  const subtotal = draft.lines.reduce((s, l) => s + l.unitPrice * l.qty, 0)
  const totalQty = draft.lines.reduce((s, l) => s + l.qty, 0)
  const diskon = parseNonNegative(draft.diskon, 0)
  const ongkir = parseNonNegative(draft.ongkir, 0)
  const diskonOngkir = Math.min(parseNonNegative(draft.diskonOngkir, 0), ongkir)
  const ongkirNet = ongkir - diskonOngkir
  const baseBeforeCod = Math.max(0, subtotal - diskon + ongkirNet)
  const autoCodFee = draft.paymentMethod === 'COD' ? calculateAutoCodFee(baseBeforeCod) : 0
  const effectiveBiaya = draft.paymentMethod === 'COD'
    ? (draft.codFeeManual ? parseNonNegative(draft.biaya, 0) : autoCodFee)
    : parseNonNegative(draft.biaya, 0)
  const grandTotal = baseBeforeCod + effectiveBiaya

  async function handleCopyRecap() {
    if (draft.lines.length === 0) return
    const text = buildOrderRecapText({
      brand,
      paymentMethod: draft.paymentMethod,
      items: draft.lines.map(l => ({ name: l.name, qty: l.qty, lineTotal: l.unitPrice * l.qty })),
      diskon,
      ongkir,
      diskonOngkir,
      biayaPenanganan: effectiveBiaya,
      now: new Date(),
    })
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt('Salin ringkasan pesanan:', text)
    }
  }

  function handleResetCart() {
    setEditingCod(false)
    update(prev => ({
      ...prev,
      lines: [],
      diskon: '0',
      ongkir: '0',
      diskonOngkir: '0',
      biaya: '0',
      codFeeManual: false,
    }))
  }

  const cartPanel = (
    <div style={{
      ...cardStyle,
      padding: 0,
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
      position: narrow ? 'static' : 'sticky',
      top: 16,
      maxHeight: narrow ? '82vh' : 'calc(100vh - 110px)',
    }}>
      {/* Cart Header & Controls */}
      <div style={{ padding: '16px 18px 14px', borderBottom: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)' }}>Keranjang Pesanan</span>
            <span style={{
              fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 99,
              background: palette.subtle, color: palette.accent,
            }}>
              {totalQty} item
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {draft.lines.length > 0 && (
              <button
                type="button"
                onClick={handleResetCart}
                style={{ border: 'none', background: 'transparent', color: 'var(--color-danger-text)', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Reset
              </button>
            )}
            {narrow && (
              <button type="button" onClick={() => setMobileCartOpen(false)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-secondary)' }}>
                <X size={18} />
              </button>
            )}
          </div>
        </div>

        {/* Tier & Payment Row */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 10, alignItems: 'end' }}>
          <div>
            <label style={{ ...labelStyle, fontSize: 10, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
              Level Harga (SKU &amp; Bundle)
            </label>
            <Select
              value={draft.priceLevel}
              onChange={v => handlePriceLevelChange(v as PriceTier)}
            >
              {PRICE_TIERS.map(t => (
                <option key={t.id} value={t.id}>
                  {t.id === 'end_user_price' ? 'End User (Konsumen)' : `Reseller ${t.label}`}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label style={{ ...labelStyle, fontSize: 10, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
              Pembayaran
            </label>
            <div style={{
              display: 'inline-flex', padding: 3, borderRadius: 8,
              background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)',
            }}>
              {(['Transfer', 'COD'] as const).map(m => {
                const active = draft.paymentMethod === m
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => handlePaymentMethodChange(m)}
                    style={{
                      border: 'none', borderRadius: 6, padding: '5px 10px', fontSize: 12,
                      fontWeight: active ? 600 : 500, cursor: 'pointer', fontFamily: 'inherit',
                      background: active ? 'var(--color-primary)' : 'transparent',
                      color: active ? '#FFFFFF' : 'var(--color-text-secondary)',
                    }}
                  >
                    {m}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Cart Items List */}
      <div style={{
        flex: 1, overflowY: 'auto', padding: 14, background: 'var(--color-bg)',
        display: 'flex', flexDirection: 'column', gap: 8, minHeight: 140,
      }}>
        {draft.lines.length === 0 ? (
          <div style={{
            margin: 'auto', textAlign: 'center', padding: '24px 12px',
            color: 'var(--color-text-muted)', fontSize: 12,
          }}>
            <ShoppingCart size={28} style={{ opacity: 0.4, marginBottom: 6 }} />
            <div>Klik produk atau bundle di sebelah kiri untuk menambahkan ke keranjang.</div>
          </div>
        ) : (
          draft.lines.map(line => (
            <PosCartLine
              key={line.id}
              line={line}
              brandAccent={palette.accent}
              onQtyChange={qty => update(prev => ({ ...prev, lines: prev.lines.map(l => l.id === line.id ? { ...l, qty } : l) }))}
              onPriceChange={unitPrice => update(prev => ({ ...prev, lines: prev.lines.map(l => l.id === line.id ? { ...l, unitPrice, tierEmpty: false } : l) }))}
              onRemove={() => update(prev => ({ ...prev, lines: prev.lines.filter(l => l.id !== line.id) }))}
            />
          ))
        )}
      </div>

      {/* Cart Summary Footer */}
      <div style={{
        padding: '14px 18px 18px', borderTop: '1px solid var(--color-border)',
        background: 'var(--color-surface)', display: 'flex', flexDirection: 'column', gap: 10,
      }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
          <div>
            <label style={{ ...labelStyle, fontSize: 10, textTransform: 'uppercase' }}>Diskon (Rp)</label>
            <input
              type="number" min={0} value={draft.diskon === '0' ? '' : draft.diskon} placeholder="0"
              onChange={e => update(prev => ({ ...prev, diskon: e.target.value || '0' }))}
              style={{ ...inputStyle, fontFamily: "'JetBrains Mono', monospace", fontSize: 12, padding: '6px 8px' }}
            />
          </div>
          <div>
            <label style={{ ...labelStyle, fontSize: 10, textTransform: 'uppercase' }}>Ongkir (Rp)</label>
            <input
              type="number" min={0} value={draft.ongkir === '0' ? '' : draft.ongkir} placeholder="0"
              onChange={e => update(prev => ({ ...prev, ongkir: e.target.value || '0' }))}
              style={{ ...inputStyle, fontFamily: "'JetBrains Mono', monospace", fontSize: 12, padding: '6px 8px' }}
            />
          </div>
          <div>
            <label style={{ ...labelStyle, fontSize: 10, textTransform: 'uppercase' }}>Pot. Ongkir</label>
            <input
              type="number" min={0} value={draft.diskonOngkir === '0' ? '' : draft.diskonOngkir} placeholder="0"
              onChange={e => update(prev => ({ ...prev, diskonOngkir: e.target.value || '0' }))}
              style={{ ...inputStyle, fontFamily: "'JetBrains Mono', monospace", fontSize: 12, padding: '6px 8px' }}
            />
          </div>
        </div>

        {/* Auto COD Fee Banner */}
        {draft.paymentMethod === 'COD' ? (
          <div style={{
            borderRadius: 8, padding: '8px 12px',
            background: 'var(--color-success-subtle)',
            border: '1px solid var(--color-success)',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
          }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-success-text)' }}>
                  Biaya COD (3,33% gross-up)
                </span>
                <span style={{
                  fontSize: 9, fontWeight: 700, padding: '1px 5px', borderRadius: 4,
                  background: draft.codFeeManual ? 'var(--color-warning)' : 'var(--color-success)',
                  color: '#FFFFFF',
                }}>
                  {draft.codFeeManual ? 'MANUAL' : 'AUTO'}
                </span>
              </div>
              <span style={{ fontSize: 10, color: 'var(--color-success-text)', opacity: 0.85 }}>
                3% + PPN 11% · {draft.codFeeManual ? 'diubah manual' : 'klik nilai untuk ubah manual'}
              </span>
            </div>

            {editingCod ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <input
                  type="number"
                  min={0}
                  autoFocus
                  value={draft.codFeeManual ? draft.biaya : String(autoCodFee)}
                  onChange={e => update(prev => ({ ...prev, codFeeManual: true, biaya: e.target.value || '0' }))}
                  onBlur={() => setEditingCod(false)}
                  onKeyDown={e => { if (e.key === 'Enter') setEditingCod(false) }}
                  style={{
                    width: 86, fontSize: 12, padding: '3px 6px', borderRadius: 6,
                    border: '1px solid var(--color-success)', fontFamily: "'JetBrains Mono', monospace",
                    background: 'var(--color-surface)', color: 'var(--color-text-primary)',
                  }}
                />
                {draft.codFeeManual && (
                  <button
                    type="button"
                    title="Kembalikan ke Auto 3,33%"
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => { update(prev => ({ ...prev, codFeeManual: false, biaya: '0' })); setEditingCod(false) }}
                    style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-success-text)', padding: 2 }}
                  >
                    <RotateCcw size={13} />
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingCod(true)}
                title="Klik untuk ubah biaya COD manual"
                style={{
                  border: 'none', background: 'transparent', cursor: 'pointer', padding: 2,
                  fontSize: 13, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace",
                  color: 'var(--color-success-text)', display: 'inline-flex', alignItems: 'center', gap: 4,
                }}
              >
                {formatRupiah(effectiveBiaya)}
                <Pencil size={11} />
              </button>
            )}
          </div>
        ) : (
          <div style={{
            borderRadius: 8, padding: '7px 12px',
            background: 'var(--color-bg)', border: '1px solid var(--color-border)',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11,
          }}>
            <span style={{ color: 'var(--color-text-secondary)' }}>Metode Transfer · Tanpa biaya COD</span>
            <span style={{ fontFamily: "'JetBrains Mono', monospace", fontWeight: 600, color: 'var(--color-success-text)' }}>Rp 0</span>
          </div>
        )}

        {/* Summary Lines */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-text-secondary)' }}>
            <span>Subtotal ({totalQty} item)</span>
            <span style={{ fontFamily: "'JetBrains Mono', monospace", color: 'var(--color-text-primary)' }}>{formatRupiah(subtotal)}</span>
          </div>
          {diskon > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-text-secondary)' }}>
              <span>Diskon Produk</span>
              <span style={{ fontFamily: "'JetBrains Mono', monospace", color: 'var(--color-danger-text)' }}>-{formatRupiah(diskon)}</span>
            </div>
          )}
          {ongkir > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-text-secondary)' }}>
              <span>Ongkir Bersih{diskonOngkir > 0 ? ` (${formatRupiah(ongkir)} − ${formatRupiah(diskonOngkir)})` : ''}</span>
              <span style={{ fontFamily: "'JetBrains Mono', monospace", color: 'var(--color-text-primary)' }}>{formatRupiah(ongkirNet)}</span>
            </div>
          )}
          <div style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            paddingTop: 8, marginTop: 4, borderTop: '1px solid var(--color-border)',
          }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>
              Total {draft.paymentMethod === 'COD' ? 'Tagihan COD' : 'Transfer'}
            </span>
            <span style={{ fontSize: 18, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", color: 'var(--color-primary)' }}>
              {formatRupiah(grandTotal)}
            </span>
          </div>
        </div>

        <button
          type="button"
          disabled={draft.lines.length === 0}
          onClick={handleCopyRecap}
          style={{
            ...primaryBtnStyle,
            width: '100%', justifyContent: 'center', padding: '10px 16px', fontSize: 13,
            opacity: draft.lines.length === 0 ? 0.5 : 1,
          }}
        >
          {copied ? <><Check size={16} /> Ringkasan Disalin ke Clipboard!</> : 'Salin Ringkasan Pesanan (WhatsApp)'}
        </button>
      </div>
    </div>
  )

  return (
    <div style={{
      display: 'grid',
      gridTemplateColumns: narrow ? '1fr' : 'minmax(0, 1fr) 390px',
      gap: 18,
      alignItems: 'start',
      paddingBottom: narrow ? 88 : 0,
    }}>
      {/* Left: Catalog Toolbar + Grid */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Filter Toolbar Card */}
        <div style={{ ...cardStyle, padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {/* Produk Satuan / Paket Bundling toggle */}
            <div style={{
              display: 'inline-flex', padding: 3, borderRadius: 9,
              background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)',
            }}>
              {([
                { id: 'produk', label: `Produk Satuan (${products.length})` },
                { id: 'bundle', label: `Paket Bundling (${bundles.length})` },
              ] as const).map(m => {
                const active = draft.viewMode === m.id
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => update(prev => ({ ...prev, viewMode: m.id, categoryFilter: 'Semua' }))}
                    style={{
                      border: 'none', borderRadius: 6, padding: '6px 12px', fontSize: 12,
                      fontWeight: active ? 600 : 500, cursor: 'pointer', fontFamily: 'inherit',
                      background: active ? palette.accent : 'transparent',
                      color: active ? '#FFFFFF' : 'var(--color-text-secondary)',
                    }}
                  >
                    {m.label}
                  </button>
                )
              })}
            </div>

            {/* Search Input */}
            <div style={{ position: 'relative', flex: 1, minWidth: 200 }}>
              <Search size={15} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
              <input
                type="text"
                value={draft.search}
                onChange={e => update(prev => ({ ...prev, search: e.target.value }))}
                placeholder={draft.viewMode === 'produk' ? 'Cari nama produk atau kode SKU...' : 'Cari nama bundle, campaign, atau isi SKU...'}
                style={{ ...inputStyle, paddingLeft: 32, background: 'var(--color-bg)' }}
              />
            </div>
          </div>

          {/* Category / Campaign Filter Pills */}
          {categories.length > 1 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {categories.map(([cat, count]) => {
                const active = draft.categoryFilter === cat
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => update(prev => ({ ...prev, categoryFilter: cat }))}
                    style={{
                      borderRadius: 99, padding: '4px 11px', fontSize: 11,
                      fontWeight: active ? 600 : 500, cursor: 'pointer', fontFamily: 'inherit',
                      border: `1px solid ${active ? palette.accent : 'var(--color-border)'}`,
                      background: active ? palette.subtle : 'var(--color-surface)',
                      color: active ? palette.accent : 'var(--color-text-secondary)',
                    }}
                  >
                    {cat} ({count})
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Product or Bundle Grid */}
        {loading ? (
          <div style={{ ...cardStyle, padding: 32, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>
            Memuat katalog {brandLabel(brand)}...
          </div>
        ) : draft.viewMode === 'produk' ? (
          filteredProducts.length === 0 ? (
            <div style={{ ...cardStyle, padding: 32, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>
              Tidak ada produk yang cocok dengan pencarian.
            </div>
          ) : (
            <div style={{
              display: 'grid',
              gridTemplateColumns: narrow ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fill, minmax(195px, 1fr))',
              gap: narrow ? 10 : 14,
            }}>
              {filteredProducts.map(p => (
                <PosProductCard
                  key={p.id}
                  name={p.name}
                  sku={p.sku}
                  category={p.category}
                  imagePath={p.image_path}
                  kinds={[classifyProduct(p.name)]}
                  price={resolveTierPrice(extractTierMap(p), draft.priceLevel)}
                  displayPrice={p.display_price}
                  inCartQty={qtyByKey.get(`product:${p.id}`) ?? 0}
                  brandAccent={palette.accent}
                  brandSubtle={palette.subtle}
                  compact={narrow}
                  onClick={() => addProductToCart(p)}
                />
              ))}
            </div>
          )
        ) : (
          filteredBundles.length === 0 ? (
            <div style={{ ...cardStyle, padding: 32, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>
              Belum ada paket bundle yang cocok.
            </div>
          ) : (
            <div style={{
              display: 'grid',
              gridTemplateColumns: narrow ? '1fr' : 'repeat(auto-fill, minmax(280px, 1fr))',
              gap: 14,
            }}>
              {filteredBundles.map(b => {
                const tierPrice = resolveTierPrice(extractTierMap(b), draft.priceLevel, b.total_price)
                const refDisplay = b.display_price ?? sumBundleOriginalPrice(b.items)
                const subtitle = b.items.map(i => `${i.qty}× ${i.product_name}`).join(' · ')
                const collageImages = b.items.map(i => i.product_image_path ?? '').filter(Boolean)
                return (
                  <PosProductCard
                    key={b.id}
                    isBundle
                    name={b.name}
                    sku={b.sku}
                    category={b.category}
                    subtitle={subtitle}
                    imagePath={b.image_path}
                    collageImages={collageImages}
                    kinds={classifyBundleItems(b.items.map(i => i.product_name))}
                    price={tierPrice}
                    displayPrice={refDisplay > 0 ? refDisplay : null}
                    inCartQty={qtyByKey.get(`bundle:${b.id}`) ?? 0}
                    brandAccent={palette.accent}
                    brandSubtle={palette.subtle}
                    compact={narrow}
                    onClick={() => addBundleToCart(b)}
                  />
                )
              })}
            </div>
          )
        )}
      </div>

      {/* Right: Desktop Cart Sidebar */}
      {!narrow && cartPanel}

      {/* Mobile Sticky Bottom Bar + Drawer */}
      {narrow && (
        <>
          <div style={{
            position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 40,
            background: 'var(--color-surface)', borderTop: '1px solid var(--color-border)',
            padding: '10px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
            boxShadow: '0 -4px 16px rgba(15,23,42,0.08)',
          }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: draft.paymentMethod === 'COD' ? 'var(--color-success-text)' : 'var(--color-text-secondary)' }}>
                {totalQty} item · {draft.paymentMethod}{draft.paymentMethod === 'COD' ? ' (+Auto 3,33%)' : ''}
              </span>
              <span style={{ fontSize: 16, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", color: 'var(--color-text-primary)' }}>
                {formatRupiah(grandTotal)}
              </span>
            </div>
            <button type="button" onClick={() => setMobileCartOpen(true)} style={primaryBtnStyle}>
              Lihat Keranjang <ChevronUp size={15} />
            </button>
          </div>

          {mobileCartOpen && (
            <div
              onClick={() => setMobileCartOpen(false)}
              style={{
                position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(15,23,42,0.45)',
                display: 'flex', flexDirection: 'column', justifyContent: 'flex-end',
              }}
            >
              <div onClick={e => e.stopPropagation()} style={{ maxHeight: '88vh', overflow: 'hidden' }}>
                {cartPanel}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/* ============================================================================
 * TAB 2: KATALOG PRODUK (Manual Edit + Upload Foto WebP + 7 Tier Harga)
 * ========================================================================== */

function ProdukCatalogTab({
  brand, products, loading, palette, onChanged, onError,
}: {
  brand: string
  products: Product[]
  loading: boolean
  palette: { accent: string, subtle: string }
  onChanged: () => void
  onError: (msg: string) => void
}) {
  const [editingId, setEditingId] = useState<number | 'new' | null>(null)
  const [form, setForm] = useState<ProductInput>({
    name: '', sku: null, category: null, image_path: null, ...EMPTY_TIER_PRICES,
  })
  const [saving, setSaving] = useState(false)
  const [uploadingImg, setUploadingImg] = useState(false)
  const imgInput = useRef<HTMLInputElement>(null)

  function openNew() {
    setEditingId('new')
    setForm({ name: '', sku: null, category: null, image_path: null, ...EMPTY_TIER_PRICES })
  }

  function openEdit(p: Product) {
    setEditingId(p.id)
    setForm({
      name: p.name, sku: p.sku, category: p.category, image_path: p.image_path,
      display_price: p.display_price, end_user_price: p.end_user_price,
      level_1: p.level_1, level_2: p.level_2, level_3: p.level_3, level_4: p.level_4, level_5: p.level_5,
    })
  }

  async function handleImagePick(file: File) {
    setUploadingImg(true)
    try {
      const res = await uploadPosImage(brand, file, form.sku || form.name || 'produk')
      setForm(prev => ({ ...prev, image_path: res.image_path }))
    } catch (e) {
      onError(`Gagal unggah gambar: ${errorText(e)}`)
    } finally {
      setUploadingImg(false)
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim()) return
    setSaving(true)
    try {
      if (editingId === 'new') {
        await addProduct(brand, form)
      } else if (typeof editingId === 'number') {
        await updateProduct(editingId, form)
      }
      setEditingId(null)
      onChanged()
    } catch (err) {
      onError(`Gagal menyimpan produk: ${errorText(err)}`)
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(p: Product) {
    if (!window.confirm(`Nonaktifkan produk "${p.name}" dari katalog POS?`)) return
    try {
      await deactivateProduct(p.id)
      onChanged()
    } catch (err) {
      onError(`Gagal menghapus produk: ${errorText(err)}`)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
          Edit manual di sini, unggah `.xlsx`, atau update massal lewat MCP Owner (`manage_pos_products`).
        </div>
        <button type="button" onClick={openNew} style={primaryBtnStyle}>
          <Plus size={15} /> Tambah Produk
        </button>
      </div>

      {editingId !== null && (
        <form onSubmit={handleSave} style={{ ...cardStyle, padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: 14, color: 'var(--color-text-primary)' }}>
              {editingId === 'new' ? 'Tambah Produk Baru' : 'Edit Produk'}
            </strong>
            <button type="button" onClick={() => setEditingId(null)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-secondary)' }}>
              <X size={16} />
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '84px 1fr 160px 160px', gap: 12, alignItems: 'end' }}>
            <div>
              <label style={labelStyle}>Foto WebP</label>
              <button
                type="button"
                onClick={() => imgInput.current?.click()}
                disabled={uploadingImg}
                style={{
                  width: 84, height: 84, borderRadius: 10, border: '1px dashed var(--color-border-strong)',
                  background: 'var(--color-bg)', cursor: 'pointer', overflow: 'hidden', padding: 4,
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4,
                }}
              >
                {form.image_path ? (
                  <img src={form.image_path} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                ) : (
                  <>
                    <ImageIcon size={18} style={{ color: 'var(--color-text-muted)' }} />
                    <span style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>{uploadingImg ? '...' : 'Unggah'}</span>
                  </>
                )}
              </button>
              <input ref={imgInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) handleImagePick(f)
              }} />
            </div>

            <div>
              <label style={labelStyle}>Nama Produk *</label>
              <input required value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} style={inputStyle} placeholder="Amura New Gold Serum 20ml" />
            </div>
            <div>
              <label style={labelStyle}>Kode SKU</label>
              <input value={form.sku ?? ''} onChange={e => setForm(p => ({ ...p, sku: e.target.value || null }))} style={{ ...inputStyle, fontFamily: "'JetBrains Mono', monospace" }} placeholder="AM-NGS-20" />
            </div>
            <div>
              <label style={labelStyle}>Kategori</label>
              <input value={form.category ?? ''} onChange={e => setForm(p => ({ ...p, category: e.target.value || null }))} style={inputStyle} placeholder="Serum / Moisturizer" />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10 }}>
            {ALL_PRICE_COLS.map(col => (
              <div key={col.key}>
                <label style={labelStyle}>{col.label}</label>
                <input
                  type="number" min={0}
                  value={form[col.key] ?? ''}
                  onChange={e => setForm(p => ({ ...p, [col.key]: e.target.value === '' ? null : Number(e.target.value) }))}
                  style={{ ...inputStyle, fontFamily: "'JetBrains Mono', monospace" }}
                  placeholder="0"
                />
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" onClick={() => setEditingId(null)} style={ghostBtnStyle}>Batal</button>
            <button type="submit" disabled={saving} style={primaryBtnStyle}>
              {saving ? 'Menyimpan...' : 'Simpan Produk'}
            </button>
          </div>
        </form>
      )}

      <div style={{ ...cardStyle, padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <thead>
            <tr style={{ background: 'var(--color-bg)', borderBottom: '1px solid var(--color-border)', textAlign: 'left' }}>
              <th style={{ padding: '10px 14px', fontSize: 10, fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>Produk &amp; SKU</th>
              {ALL_PRICE_COLS.map(c => (
                <th key={c.key} style={{
                  padding: '10px 10px', fontSize: 10, fontWeight: 700, textAlign: 'right', textTransform: 'uppercase',
                  color: c.key === 'end_user_price' ? 'var(--color-primary)' : 'var(--color-text-secondary)',
                }}>{c.short}</th>
              ))}
              <th style={{ padding: '10px 14px', fontSize: 10, fontWeight: 700, color: 'var(--color-text-secondary)', textAlign: 'right', textTransform: 'uppercase' }}>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={9} style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-muted)' }}>Memuat...</td></tr>
            ) : products.length === 0 ? (
              <tr><td colSpan={9} style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-muted)' }}>Belum ada produk untuk brand ini.</td></tr>
            ) : products.map(p => (
              <tr key={p.id} style={{ borderBottom: '1px solid var(--color-border)' }}>
                <td style={{ padding: '10px 14px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div style={{
                      width: 40, height: 40, borderRadius: 8, flexShrink: 0, overflow: 'hidden',
                      background: 'var(--color-bg)', border: '1px solid var(--color-border)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 3,
                    }}>
                      {p.image_path ? (
                        <img src={p.image_path} alt="" loading="lazy" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                      ) : (
                        <span style={{ color: 'var(--color-accent)' }}>{kindToIcon(classifyProduct(p.name), 18)}</span>
                      )}
                    </div>
                    <div>
                      <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{p.name}</div>
                      <div style={{ fontSize: 10, fontFamily: "'JetBrains Mono', monospace", color: palette.accent }}>
                        {[p.sku, p.category].filter(Boolean).join(' · ') || 'Belum ada SKU/kategori'}
                      </div>
                    </div>
                  </div>
                </td>
                {ALL_PRICE_COLS.map(c => (
                  <td key={c.key} style={{
                    padding: '10px 10px', textAlign: 'right', fontFamily: "'JetBrains Mono', monospace", fontSize: 11,
                    fontWeight: c.key === 'end_user_price' ? 700 : 400,
                    color: p[c.key] == null ? 'var(--color-text-muted)' : c.key === 'end_user_price' ? 'var(--color-primary)' : 'var(--color-text-primary)',
                  }}>
                    {p[c.key] != null ? p[c.key]!.toLocaleString('id-ID') : '—'}
                  </td>
                ))}
                <td style={{ padding: '10px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <button type="button" onClick={() => openEdit(p)} style={{ border: 'none', background: 'transparent', color: 'var(--color-primary)', fontWeight: 600, fontSize: 11, cursor: 'pointer', marginRight: 10 }}>
                    Edit
                  </button>
                  <button type="button" onClick={() => handleDelete(p)} style={{ border: 'none', background: 'transparent', color: 'var(--color-danger-text)', fontWeight: 600, fontSize: 11, cursor: 'pointer' }}>
                    Hapus
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/* ============================================================================
 * TAB 3: KATALOG BUNDLE (Pricing Level End User + L1-L5 + Kolase Otomatis)
 * ========================================================================== */

function BundleCatalogTab({
  brand, products, bundles, loading, palette, onChanged, onError,
}: {
  brand: string
  products: Product[]
  bundles: Bundle[]
  loading: boolean
  palette: { accent: string, subtle: string }
  onChanged: () => void
  onError: (msg: string) => void
}) {
  const [editingId, setEditingId] = useState<number | 'new' | null>(null)
  const [form, setForm] = useState<BundleInput>({
    name: '', sku: null, category: null, image_path: null, ...EMPTY_TIER_PRICES, items: [],
  })
  const [pickProductId, setPickProductId] = useState('')
  const [pickQty, setPickQty] = useState('1')
  const [saving, setSaving] = useState(false)
  const [uploadingImg, setUploadingImg] = useState(false)
  const imgInput = useRef<HTMLInputElement>(null)

  function openNew() {
    setEditingId('new')
    setForm({ name: '', sku: null, category: null, image_path: null, ...EMPTY_TIER_PRICES, items: [] })
    setPickProductId('')
    setPickQty('1')
  }

  function openEdit(b: Bundle) {
    setEditingId(b.id)
    setForm({
      name: b.name, sku: b.sku, category: b.category, image_path: b.image_path,
      display_price: b.display_price,
      end_user_price: b.end_user_price ?? b.total_price,
      level_1: b.level_1, level_2: b.level_2, level_3: b.level_3, level_4: b.level_4, level_5: b.level_5,
      items: b.items.map(i => ({ productId: i.product_id, qty: i.qty })),
    })
  }

  function addItemToBundle() {
    const pid = Number(pickProductId)
    const qty = Math.max(1, Number(pickQty) || 1)
    if (!pid) return
    setForm(prev => {
      const existing = prev.items.find(i => i.productId === pid)
      if (existing) {
        return { ...prev, items: prev.items.map(i => i.productId === pid ? { ...i, qty: i.qty + qty } : i) }
      }
      return { ...prev, items: [...prev.items, { productId: pid, qty }] }
    })
    setPickProductId('')
    setPickQty('1')
  }

  async function handleImagePick(file: File) {
    setUploadingImg(true)
    try {
      const res = await uploadPosImage(brand, file, form.sku || form.name || 'bundle')
      setForm(prev => ({ ...prev, image_path: res.image_path }))
    } catch (e) {
      onError(`Gagal unggah gambar bundle: ${errorText(e)}`)
    } finally {
      setUploadingImg(false)
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim() || form.items.length === 0) {
      onError('Nama bundle dan minimal 1 produk penyusun wajib diisi.')
      return
    }
    setSaving(true)
    try {
      if (editingId === 'new') {
        await addBundle(brand, form)
      } else if (typeof editingId === 'number') {
        await updateBundle(editingId, form)
      }
      setEditingId(null)
      onChanged()
    } catch (err) {
      onError(`Gagal menyimpan bundle: ${errorText(err)}`)
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(b: Bundle) {
    if (!window.confirm(`Nonaktifkan bundle "${b.name}" dari katalog POS?`)) return
    try {
      await deactivateBundle(b.id)
      onChanged()
    } catch (err) {
      onError(`Gagal menghapus bundle: ${errorText(err)}`)
    }
  }

  const productById = useMemo(() => new Map(products.map(p => [p.id, p])), [products])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
          Bundle memiliki 7 tingkat harga lengkap (Display, End User, Level 1–5) &amp; foto kolase otomatis dari SKU penyusun.
        </div>
        <button type="button" onClick={openNew} style={primaryBtnStyle}>
          <Plus size={15} /> Tambah Bundle
        </button>
      </div>

      {editingId !== null && (
        <form onSubmit={handleSave} style={{ ...cardStyle, padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: 14, color: 'var(--color-text-primary)' }}>
              {editingId === 'new' ? 'Tambah Paket Bundle Baru' : 'Edit Paket Bundle'}
            </strong>
            <button type="button" onClick={() => setEditingId(null)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-secondary)' }}>
              <X size={16} />
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 150px 180px auto', gap: 10, alignItems: 'end' }}>
            <div>
              <label style={labelStyle}>Nama Bundle *</label>
              <input required value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} style={inputStyle} placeholder="CUANTIK Kilau Pagi" />
            </div>
            <div>
              <label style={labelStyle}>SKU Bundle</label>
              <input value={form.sku ?? ''} onChange={e => setForm(p => ({ ...p, sku: e.target.value || null }))} style={{ ...inputStyle, fontFamily: "'JetBrains Mono', monospace" }} placeholder="BND-RC-1" />
            </div>
            <div>
              <label style={labelStyle}>Campaign / Kategori</label>
              <input value={form.category ?? ''} onChange={e => setForm(p => ({ ...p, category: e.target.value || null }))} style={inputStyle} placeholder="Reglow Cuantik" />
            </div>
            <div>
              <button type="button" onClick={() => imgInput.current?.click()} disabled={uploadingImg} style={ghostBtnStyle}>
                <ImageIcon size={14} /> {form.image_path ? 'Ganti Poster' : 'Poster Custom (Opsional)'}
              </button>
              <input ref={imgInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) handleImagePick(f)
              }} />
            </div>
          </div>

          {/* 7 Pricing Levels */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10 }}>
            {ALL_PRICE_COLS.map(col => (
              <div key={col.key}>
                <label style={labelStyle}>{col.label}</label>
                <input
                  type="number" min={0}
                  value={form[col.key] ?? ''}
                  onChange={e => setForm(p => ({ ...p, [col.key]: e.target.value === '' ? null : Number(e.target.value) }))}
                  style={{ ...inputStyle, fontFamily: "'JetBrains Mono', monospace" }}
                  placeholder="0"
                />
              </div>
            ))}
          </div>

          {/* Bundle Items Builder */}
          <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label style={labelStyle}>Produk Penyusun Bundle *</label>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <div style={{ flex: 1 }}>
                <Select
                  value={pickProductId}
                  onChange={setPickProductId}
                  placeholder="Pilih produk untuk ditambahkan..."
                  searchable
                >
                  <option value="">Pilih produk untuk ditambahkan...</option>
                  {products.map(p => (
                    <option key={p.id} value={String(p.id)}>
                      {p.name}{p.sku ? ` (${p.sku})` : ''}
                    </option>
                  ))}
                </Select>
              </div>
              <input type="number" min={1} value={pickQty} onChange={e => setPickQty(e.target.value)} style={{ ...inputStyle, width: 70 }} />
              <button type="button" onClick={addItemToBundle} style={ghostBtnStyle}>+ Tambah</button>
            </div>
            {form.items.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {form.items.map(it => {
                  const prod = productById.get(it.productId)
                  return (
                    <span key={it.productId} style={{
                      display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 99,
                      background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', fontSize: 12,
                    }}>
                      <span>{it.qty}× {prod?.name ?? `#${it.productId}`}</span>
                      <button
                        type="button"
                        onClick={() => setForm(prev => ({ ...prev, items: prev.items.filter(x => x.productId !== it.productId) }))}
                        style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-danger-text)', padding: 0, display: 'flex' }}
                      >
                        <X size={13} />
                      </button>
                    </span>
                  )
                })}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" onClick={() => setEditingId(null)} style={ghostBtnStyle}>Batal</button>
            <button type="submit" disabled={saving} style={primaryBtnStyle}>
              {saving ? 'Menyimpan...' : 'Simpan Bundle'}
            </button>
          </div>
        </form>
      )}

      {/* Bundle Pricing Table */}
      <div style={{ ...cardStyle, padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <thead>
            <tr style={{ background: 'var(--color-bg)', borderBottom: '1px solid var(--color-border)', textAlign: 'left' }}>
              <th style={{ padding: '10px 14px', fontSize: 10, fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>Bundle &amp; Campaign</th>
              {ALL_PRICE_COLS.map(c => (
                <th key={c.key} style={{
                  padding: '10px 10px', fontSize: 10, fontWeight: 700, textAlign: 'right', textTransform: 'uppercase',
                  color: c.key === 'end_user_price' ? 'var(--color-primary)' : 'var(--color-text-secondary)',
                }}>{c.short}</th>
              ))}
              <th style={{ padding: '10px 14px', fontSize: 10, fontWeight: 700, color: 'var(--color-text-secondary)', textAlign: 'right', textTransform: 'uppercase' }}>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={9} style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-muted)' }}>Memuat...</td></tr>
            ) : bundles.length === 0 ? (
              <tr><td colSpan={9} style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-muted)' }}>Belum ada bundle untuk brand ini.</td></tr>
            ) : bundles.map(b => {
              const collageImgs = b.items.map(i => i.product_image_path ?? '').filter(Boolean)
              const displayRef = b.display_price ?? sumBundleOriginalPrice(b.items)
              return (
                <tr key={b.id} style={{ borderBottom: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '10px 14px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{ width: 64, flexShrink: 0 }}>
                        <BundleCollage
                          images={collageImgs}
                          customImage={b.image_path}
                          kinds={classifyBundleItems(b.items.map(i => i.product_name))}
                          height={40}
                          accentSubtle={palette.subtle}
                        />
                      </div>
                      <div>
                        <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{b.name}</div>
                        <div style={{ fontSize: 10, fontFamily: "'JetBrains Mono', monospace", color: palette.accent }}>
                          {[b.sku, b.category, `${b.items.length} SKU`].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                    </div>
                  </td>
                  {ALL_PRICE_COLS.map(c => {
                    const val = c.key === 'display_price'
                      ? (b.display_price ?? (displayRef > 0 ? displayRef : null))
                      : c.key === 'end_user_price'
                        ? (b.end_user_price ?? b.total_price)
                        : b[c.key]
                    return (
                      <td key={c.key} style={{
                        padding: '10px 10px', textAlign: 'right', fontFamily: "'JetBrains Mono', monospace", fontSize: 11,
                        fontWeight: c.key === 'end_user_price' ? 700 : 400,
                        color: val == null ? 'var(--color-text-muted)' : c.key === 'end_user_price' ? 'var(--color-primary)' : 'var(--color-text-primary)',
                      }}>
                        {val != null ? val.toLocaleString('id-ID') : '—'}
                      </td>
                    )
                  })}
                  <td style={{ padding: '10px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button type="button" onClick={() => openEdit(b)} style={{ border: 'none', background: 'transparent', color: 'var(--color-primary)', fontWeight: 600, fontSize: 11, cursor: 'pointer', marginRight: 10 }}>
                      Edit
                    </button>
                    <button type="button" onClick={() => handleDelete(b)} style={{ border: 'none', background: 'transparent', color: 'var(--color-danger-text)', fontWeight: 600, fontSize: 11, cursor: 'pointer' }}>
                      Hapus
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
