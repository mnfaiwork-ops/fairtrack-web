import { useEffect, useState, useSyncExternalStore } from 'react'
import { confirm } from '@tauri-apps/plugin-dialog'
import { Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { subscribeActiveBrand, getActiveBrand, type Brand } from '../lib/brandStore'
import { listSkuPrices, saveSkuPrice, deleteSkuPrice, type SkuPriceRow } from '../lib/skuPriceQueries'
import { getUnpricedSkus } from '../lib/cltvQueries'
import { getCltvRefreshedAt } from '../lib/cltvEngine'
import { runDerived } from '../lib/derivedJobs'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle, infoBoxStyle } from '../lib/styles'
import CardTable from './mobile/CardTable'

function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

interface Draft { sku: string, name: string, price: string, gift: boolean }
const EMPTY: Draft = { sku: '', name: '', price: '', gift: false }

export default function SkuPriceSettings() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [rows, setRows] = useState<SkuPriceRow[]>([])
  const [unpriced, setUnpriced] = useState<{ sku: string, lines: number }[]>([])
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [dirty, setDirty] = useState(false)
  const [running, setRunning] = useState(false)
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Takes the brand it was started for: a slow call (the ~7 s recalculation) can finish after the
  // user switched brand, and its result must not fill the new brand's rows.
  async function load(forBrand: Brand, cancelled?: { current: boolean }) {
    try {
      const [r, u, rt] = await Promise.all([listSkuPrices(forBrand), getUnpricedSkus(forBrand), getCltvRefreshedAt()])
      if (cancelled?.current || getActiveBrand() !== forBrand) return
      setRows(r)
      setUnpriced(u)
      setRefreshedAt(rt)
    } catch (e) {
      if (!cancelled?.current && getActiveBrand() === forBrand) setError(e instanceof Error ? e.message : String(e))
    }
  }
  useEffect(() => {
    if (!brand) return
    const c = { current: false }
    load(brand, c)
    return () => { c.current = true; setDraft(EMPTY); setError(null); setDirty(false) }
  }, [brand])

  async function handleSave(d: Draft) {
    if (!brand) return
    setError(null)
    // "99.000" is thousands; a comma part or a 1-2 digit dot part is a decimal, which would silently
    // become 100x the price once the non-digits are stripped.
    if (!d.gift && (/,\d/.test(d.price) || /\.\d{1,2}$/.test(d.price.trim()))) {
      setError('Harga ditulis tanpa desimal, contoh 99000')
      return
    }
    try {
      await saveSkuPrice(brand, d.sku, d.name || null, Number(d.price.replace(/\D/g, '')), d.gift)
      setDraft(EMPTY)
      setDirty(true)
      await load(brand)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  async function handleDelete(id: number) {
    if (!brand) return
    const ok = await confirm('Hapus harga SKU ini? Order yang memuat SKU ini akan memakai nilai cadangan (total dikurangi ongkir dan biaya COD).', { title: 'Hapus harga SKU', kind: 'warning' })
    if (!ok) return
    setError(null)
    try {
      await deleteSkuPrice(id)
      setDirty(true)
      await load(brand)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  async function handleRecalculate() {
    if (!brand) return
    setRunning(true)
    setError(null)
    try {
      await runDerived(['cltv'])
      setDirty(false)
      await load(brand)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRunning(false)
    }
  }

  if (!brand) return null
  const brandLabel = brand === 'amura' ? 'Amura' : 'Reglow'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={infoBoxStyle}>
        <span style={{ fontSize: 13, color: 'var(--color-text-primary)' }}>
          Harga End User per SKU untuk CLTV versi Finance ({brandLabel}). Gift dan item "Free" dihitung Rp 0.
          Order yang punya SKU tanpa harga dihitung dari total order dikurangi ongkir dan biaya COD.
        </span>
      </div>

      <div style={{ ...cardStyle, padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
          {dirty ? <b style={{ color: 'var(--color-warning)' }}>Harga berubah, CLTV belum dihitung ulang.</b> : 'CLTV terakhir dihitung'}
          {!dirty && refreshedAt && ` ${new Date(refreshedAt).toLocaleString('id-ID')}`}
        </div>
        <button onClick={handleRecalculate} disabled={running} style={{ ...primaryBtnStyle, opacity: running ? 0.6 : 1 }}>
          {running ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
          {running ? 'Menghitung… (±20 detik)' : 'Hitung ulang CLTV'}
        </button>
      </div>

      {error && <div style={{ fontSize: 13, color: 'var(--color-danger)' }}>{error}</div>}

      {unpriced.length > 0 && (
        <div style={{ ...cardStyle, padding: 16 }}>
          <h3 style={{ fontSize: 13, fontWeight: 700, margin: '0 0 8px' }}>SKU tanpa harga ({unpriced.length})</h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {unpriced.map(u => (
              <button key={u.sku} onClick={() => setDraft({ ...EMPTY, sku: u.sku })} style={{ ...ghostBtnStyle, height: 30, fontSize: 12, padding: '0 10px' }}>
                {u.sku} · {u.lines.toLocaleString('id-ID')} baris
              </button>
            ))}
          </div>
        </div>
      )}

      <div style={{ ...cardStyle, padding: 16, display: 'grid', gridTemplateColumns: '1fr 2fr 1fr auto auto', gap: 8, alignItems: 'center' }}>
        <input placeholder="SKU" value={draft.sku} onChange={e => setDraft({ ...draft, sku: e.target.value })} style={inputStyle} />
        <input placeholder="Nama produk (opsional)" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} style={inputStyle} />
        <input placeholder="Harga End User" inputMode="numeric" disabled={draft.gift} value={draft.price} onChange={e => setDraft({ ...draft, price: e.target.value })} style={inputStyle} />
        <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={draft.gift} onChange={e => setDraft({ ...draft, gift: e.target.checked })} /> Gift
        </label>
        <button onClick={() => handleSave(draft)} style={primaryBtnStyle}><Plus size={16} /> Simpan</button>
      </div>

      <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
        <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
              <th style={{ padding: '8px 12px' }}>SKU</th>
              <th style={{ padding: '8px 12px' }}>Produk</th>
              <th style={{ padding: '8px 12px', textAlign: 'right' }}>Harga End User</th>
              <th style={{ padding: '8px 12px' }} />
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                <td style={{ padding: '8px 12px', fontFamily: 'JetBrains Mono, monospace' }}>
                  <button onClick={() => setDraft({ sku: r.sku, name: r.product_name ?? '', price: String(r.end_user_price), gift: r.is_gift === 1 })}
                    style={{ border: 'none', background: 'transparent', color: 'var(--color-primary)', cursor: 'pointer', fontFamily: 'inherit', padding: 0 }}>
                    {r.sku}
                  </button>
                </td>
                <td style={{ padding: '8px 12px', color: 'var(--color-text-secondary)' }}>{r.product_name ?? '—'}</td>
                <td style={{ padding: '8px 12px', textAlign: 'right', fontWeight: 600 }}>{r.is_gift ? 'Gift · Rp 0' : rupiah(r.end_user_price)}</td>
                <td style={{ padding: '8px 12px', textAlign: 'right' }}>
                  <button onClick={() => handleDelete(r.id)} title="Hapus" style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)' }}>
                    <Trash2 size={15} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table></CardTable>
      </div>
    </div>
  )
}
