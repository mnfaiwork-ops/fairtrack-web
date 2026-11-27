import { useState } from 'react'
import { Check, Copy, MessageCircle } from 'lucide-react'
import { stageLabel } from '../../lib/checkpoints'
import { waNumber } from '../../lib/phone'
import type { DashboardTask } from '../../lib/dashboardTasks'
import { MBadge, MChips, MEmpty, mBtn, mBtnPrimary, mCard } from './ui'

const URGENCY: Record<DashboardTask['urgency'], { bg: string, fg: string, line: string }> = {
  telat: { bg: 'var(--color-danger-subtle)', fg: 'var(--color-danger)', line: 'var(--color-danger)' },
  hari_ini: { bg: 'var(--color-warning-subtle)', fg: 'var(--color-text-primary)', line: 'var(--color-border)' },
  akan_datang: { bg: 'var(--color-surface-alt)', fg: 'var(--color-text-secondary)', line: 'var(--color-border)' },
}

type Filter = 'semua' | 'telat' | 'hari_ini'
const FOLD = 6

function CopyPhone({ phone }: { phone: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button type="button" aria-label="Salin nomor HP" onClick={async () => {
      await navigator.clipboard.writeText(`wa.me/${waNumber(phone)}`)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    }} style={{ ...mBtn, width: 44, padding: 0, flexShrink: 0, color: copied ? 'var(--color-success)' : 'var(--color-text-secondary)' }}>
      {copied ? <Check size={16} /> : <Copy size={16} />}
    </button>
  )
}

/** Tugas hari ini versi HP: kartu besar dengan Chat WA dan Tandai selesai, bisa disaring telat/hari ini. */
export default function TaskListMobile({ tasks, onMarkDone, onChatWa }: {
  tasks: DashboardTask[]
  onMarkDone: (task: DashboardTask) => void
  onChatWa: (task: DashboardTask) => void
}) {
  const [filter, setFilter] = useState<Filter>('semua')
  const [expanded, setExpanded] = useState(false)
  const late = tasks.filter(t => t.urgency === 'telat').length
  const today = tasks.filter(t => t.urgency === 'hari_ini').length
  const shown = tasks.filter(t => filter === 'semua' || t.urgency === filter)
  const visible = expanded ? shown : shown.slice(0, FOLD)

  if (tasks.length === 0) return <MEmpty>Tidak ada tugas hari ini.</MEmpty>

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <MChips<Filter> label="Saring tugas" value={filter} onChange={v => { setFilter(v); setExpanded(false) }} options={[
        { value: 'semua', label: `Semua · ${tasks.length}` },
        { value: 'telat', label: `Telat · ${late}` },
        { value: 'hari_ini', label: `Hari ini · ${today}` },
      ]} />
      {shown.length === 0 && <MEmpty>Tidak ada tugas di filter ini.</MEmpty>}
      {visible.map(t => {
        const u = URGENCY[t.urgency]
        const hasPhone = !!t.customerPhone?.trim()
        return (
          <article key={`${t.table}-${t.id}`} style={{ ...mCard, borderRadius: 18, borderColor: u.line, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' }}>
                {t.kind}{t.day != null ? ` · ${stageLabel(t.day)}` : ''}
              </span>
              <MBadge bg={u.bg} fg={u.fg}>{t.urgencyLabel}</MBadge>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>
                  {t.customerName?.trim() ? t.customerName : '(Tanpa nama)'}
                </div>
                {hasPhone && <div className="font-mono" style={{ marginTop: 2, fontSize: 13, color: 'var(--color-text-secondary)' }}>{t.customerPhone}</div>}
              </div>
              {hasPhone && <CopyPhone phone={t.customerPhone!} />}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
              <button type="button" onClick={() => onChatWa(t)} disabled={!hasPhone} style={{ ...mBtn, opacity: hasPhone ? 1 : 0.5, cursor: hasPhone ? 'pointer' : 'not-allowed' }}>
                <MessageCircle size={16} /> Chat WA
              </button>
              <button type="button" onClick={() => onMarkDone(t)} style={mBtnPrimary}>
                <Check size={16} /> Tandai selesai
              </button>
            </div>
          </article>
        )
      })}
      {shown.length > FOLD && (
        <button type="button" onClick={() => setExpanded(e => !e)} style={{ ...mBtn, background: 'var(--color-primary-subtle)', color: 'var(--color-primary-text)', borderColor: 'var(--color-primary-subtle)' }}>
          {expanded ? 'Tampilkan lebih sedikit' : `Lihat semua ${shown.length} tugas`}
        </button>
      )}
    </div>
  )
}
