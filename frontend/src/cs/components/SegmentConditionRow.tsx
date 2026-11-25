import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import type { SegmentCondition, FieldType, OperatorType } from '../lib/segmentEngine'
import { getDistinctProvinces, getDistinctCities, getDistinctProducts, resetSegmentOptions } from '../lib/segmentasiQueries'
import Select from '../../components/Select'
import DatePicker from '../../components/DatePicker'
import { inputStyle } from '../../lib/styles'

let provincesCache: Promise<string[]> | null = null
let citiesCache: Promise<string[]> | null = null
let productsCache: Promise<string[]> | null = null
function loadProvinces() { return provincesCache ??= getDistinctProvinces() }
function loadCities() { return citiesCache ??= getDistinctCities() }
function loadProducts() { return productsCache ??= getDistinctProducts() }
// Web: tab bisa dipakai akun lain setelah Keluar tanpa reload, jadi cache dibuang saat shell CS ditutup.
export function resetSegmentOptionCache(): void {
  provincesCache = citiesCache = productsCache = null
  resetSegmentOptions()
}

type ValueKind = 'brand' | 'text' | 'product_picker' | 'product_period_picker' | 'kota_picker' | 'provinsi_picker' | 'number' | 'days' | 'period' | 'rfm_score' | 'rfm_segment_multi' | 'closing_select' | 'blast_no_order_window' | 'none'

interface FieldMeta {
  label: string
  group: string
  operators?: { value: OperatorType, label: string }[]
  valueKind: ValueKind
}

const FIELD_META: Record<FieldType, FieldMeta> = {
  brand_bought: { label: 'Brand Dibeli', group: 'Pembelian', valueKind: 'brand' },
  brand_not_bought: { label: 'Brand Belum Dibeli', group: 'Pembelian', valueKind: 'brand' },
  product_bought: { label: 'Produk Dibeli', group: 'Pembelian', valueKind: 'product_picker' },
  product_bought_period: { label: 'Produk Dibeli (Periode Tanggal)', group: 'Pembelian', valueKind: 'product_period_picker' },
  sku_bought: { label: 'SKU Dibeli', group: 'Pembelian', valueKind: 'product_picker' },
  sku_not_bought: { label: 'SKU Belum Dibeli', group: 'Pembelian', valueKind: 'product_picker' },
  period_last_order: {
    label: 'Periode Pembelian Terakhir', group: 'Pembelian', valueKind: 'period',
    operators: [
      { value: 'dalam_x_hari', label: 'dalam X hari terakhir' },
      { value: 'lebih_dari_x_hari', label: 'lebih dari X hari lalu' },
      { value: 'antara', label: 'antara tanggal' },
    ],
  },
  min_orders: { label: 'Min. Jumlah Order', group: 'Pembelian', valueKind: 'number' },
  min_spend: { label: 'Min. Total Spend', group: 'Pembelian', valueKind: 'number' },

  last_followup_days: {
    label: 'Terakhir Di-Follow Up', group: 'Follow Up & Closing', valueKind: 'days',
    operators: [
      { value: 'lebih_dari', label: 'lebih dari X hari lalu' },
      { value: 'kurang_dari', label: 'kurang dari X hari lalu' },
      { value: 'belum_pernah', label: 'belum pernah' },
    ],
  },
  last_closing_days: {
    label: 'Terakhir Closing', group: 'Follow Up & Closing', valueKind: 'days',
    operators: [
      { value: 'lebih_dari', label: 'lebih dari X hari lalu' },
      { value: 'kurang_dari', label: 'kurang dari X hari lalu' },
      { value: 'belum_pernah', label: 'belum pernah' },
    ],
  },
  blasted_not_closing: { label: 'Di-blast Everpro Tapi Belum Closing', group: 'Follow Up & Closing', valueKind: 'days' },
  contacted_not_closing: { label: 'Di-follow Up Tapi Belum Closing', group: 'Follow Up & Closing', valueKind: 'days' },
  blasted_no_order_window: { label: 'Di-blast Tapi Belum Ada Order (Data WH)', group: 'Follow Up & Closing', valueKind: 'blast_no_order_window' },
  closing_status: { label: 'Status Closing', group: 'Follow Up & Closing', valueKind: 'closing_select' },

  rfm_segment: { label: 'Segmen RFM', group: 'Segmentasi RFM', valueKind: 'rfm_segment_multi' },
  rfm_r: {
    label: 'R Score', group: 'Segmentasi RFM', valueKind: 'rfm_score',
    operators: [{ value: 'gte', label: '≥' }, { value: 'lte', label: '≤' }, { value: 'between', label: 'antara' }],
  },
  rfm_f: {
    label: 'F Score', group: 'Segmentasi RFM', valueKind: 'rfm_score',
    operators: [{ value: 'gte', label: '≥' }, { value: 'lte', label: '≤' }, { value: 'between', label: 'antara' }],
  },
  rfm_m: {
    label: 'M Score', group: 'Segmentasi RFM', valueKind: 'rfm_score',
    operators: [{ value: 'gte', label: '≥' }, { value: 'lte', label: '≤' }, { value: 'between', label: 'antara' }],
  },

  kota: { label: 'Kota', group: 'Lokasi', valueKind: 'kota_picker' },
  provinsi: { label: 'Provinsi', group: 'Lokasi', valueKind: 'provinsi_picker' },

  has_onboarding: { label: 'Ada Onboarding Aktif', group: 'Status', valueKind: 'none' },
  has_return_alert: { label: 'Ada Return Alert', group: 'Status', valueKind: 'none' },
  blasted_everpro: { label: 'Pernah di-blast Everpro', group: 'Status', valueKind: 'none' },
}

