import type { LadderRow } from '../lib/cltvQueries'
import { simulateLadder } from '../lib/cltvMath'
import { rupiah, pct } from '../lib/cltvFormat'
import { cardStyle, inputStyle } from '../lib/styles'
import { Skeleton } from './Skeleton'
import CardTable from './mobile/CardTable'

const num = (n: number) => Math.round(n).toLocaleString('id-ID')
const th = { padding: '8px 10px', fontWeight: 600, textAlign: 'right' as const, whiteSpace: 'nowrap' as const }
const td = { padding: '9px 10px', textAlign: 'right' as const, whiteSpace: 'nowrap' as const }
const muted = { fontSize: 12, color: 'var(--color-text-secondary)' } as const

// CLTV > Pola Beli: how many customers reached each purchase, and what +X% at every repeat step
// would add (cltvMath.simulateLadder). The director's ladder: 1.500 > 950 > 750 > 300.
export default function CltvRepeatLadder({ ladder, upliftPct, onUplift }: {
  ladder: LadderRow[] | null, upliftPct: number, onUplift: (pct: number) => void
}) {
  const sim = ladder ? simulateLadder(ladder, upliftPct) : null

  return (
    <section style={{ ...cardStyle, padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, alignItems: 'flex-end' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>Tangga repeat & simulasi</h3>
          <div style={{ ...muted, marginTop: 4, maxWidth: 640 }}>
            Berapa pelanggan yang sampai order ke-1, ke-2, ke-3, dan seterusnya. Semua pelanggan dihitung, termasuk yang baru
            beli, jadi persennya lebih rendah dari kotak di atas yang hanya menilai pelanggan yang sudah 180 hari.
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--color-text-secondary)' }}>
          Tambah pelanggan di tiap langkah repeat
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            +<input
              type="number" min={0} max={200} step={5} value={upliftPct}
              onChange={e => onUplift(Math.min(200, Math.max(0, Number(e.target.value) || 0)))}
              style={{ ...inputStyle, width: 72, height: 34, textAlign: 'right' }}
            />%
          </span>
        </label>
      </div>

      {sim === null ? <Skeleton style={{ width: '100%', height: 160 }} /> : sim.steps.length === 0 ? (
        <div style={muted}>Belum ada data order.</div>
      ) : (
        <>
          <div style={{ overflowX: 'auto' }}>
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ color: 'var(--color-text-secondary)' }}>
                  <th style={{ ...th, textAlign: 'left' }}>Order ke-</th>
                  <th style={th}>Pelanggan</th>
                  <th style={th} title="Dari pelanggan di langkah sebelumnya">Lanjut</th>
                  <th style={th} title="Rata-rata nilai order di langkah ini (versi Finance)">Nilai order</th>
                  <th style={th}>Simulasi +{upliftPct}%</th>
                  <th style={th}>Lanjut (simulasi)</th>
                  <th style={th}>Tambahan pelanggan</th>
                  <th style={th}>Tambahan omzet</th>
                </tr>
              </thead>
              <tbody>
                {sim.steps.map(s => (
                  <tr key={s.step} style={{ borderTop: '1px solid var(--color-border)', color: 'var(--color-text-primary)' }}>
                    <td style={{ ...td, textAlign: 'left', fontWeight: 600 }}>Order ke-{s.step}</td>
                    <td style={td}>{num(s.reached)}</td>
                    <td style={td}>{s.rate == null ? '–' : pct(s.rate, 0)}</td>
                    <td style={td}>{s.avgValue == null ? '–' : rupiah(s.avgValue)}</td>
                    <td style={{ ...td, fontWeight: 600 }}>{num(s.projected)}</td>
                    <td style={td}>{s.projectedRate == null ? '–' : pct(s.projectedRate, 0)}</td>
                    <td style={{ ...td, color: s.extraCustomers > 0 ? 'var(--color-success)' : 'var(--color-text-muted)' }}>
                      {s.extraCustomers > 0 ? `+${num(s.extraCustomers)}` : '–'}
                    </td>
                    <td style={{ ...td, color: s.extraRevenue > 0 ? 'var(--color-success)' : 'var(--color-text-muted)' }}>
                      {s.extraRevenue > 0 ? `+${rupiah(s.extraRevenue)}` : '–'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></CardTable>
          </div>
          <div style={{ padding: '10px 12px', borderRadius: 11, background: 'var(--color-primary-subtle)', fontSize: 13, lineHeight: 1.5 }}>
            Dengan +{upliftPct}% pelanggan di tiap langkah repeat: <b>+{num(sim.extraOrders)} order</b>
            {sim.baseOrders > 0 && <> ({pct(sim.extraOrders / sim.baseOrders, 0)} dari {num(sim.baseOrders)} order)</>} dan
            {' '}<b>+{rupiah(sim.extraRevenue)}</b> omzet
            {sim.baseRevenue > 0 && <> ({pct(sim.extraRevenue / sim.baseRevenue, 0)})</>}, dengan nilai order per langkah yang sama.
          </div>
          <div style={muted}>
            Order pertama tidak ikut ditambah karena itu urusan akuisisi, bukan retensi. Simulasi di tiap langkah tidak bisa lebih
            dari langkah sebelumnya. Hanya sampai order ke-6; order setelahnya tidak dihitung.
          </div>
        </>
      )}
    </section>
  )
}
