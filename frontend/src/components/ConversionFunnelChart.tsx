import type { FunnelStage } from '../lib/conversionFunnelQueries'

const STAGE_LABELS = ['Pembelian ke-1', 'Pembelian ke-2', 'Pembelian ke-3', 'Pembelian ke-4']

// Horizontal bars rather than a tapered funnel polygon: the drop between stages is usually
// enormous (a few percent convert), and a tapered shape at that ratio collapses the later stages
// into invisible slivers. Bars keep every stage clickable and readable at any ratio.
export default function ConversionFunnelChart({ stages, activeStep, onStageClick }: {
  stages: FunnelStage[]
  /** 1 = 1→2, 2 = 2→3, 3 = 3→4 — highlights the pair of stages the table is showing. */
  activeStep: number
  onStageClick: (step: number) => void
}) {
  const max = Math.max(...stages.map(s => s.customers), 1)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {stages.map((stage, i) => {
        const involved = i === activeStep - 1 || i === activeStep
        const clickableStep = i === 0 ? 1 : i
        return (
          <div key={stage.purchaseNumber}>
            <div
              onClick={() => onStageClick(Math.min(clickableStep, 3))}
              style={{ display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer' }}
            >
              <div style={{ width: 108, fontSize: 12, color: involved ? 'var(--color-text-primary)' : 'var(--color-text-secondary)', fontWeight: involved ? 700 : 500 }}>
                {STAGE_LABELS[i]}
              </div>
              <div style={{ flex: 1, height: 26, background: 'var(--color-surface-alt)', borderRadius: 6, overflow: 'hidden' }}>
                <div style={{
                  width: `${(stage.customers / max) * 100}%`, height: '100%', borderRadius: 6,
                  background: 'var(--color-primary)', opacity: involved ? 1 : 0.45,
                  transition: 'opacity 120ms ease',
                }} />
              </div>
              <div style={{ width: 92, textAlign: 'right', fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                {stage.customers.toLocaleString('id-ID')}
              </div>
            </div>
            {i < stages.length - 1 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '2px 0' }}>
                <div style={{ width: 108 }} />
                <div style={{ flex: 1, fontSize: 11, color: 'var(--color-text-muted)' }}>
                  ↓ {stages[i + 1].rateFromPrevious}% lanjut ke pembelian ke-{stage.purchaseNumber + 1}
                </div>
                <div style={{ width: 92 }} />
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
