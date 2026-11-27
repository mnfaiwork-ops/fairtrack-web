// Pengaturan › Model Peluang Beli Lagi: one card per brand with the latest training, its backtest
// scoreboard (GMV capture at 30/50/70%) and the last 10 trainings. Spec "Status panel".
import { useEffect, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { getBtydModelHistory, shortDay, type BtydModelRow } from '../lib/btyd/btydQueries'
import { runDerived } from '../lib/derivedJobs'
import { cardStyle, primaryBtnStyle } from '../lib/styles'
import CardTable from './mobile/CardTable'

const STATUS_TEXT: Record<string, string> = {
  passed: 'Lolos uji', failed: 'Belum lolos uji', insufficient_data: 'Data belum cukup', fit_error: 'Gagal dilatih',
}
const MODE_TEXT: Record<string, string> = { model: 'Model', gabungan: 'Gabungan', last_order: 'Order terakhir' }
const ORDER_ROWS: [string, string][] = [
  ['model', 'Model'], ['rfm_simple', 'RFM sederhana'], ['last_order', 'Order terakhir'], ['gabungan', 'Gabungan'],
]

function BrandCard({ brand, version }: { brand: 'amura' | 'reglow', version: number }) {
  const [rows, setRows] = useState<BtydModelRow[]>([])
  useEffect(() => { getBtydModelHistory(brand, 10).then(setRows) }, [brand, version])
  const latest = rows[0]
  const backtest = latest?.backtest_json ? JSON.parse(latest.backtest_json) : null
  const cell = { padding: '6px 8px', fontSize: 12 } as const

  return (
    <div style={{ ...cardStyle, padding: 20 }}>
      <h3 style={{ fontSize: 15, fontWeight: 600, margin: '0 0 10px' }}>{brand === 'amura' ? 'Amura' : 'Reglow'}</h3>
      {!latest ? (
        <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Model belum pernah dilatih.</div>
      ) : (
        <>
          <div style={{ fontSize: 13, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 12px', marginBottom: 12 }}>
            <span>Status</span><strong>{STATUS_TEXT[latest.status] ?? latest.status}</strong>
            <span>Urutan dipakai</span><strong>{MODE_TEXT[latest.ranking_mode] ?? latest.ranking_mode}</strong>
            <span>Dilatih</span><span>{latest.trained_at}</span>
            <span>Tanggal acuan</span><span>{latest.reference_date}</span>
            <span>Customer / repeat</span><span>{latest.n_customers.toLocaleString('id-ID')} / {latest.n_repeaters.toLocaleString('id-ID')}</span>
          </div>
          {latest.message && <div style={{ fontSize: 12, color: 'var(--color-warning, #b45309)', marginBottom: 12 }}>{latest.message}</div>}
          {backtest && (
            <CardTable><table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 8 }}>
              <thead>
                <tr><th style={{ ...cell, textAlign: 'left' }}>Urutan (uji s.d. {backtest.cal_end})</th><th style={cell}>30%</th><th style={cell}>50%</th><th style={cell}>70%</th></tr>
              </thead>
              <tbody>
                {ORDER_ROWS.map(([key, label]) => (
                  <tr key={key} style={{ borderTop: '1px solid var(--color-border)' }}>
                    <td style={cell}>{label}</td>
                    {(backtest.capture[key] as number[]).map((v, i) => <td key={i} style={{ ...cell, textAlign: 'center' }}>{v.toLocaleString('id-ID')}%</td>)}
                  </tr>
                ))}
              </tbody>
            </table></CardTable>
          )}
          {backtest && <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Porsi omzet customer lama yang tertangkap kalau hanya mengirim ke X% teratas. Selisih jumlah order (info): {backtest.order_error_pct.toLocaleString('id-ID')}%.</div>}
          {rows.length > 1 && (
            <details style={{ marginTop: 12, fontSize: 12 }}>
              <summary style={{ cursor: 'pointer' }}>Riwayat latihan</summary>
              {rows.map(r => (
                <div key={r.id} style={{ padding: '4px 0', color: 'var(--color-text-secondary)' }}>
                  {shortDay(r.trained_at)} · {STATUS_TEXT[r.status] ?? r.status} · {MODE_TEXT[r.ranking_mode] ?? r.ranking_mode}
                  {r.backtest_json && ` · model 50%: ${JSON.parse(r.backtest_json).capture.model[1]}%`}
                </div>
              ))}
            </details>
          )}
        </>
      )}
    </div>
  )
}

export default function BtydModelPanel() {
  const [status, setStatus] = useState<{ running: boolean, error: string | null, version: number }>({ running: false, error: null, version: 0 })

  async function retrain() {
    setStatus(s => ({ ...s, running: true, error: null }))
    try {
      await runDerived(['btyd'])
      setStatus(s => ({ running: false, error: null, version: s.version + 1 }))
    } catch (e) {
      setStatus(s => ({ ...s, running: false, error: e instanceof Error ? e.message : String(e) }))
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...cardStyle, padding: 20, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
          Model dilatih ulang otomatis tiap malam. Uji ulang memakai 92 hari terakhir.
          {status.error && <div style={{ color: 'var(--color-danger, #b91c1c)', marginTop: 4 }}>Gagal: {status.error}</div>}
        </div>
        <button onClick={retrain} disabled={status.running} style={primaryBtnStyle}>
          {status.running ? <Loader2 size={16} className="spin" /> : <><RefreshCw size={16} /> Latih ulang</>}
        </button>
      </div>
      <BrandCard brand="amura" version={status.version} />
      <BrandCard brand="reglow" version={status.version} />
    </div>
  )
}
