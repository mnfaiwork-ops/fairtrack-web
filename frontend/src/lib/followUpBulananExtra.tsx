// Khusus web: tambahan Follow Up Bulanan (CS dan Lead). Tab Jatuh Tempo Siklus, kolom Segmen dan
// CP Terakhir. Halaman FollowUpBulanan.tsx (salinan desktop) hanya memanggil isi file ini.
import { api, qs } from '../web/api'

export type FollowUpView = 'bulanan' | 'jatuh_tempo'
export type FollowUpBulananSubMode = 'berjalan' | 'sebelumnya'

export interface FollowUpExtraFields {
  segment?: string | null
  cp_label?: string | null
  cp_marked_at?: string | null
  cp_days?: number | null
  jumlah_beli?: number
  siklus_hari?: number
  siklus_default?: boolean
  jatuh_tempo?: string
}

export interface JatuhTempoRow extends FollowUpExtraFields {
  customer_id: number
  customer_name: string | null
  customer_phone: string | null
  cs: string | null
  tipe: null
  tanggal_beli: string | null
  jenis_barang: string | null
  harga_terakhir: number | null
  closing_date: string | null
}

const SHORT_MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

/** '2027-01-14' -> '14 Jan' */
export function shortDate(ymd: string): string {
  const [, m, d] = ymd.slice(0, 10).split('-').map(Number)
  return `${d} ${SHORT_MONTH[m - 1]}`
}

export function todayYmd(now = new Date()): string {
  const p = (n: number) => (n < 10 ? `0${n}` : String(n))
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
}

function dayDiff(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10))
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10))
  return Math.round((b - a) / 86400000)
}

export type Tone = 'success' | 'warning' | 'danger' | 'muted'

/** Keterangan jatuh tempo dibanding hari ini: sudah beli, lewat N hari, hari ini, N hari lagi. */
export function keteranganJatuhTempo(due: string, closing: string | null, today: string): { text: string, tone: Tone } {
  if (closing) return { text: `Sudah beli ${shortDate(closing)}`, tone: 'success' }
  const n = dayDiff(today, due)
  if (n === 0) return { text: 'Hari ini', tone: 'warning' }
  if (n < 0) return { text: `Lewat ${-n} hari`, tone: 'danger' }
  return { text: `${n} hari lagi`, tone: 'muted' }
}

/** Kolom tambahan untuk export XLSX. */
export function exportExtra(r: FollowUpExtraFields, view: FollowUpView): Record<string, string | number> {
  return {
    Segmen: segmentLabel(r.segment),
    ...(view === 'jatuh_tempo' ? {
      'Siklus (hari)': r.siklus_hari ?? '',
      'Siklus Default': r.siklus_default ? 'Ya' : 'Tidak',
      'Jatuh Tempo': r.jatuh_tempo ?? '',
    } : {}),
    'CP Terakhir': r.cp_label ?? '—',
    'Hari Sejak CP': r.cp_days ?? '',
  }
}

// Label dan warna segmen sama dengan Pelanggan.tsx (token CSS, ikut mode gelap).
const SEGMENT_LABELS: Record<string, string> = {
  new_customer: 'New Customer', developing: 'Developing', active: 'Active',
  loyal: 'Loyal', at_risk: 'At-Risk', lost: 'Lost',
}
const SEG_TINT: Record<string, [string, string]> = {
  new_customer: ['var(--color-seg-new-bg)', 'var(--color-seg-new-fg)'],
  developing: ['var(--color-seg-developing-bg)', 'var(--color-seg-developing-fg)'],
  active: ['var(--color-seg-active-bg)', 'var(--color-seg-active-fg)'],
  loyal: ['var(--color-seg-loyal-bg)', 'var(--color-seg-loyal-fg)'],
  at_risk: ['var(--color-seg-at-risk-bg)', 'var(--color-seg-at-risk-fg)'],
  lost: ['var(--color-seg-lost-bg)', 'var(--color-seg-lost-fg)'],
}

export function segmentLabel(seg: string | null | undefined): string {
  return seg ? (SEGMENT_LABELS[seg] ?? seg) : '—'
}

const TONE_COLOR: Record<Tone, string> = {
  success: 'var(--color-success)', warning: 'var(--color-warning)', danger: 'var(--color-danger)', muted: 'var(--color-text-secondary)',
}

const cell = { padding: '10px' } as const

export function SegmenCell({ r }: { r: FollowUpExtraFields }) {
  const tint = r.segment ? SEG_TINT[r.segment] : undefined
  if (!tint) return <td style={{ ...cell, color: 'var(--color-text-muted)', whiteSpace: 'nowrap' }}>{segmentLabel(r.segment)}</td>
  return (
    <td style={{ ...cell, whiteSpace: 'nowrap' }}>
      <span style={{ padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: tint[0], color: tint[1] }}>{segmentLabel(r.segment)}</span>
    </td>
  )
}

