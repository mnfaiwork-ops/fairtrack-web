import { useEffect, useState, useSyncExternalStore } from 'react'
import { getQualityByGroup, QUALITY_DIMENSIONS, type QualityDimension } from '../lib/cltvQueries'
import { rankQualityGroups, MIN_GROUP_N, type QualityGroupRow } from '../lib/cltvMath'
import { subscribeCltvStatus, getCltvStatus } from '../lib/cltvEngine'
import { rupiah, pct } from '../lib/cltvFormat'
import { qualityExtremes, kualitasSheet } from '../lib/cltvPresent'
import { saveXlsx, fileDateStamp } from '../lib/xlsxSave'
import { cardStyle } from '../lib/styles'
import ExportXlsxButton from './ExportXlsxButton'
import { Skeleton } from './Skeleton'
import CardTable from './mobile/CardTable'

// Long dimensions (lead, city) have hundreds of groups; past this the table stops and says how many
// were left out. Ranking puts the smallest groups last, so those are the ones cut.
const MAX_ROWS = 100

// Short chip labels; QUALITY_DIMENSIONS keeps the full ones for the table header and the file.
const CHIP_LABEL: Partial<Record<QualityDimension, string>> = {
  lead: 'Sumber lead', product: 'Produk pertama', cs_new: 'CS New', cs_retention: 'CS Retensi',
}

