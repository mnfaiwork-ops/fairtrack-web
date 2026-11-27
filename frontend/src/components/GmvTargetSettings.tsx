import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { cardStyle, inputStyle, primaryBtnStyle } from '../lib/styles'
import type { GmvBasis } from '../lib/gmvValue'
import { getGmvBasis, setGmvBasis, getGmvTargetsForYear, setGmvTarget, type TargetBrand } from '../lib/gmvTargets'
import Select from './Select'
import CsTargetSettings from './CsTargetSettings'
import CardTable from './mobile/CardTable'

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const BRANDS: { id: TargetBrand, label: string }[] = [{ id: 'amura', label: 'Amura' }, { id: 'reglow', label: 'Reglow' }]

const BASIS_OPTIONS: { value: GmvBasis, title: string, detail: string }[] = [
  {
    value: 'finance',
    title: 'Finance',
    detail: 'Harga End User per SKU, tanpa ongkir dan biaya COD. Order yang belum punya harga SKU memakai total order dikurangi ongkir dan biaya COD. Retur dan cancel tetap dihitung.',
  },
  {
    value: 'omzet',
    title: 'Omzet kotor',
    detail: 'Total order apa adanya dari file warehouse, sama dengan spreadsheet tim. Retur dan cancel tetap dihitung.',
  },
]

// Drafts are kept as the digits the user typed, so "1.200.000.000" formatting never fights the caret.
type Drafts = Record<string, string>
const key = (brand: TargetBrand, month: string) => `${brand}|${month}`
const digits = (s: string) => s.replace(/\D/g, '')
const formatDigits = (s: string) => (s ? Number(s).toLocaleString('id-ID') : '')

export default function GmvTargetSettings() {
  const thisYear = new Date().getFullYear()
  const [basis, setBasis] = useState<GmvBasis | null>(null)
  const [year, setYear] = useState(thisYear)
  const [drafts, setDrafts] = useState<Drafts>({})
  const [stored, setStored] = useState<Drafts>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error', text: string } | null>(null)

  useEffect(() => { getGmvBasis().then(setBasis) }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    getGmvTargetsForYear(year).then(rows => {
      if (cancelled) return
      const next: Drafts = {}
      for (const r of rows) next[key(r.brand, r.month)] = String(Math.round(r.amount))
      setDrafts(next)
      setStored(next)
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [year])

  async function chooseBasis(next: GmvBasis) {
    setBasis(next)
    await setGmvBasis(next)
  }

  const changed = Object.keys({ ...drafts, ...stored }).filter(k => (drafts[k] ?? '') !== (stored[k] ?? ''))

  async function save() {
    setSaving(true)
    setMessage(null)
    try {
      for (const k of changed) {
        const [brand, month] = k.split('|') as [TargetBrand, string]
        const v = drafts[k] ?? ''
        await setGmvTarget(brand, month, v ? Number(v) : null)
      }
      setStored({ ...drafts })
      setMessage({ kind: 'ok', text: `${changed.length} target disimpan.` })
    } catch (e) {
      setMessage({ kind: 'error', text: `Gagal menyimpan: ${e instanceof Error ? e.message : String(e)}` })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="focus-scope" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...cardStyle, padding: 24 }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 6px' }}>Angka GMV di Dashboard</h2>
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 16 }}>
          Dipakai di Dashboard (kartu Revenue & Cost, Breakdown per CS, CS Performa) dan Monitor CS. Laporan dan KPI Watch tetap memakai omzet kotor.
        </div>
        <div role="radiogroup" aria-label="Angka GMV" style={{ display: 'flex', gap: 12 }}>
          {BASIS_OPTIONS.map(o => {
            const active = basis === o.value
            return (
              <button key={o.value} type="button" role="radio" aria-checked={active} onClick={() => chooseBasis(o.value)}
                disabled={basis === null}
                style={{
                  flex: 1, textAlign: 'left', padding: 14, borderRadius: 11, cursor: 'pointer', fontFamily: 'inherit',
                  border: `1px solid ${active ? 'var(--color-primary)' : 'var(--color-border)'}`,
                  background: active ? 'var(--color-primary-subtle)' : 'var(--color-surface)',
                }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: active ? 'var(--color-primary)' : 'var(--color-text-primary)', marginBottom: 4 }}>
                  {o.title}{o.value === 'finance' ? ' (bawaan)' : ''}
                </div>
                <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', lineHeight: 1.45 }}>{o.detail}</div>
              </button>
            )
          })}
        </div>
      </div>

      <div style={{ ...cardStyle, padding: 24 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, marginBottom: 16 }}>
          <div>
            <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 6px' }}>Target GMV Tim Repeat</h2>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
              Per brand per bulan kalender, dalam angka GMV yang dipilih di atas. Kosongkan kolom untuk menghapus target.
            </div>
          </div>
          <div style={{ width: 120, flexShrink: 0 }}>
            <Select value={String(year)} onChange={v => setYear(Number(v))}>
              {[thisYear - 1, thisYear, thisYear + 1].map(y => <option key={y} value={String(y)}>{y}</option>)}
            </Select>
          </div>
        </div>

        {loading ? (
          <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Loader2 size={14} className="spin" /> Memuat target {year}…
          </div>
        ) : (
          <CardTable><table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ color: 'var(--color-text-secondary)', textAlign: 'left' }}>
                <th style={{ padding: '6px 8px', fontWeight: 600, width: 140 }}>Bulan</th>
                {BRANDS.map(b => <th key={b.id} style={{ padding: '6px 8px', fontWeight: 600 }}>{b.label} (Rp)</th>)}
              </tr>
            </thead>
            <tbody>
              {MONTHS.map((name, i) => {
                const month = `${year}-${String(i + 1).padStart(2, '0')}`
                return (
                  <tr key={month} style={{ borderTop: '1px solid var(--color-border)' }}>
                    <td style={{ padding: '6px 8px', color: 'var(--color-text-primary)' }}>{name}</td>
                    {BRANDS.map(b => {
                      const k = key(b.id, month)
                      return (
                        <td key={b.id} style={{ padding: '6px 8px' }}>
                          <input inputMode="numeric" aria-label={`Target ${b.label} ${name} ${year}`}
                            value={formatDigits(drafts[k] ?? '')} placeholder="Belum diisi"
                            onChange={e => setDrafts(d => ({ ...d, [k]: digits(e.target.value) }))}
                            style={{ ...inputStyle, height: 38, fontSize: 14, textAlign: 'right' }} />
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table></CardTable>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 16 }}>
          <button type="button" onClick={save} disabled={saving || changed.length === 0}
            style={{ ...primaryBtnStyle, opacity: changed.length === 0 ? 0.5 : 1 }}>
            {saving ? <Loader2 size={16} className="spin" /> : changed.length > 0 ? `Simpan ${changed.length} perubahan` : 'Tidak ada perubahan'}
          </button>
          {message && (
            <span role="status" style={{ fontSize: 12, color: message.kind === 'ok' ? 'var(--color-success)' : 'var(--color-danger)' }}>{message.text}</span>
          )}
        </div>
      </div>
      <CsTargetSettings />
    </div>
  )
}
