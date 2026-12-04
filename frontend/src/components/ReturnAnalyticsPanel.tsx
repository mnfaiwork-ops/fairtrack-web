import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import {
  type ReturnAnalyticsData,
  type CsReturnStat,
  type ReturnAnalyticsPeriod,
} from '../lib/returnAnalyticsQueries'
import { cardStyle } from '../lib/styles'
import { useNarrow } from '../lib/useNarrow'

interface Props {
  data: ReturnAnalyticsData
  period: ReturnAnalyticsPeriod
  onDrillDown: (target: { cs?: string, courier?: string }) => void
}

function fmtRp(n: number): string {
  return 'Rp ' + Math.round(n).toLocaleString('id-ID')
}

function fmtCompactRp(n: number): string {
  const abs = Math.abs(n)
  if (abs >= 1_000_000_000) return `Rp ${(n / 1_000_000_000).toFixed(1).replace('.', ',')} M`
  if (abs >= 1_000_000) return `Rp ${(n / 1_000_000).toFixed(1).replace('.', ',')} Jt`
  if (abs >= 1_000) return `Rp ${Math.round(n / 1_000).toLocaleString('id-ID')} rb`
  return fmtRp(n)
}

function fmtPct(n: number): string {
  return `${n.toFixed(1).replace('.', ',')}%`
}

function periodShortLabel(p: ReturnAnalyticsPeriod): string {
  if (p === '30d') return '30H'
  if (p === '90d') return '90H'
  if (p === '180d') return '6B'
  return 'ALL'
}

function rateColor(rate: number): string {
  if (rate >= 8) return '#DC2626'
  if (rate >= 5) return '#D97706'
  return '#16A34A'
}