const FIELD_GROUPS = ['Pembelian', 'Follow Up & Closing', 'Segmentasi RFM', 'Lokasi', 'Status']

const RFM_SEGMENTS = ['new_customer', 'developing', 'active', 'loyal', 'at_risk', 'lost']
const RFM_SEGMENT_LABELS: Record<string, string> = {
  new_customer: 'New Customer', developing: 'Developing', active: 'Active',
  loyal: 'Loyal', at_risk: 'At-Risk', lost: 'Lost',
}

function defaultValueFor(kind: ValueKind): unknown {
  switch (kind) {
    case 'brand': return 'amura'
    case 'text': case 'product_picker': case 'kota_picker': case 'provinsi_picker': return ''
    case 'number': return 0
    case 'days': return 7
    case 'period': return { days: 30 }
    case 'rfm_score': return 3
    case 'rfm_segment_multi': return []
    case 'closing_select': return 'belum'
    case 'product_period_picker': return { product: '', from: '', to: '' }
    case 'blast_no_order_window': return { days: 13, window_days: 13 }
    default: return null
  }
}

export default function SegmentConditionRow({ condition, onChange, onRemove }: {
  condition: SegmentCondition
  onChange: (next: SegmentCondition) => void
  onRemove: () => void
}) {
  const meta = FIELD_META[condition.field]
  const [provinces, setProvinces] = useState<string[]>([])
  const [cities, setCities] = useState<string[]>([])
  const [products, setProducts] = useState<string[]>([])

  useEffect(() => {
    if (meta.valueKind === 'provinsi_picker') loadProvinces().then(setProvinces)
    if (meta.valueKind === 'kota_picker') loadCities().then(setCities)
    if (meta.valueKind === 'product_picker') loadProducts().then(setProducts)
  }, [meta.valueKind])

  function setField(field: FieldType) {
    const nextMeta = FIELD_META[field]
    onChange({
      ...condition,
      field,
      operator: nextMeta.operators?.[0]?.value ?? 'eq',
      value: defaultValueFor(nextMeta.valueKind),
    })
  }

  function setOperator(operator: OperatorType) {
    let value = condition.value
    if (operator === 'antara') value = { from: '', to: '' }
    else if (operator === 'between') value = { from: 1, to: 5 }
    else if (operator === 'belum_pernah') value = null
    else if (meta.valueKind === 'period') value = { days: 30 }
    else if (meta.valueKind === 'days') value = 7
    else if (meta.valueKind === 'rfm_score') value = 3
    onChange({ ...condition, operator, value })
  }

  function setValue(value: unknown) {
    onChange({ ...condition, value })
  }

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <div style={{ minWidth: 190 }}>
        <Select value={condition.field} onChange={v => setField(v as FieldType)}>
          {FIELD_GROUPS.map(group => (
            <optgroup key={group} label={group}>
              {Object.entries(FIELD_META).filter(([, m]) => m.group === group).map(([key, m]) => (
                <option key={key} value={key}>{m.label}</option>
              ))}
            </optgroup>
          ))}
        </Select>
      </div>

      {meta.operators && (
        <div style={{ minWidth: 160 }}>
          <Select value={condition.operator} onChange={v => setOperator(v as OperatorType)}>
            {meta.operators.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </div>
      )}

      {renderValueInput(meta, condition, setValue, { provinces, cities, products })}

      <button onClick={onRemove} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex', padding: 6 }}>
        <X size={15} />
      </button>
    </div>
  )
}