export function CpCell({ r }: { r: FollowUpExtraFields }) {
  if (!r.cp_label) return <td style={{ ...cell, color: 'var(--color-text-muted)', whiteSpace: 'nowrap' }}>Belum ada CP</td>
  return (
    <td style={{ ...cell, whiteSpace: 'nowrap' }} title={r.cp_marked_at ? `Ditandai ${r.cp_marked_at.slice(0, 16)} WIB` : undefined}>
      <div style={{ color: 'var(--color-text-primary)' }}>{r.cp_label}</div>
      <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{r.cp_days === 0 ? 'hari ini' : `${r.cp_days} hari lalu`}</div>
    </td>
  )
}

export function SiklusCell({ r }: { r: FollowUpExtraFields }) {
  return (
    <td style={{ ...cell, whiteSpace: 'nowrap' }}>
      <div style={{ color: 'var(--color-text-primary)' }}>{r.siklus_hari} hari</div>
      <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
        {r.siklus_default ? 'default, baru 1x beli' : `rata-rata ${r.jumlah_beli}x beli`}
      </div>
    </td>
  )
}

export function JatuhTempoCell({ r, today }: { r: FollowUpExtraFields & { closing_date: string | null }, today: string }) {
  if (!r.jatuh_tempo) return <td style={cell}>—</td>
  const k = keteranganJatuhTempo(r.jatuh_tempo, r.closing_date, today)
  return (
    <td style={{ ...cell, whiteSpace: 'nowrap' }}>
      <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{shortDate(r.jatuh_tempo)}</div>
      <div style={{ fontSize: 11, fontWeight: k.tone === 'muted' ? 400 : 600, color: TONE_COLOR[k.tone] }}>{k.text}</div>
    </td>
  )
}

const VIEWS: { key: FollowUpView, label: string }[] = [
  { key: 'bulanan', label: 'Per Bulan Beli' },
  { key: 'jatuh_tempo', label: 'Jatuh Tempo Siklus' },
]

const SUB_MODES: { key: FollowUpBulananSubMode, label: string }[] = [
  { key: 'berjalan', label: 'Bulan Berjalan' },
  { key: 'sebelumnya', label: 'Bulan Sebelumnya (2 Bulan Lalu)' },
]

/** Dua tab utama; di tab Per Bulan Beli ada pilihan Bulan Berjalan / Bulan Sebelumnya seperti sebelumnya. */
export function FollowUpViewTabs({ view, setView, sub, setSub }: {
  view: FollowUpView, setView: (v: FollowUpView) => void,
  sub: FollowUpBulananSubMode, setSub: (m: FollowUpBulananSubMode) => void,
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div role="tablist" style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--color-border)' }}>
        {VIEWS.map(v => (
          <button key={v.key} role="tab" aria-selected={view === v.key} onClick={() => setView(v.key)} style={{
            border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
            padding: '10px 16px', fontSize: 13, fontWeight: 600,
            color: view === v.key ? 'var(--color-primary)' : 'var(--color-text-secondary)',
            borderBottom: view === v.key ? '2px solid var(--color-primary)' : '2px solid transparent',
          }}>{v.label}</button>
        ))}
      </div>
      {view === 'bulanan' && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {SUB_MODES.map(m => (
            <button key={m.key} aria-pressed={sub === m.key} onClick={() => setSub(m.key)} style={{
              cursor: 'pointer', fontFamily: 'inherit', padding: '6px 12px', fontSize: 12, fontWeight: 600, borderRadius: 8,
              border: `1px solid ${sub === m.key ? 'var(--color-primary)' : 'var(--color-border)'}`,
              background: sub === m.key ? 'var(--color-primary-subtle)' : 'var(--color-surface)',
              color: sub === m.key ? 'var(--color-primary)' : 'var(--color-text-secondary)',
            }}>{m.label}</button>
          ))}
        </div>
      )}
    </div>
  )
}

export function jatuhTempoSubtitle(monthLabel: string): string {
  return `Jatuh tempo beli ulang di ${monthLabel}, dihitung dari siklus beli tiap customer (customer baru 30 hari). Urut dari tanggal paling awal.`
}

// ---- data Lead (CS memakai /api/follow-up-bulanan mode=jatuh_tempo lewat cs/lib)

export async function getLeadJatuhTempo(
  month: string, brand: 'amura' | 'reglow' | undefined, cs: string | undefined, page: number, pageSize: number,
): Promise<{ rows: JatuhTempoRow[], total: number }> {
  return api.get(`/lead/follow-up-bulanan/jatuh-tempo${qs({ month, brand, cs, page, page_size: pageSize })}`)
}

/** Tempel segmen dan CP terakhir ke baris Lead (query halaman tetap lewat gateway SQL desktop). */
export async function withLeadExtra<T extends { customer_id: number }>(rows: T[], brand: 'amura' | 'reglow' | undefined): Promise<(T & FollowUpExtraFields)[]> {
  if (rows.length === 0) return rows
  const { extra } = await api.post<{ extra: Record<string, FollowUpExtraFields> }>('/lead/follow-up-bulanan/extra', {
    brand, ids: rows.map(r => r.customer_id),
  })
  return rows.map(r => ({ ...r, ...(extra[String(r.customer_id)] ?? {}) }))
}
