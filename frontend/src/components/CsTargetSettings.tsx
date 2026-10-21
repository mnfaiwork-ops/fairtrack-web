import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { cardStyle, inputStyle, primaryBtnStyle, ghostBtnStyle } from '../lib/styles'
import { getCsTargetsForMonth, setCsTarget, getGmvTarget, type TargetBrand } from '../lib/gmvTargets'
import { getActiveCsRetentionOptions } from '../lib/blastListEngine'
import Select from './Select'

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const BRANDS: { id: TargetBrand, label: string, color: string }[] = [
  { id: 'amura', label: 'Amura', color: 'var(--color-ws-amura)' },
  { id: 'reglow', label: 'Reglow', color: 'var(--color-ws-reglow)' },
]

const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
const label = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`
function shift(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number)
  return ym(new Date(y, m - 1 + by, 1))
}
const digits = (s: string) => s.replace(/\D/g, '')
const fmt = (s: string) => (s ? Number(s).toLocaleString('id-ID') : '')
const rp = (n: number) => 'Rp ' + Math.round(n).toLocaleString('id-ID')
type Drafts = Record<string, string>
const key = (brand: TargetBrand, cs: string) => `${brand}|${cs}`

/**
 * Pengaturan › Target & GMV › Target omzet per CS (2026-10-06). One monthly target per CS; the
 * Dashboard and Monitor CS read it for each CS's plus/minus. October 2026 starts from the June KPI.
 * The CS list is everyone with a target that month plus every CS with an order in the last 90 days.
 */
export default function CsTargetSettings() {
  const [month, setMonth] = useState(ym(new Date()))
  const [names, setNames] = useState<Record<TargetBrand, string[]>>({ amura: [], reglow: [] })
  const [team, setTeam] = useState<Record<TargetBrand, number | null>>({ amura: null, reglow: null })
  const [drafts, setDrafts] = useState<Drafts>({})
  const [stored, setStored] = useState<Drafts>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean, text: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setMessage(null)
    ;(async () => {
      const rows = await getCsTargetsForMonth(month)
      const next: Drafts = {}
      const list: Record<TargetBrand, string[]> = { amura: [], reglow: [] }
      const teams: Record<TargetBrand, number | null> = { amura: null, reglow: null }
      for (const b of BRANDS) {
        const withTarget = rows.filter(r => r.brand === b.id)
        for (const r of withTarget) next[key(b.id, r.cs_name)] = String(Math.round(r.amount))
        const active = await getActiveCsRetentionOptions(b.id)
        list[b.id] = [...withTarget.map(r => r.cs_name), ...active.filter(n => !withTarget.some(r => r.cs_name === n))]
        teams[b.id] = (await getGmvTarget(b.id, month)).amount
      }
      if (cancelled) return
      setNames(list); setTeam(teams); setDrafts(next); setStored(next); setLoading(false)
    })()
    return () => { cancelled = true }
  }, [month])

  async function copyPrevious() {
    const prev = await getCsTargetsForMonth(shift(month, -1))
    if (prev.length === 0) { setMessage({ ok: false, text: `${label(shift(month, -1))} belum punya target per CS.` }); return }
    setDrafts(d => {
      const next = { ...d }
      for (const r of prev) next[key(r.brand, r.cs_name)] = String(Math.round(r.amount))
      return next
    })
    setNames(n => {
      const out = { ...n }
      for (const r of prev) if (!out[r.brand].includes(r.cs_name)) out[r.brand] = [...out[r.brand], r.cs_name]
      return out
    })
    setMessage({ ok: true, text: `Target ${label(shift(month, -1))} disalin. Klik Simpan untuk menyimpan.` })
  }

  const changed = Object.keys({ ...drafts, ...stored }).filter(k => (drafts[k] ?? '') !== (stored[k] ?? ''))

  async function save() {
    setSaving(true)
    setMessage(null)
    try {
      for (const k of changed) {
        const [brand, cs] = k.split('|') as [TargetBrand, string]
        await setCsTarget(brand, month, cs, drafts[k] ? Number(drafts[k]) : null)
      }
      setStored({ ...drafts })
      setMessage({ ok: true, text: `${changed.length} target CS disimpan.` })
    } catch (e) {
      setMessage({ ok: false, text: `Gagal menyimpan: ${e instanceof Error ? e.message : String(e)}` })
    } finally {
      setSaving(false)
    }
  }

  const months = Array.from({ length: 15 }, (_, i) => shift(ym(new Date()), i - 3))

  return (
    <div style={{ ...cardStyle, padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12 }}>
        <div>
          <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 6px' }}>Target omzet per CS</h2>
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Dipakai di Dashboard dan Monitor CS untuk plus/minus tiap CS, dalam angka GMV yang dipilih di atas. Kosongkan kolom untuk menghapus target.</div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <div style={{ width: 170 }}>
            <Select value={month} onChange={setMonth}>
              {months.map(m => <option key={m} value={m}>{label(m)}</option>)}
            </Select>
          </div>
          <button type="button" onClick={copyPrevious} style={{ ...ghostBtnStyle, height: 44, fontSize: 13 }}>Salin dari bulan lalu</button>
        </div>
      </div>

      {loading ? (
        <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', gap: 8 }}><Loader2 size={14} className="spin" /> Memuat target {label(month)}…</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 16 }}>
          {BRANDS.map(b => {
            const sum = names[b.id].reduce((s, n) => s + (Number(drafts[key(b.id, n)]) || 0), 0)
            const t = team[b.id]
            const diff = t != null ? sum - t : null
            return (
              <section key={b.id} style={{ border: '1px solid var(--color-border)', borderRadius: 16, overflow: 'hidden' }}>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ width: 12, height: 12, borderRadius: '50%', background: b.color }} />
                  <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, flex: 1 }}>{b.label}</h3>
                </div>
                <div style={{ padding: '10px 16px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {names[b.id].length === 0 && <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Belum ada CS dengan order 90 hari terakhir.</div>}
                  {names[b.id].map(n => (
                    <div key={n} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 180px', gap: 12, alignItems: 'center' }}>
                      <label htmlFor={`cs-target-${b.id}-${n}`} style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{n}</label>
                      <input id={`cs-target-${b.id}-${n}`} inputMode="numeric" placeholder="Belum diisi"
                        value={fmt(drafts[key(b.id, n)] ?? '')}
                        onChange={e => setDrafts(d => ({ ...d, [key(b.id, n)]: digits(e.target.value) }))}
                        style={{ ...inputStyle, height: 38, fontSize: 14, textAlign: 'right' }} />
                    </div>
                  ))}
                </div>
                <div style={{ padding: '10px 16px', borderTop: '1px solid var(--color-border)', background: 'var(--color-surface-alt)', fontSize: 13, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Jumlah target CS</span><b>{rp(sum)}</b></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Target tim (di atas)</span><b>{t != null ? rp(t) : 'Belum diisi'}</b></div>
                  <div style={{ fontSize: 12, color: diff != null && Math.abs(diff) >= 1 ? 'var(--color-warning)' : 'var(--color-text-secondary)' }}>
                    {diff == null ? 'Target tim bulan ini belum diisi.' : Math.abs(diff) < 1 ? 'Sama dengan target tim.' : `${rp(Math.abs(diff))} ${diff > 0 ? 'di atas' : 'di bawah'} target tim.`}
                  </div>
                </div>
              </section>
            )
          })}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <button type="button" onClick={save} disabled={saving || changed.length === 0} style={{ ...primaryBtnStyle, opacity: changed.length === 0 ? 0.5 : 1 }}>
          {saving ? <Loader2 size={16} className="spin" /> : changed.length > 0 ? `Simpan ${changed.length} perubahan` : 'Tidak ada perubahan'}
        </button>
        {message && <span role="status" style={{ fontSize: 12, color: message.ok ? 'var(--color-success)' : 'var(--color-danger)' }}>{message.text}</span>}
      </div>
    </div>
  )
}