// CLTV > Kualitas Customer (redesign "CLTV sederhana", 2026-10-06): 12-month value per group of
// customers, one grouping at a time. 3 and 6 months and the small groups are one click away.
export default function CltvKualitas({ brand }: { brand: 'amura' | 'reglow' }) {
  const [dim, setDim] = useState<QualityDimension>('lead')
  const [rows, setRows] = useState<QualityGroupRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [hideSmall, setHideSmall] = useState(true)
  const [showEarly, setShowEarly] = useState(false)
  const { version } = useSyncExternalStore(subscribeCltvStatus, getCltvStatus)

  useEffect(() => {
    let cancelled = false
    setRows(null)
    setError(null)
    getQualityByGroup(brand, dim)
      .then(r => { if (!cancelled) setRows(r) })
      .catch(err => {
        if (cancelled) return
        console.error('Failed to load Kualitas Customer:', err)
        setError(err instanceof Error ? err.message : String(err))
      })
    return () => { cancelled = true }
  }, [brand, dim, version])

  const ranked = rows ? rankQualityGroups(rows) : []
  const visible = hideSmall ? ranked.filter(r => !r.small) : ranked
  const shown = visible.slice(0, MAX_ROWS)
  const hiddenSmall = ranked.length - ranked.filter(r => !r.small).length
  const extremes = qualityExtremes(ranked)
  const maxCltv = Math.max(1, ...shown.map(r => r.cltv_12m ?? 0))
  const dimLabel = QUALITY_DIMENSIONS[dim].label
  const th = { padding: '10px 16px', fontWeight: 600, textAlign: 'right' as const }
  const td = { padding: '10px 16px', textAlign: 'right' as const }

  async function handleExport() {
    // The file holds every group, small ones included and flagged, whatever the screen hides.
    await saveXlsx(`Kualitas_Customer_${dimLabel.replace(/\s+/g, '_')}_${fileDateStamp()}.xlsx`, [
      { name: 'Kualitas customer', rows: kualitasSheet(dimLabel, ranked) },
    ])
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <div>
          <h2 style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)' }}>Pelanggan dari mana yang paling bernilai?</h2>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--color-text-secondary)' }}>Bandingkan belanja 12 bulan pertama antar kelompok pelanggan. Pilih cara mengelompokkan.</p>
        </div>
        <ExportXlsxButton onExport={handleExport} disabled={ranked.length === 0} />
      </div>

      <div role="radiogroup" aria-label="Kelompokkan menurut" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {(Object.keys(QUALITY_DIMENSIONS) as QualityDimension[]).map(k => {
          const on = k === dim
          return (
            <button key={k} type="button" role="radio" aria-checked={on} onClick={() => setDim(k)} style={{
              height: 36, padding: '0 14px', borderRadius: 9, fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer',
              border: on ? 'none' : '1px solid var(--color-border)',
              background: on ? 'var(--color-primary-subtle)' : 'var(--color-surface)',
              color: on ? 'var(--color-primary)' : 'var(--color-text-primary)',
            }}>{CHIP_LABEL[k] ?? QUALITY_DIMENSIONS[k].label}</button>
          )
        })}
      </div>

      <section style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '14px 16px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, borderBottom: '1px solid var(--color-border)' }}>
          <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--color-text-primary)' }}>
            {extremes
              ? <>Tertinggi: <b>{extremes.top.grp}</b>, {rupiah(extremes.top.cltv_12m)} per pelanggan. Terendah: <b>{extremes.bottom.grp}</b>, {rupiah(extremes.bottom.cltv_12m)}.</>
              : 'Belum cukup kelompok yang sudah 12 bulan untuk dibandingkan.'}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center', fontSize: 13, color: 'var(--color-text-primary)' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input type="checkbox" checked={hideSmall} onChange={e => setHideSmall(e.target.checked)} /> Sembunyikan kelompok di bawah {MIN_GROUP_N} pelanggan
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input type="checkbox" checked={showEarly} onChange={e => setShowEarly(e.target.checked)} /> Tampilkan 3 dan 6 bulan
            </label>
          </div>
        </div>

        {error && <div style={{ padding: 16, fontSize: 13, color: 'var(--color-danger)' }}>Gagal memuat data: {error}</div>}
        {!error && rows === null && <div style={{ padding: 16 }}><Skeleton style={{ width: '100%', height: 240 }} /></div>}
        {!error && rows !== null && rows.length === 0 && (
          <div style={{ padding: 16, fontSize: 13, color: 'var(--color-text-secondary)' }}>Belum ada data CLTV untuk brand ini.</div>
        )}
        {!error && shown.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse', minWidth: 760 }}>
              <thead>
                <tr style={{ color: 'var(--color-text-secondary)' }}>
                  <th style={{ ...th, textAlign: 'left' }}>{dimLabel}</th>
                  <th style={th}>Pelanggan</th>
                  {showEarly && <th style={th}>3 bulan</th>}
                  {showEarly && <th style={th}>6 bulan</th>}
                  <th style={{ ...th, textAlign: 'left', width: '32%' }}>Belanja 12 bulan pertama</th>
                  <th style={th}>Beli lagi dalam 3 bulan</th>
                  <th style={th}>Nilai per beli</th>
                </tr>
              </thead>
              <tbody>
                {shown.map(r => (
                  <tr key={r.grp} style={{ borderTop: '1px solid var(--color-border)', color: r.small ? 'var(--color-text-secondary)' : 'var(--color-text-primary)' }}>
                    <td style={{ ...td, textAlign: 'left', fontWeight: 600 }}>{r.grp}{r.small ? ' (kecil)' : ''}</td>
                    <td style={td}>{r.customers.toLocaleString('id-ID')}</td>
                    {showEarly && <td style={td}>{r.n3 > 0 ? rupiah(r.cltv_3m) : '-'}</td>}
                    {showEarly && <td style={td}>{r.n6 > 0 ? rupiah(r.cltv_6m) : '-'}</td>}
                    <td style={{ ...td, textAlign: 'left' }}>
                      {r.n12 > 0 && r.cltv_12m != null ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }} title={`Dari ${r.n12.toLocaleString('id-ID')} pelanggan yang sudah 12 bulan`}>
                          <div style={{ flex: 1, height: 10, borderRadius: 5, background: 'var(--color-surface-alt)', overflow: 'hidden' }}>
                            <div style={{ height: '100%', width: `${(r.cltv_12m / maxCltv) * 100}%`, background: 'var(--color-primary)', opacity: 0.55 }} />
                          </div>
                          <span style={{ width: 110, textAlign: 'right' }}>{rupiah(r.cltv_12m)}</span>
                        </div>
                      ) : <span style={{ color: 'var(--color-text-secondary)' }}>Belum 12 bulan</span>}
                    </td>
                    <td style={td}>{pct(r.repeat_3m)}</td>
                    <td style={td}>{rupiah(r.aov)}</td>
                  </tr>
                ))}
              </tbody>
            </table></CardTable>
          </div>
        )}
        <div style={{ padding: '12px 16px', borderTop: '1px solid var(--color-border)', fontSize: 12, color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
          Belanja 12 bulan hanya dari pelanggan yang order pertamanya sudah lewat 12 bulan. Pelanggan yang order pertamanya berlabel REPEAT tidak dihitung.
          {hideSmall && hiddenSmall > 0 ? ` ${hiddenSmall.toLocaleString('id-ID')} kelompok kecil disembunyikan.` : ''}
          {visible.length > MAX_ROWS ? ` ${(visible.length - MAX_ROWS).toLocaleString('id-ID')} kelompok terkecil lainnya tidak ditampilkan (ada di file Excel).` : ''}
        </div>
      </section>
    </div>
  )
}