function statusPillStyle(status: CsReturnStat['status']): { bg: string, color: string } {
  switch (status) {
    case 'Perlu Evaluasi': return { bg: 'rgba(220, 38, 38, 0.12)', color: '#B91C1C' }
    case 'Pantau Ketat': return { bg: 'rgba(217, 119, 6, 0.14)', color: '#B45309' }
    case 'Rata-rata Tim': return { bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' }
    case 'Baik': return { bg: 'rgba(22, 163, 74, 0.12)', color: '#15803D' }
    case 'Terbaik': return { bg: 'rgba(22, 163, 74, 0.18)', color: '#166534' }
  }
}

function cellPalette(rate: number, orders: number, isHighest: boolean): { bg: string, color: string, border: string } {
  if (orders === 0) {
    return { bg: 'var(--color-surface-alt)', color: 'var(--color-text-muted)', border: 'var(--color-border)' }
  }
  if (isHighest) {
    return { bg: '#DC2626', color: '#FFFFFF', border: '#B91C1C' }
  }
  if (rate > 8) {
    return { bg: 'rgba(220, 38, 38, 0.13)', color: '#B91C1C', border: 'rgba(220, 38, 38, 0.25)' }
  }
  if (rate >= 5) {
    return { bg: 'rgba(217, 119, 6, 0.14)', color: '#B45309', border: 'rgba(217, 119, 6, 0.28)' }
  }
  return { bg: 'rgba(22, 163, 74, 0.13)', color: '#15803D', border: 'rgba(22, 163, 74, 0.25)' }
}

export default function ReturnAnalyticsPanel({ data, period, onDrillDown }: Props) {
  const narrow = useNarrow()
  const [showAllCs, setShowAllCs] = useState(false)
  const [showAllCourier, setShowAllCourier] = useState(false)

  const visibleCs = showAllCs ? data.byCs : data.byCs.slice(0, 8)
  const visibleCouriers = showAllCourier ? data.byCourier : data.byCourier.slice(0, 8)
  const maxCsRate = Math.max(10, ...data.byCs.map(c => c.returnRate))
  const maxCourierRate = Math.max(10, ...data.byCourier.map(c => c.returnRate))

  if (data.totalOrders === 0) {
    return (
      <div style={{ ...cardStyle, padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>
        Belum ada data order pada rentang waktu ini. Coba ganti periode ke 90 Hari, 6 Bulan, atau Semua Data.
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* 4 KPI Summary Cards */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: narrow ? 'repeat(2, 1fr)' : 'repeat(4, 1fr)',
        gap: 12,
      }}>
        <div style={{
          padding: '14px 16px', borderRadius: 12,
          background: 'rgba(220, 38, 38, 0.05)', border: '1px solid rgba(220, 38, 38, 0.22)',
        }}>
          <div style={{ fontSize: 10, fontWeight: 700, color: '#B91C1C', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Total Paket Retur ({periodShortLabel(period)})
          </div>
          <div style={{ fontSize: narrow ? 20 : 24, fontWeight: 800, color: '#B91C1C', marginTop: 4 }}>
            {data.totalReturnPackages.toLocaleString('id-ID')} paket
          </div>
          <div style={{ fontSize: 11, color: '#991B1B', marginTop: 4 }}>
            Rate {fmtPct(data.overallRate)} dari {data.totalOrders.toLocaleString('id-ID')} total order
          </div>
        </div>

        <div style={{
          padding: '14px 16px', borderRadius: 12,
          background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)',
        }}>
          <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Omzet & Ongkir Terancam
          </div>
          <div style={{ fontSize: narrow ? 20 : 24, fontWeight: 800, color: 'var(--color-text-primary)', marginTop: 4 }}>
            {fmtCompactRp(data.atRiskRevenue)}
          </div>
          <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 4 }}>
            Estimasi ongkir hangus: {fmtRp(data.estimatedShippingLoss)}
          </div>
        </div>

        <div style={{
          padding: '14px 16px', borderRadius: 12,
          background: 'rgba(217, 119, 6, 0.06)', border: '1px solid rgba(217, 119, 6, 0.25)',
        }}>
          <div style={{ fontSize: 10, fontWeight: 700, color: '#B45309', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Ekspedisi Rate Tertinggi
          </div>
          <div style={{
            fontSize: narrow ? 18 : 22, fontWeight: 800, color: '#92400E', marginTop: 4,
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          }} title={data.topExpedition?.courier ?? '—'}>
            {data.topExpedition?.courier ?? '—'}
          </div>
          <div style={{ fontSize: 11, color: '#B45309', marginTop: 4 }}>
            {data.topExpedition
              ? `${fmtPct(data.topExpedition.returnRate)} retur (${data.topExpedition.returnCount} pkt) · Rugi ongkir ${fmtCompactRp(data.topExpedition.shippingLoss)}`
              : 'Tidak ada paket retur'}
          </div>
        </div>

        <div style={{
          padding: '14px 16px', borderRadius: 12,
          background: 'rgba(217, 119, 6, 0.06)', border: '1px solid rgba(217, 119, 6, 0.25)',
        }}>
          <div style={{ fontSize: 10, fontWeight: 700, color: '#B45309', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            CS Rate Retur Tertinggi
          </div>
          <div style={{
            fontSize: narrow ? 18 : 22, fontWeight: 800, color: '#92400E', marginTop: 4,
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          }} title={data.topCs?.cs ?? '—'}>
            {data.topCs?.cs ?? '—'}
          </div>
          <div style={{ fontSize: 11, color: '#B45309', marginTop: 4 }}>
            {data.topCs
              ? `${fmtPct(data.topCs.returnRate)} retur (${data.topCs.returnCount} dari ${data.topCs.totalOrders} ord) · ${fmtCompactRp(data.topCs.atRiskRevenue)}`
              : 'Tidak ada paket retur'}
          </div>
        </div>
      </div>

      {/* 2 Side-by-Side Analytics Tables: Per CS & Per Ekspedisi */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: narrow ? 'minmax(0, 1fr)' : '1fr 1fr',
        gap: 16,
        alignItems: 'start',
      }}>
        {/* Table 1: Per CS */}
        <div style={{ ...cardStyle, padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>
              1. Analisis Retur per CS (Terhadap Semua CS Aktif)
            </h3>
            <p style={{ margin: '3px 0 0', fontSize: 11, color: 'var(--color-text-muted)' }}>
              Rasio retur = Paket Retur ÷ Total Order CS · Klik baris CS untuk buka daftar alertnya
            </p>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--color-border)', color: 'var(--color-text-muted)', fontSize: 10, textTransform: 'uppercase' }}>
                  <th style={{ textAlign: 'left', padding: '6px 6px 8px 0', fontWeight: 700 }}>Nama CS</th>
                  <th style={{ textAlign: 'right', padding: '6px 6px 8px', fontWeight: 700 }}>Order</th>
                  <th style={{ textAlign: 'right', padding: '6px 6px 8px', fontWeight: 700 }}>Retur</th>
                  <th style={{ textAlign: 'left', padding: '6px 8px 8px', fontWeight: 700, minWidth: 110 }}>Rate Retur</th>
                  <th style={{ textAlign: 'right', padding: '6px 6px 8px', fontWeight: 700 }}>Nominal</th>
                  <th style={{ textAlign: 'right', padding: '6px 0 8px 6px', fontWeight: 700 }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {visibleCs.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ padding: '18px 0', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                      Belum ada data CS pada periode ini.
                    </td>
                  </tr>
                ) : visibleCs.map(row => {
                  const pill = statusPillStyle(row.status)
                  const barColor = rateColor(row.returnRate)
                  return (
                    <tr
                      key={row.cs}
                      onClick={() => row.returnCount > 0 && onDrillDown({ cs: row.cs })}
                      title={row.returnCount > 0 ? `Klik untuk melihat alert milik ${row.cs}` : undefined}
                      style={{
                        borderBottom: '1px solid var(--color-border)',
                        cursor: row.returnCount > 0 ? 'pointer' : 'default',
                      }}
                    >
                      <td style={{ padding: '9px 6px 9px 0', fontWeight: 600, color: 'var(--color-text-primary)', whiteSpace: 'nowrap' }}>
                        {row.cs}
                      </td>
                      <td style={{ padding: '9px 6px', textAlign: 'right', color: 'var(--color-text-secondary)' }}>
                        {row.totalOrders.toLocaleString('id-ID')}
                      </td>
                      <td style={{ padding: '9px 6px', textAlign: 'right', fontWeight: 700, color: row.returnCount > 0 ? barColor : 'var(--color-text-muted)' }}>
                        {row.returnCount.toLocaleString('id-ID')}
                      </td>
                      <td style={{ padding: '9px 8px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontWeight: 700, color: barColor, minWidth: 38, fontSize: 11 }}>
                            {fmtPct(row.returnRate)}
                          </span>
                          <div style={{ flex: 1, height: 6, borderRadius: 999, background: 'var(--color-surface-alt)', overflow: 'hidden', minWidth: 44 }}>
                            <div style={{
                              height: '100%',
                              width: `${Math.min(100, (row.returnRate / maxCsRate) * 100)}%`,
                              background: barColor,
                              borderRadius: 999,
                            }} />
                          </div>
                        </div>
                      </td>
                      <td style={{ padding: '9px 6px', textAlign: 'right', fontWeight: 600, color: 'var(--color-text-primary)', whiteSpace: 'nowrap' }}>
                        {fmtCompactRp(row.atRiskRevenue)}
                      </td>
                      <td style={{ padding: '9px 0 9px 6px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <span style={{
                          display: 'inline-block', padding: '3px 8px', borderRadius: 999,
                          fontSize: 10, fontWeight: 700, background: pill.bg, color: pill.color,
                        }}>
                          {row.status}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {data.byCs.length > 8 && (
            <button
              type="button"
              onClick={() => setShowAllCs(v => !v)}
              style={{
                alignSelf: 'flex-start', border: 'none', background: 'none', padding: 0,
                fontSize: 11, fontWeight: 600, color: 'var(--color-primary)', cursor: 'pointer', fontFamily: 'inherit',
              }}
            >
              {showAllCs ? 'Tampilkan ringkas (8 CS)' : `Lihat semua ${data.byCs.length} CS aktif →`}
            </button>
          )}

          {data.csInsight && (
            <div style={{
              padding: '10px 12px', borderRadius: 9,
              background: 'rgba(220, 38, 38, 0.06)', border: '1px solid rgba(220, 38, 38, 0.2)',
              fontSize: 11, lineHeight: 1.5, color: '#991B1B',
            }}>
              <strong>Insight CS:</strong> {data.csInsight}
            </div>
          )}
        </div>

        {/* Table 2: Per Ekspedisi */}
        <div style={{ ...cardStyle, padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>
              2. Analisis Retur per Ekspedisi yang Dipakai
            </h3>
            <p style={{ margin: '3px 0 0', fontSize: 11, color: 'var(--color-text-muted)' }}>
              Perbandingan rate retur antar kurir, estimasi rugi ongkir & kendala dominan
            </p>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--color-border)', color: 'var(--color-text-muted)', fontSize: 10, textTransform: 'uppercase' }}>
                  <th style={{ textAlign: 'left', padding: '6px 6px 8px 0', fontWeight: 700 }}>Ekspedisi</th>
                  <th style={{ textAlign: 'right', padding: '6px 6px 8px', fontWeight: 700 }}>Order</th>
                  <th style={{ textAlign: 'right', padding: '6px 6px 8px', fontWeight: 700 }}>Retur</th>
                  <th style={{ textAlign: 'left', padding: '6px 8px 8px', fontWeight: 700, minWidth: 110 }}>Rate Retur</th>
                  <th style={{ textAlign: 'right', padding: '6px 6px 8px', fontWeight: 700 }}>Rugi Ongkir</th>
                  <th style={{ textAlign: 'left', padding: '6px 0 8px 6px', fontWeight: 700 }}>Kendala Utama</th>
                </tr>
              </thead>
              <tbody>
                {visibleCouriers.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ padding: '18px 0', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                      Belum ada data ekspedisi pada periode ini.
                    </td>
                  </tr>
                ) : visibleCouriers.map(row => {
                  const barColor = rateColor(row.returnRate)
                  return (
                    <tr
                      key={row.courier}
                      onClick={() => row.returnCount > 0 && onDrillDown({ courier: row.courier })}
                      title={row.returnCount > 0 ? `Klik untuk melihat alert kurir ${row.courier}` : undefined}
                      style={{
                        borderBottom: '1px solid var(--color-border)',
                        cursor: row.returnCount > 0 ? 'pointer' : 'default',
                      }}
                    >
                      <td style={{ padding: '9px 6px 9px 0', fontWeight: 600, color: 'var(--color-text-primary)', whiteSpace: 'nowrap' }}>
                        {row.courier}
                      </td>
                      <td style={{ padding: '9px 6px', textAlign: 'right', color: 'var(--color-text-secondary)' }}>
                        {row.totalOrders.toLocaleString('id-ID')}
                      </td>
                      <td style={{ padding: '9px 6px', textAlign: 'right', fontWeight: 700, color: row.returnCount > 0 ? barColor : 'var(--color-text-muted)' }}>
                        {row.returnCount.toLocaleString('id-ID')}
                      </td>
                      <td style={{ padding: '9px 8px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontWeight: 700, color: barColor, minWidth: 38, fontSize: 11 }}>
                            {fmtPct(row.returnRate)}
                          </span>
                          <div style={{ flex: 1, height: 6, borderRadius: 999, background: 'var(--color-surface-alt)', overflow: 'hidden', minWidth: 44 }}>
                            <div style={{
                              height: '100%',
                              width: `${Math.min(100, (row.returnRate / maxCourierRate) * 100)}%`,
                              background: barColor,
                              borderRadius: 999,
                            }} />
                          </div>
                        </div>
                      </td>
                      <td style={{ padding: '9px 6px', textAlign: 'right', fontWeight: 600, color: 'var(--color-text-primary)', whiteSpace: 'nowrap' }}>
                        {fmtCompactRp(row.shippingLoss)}
                      </td>
                      <td style={{
                        padding: '9px 0 9px 6px', fontSize: 11, color: row.returnRate >= 8 ? '#B91C1C' : 'var(--color-text-secondary)',
                        maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      }} title={row.topReason}>
                        {row.topReason}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {data.byCourier.length > 8 && (
            <button
              type="button"
              onClick={() => setShowAllCourier(v => !v)}
              style={{
                alignSelf: 'flex-start', border: 'none', background: 'none', padding: 0,
                fontSize: 11, fontWeight: 600, color: 'var(--color-primary)', cursor: 'pointer', fontFamily: 'inherit',
              }}
            >
              {showAllCourier ? 'Tampilkan ringkas (8 ekspedisi)' : `Lihat semua ${data.byCourier.length} ekspedisi →`}
            </button>
          )}

          {data.courierInsight && (
            <div style={{
              padding: '10px 12px', borderRadius: 9,
              background: 'rgba(217, 119, 6, 0.08)', border: '1px solid rgba(217, 119, 6, 0.25)',
              fontSize: 11, lineHeight: 1.5, color: '#92400E',
            }}>
              <strong>Insight Ekspedisi:</strong> {data.courierInsight}
            </div>
          )}
        </div>
      </div>

      {/* Card 3: Matriks Risiko CS x Ekspedisi */}
      {data.matrixRows.length > 0 && data.matrixCouriers.length > 0 && (
        <div style={{ ...cardStyle, padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                3. Matriks Risiko: Kombinasi CS × Ekspedisi (Rate Retur % & Jumlah Paket)
              </h3>
              <p style={{ margin: '3px 0 0', fontSize: 11, color: 'var(--color-text-muted)' }}>
                Klik sel mana saja untuk langsung filter daftar paket Return Alert sesuai CS & Ekspedisi tersebut
              </p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 11, fontWeight: 600, flexWrap: 'wrap' }}>
              <span style={{ color: '#15803D' }}>● &lt;5% Aman</span>
              <span style={{ color: '#B45309' }}>● 5–8% Pantau</span>
              <span style={{ color: '#B91C1C' }}>● &gt;8% Risiko Tinggi</span>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: '8px 6px', fontSize: 12 }}>
              <thead>
                <tr style={{ color: 'var(--color-text-muted)', fontSize: 10, textTransform: 'uppercase' }}>
                  <th style={{ textAlign: 'left', padding: '4px 6px 4px 0', fontWeight: 700, minWidth: 140 }}>Tim CS / Ekspedisi</th>
                  {data.matrixCouriers.map(courier => (
                    <th key={courier} style={{ textAlign: 'center', padding: '4px 6px', fontWeight: 700, minWidth: 125 }}>
                      {courier}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.matrixRows.map(row => (
                  <tr key={row.cs}>
                    <td style={{ padding: '4px 6px 4px 0', fontWeight: 700, color: 'var(--color-text-primary)', whiteSpace: 'nowrap' }}>
                      {row.cs}{' '}
                      <span style={{ fontWeight: 600, color: rateColor(row.csRate), fontSize: 11 }}>
                        ({fmtPct(row.csRate)})
                      </span>
                    </td>
                    {row.cells.map(cell => {
                      const key = `${cell.cs}|||${cell.courier}`
                      const isHighest = key === data.highestRiskCellKey
                      const pal = cellPalette(cell.returnRate, cell.totalOrders, isHighest)
                      const clickable = cell.returnCount > 0
                      return (
                        <td key={cell.courier} style={{ padding: 0 }}>
                          <button
                            type="button"
                            disabled={!clickable}
                            onClick={() => clickable && onDrillDown({ cs: cell.cs, courier: cell.courier })}
                            title={
                              cell.totalOrders > 0
                                ? `${cell.cs} × ${cell.courier}: ${cell.returnCount} retur dari ${cell.totalOrders} order (${fmtPct(cell.returnRate)})${clickable ? ' — klik untuk filter daftar alert' : ''}`
                                : `${cell.cs} × ${cell.courier}: belum ada order`
                            }
                            style={{
                              width: '100%',
                              padding: '8px 10px',
                              borderRadius: 8,
                              border: `1px solid ${pal.border}`,
                              background: pal.bg,
                              color: pal.color,
                              fontSize: 11,
                              fontWeight: 700,
                              fontFamily: 'inherit',
                              cursor: clickable ? 'pointer' : 'default',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 4,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {cell.totalOrders === 0 ? (
                              '—'
                            ) : (
                              <>
                                <span>{fmtPct(cell.returnRate)} ({cell.returnCount} pkt)</span>
                                {isHighest && <AlertTriangle size={12} />}
                              </>
                            )}
                          </button>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
