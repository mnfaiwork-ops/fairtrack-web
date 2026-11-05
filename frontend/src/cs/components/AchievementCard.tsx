import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Flame, Snowflake } from 'lucide-react'
import AchievementMedal from './AchievementMedal'
import { getAchievementState, subscribeAchievements, getMonthTally } from '../lib/achievements'
import {
  ALL_BADGES, CLOSING_BADGES, CLOSING_TARGETS, FOLLOWUP_BADGES, SECRET_BADGES, TUNTAS_BADGE, WEEK_BADGE, WEEK_GOLD_DAYS,
  type BadgeCode,
} from '../lib/achievementMessages'
import { cardStyle } from '../../lib/styles'

const sectionTitle = { fontSize: 12, fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase' as const, letterSpacing: '0.05em' }
const small = { fontSize: 12, color: 'var(--color-text-secondary)' }

function Progress({ value, from, to, color }: { value: number, from: number, to: number | null, color: string }) {
  const pct = to == null ? 100 : Math.max(0, Math.min(100, Math.round(((value - from) / Math.max(1, to - from)) * 100)))
  return (
    <div style={{ height: 8, borderRadius: 999, background: 'var(--color-surface-alt)', overflow: 'hidden' }}
      role="progressbar" aria-valuemin={from} aria-valuemax={to ?? value} aria-valuenow={value}>
      <div style={{ width: `${pct}%`, height: '100%', background: color, transition: 'width 300ms' }} />
    </div>
  )
}

function Slot({ children, label, dim }: { children: ReactNode, label: string, dim: boolean }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, width: 66 }}>
      {children}
      <span style={{ fontSize: 11, fontWeight: 600, textAlign: 'center', lineHeight: 1.25, color: dim ? 'var(--color-text-muted)' : 'var(--color-text-primary)' }}>{label}</span>
    </div>
  )
}

