import { stageLabel } from '../lib/checkpoints'
import { useState } from 'react'
import { MessageCircle, Check } from 'lucide-react'
import { TASK_FOLD, type DashboardTask } from '../lib/dashboardTasks'
import PhoneCopyButton from './PhoneCopyButton'

const URGENCY_COLOR: Record<DashboardTask['urgency'], string> = {
  telat: 'var(--color-danger)',
  hari_ini: 'var(--color-warning)',
  akan_datang: 'var(--color-border)',
}

export default function TaskCardGrid({ tasks, onMarkDone, onChatWa }: {
  tasks: DashboardTask[]
  onMarkDone: (task: DashboardTask) => void
  onChatWa: (task: DashboardTask) => void
}) {
  const [expanded, setExpanded] = useState(false)

  if (tasks.length === 0) {
    return (
      <div style={{
        padding: 24, borderRadius: 10, border: '1px solid var(--color-border)',
        background: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)',
        fontSize: 13, textAlign: 'center',
      }}>
        Tidak ada tugas hari ini. Semua beres! 🎉
      </div>
    )
  }

  const visible = expanded ? tasks : tasks.slice(0, TASK_FOLD)
  const hiddenCount = Math.max(0, tasks.length - TASK_FOLD)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{
        display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10,
        ...(expanded ? { maxHeight: 480, overflowY: 'auto' } : {}),
      }}>
        {visible.map(t => {
          const dayLabel = t.day != null ? ` · ${stageLabel(t.day)}` : ''
          const hasPhone = t.customerPhone != null && t.customerPhone.trim() !== ''
          return (
            <div key={`${t.table}-${t.id}`} style={{
              border: `1px solid var(--color-border)`, borderLeft: `3px solid ${URGENCY_COLOR[t.urgency]}`,
              borderRadius: 8, padding: 12, display: 'flex', flexDirection: 'column', gap: 8,
              background: 'var(--color-surface)',
            }}>
              <div style={{ fontSize: 10, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: 0.3 }}>
                {t.kind}{dayLabel}
              </div>
              <div>
                <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--color-text-primary)', marginBottom: 2 }}>
                  {t.customerName?.trim() ? t.customerName : '(Tanpa nama)'}
                </div>
                {t.customerPhone && <PhoneCopyButton phone={t.customerPhone} />}
              </div>
              <div style={{ fontSize: 11, color: URGENCY_COLOR[t.urgency], fontWeight: 600 }}>
                {t.urgencyLabel}
              </div>
              <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
                <button
                  onClick={() => onChatWa(t)}
                  disabled={!hasPhone}
                  title={hasPhone ? 'Chat via WhatsApp' : 'Nomor tidak tersedia'}
                  style={{
                    flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4,
                    fontSize: 12, padding: '6px 8px', borderRadius: 6, fontFamily: 'inherit',
                    border: '1px solid var(--color-border)', background: 'transparent',
                    color: hasPhone ? 'var(--color-text-primary)' : 'var(--color-text-muted)',
                    cursor: hasPhone ? 'pointer' : 'not-allowed',
                  }}
                >
                  <MessageCircle size={13} /> Chat WA
                </button>
                <button
                  onClick={() => onMarkDone(t)}
                  aria-label="Tandai selesai"
                  title="Tandai selesai"
                  style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    padding: '6px 10px', borderRadius: 6, border: 'none', cursor: 'pointer',
                    background: 'var(--color-accent)', color: '#fff',
                  }}
                >
                  <Check size={14} />
                </button>
              </div>
            </div>
          )
        })}
      </div>
      {hiddenCount > 0 && (
        <button
          onClick={() => setExpanded(e => !e)}
          style={{
            alignSelf: 'flex-start', fontSize: 12, padding: '6px 12px', borderRadius: 6,
            border: '1px solid var(--color-border)', background: 'transparent',
            color: 'var(--color-text-secondary)', cursor: 'pointer', fontFamily: 'inherit',
          }}
        >
          {expanded ? 'Sembunyikan' : `Lihat semua (${hiddenCount} tugas lain)`}
        </button>
      )}
    </div>
  )
}