function renderValueInput(
  meta: FieldMeta, condition: SegmentCondition, setValue: (v: unknown) => void,
  lists: { provinces: string[], cities: string[], products: string[] }
) {
  switch (meta.valueKind) {
    case 'brand':
      return (
        <div style={{ minWidth: 120 }}>
          <Select value={condition.value} onChange={setValue}>
            <option value="amura">Amura</option>
            <option value="reglow">Reglow</option>
          </Select>
        </div>
      )
    case 'text':
      return <input value={condition.value ?? ''} onChange={e => setValue(e.target.value)} placeholder="Ketik..." style={{ ...inputStyle, height: 40, width: 160 }} />
    case 'product_picker':
      return (
        <div style={{ minWidth: 220 }}>
          <Select value={condition.value ?? ''} onChange={setValue} searchable allowCustom placeholder="Pilih atau ketik produk...">
            {lists.products.map(p => <option key={p} value={p}>{p}</option>)}
          </Select>
        </div>
      )
    case 'kota_picker':
      return (
        <div style={{ minWidth: 200 }}>
          <Select value={condition.value ?? ''} onChange={setValue} searchable allowCustom placeholder="Pilih atau ketik kota...">
            {lists.cities.map(k => <option key={k} value={k}>{k}</option>)}
          </Select>
        </div>
      )
    case 'provinsi_picker':
      return (
        <div style={{ minWidth: 200 }}>
          <Select value={condition.value ?? ''} onChange={setValue} searchable allowCustom placeholder="Pilih atau ketik provinsi...">
            {lists.provinces.map(p => <option key={p} value={p}>{p}</option>)}
          </Select>
        </div>
      )
    case 'number':
      return <input type="number" value={condition.value ?? 0} onChange={e => setValue(Number(e.target.value))} style={{ ...inputStyle, height: 40, width: 120 }} />
    case 'days':
      if (condition.operator === 'belum_pernah') return null
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="number" value={condition.value ?? 0} onChange={e => setValue(Number(e.target.value))} style={{ ...inputStyle, height: 40, width: 90 }} />
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>hari</span>
        </div>
      )
    case 'period':
      if (condition.operator === 'antara') {
        const v = condition.value ?? { from: '', to: '' }
        return (
          <div style={{ display: 'flex', gap: 6 }}>
            <DatePicker value={v.from} onChange={val => setValue({ ...v, from: val })} style={{ height: 40, width: 140 }} />
            <DatePicker value={v.to} onChange={val => setValue({ ...v, to: val })} style={{ height: 40, width: 140 }} />
          </div>
        )
      }
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="number" value={condition.value?.days ?? 0} onChange={e => setValue({ days: Number(e.target.value) })} style={{ ...inputStyle, height: 40, width: 90 }} />
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>hari</span>
        </div>
      )
    case 'rfm_score':
      if (condition.operator === 'between') {
        const v = condition.value ?? { from: 1, to: 5 }
        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="number" min={1} max={5} value={v.from} onChange={e => setValue({ ...v, from: Number(e.target.value) })} style={{ ...inputStyle, height: 40, width: 70 }} />
            <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>—</span>
            <input type="number" min={1} max={5} value={v.to} onChange={e => setValue({ ...v, to: Number(e.target.value) })} style={{ ...inputStyle, height: 40, width: 70 }} />
          </div>
        )
      }
      return <input type="number" min={1} max={5} value={condition.value ?? 3} onChange={e => setValue(Number(e.target.value))} style={{ ...inputStyle, height: 40, width: 80 }} />
    case 'rfm_segment_multi': {
      const selected: string[] = Array.isArray(condition.value) ? condition.value : []
      return (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {RFM_SEGMENTS.map(s => {
            const active = selected.includes(s)
            return (
              <button key={s} onClick={() => setValue(active ? selected.filter(x => x !== s) : [...selected, s])} style={{
                padding: '6px 10px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                border: active ? 'none' : '1px solid var(--color-border)',
                background: active ? 'var(--color-primary)' : 'var(--color-surface)',
                color: active ? '#fff' : 'var(--color-text-primary)',
              }}>{RFM_SEGMENT_LABELS[s]}</button>
            )
          })}
        </div>
      )
    }
    case 'closing_select':
      return (
        <div style={{ minWidth: 130 }}>
          <Select value={condition.value} onChange={setValue}>
            <option value="sudah">Sudah Closing</option>
            <option value="belum">Belum Closing</option>
          </Select>
        </div>
      )
    case 'product_period_picker': {
      const v = condition.value ?? { product: '', from: '', to: '' }
      return (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input value={v.product} onChange={e => setValue({ ...v, product: e.target.value })} placeholder="Ketik nama/SKU produk..." style={{ ...inputStyle, height: 40, width: 180 }} />
          <DatePicker value={v.from} onChange={val => setValue({ ...v, from: val })} style={{ height: 40, width: 140 }} />
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>—</span>
          <DatePicker value={v.to} onChange={val => setValue({ ...v, to: val })} style={{ height: 40, width: 140 }} />
        </div>
      )
    }
    case 'blast_no_order_window': {
      const v = condition.value ?? { days: 13, window_days: 13 }
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="number" min={1} value={v.days} onChange={e => setValue({ ...v, days: Number(e.target.value) })} style={{ ...inputStyle, height: 40, width: 80 }} />
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>hari lalu, window</span>
          <input type="number" min={1} value={v.window_days} onChange={e => setValue({ ...v, window_days: Number(e.target.value) })} style={{ ...inputStyle, height: 40, width: 80 }} />
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>hari</span>
        </div>
      )
    }
    case 'none':
    default:
      return null
  }
}
