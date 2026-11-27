import { useEffect, useState } from 'react'
import { getUnassignedCustomers, assignBrand, backfillUnassignedBrands, type UnassignedCustomer } from '../lib/unassignedQueries'
import type { Brand } from '../lib/brandStore'
import Select from '../components/Select'
import { SkeletonTableRows } from '../components/Skeleton'
import { cardStyle, primaryBtnStyle, ghostBtnStyle } from '../lib/styles'
import CardTable from '../components/mobile/CardTable'

export default function Unassigned() {
  const [rows, setRows] = useState<UnassignedCustomer[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [bulkBrand, setBulkBrand] = useState<Brand | ''>('')
  const [saving, setSaving] = useState(false)
  const [fixing, setFixing] = useState(false)
  const [fixResult, setFixResult] = useState<number | null>(null)

  async function load() {
    setLoading(true)
    setRows(await getUnassignedCustomers())
    setSelected(new Set())
    setLoading(false)
  }

  useEffect(() => { load() }, [])

  async function fixAuto() {
    setFixing(true)
    setFixResult(null)
    try {
      const count = await backfillUnassignedBrands()
      setFixResult(count)
      await load()
    } finally {
      setFixing(false)
    }
  }

  function toggle(id: number) {
    setSelected(s => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  async function assignOne(id: number, brand: Brand) {
    await assignBrand([id], brand)
    await load()
  }

  async function assignBulk() {
    if (!bulkBrand || selected.size === 0) return
    setSaving(true)
    try {
      await assignBrand([...selected], bulkBrand)
      await load()
      setBulkBrand('')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
        Customer di sini brand-nya gagal terdeteksi otomatis dari SKU produk saat import. Nggak muncul di workspace manapun
        sampai di-assign. Pakai nama produk sebagai petunjuk brand-nya.
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <button onClick={fixAuto} disabled={fixing || loading} style={ghostBtnStyle}>
          {fixing ? 'Memperbaiki...' : 'Perbaiki Otomatis'}
        </button>
        <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
          {fixResult !== null
            ? `${fixResult} customer berhasil diperbaiki otomatis (brand ketemu dari order lain mereka).`
            : 'Coba deteksi ulang dari order lain milik customer yang sama sebelum assign manual.'}
        </span>
      </div>

      {selected.size > 0 && (
        <div style={{ ...cardStyle, padding: 12, display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{selected.size} dipilih</span>
          <Select value={bulkBrand} onChange={v => setBulkBrand(v as Brand | '')} style={{ width: 160 }}>
            <option value="">Pilih brand...</option>
            <option value="amura">Amura</option>
            <option value="reglow">Reglow</option>
          </Select>
          <button onClick={assignBulk} disabled={!bulkBrand || saving} style={primaryBtnStyle}>
            {saving ? 'Menyimpan...' : 'Assign ke Brand'}
          </button>
        </div>
      )}

      <div style={{ ...cardStyle, padding: 4 }}>
        {!loading && rows.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Semua customer sudah ter-assign brand-nya.</div>
        ) : (
          <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                <th style={{ padding: '8px 10px', width: 30 }}></th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Nama</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>HP</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Produk Terakhir</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Order</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Assign</th>
              </tr>
            </thead>
            <tbody>
              {loading ? <SkeletonTableRows cols={6} /> : rows.map(r => (
                <tr key={r.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '10px' }}>
                    <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} />
                  </td>
                  <td style={{ padding: '10px', fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.customer_name}</td>
                  <td className="font-mono" style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.customer_phone}</td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.sample_product ?? ''}>{r.sample_product ?? '—'}</td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{r.total_orders}</td>
                  <td style={{ padding: '10px', display: 'flex', gap: 6 }}>
                    <button onClick={() => assignOne(r.id, 'amura')} style={{
                      border: '1px solid var(--color-border)', background: 'var(--color-surface)', borderRadius: 8, padding: '5px 10px',
                      fontSize: 12, fontWeight: 600, color: 'var(--color-text-primary)', cursor: 'pointer', fontFamily: 'inherit',
                    }}>Amura</button>
                    <button onClick={() => assignOne(r.id, 'reglow')} style={{
                      border: '1px solid var(--color-border)', background: 'var(--color-surface)', borderRadius: 8, padding: '5px 10px',
                      fontSize: 12, fontWeight: 600, color: 'var(--color-text-primary)', cursor: 'pointer', fontFamily: 'inherit',
                    }}>Reglow</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></CardTable>
        )}
      </div>
    </div>
  )
}
