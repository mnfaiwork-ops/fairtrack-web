import { useMemo, useState, type SyntheticEvent } from 'react'
import { CheckCircle2, MoreVertical, Copy, Check, ChevronUp, ChevronDown } from 'lucide-react'
import type { ScheduleRow } from '../lib/scheduleQueries'
import PhoneCopyButton from './PhoneCopyButton'
import { stageLabel, isReadOnlyStage } from '../lib/checkpoints'
import type { OptionalColumn } from '../lib/tableColumns'
import { PRIORITY_LABEL, priorityRank, type PriorityTier } from '../lib/priority'
import { hasScriptStage } from '../lib/cpScripts'

type SortKey = 'prioritas' | 'customer' | 'produk' | 'stage' | 'awb' | 'jatuh_tempo' | 'sisa_hari' | 'everpro' | 'kontak_organic' | 'status'
type SortDir = 'asc' | 'desc'

/** The last column stays on screen when the table is wider than the page. */
const STICKY_RIGHT = { position: 'sticky' as const, right: 0, zIndex: 1, boxShadow: '-6px 0 8px -6px rgba(15, 23, 42, 0.18)' }

function sortValue(row: ScheduleRow, key: SortKey): string | number {
  switch (key) {
    case 'prioritas': return priorityRank(row.priority.tier) * 10 + (row.priority.score ?? 0)
    case 'customer': return row.customer_name?.toLowerCase() ?? ''
    case 'produk': return row.product_summary?.toLowerCase() ?? ''
    case 'stage': return row.stage
    case 'awb': return (row.stage === 0 ? row.awb : row.complete_date)?.toLowerCase() ?? ''
    case 'jatuh_tempo': return row.scheduled_date ?? ''
    case 'sisa_hari': return row.sisa_hari
    case 'everpro': return row.stage >= 30 ? (row.broadcast_at ?? '') : (row.everpro_broadcast_name ? '1' : '0')
    case 'kontak_organic': return row.last_organic_contact ?? ''
    case 'status': return statusBadgeKey(row)
  }
}

