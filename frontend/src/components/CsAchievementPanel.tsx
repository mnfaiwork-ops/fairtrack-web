import { useEffect, useMemo, useState } from 'react'
import { Copy, Check, TrendingUp } from 'lucide-react'
import {
  BADGE_LABEL, addDays, buildHallOfFameText, lastAchievementDayPerCs, loadAchievementRows, summarizeWeek, weekStart,
  type TeamWeek,
} from '../lib/csAchievements'
import { cardStyle, ghostBtnStyle } from '../lib/styles'
import Select from './Select'
import CardTable from './mobile/CardTable'

const BADGE_COLUMNS = ['fu3', 'fu5', 'cl3', 'tuntas', 'week'] as const

/** Monitor CS › Achievement: the team's badges for one week, Most Improved and the WA shout-out. */
export default function CsAchievementPanel() {
  const thisWeek = weekStart(new Date().toLocaleDateString('sv-SE'))
  const [from, setFrom] = useState(thisWeek)
  const [week, setWeek] = useState<TeamWeek | null>(null)
  const [lastDay, setLastDay] = useState<Record<string, string>>({})
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const [rows, last] = await Promise.all([loadAchievementRows(from), lastAchievementDayPerCs()])
      if (cancelled) return
      setWeek(summarizeWeek(rows, from))
      setLastDay(last)
    })()
    return () => { cancelled = true }
  }, [from])

  const text = useMemo(() => (week ? buildHallOfFameText(week) : ''), [week])

  async function copyText() {
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const weeks = Array.from({ length: 8 }, (_, i) => addDays(thisWeek, -7 * i))
  const th = { padding: '8px 10px', fontWeight: 600, textAlign: 'left' as const, whiteSpace: 'nowrap' as const }
  const td = { padding: '8px 10px', borderTop: '1px solid var(--color-border)' }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <Select value={from} onChange={setFrom} style={{ width: 220 }}>
          {weeks.map(w => <option key={w} value={w}>{w === thisWeek ? 'Minggu ini' : `Minggu mulai ${w}`}</option>)}
        </Select>
        <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
          Data dari file DB CS yang diimport. Badge dihitung dari target pribadi tiap CS, jadi poin bisa dibandingkan.
        </span>
      </div>

      {week && week.mostImproved && (
        <div style={{ ...cardStyle, padding: 16, display: 'flex', alignItems: 'center', gap: 12 }}>
          <TrendingUp size={22} color="var(--color-success)" />
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>Most Improved: {week.mostImproved.cs}</div>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
              {week.mostImproved.points} poin minggu ini, naik {week.mostImproved.points - week.mostImproved.prevPoints} dari minggu lalu ({week.mostImproved.prevPoints}).
            </div>
          </div>
        </div>
      )}

      <div style={{ ...cardStyle, padding: 4, overflowX: 'auto' }}>
        <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ color: 'var(--color-text-secondary)' }}>
              <th style={th}>CS</th>
              <th style={th} title="Jumlah badge follow up tertinggi per hari: Perunggu 1 sampai Kristal 5">Poin</th>
              <th style={th}>Minggu lalu</th>
              {BADGE_COLUMNS.map(c => <th key={c} style={th}>{BADGE_LABEL[c]}</th>)}
              <th style={th}>Closing terbaik</th>
              <th style={th}>Data terakhir</th>
            </tr>
          </thead>
          <tbody>
            {week?.rows.map(w => (
              <tr key={w.cs}>
                <td style={{ ...td, fontWeight: 600 }}>{w.cs}</td>
                <td style={td}>{w.points}</td>
                <td style={{ ...td, color: 'var(--color-text-secondary)' }}>{w.prevPoints}</td>
                {BADGE_COLUMNS.map(c => <td key={c} style={td}>{w.badges[c] ?? 0}</td>)}
                <td style={td}>{w.bestClosing || '—'}</td>
                <td style={{ ...td, color: 'var(--color-text-muted)', whiteSpace: 'nowrap' }}>{lastDay[w.cs] ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table></CardTable>
        {week && week.rows.length === 0 && (
          <div style={{ padding: 28, textAlign: 'center', fontSize: 13, color: 'var(--color-text-muted)' }}>
            Belum ada badge untuk minggu ini. Badge masuk saat file DB CS (FT CS 1.0.43 ke atas) diimport di Import Data.
          </div>
        )}
      </div>

      <div style={{ ...cardStyle, padding: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>Teks Hall of Fame untuk grup WA</div>
          <button onClick={copyText} disabled={!text} style={{ ...ghostBtnStyle, height: 34, fontSize: 12 }}>
            {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Tersalin' : 'Salin teks'}
          </button>
        </div>
        <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, lineHeight: 1.55, color: 'var(--color-text-primary)', background: 'var(--color-surface-alt)', borderRadius: 8, padding: 12 }}>{text}</pre>
      </div>
    </div>
  )
}