/** Dashboard card: today's follow-ups against personal targets, closings, Tuntas, weekly, streak, secrets. */
export default function AchievementCard() {
  const s = useSyncExternalStore(subscribeAchievements, getAchievementState)
  const [tally, setTally] = useState<Partial<Record<BadgeCode, number>>>({})
  useEffect(() => { getMonthTally().then(setTally).catch(() => setTally({})) }, [s.earned.length])

  const has = (c: BadgeCode) => s.earned.includes(c)
  const targets = s.targets?.targets ?? [15, 30, 45, 55, 65]
  const fuNext = targets.findIndex(t => s.followups < t)
  const clNext = CLOSING_TARGETS.findIndex(t => s.closings < t)
  const monthParts = ALL_BADGES.filter(b => (tally[b.code] ?? 0) > 0).map(b => `${tally[b.code]}× ${b.badge}`)

  return (
    <div style={{ ...cardStyle, padding: 18, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>Achievement hari ini</div>
          <div style={{ ...small, marginTop: 2 }}>
            Customer unik yang ditandai selesai hari ini. "Tidak respon" tidak dihitung, satu kali tandai massal maksimal 10.
          </div>
        </div>
        {s.streak.days > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, fontWeight: 700 }}>
            <span title="Hari kerja berturut-turut minimal Perunggu. Minggu tidak dihitung." style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--color-warning)' }}>
              <Flame size={14} /> {s.streak.days} hari berturut-turut
            </span>
            {s.streak.freezesUsed.length > 0 && (
              <span title={`Jatah libur streak bulan ini sudah dipakai (${s.streak.freezesUsed.join(', ')})`} style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--color-info)' }}>
                <Snowflake size={13} /> jatah libur terpakai
              </span>
            )}
          </div>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 18 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={sectionTitle}>Follow up</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div style={{ fontSize: 32, fontWeight: 800, color: 'var(--color-text-primary)', lineHeight: 1 }}>{s.followups}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <Progress value={s.followups} from={fuNext > 0 ? targets[fuNext - 1] : 0} to={fuNext >= 0 ? targets[fuNext] : null} color={fuNext >= 0 ? FOLLOWUP_BADGES[fuNext].ring : 'var(--color-success)'} />
              <div style={{ ...small, marginTop: 5 }}>
                {fuNext >= 0 ? `${targets[fuNext] - s.followups} lagi ke ${FOLLOWUP_BADGES[fuNext].medal} (${targets[fuNext]})` : 'Semua badge follow up hari ini sudah didapat'}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {FOLLOWUP_BADGES.map((b, i) => (
              <Slot key={b.code} label={b.medal} dim={!has(b.code)}>
                <AchievementMedal meta={b} text={String(targets[i])} size={38} locked={!has(b.code)} label={`${b.medal}: ${targets[i]} follow up${has(b.code) ? ', sudah didapat' : ''}`} />
              </Slot>
            ))}
          </div>
          <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
            {s.targets?.basis === 'personal'
              ? `Target pribadi dari hari biasamu (median 20 hari kerja: ${Math.round(s.targets.median)}). Kristal = target ${targets[4]} (rekor ${s.targets.record}, maksimal 2× hari biasa).`
              : 'Target standar dulu. Target pribadi mulai setelah 10 hari kerja tercatat.'}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={sectionTitle}>Closing</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div style={{ fontSize: 32, fontWeight: 800, color: 'var(--color-text-primary)', lineHeight: 1 }}>{s.closings}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <Progress value={s.closings} from={clNext > 0 ? CLOSING_TARGETS[clNext - 1] : 0} to={clNext >= 0 ? CLOSING_TARGETS[clNext] : null} color="#16A34A" />
              <div style={{ ...small, marginTop: 5 }}>
                {clNext >= 0 ? `${CLOSING_TARGETS[clNext] - s.closings} closing lagi ke badge ${CLOSING_TARGETS[clNext]}` : 'Badge closing tertinggi hari ini sudah didapat'}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {CLOSING_BADGES.map((b, i) => (
              <Slot key={b.code} label={b.badge} dim={!has(b.code)}>
                <AchievementMedal meta={b} text={String(CLOSING_TARGETS[i])} size={38} locked={!has(b.code)} />
              </Slot>
            ))}
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14, borderTop: '1px solid var(--color-border)', paddingTop: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <AchievementMedal meta={TUNTAS_BADGE} text="✓" size={34} locked={!has('tuntas')} />
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>Tuntas</div>
            <div style={small}>
              {has('tuntas') ? 'CP4 dan CP5 hari ini beres semua'
                : s.tuntas.due > 0 ? `${s.tuntas.due} CP4/CP5 masih menunggu`
                  : 'Belum ada CP4/CP5 yang dikerjakan hari ini'}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <AchievementMedal meta={WEEK_BADGE} text="M" size={34} locked={!has('week') && s.weekGoldDays < WEEK_GOLD_DAYS} />
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>Mingguan</div>
            <div style={small}>Emas minggu ini: {Math.min(s.weekGoldDays, WEEK_GOLD_DAYS)}/{WEEK_GOLD_DAYS} hari</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ display: 'flex', gap: 2 }}>
            {SECRET_BADGES.map(b => (
              <AchievementMedal key={b.code} meta={b} text={has(b.code) ? '★' : '?'} size={26} locked={!has(b.code)} label={has(b.code) ? `Badge rahasia ${b.badge}` : 'Badge rahasia, belum terbuka'} />
            ))}
          </div>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>Rahasia</div>
            <div style={small}>
              {SECRET_BADGES.filter(b => has(b.code)).map(b => b.badge).join(', ') || 'Ada 3 badge tersembunyi. Coba temukan!'}
            </div>
          </div>
        </div>
      </div>

      {monthParts.length > 0 && (
        <div style={{ ...small, borderTop: '1px solid var(--color-border)', paddingTop: 10 }}>Bulan ini: {monthParts.join(' · ')}</div>
      )}
    </div>
  )
}