function SortableHeader({ label, sortKey, active, dir, onClick }: {
  label: string, sortKey: SortKey, active: boolean, dir: SortDir, onClick: (key: SortKey) => void
}) {
  return (
    <th
      onClick={() => onClick(sortKey)}
      style={{ padding: '8px 10px', fontWeight: 600, cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
    >
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
        {label}
        {active ? (
          dir === 'asc' ? <ChevronUp size={13} /> : <ChevronDown size={13} />
        ) : (
          <span style={{ width: 13, display: 'inline-block' }} />
        )}
      </span>
    </th>
  )
}

const STAGE_BADGE: Record<number, { label: string, bg: string, color: string }> = {
  0: { label: stageLabel(0), bg: '#F5F3FF', color: '#7C3AED' },
  15: { label: stageLabel(15), bg: '#EFF6FF', color: '#2563EB' },
  30: { label: stageLabel(30), bg: '#ECFDF5', color: '#047857' },
  35: { label: stageLabel(35), bg: '#FFF7ED', color: '#C2410C' },
  39: { label: stageLabel(39), bg: '#FEF2F2', color: '#B91C1C' },
}

const PRIORITY_BADGE: Record<PriorityTier, { bg: string, color: string }> = {
  tinggi: { bg: 'var(--color-success-subtle)', color: 'var(--color-success)' },
  sedang: { bg: 'var(--color-warning-subtle)', color: 'var(--color-warning)' },
  biasa: { bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' },
}

const STATUS_BADGE: Record<string, { label: string, bg: string, color: string }> = {
  belum: { label: 'Belum', bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' },
  sudah_organic_wa: { label: 'Sudah (Organic)', bg: 'var(--color-success-subtle)', color: 'var(--color-success)' },
  sudah_everpro: { label: 'Sudah (Everpro)', bg: 'var(--color-primary-subtle)', color: 'var(--color-primary)' },
  skip: { label: 'Skip', bg: 'var(--color-warning-subtle)', color: 'var(--color-warning)' },
  broadcast_everpro: { label: 'Terkirim EverPro', bg: 'var(--color-primary-subtle)', color: 'var(--color-primary)' },
  broadcast_kirimdev: { label: 'Terkirim Kirimdev', bg: 'var(--color-primary-subtle)', color: 'var(--color-primary)' },
  broadcast_waiting: { label: 'Belum ada data broadcast', bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' },
}

function statusBadgeKey(row: ScheduleRow): string {
  if (row.status === 'belum' && isReadOnlyStage(row.stage)) {
    return row.broadcast_source ? `broadcast_${row.broadcast_source}` : 'broadcast_waiting'
  }
  if (row.status === 'sudah') return row.channel === 'everpro' ? 'sudah_everpro' : 'sudah_organic_wa'
  return row.status
}

function sisaHariDisplay(row: ScheduleRow): { text: string, color: string, weight: number } {
  if (row.status !== 'belum') return { text: '—', color: 'var(--color-text-muted)', weight: 400 }
  // CP3 is the broadcast's job, so its days left are information, never a warning to the CS.
  if (isReadOnlyStage(row.stage)) return { text: `${row.sisa_hari}`, color: 'var(--color-text-secondary)', weight: 400 }
  if (row.sisa_hari < 0) return { text: `${row.sisa_hari}`, color: 'var(--color-danger)', weight: 700 }
  if (row.sisa_hari === 0) return { text: 'Hari ini', color: 'var(--color-warning)', weight: 700 }
  if (row.sisa_hari <= 3) return { text: `${row.sisa_hari}`, color: 'var(--color-success)', weight: 600 }
  return { text: `${row.sisa_hari}`, color: 'var(--color-text-secondary)', weight: 400 }
}

function CopyAwbButton({ awb }: { awb: string }) {
  const [copied, setCopied] = useState(false)
  async function handleCopy() {
    await navigator.clipboard.writeText(awb)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <button onClick={handleCopy} title="Salin nomor resi" style={{
      border: 'none', background: 'transparent', cursor: 'pointer', padding: 2, display: 'inline-flex',
      color: copied ? 'var(--color-success)' : 'var(--color-text-muted)',
    }}>
      {copied ? <Check size={12} /> : <Copy size={12} />}
    </button>
  )
}

function rowBg(row: ScheduleRow): string | undefined {
  if (isReadOnlyStage(row.stage)) return undefined
  if (row.status === 'belum' && row.sisa_hari < 0) return 'var(--color-danger-subtle)'
  if (row.status === 'belum' && row.sisa_hari === 0) return 'var(--color-warning-subtle)'
  if (row.everpro_broadcast_name) return 'rgba(79,70,229,0.04)'
  if (row.status === 'sudah') return 'rgba(16,185,129,0.04)'
  return undefined
}

// Some row tints are translucent; a pinned cell over scrolled content needs an opaque base under them.
function stickyBg(row: ScheduleRow): string {
  const tint = rowBg(row)
  return tint ? `linear-gradient(${tint}, ${tint}), var(--color-surface)` : 'var(--color-surface)'
}

export default function OnboardingTable({ rows, showOrganicContact, hiddenColumns, onMarkDone, onSkip, selected, onToggleSelect, onToggleSelectAll, onPick, pickedId }: {
  rows: ScheduleRow[]
  /** khusus web (T16): klik baris CP1/CP2 membuka naskahnya di panel kanan. */
  onPick?: (row: ScheduleRow) => void
  pickedId?: number | null
  showOrganicContact: boolean
  /** Optional columns the CS hid in Pengaturan › Tampilan Tabel. */
  hiddenColumns: Set<OptionalColumn>
  onMarkDone: (row: ScheduleRow) => void
  onSkip: (row: ScheduleRow) => void
  selected: Set<number>
  onToggleSelect: (id: number) => void
  onToggleSelectAll: () => void
}) {
  const [menuOpenId, setMenuOpenId] = useState<number | null>(null)
  const show = (c: OptionalColumn) => !hiddenColumns.has(c)
  const [sortKey, setSortKey] = useState<SortKey | null>(null)
  const [sortDir, setSortDir] = useState<SortDir>('asc')
  const selectableRows = rows.filter(r => !isReadOnlyStage(r.stage))
  const allSelected = selectableRows.length > 0 && selectableRows.every(r => selected.has(r.id))

  function handleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    } else {
      setSortKey(key)
      setSortDir('asc')
    }
  }

  const sortedRows = useMemo(() => {
    if (!sortKey) return rows
    const dir = sortDir === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
      const va = sortValue(a, sortKey), vb = sortValue(b, sortKey)
      if (va < vb) return -1 * dir
      if (va > vb) return 1 * dir
      return 0
    })
  }, [rows, sortKey, sortDir])

  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
            <th style={{ padding: '8px 10px' }}>{selectableRows.length > 0 && <input type="checkbox" checked={allSelected} onChange={onToggleSelectAll} />}</th>
            <SortableHeader label="Customer" sortKey="customer" active={sortKey === 'customer'} dir={sortDir} onClick={handleSort} />
            <SortableHeader label="Prioritas" sortKey="prioritas" active={sortKey === 'prioritas'} dir={sortDir} onClick={handleSort} />
            {show('produk') && <SortableHeader label="Produk" sortKey="produk" active={sortKey === 'produk'} dir={sortDir} onClick={handleSort} />}
            <SortableHeader label="Tahap" sortKey="stage" active={sortKey === 'stage'} dir={sortDir} onClick={handleSort} />
            {show('awb') && <SortableHeader label="AWB / Tgl Complete" sortKey="awb" active={sortKey === 'awb'} dir={sortDir} onClick={handleSort} />}
            <SortableHeader label="Jatuh Tempo" sortKey="jatuh_tempo" active={sortKey === 'jatuh_tempo'} dir={sortDir} onClick={handleSort} />
            <SortableHeader label="Sisa Hari" sortKey="sisa_hari" active={sortKey === 'sisa_hari'} dir={sortDir} onClick={handleSort} />
            {show('broadcast') && <SortableHeader label="Broadcast" sortKey="everpro" active={sortKey === 'everpro'} dir={sortDir} onClick={handleSort} />}
            {showOrganicContact && show('kontak_organic') && <SortableHeader label="Kontak Organic Terakhir" sortKey="kontak_organic" active={sortKey === 'kontak_organic'} dir={sortDir} onClick={handleSort} />}
            {show('status') && <SortableHeader label="Status" sortKey="status" active={sortKey === 'status'} dir={sortDir} onClick={handleSort} />}
            {/* Pinned to the right edge so Selesai never needs a sideways scroll (Fai, 2026-11-02). */}
            <th style={{ padding: '8px 10px', fontWeight: 600, background: 'var(--color-surface)', ...STICKY_RIGHT }}>{show('status') ? '' : 'Status'}</th>
          </tr>
        </thead>
        <tbody>
          {sortedRows.map(row => {
            const stageBadge = STAGE_BADGE[row.stage]
            const statusBadge = STATUS_BADGE[statusBadgeKey(row)]
            const sisa = sisaHariDisplay(row)
            const readOnly = isReadOnlyStage(row.stage)
            const pickable = !!onPick && hasScriptStage(row.stage)
            const picked = pickable && pickedId === row.id
            // Clicks on the row's own controls (checkbox, copy, Selesai, menu) keep their job.
            const pick = (e: SyntheticEvent) => {
              if ((e.target as HTMLElement).closest('button, input, a, select')) return
              onPick?.(row)
            }
            return (
              <tr key={row.id}
                className={pickable ? 'cp-pick-row' : undefined}
                tabIndex={pickable ? 0 : undefined}
                aria-selected={pickable ? picked : undefined}
                onClick={pickable ? pick : undefined}
                onKeyDown={pickable ? (e => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); onPick?.(row) } }) : undefined}
                style={{ borderTop: '1px solid var(--color-border)', background: picked ? '#EEF2FF' : rowBg(row) }}>
                <td style={{ padding: '10px' }}>{!readOnly && <input type="checkbox" checked={selected.has(row.id)} onChange={() => onToggleSelect(row.id)} />}</td>
                <td style={{ padding: '10px' }}>
                  <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--color-text-primary)' }}>{row.customer_name ?? '—'}</div>
                  {row.customer_phone && <PhoneCopyButton phone={row.customer_phone} />}
                  {row.status === 'belum' && row.global_last_followup_at && (
                    <div style={{ fontSize: 10.5, color: 'var(--color-text-muted)', marginTop: 2 }}>
                      Pernah dikontak {row.global_last_followup_at.slice(0, 10)}
                      {row.global_last_followup_channel ? ` · ${row.global_last_followup_channel === 'everpro' ? 'Everpro' : 'Organic WA'}` : ''}
                    </div>
                  )}
                </td>
                <td style={{ padding: '10px' }} title={row.priority.reason}>
                  {row.priority.tier ? (
                    <span style={{
                      padding: '4px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap',
                      background: PRIORITY_BADGE[row.priority.tier].bg, color: PRIORITY_BADGE[row.priority.tier].color,
                    }}>{PRIORITY_LABEL[row.priority.tier]}</span>
                  ) : <span style={{ color: 'var(--color-text-muted)' }}>—</span>}
                </td>
                {show('produk') && (
                  <td style={{ padding: '10px', maxWidth: 220 }} title={row.product_summary ?? ''}>
                    <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--color-text-secondary)' }}>{row.product_summary ?? '—'}</div>
                  </td>
                )}
                <td style={{ padding: '10px' }}>
                  {stageBadge && (
                    <span style={{ padding: '4px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap', background: stageBadge.bg, color: stageBadge.color }}>{stageBadge.label}</span>
                  )}
                  {!show('broadcast') && row.stage >= 30 && row.broadcast_at && (
                    <div style={{ fontSize: 10.5, color: 'var(--color-text-muted)', marginTop: 5, whiteSpace: 'nowrap' }}>
                      Broadcast {row.broadcast_at.slice(0, 10)} · {row.broadcast_source === 'kirimdev' ? 'Kirimdev' : 'EverPro'}
                    </div>
                  )}
                </td>
                {show('awb') && <td className="font-mono" style={{ padding: '10px', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                  {row.stage === 0 ? (
                    row.awb ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        {row.awb}
                        <CopyAwbButton awb={row.awb} />
                      </span>
                    ) : '—'
                  ) : (row.complete_date?.slice(0, 10) ?? '—')}
                </td>}
                <td style={{ padding: '10px', color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }} title={row.scheduled_date}>{row.scheduled_date.slice(0, 10)}</td>
                <td style={{ padding: '10px', color: sisa.color, fontWeight: sisa.weight }}>{sisa.text}</td>
                {show('broadcast') && <td style={{ padding: '10px' }}>
                  {row.stage >= 30 ? (
                    row.broadcast_at ? (
                      <span title={`Broadcast CP3 lewat ${row.broadcast_source === 'kirimdev' ? 'Kirimdev' : 'EverPro'}`} style={{ color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
                        {row.broadcast_at.slice(0, 10)} · {row.broadcast_source === 'kirimdev' ? 'Kirimdev' : 'EverPro'}
                      </span>
                    ) : <span style={{ color: 'var(--color-text-muted)' }}>—</span>
                  ) : row.everpro_broadcast_name ? (
                    <span title={`${row.everpro_broadcast_name} — ${row.everpro_created_at}`} style={{
                      padding: '4px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700,
                      background: 'var(--color-primary-subtle)', color: 'var(--color-primary)',
                    }}>Pernah di-blast</span>
                  ) : <span style={{ color: 'var(--color-text-muted)' }}>—</span>}
                </td>}
                {showOrganicContact && show('kontak_organic') && (
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{row.last_organic_contact ?? '—'}</td>
                )}
                {show('status') && (
                  <td style={{ padding: '10px' }}>
                    <span style={{ padding: '4px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700, background: statusBadge.bg, color: statusBadge.color }}>{statusBadge.label}</span>
                  </td>
                )}
                <td style={{ padding: '10px', ...STICKY_RIGHT, background: picked ? '#EEF2FF' : stickyBg(row), zIndex: menuOpenId === row.id ? 5 : 1 }}>
                  {!show('status') && (row.status !== 'belum' || readOnly) && (
                    <span style={{ padding: '4px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap', background: statusBadge.bg, color: statusBadge.color }}>{statusBadge.label}</span>
                  )}
                  {row.status === 'belum' && !readOnly && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <button onClick={() => onMarkDone(row)} style={{
                        display: 'flex', alignItems: 'center', gap: 5, border: '1px solid var(--color-border)', background: 'var(--color-surface)',
                        borderRadius: 8, padding: '5px 10px', fontSize: 12, fontWeight: 600, color: 'var(--color-text-primary)', cursor: 'pointer', fontFamily: 'inherit',
                      }}><CheckCircle2 size={13} /> Selesai</button>
                      <button onClick={() => setMenuOpenId(menuOpenId === row.id ? null : row.id)} style={{
                        border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-secondary)', display: 'flex', padding: 5,
                      }}><MoreVertical size={15} /></button>
                      {menuOpenId === row.id && (
                        <div style={{
                          position: 'absolute', right: 0, top: 32, background: 'var(--color-surface)', border: '1px solid var(--color-border)',
                          borderRadius: 9, boxShadow: 'var(--shadow)', zIndex: 10, minWidth: 100,
                        }}>
                          <button onClick={() => { setMenuOpenId(null); onSkip(row) }} style={{
                            display: 'block', width: '100%', textAlign: 'left', padding: '9px 12px', border: 'none', background: 'transparent',
                            fontSize: 12, fontWeight: 600, color: 'var(--color-warning)', cursor: 'pointer', fontFamily: 'inherit',
                          }}>Skip</button>
                        </div>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {rows.length === 0 && (
        <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Tidak ada data.</div>
      )}
    </div>
  )
}
