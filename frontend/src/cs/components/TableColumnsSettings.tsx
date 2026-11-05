import { useEffect, useState } from 'react'
import { Columns3 } from 'lucide-react'
import {
  DEFAULT_HIDDEN, OPTIONAL_COLUMN_LABEL, TABLE_COLUMNS, getHiddenColumns, setHiddenColumns, type OptionalColumn,
} from '../lib/tableColumns'
import type { ScheduleTable } from '../lib/scheduleQueries'
import { cardStyle, ghostBtnStyle, infoBoxStyle } from '../../lib/styles'

const PAGE_LABEL: Record<ScheduleTable, string> = { onboarding: 'Onboarding', follow_ups: 'Follow Up' }

/** Pengaturan › Tampilan Tabel: show or hide the optional columns of the Onboarding and Follow Up lists. */
export default function TableColumnsSettings() {
  const [hidden, setHidden] = useState<Record<ScheduleTable, Set<OptionalColumn>> | null>(null)

  useEffect(() => {
    Promise.all([getHiddenColumns('onboarding'), getHiddenColumns('follow_ups')])
      .then(([onboarding, follow_ups]) => setHidden({ onboarding, follow_ups }))
  }, [])

  async function toggle(table: ScheduleTable, col: OptionalColumn) {
    if (!hidden) return
    const next = new Set(hidden[table])
    if (next.has(col)) next.delete(col); else next.add(col)
    setHidden({ ...hidden, [table]: next })
    await setHiddenColumns(table, next)
  }

  async function reset(table: ScheduleTable) {
    if (!hidden) return
    const next = new Set(DEFAULT_HIDDEN[table])
    setHidden({ ...hidden, [table]: next })
    await setHiddenColumns(table, next)
  }

  if (!hidden) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={infoBoxStyle}>
        <Columns3 size={16} color="var(--color-info)" style={{ flexShrink: 0, marginTop: 1 }} />
        <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
          Pilih kolom yang tampil di tabel Onboarding dan Follow Up. Nama customer, tahap, jatuh tempo, sisa hari dan
          tombol Selesai selalu tampil. Kolom yang disembunyikan tetap kelihatan ringkas: tanggal broadcast muncul di bawah
          tahap, dan status muncul di kolom tombol.
        </span>
      </div>
      {(Object.keys(PAGE_LABEL) as ScheduleTable[]).map(table => (
        <div key={table} style={{ ...cardStyle, padding: 18 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--color-text-primary)' }}>{PAGE_LABEL[table]}</div>
            <button onClick={() => reset(table)} style={{ ...ghostBtnStyle, height: 32, fontSize: 12 }}>Kembalikan default</button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {TABLE_COLUMNS[table].map(col => (
              <label key={col} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 36, fontSize: 13, color: 'var(--color-text-primary)', cursor: 'pointer' }}>
                <input type="checkbox" checked={!hidden[table].has(col)} onChange={() => toggle(table, col)} style={{ width: 16, height: 16, accentColor: 'var(--color-primary)' }} />
                {OPTIONAL_COLUMN_LABEL[col]}
                {DEFAULT_HIDDEN[table].includes(col) && <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>(disembunyikan secara default)</span>}
              </label>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
