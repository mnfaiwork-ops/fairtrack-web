// khusus web (T16): Lead mengatur naskah WA CP1/CP2 per brand, jalur, dan CP, lalu melihat naskah mana yang dibalas.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { getActiveBrand, subscribeActiveBrand } from '../lib/brandStore'
import { api, qs } from '../web/api'
import { cardStyle, ghostBtnStyle, inputStyle, labelStyle, primaryBtnStyle, textareaStyle } from '../lib/styles'

type Jalur = 'onboarding' | 'follow_ups'
type Stage = 0 | 15

interface LeadScript {
  id: number, brand: string, jalur: Jalur, stage: number, code: string, angle: string | null,
  body: string, active: boolean, sort: number, updated_at: string | null
}
interface EffRow { code: string | null, dipakai: number, dibalas: number, closing: number, repeat: number }
interface Draft { key: string, saved: boolean, code: string, angle: string, body: string, active: boolean }

const TAGS = ['nama', 'produk', 'resi', 'cs'] as const
const CODE_RE = /^[A-Za-z0-9-]+$/

const segWrap: CSSProperties = { display: 'inline-flex', border: '1px solid var(--color-border)', borderRadius: 10, overflow: 'hidden' }
function segBtn(on: boolean): CSSProperties {
  return {
    minHeight: 44, padding: '0 16px', border: 'none', fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer',
    background: on ? '#EEF2FF' : 'var(--color-surface)', color: on ? '#3730A3' : 'var(--color-text-secondary)',
  }
}
const th: CSSProperties = { padding: '8px 10px', fontWeight: 600, whiteSpace: 'nowrap', textAlign: 'left' }
const td: CSSProperties = { padding: '10px', borderTop: '1px solid var(--color-border)' }
const num: CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }

function pct(n: number, d: number): string {
  return d > 0 ? `${Math.round((n / d) * 100)}%` : ''
}

function unknownTags(body: string): string[] {
  const out: string[] = []
  for (const m of body.matchAll(/\[([^\]]+)\]/g)) {
    const t = m[1].trim().toLowerCase()
    if (!(TAGS as readonly string[]).includes(t) && !out.includes(m[1])) out.push(m[1])
  }
  return out
}

let draftSeq = 0
function toDraft(s: LeadScript): Draft {
  return { key: `s${s.id}`, saved: true, code: s.code, angle: s.angle ?? '', body: s.body, active: s.active }
}

export default function NaskahCp() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [jalur, setJalur] = useState<Jalur>('onboarding')
  const [stage, setStage] = useState<Stage>(0)

  const [all, setAll] = useState<LeadScript[] | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveErr, setSaveErr] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [eff, setEff] = useState<{ since: string | null, rows: EffRow[] } | null>(null)
  const [effErr, setEffErr] = useState<string | null>(null)
  const effSeq = useRef(0)

  async function loadScripts() {
    if (!brand) return
    setAll(null); setLoadErr(null)
    try {
      const res = await api.get<{ scripts: LeadScript[] }>(`/lead/cp-scripts${qs({ brand })}`)
      setAll(res.scripts)
    } catch (err) {
      setLoadErr(err instanceof Error ? err.message : String(err))
    }
  }
  async function loadEff() {
    if (!brand) return
    const seq = ++effSeq.current
    setEff(null); setEffErr(null)
    try {
      const res = await api.get<{ since: string | null, rows: EffRow[] }>(`/lead/cp-scripts/effectiveness${qs({ brand, jalur, stage })}`)
      if (seq === effSeq.current) setEff(res)
    } catch (err) {
      if (seq === effSeq.current) setEffErr(err instanceof Error ? err.message : String(err))
    }
  }

  useEffect(() => { void loadScripts() }, [brand])
  useEffect(() => { void loadEff() }, [brand, jalur, stage])

  const current = useMemo(
    () => (all ?? []).filter(s => s.jalur === jalur && s.stage === stage).sort((a, b) => a.sort - b.sort || a.code.localeCompare(b.code)),
    [all, jalur, stage],
  )
  useEffect(() => { setDrafts(current.map(toDraft)); setDirty(false); setSaveErr(null) }, [current])

  const angleOf = useMemo(() => new Map(current.map(s => [s.code.toLowerCase(), s.angle])), [current])

  function switchSet(nextJalur: Jalur, nextStage: Stage) {
    if (dirty && !window.confirm('Perubahan naskah belum disimpan. Pindah dan buang perubahan?')) return
    setNotice(null)
    setJalur(nextJalur); setStage(nextStage)
  }

  function edit(key: string, patch: Partial<Draft>) {
    setDrafts(ds => ds.map(d => d.key === key ? { ...d, ...patch } : d))
    setDirty(true); setNotice(null)
  }
  function addDraft() {
    setDrafts(ds => [...ds, { key: `n${++draftSeq}`, saved: false, code: '', angle: '', body: '', active: true }])
    setDirty(true); setNotice(null)
  }

  const problems = useMemo(() => {
    const out: string[] = []
    const seen = new Set<string>()
    drafts.forEach((d, i) => {
      const name = d.code.trim() || `Naskah ${i + 1}`
      if (!CODE_RE.test(d.code.trim()) || d.code.trim().length > 20) out.push(`${name}: kode hanya huruf, angka, dan tanda minus, maksimal 20 karakter.`)
      const k = d.code.trim().toLowerCase()
      if (k && seen.has(k)) out.push(`${name}: kode dipakai dua kali.`)
      seen.add(k)
      if (!d.body.trim()) out.push(`${name}: isi naskah masih kosong.`)
      if (d.body.length > 2000) out.push(`${name}: isi naskah lebih dari 2000 karakter.`)
      const bad = unknownTags(d.body)
      if (bad.length) out.push(`${name}: penanda ${bad.map(t => `[${t}]`).join(', ')} tidak dikenal. Pakai [nama], [produk], [resi], atau [cs].`)
    })
    return out
  }, [drafts])

  async function save() {
    if (!brand || drafts.length === 0 || problems.length > 0) return
    setSaving(true); setSaveErr(null); setNotice(null)
    try {
      const res = await api.put<{ scripts: LeadScript[] }>('/lead/cp-scripts', {
        brand, jalur, stage,
        scripts: drafts.map((d, i) => ({ code: d.code.trim(), angle: d.angle.trim() || null, body: d.body, active: d.active, sort: i })),
      })
      setAll(res.scripts)
      setNotice('Naskah tersimpan. CS melihat versi baru saat membuka panel naskah berikutnya.')
    } catch (err) {
      setSaveErr(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const cp = stage === 0 ? 'CP1' : 'CP2'
  const jalurLabel = jalur === 'onboarding' ? 'Onboarding' : 'Follow Up'

  if (!brand) {
    return <div style={{ ...cardStyle, padding: 24, color: 'var(--color-text-secondary)', fontSize: 14 }}>Pilih brand Amura atau Reglow di atas untuk mengatur naskah CP.</div>
  }

  const effTotal = eff?.rows.reduce((a, r) => a + r.dipakai, 0) ?? 0

  return (
    <div className="focus-scope" style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 980 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <div role="group" aria-label="Jalur" style={segWrap}>
          <button type="button" aria-pressed={jalur === 'onboarding'} onClick={() => switchSet('onboarding', stage)} style={segBtn(jalur === 'onboarding')}>Onboarding</button>
          <button type="button" aria-pressed={jalur === 'follow_ups'} onClick={() => switchSet('follow_ups', stage)} style={{ ...segBtn(jalur === 'follow_ups'), borderLeft: '1px solid var(--color-border)' }}>Follow Up</button>
        </div>
        <div role="group" aria-label="Checkpoint" style={segWrap}>
          <button type="button" aria-pressed={stage === 0} onClick={() => switchSet(jalur, 0)} style={segBtn(stage === 0)}>CP1 · Day 0</button>
          <button type="button" aria-pressed={stage === 15} onClick={() => switchSet(jalur, 15)} style={{ ...segBtn(stage === 15), borderLeft: '1px solid var(--color-border)' }}>CP2 · Day 15</button>
        </div>
      </div>

      <section aria-labelledby="eff-h" style={{ ...cardStyle, padding: 18 }}>
        <h2 id="eff-h" style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)' }}>Naskah mana yang dibalas, {jalurLabel} {cp}</h2>
        <p style={{ margin: '4px 0 12px', fontSize: 12.5, lineHeight: 1.5, color: 'var(--color-text-secondary)' }}>
          {eff?.since ? `Dihitung dari jadwal yang ditandai selesai sejak ${eff.since}. ` : ''}
          Dibalas berarti hasil kontaknya closing, konsultasi, janji transfer, atau komplain/retur. Repeat dihitung dari order sah dalam 14 hari setelah dikontak.
        </p>
        {effErr ? (
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--color-danger)', fontSize: 13 }}>Gagal memuat efektivitas: {effErr}</span>
            <button type="button" onClick={loadEff} style={{ ...ghostBtnStyle, height: 44 }}>Coba lagi</button>
          </div>
        ) : !eff ? (
          <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Memuat efektivitas {jalurLabel} {cp}...</div>
        ) : effTotal === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Belum ada jadwal {cp} yang ditandai selesai sejak naskah ini dibuat. Angka muncul setelah CS mulai menyalin naskah dan menandai selesai.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ color: 'var(--color-text-secondary)' }}>
                  <th style={th}>Naskah</th>
                  <th style={{ ...th, textAlign: 'right' }}>Dipakai</th>
                  <th style={{ ...th, textAlign: 'right' }}>Dibalas</th>
                  <th style={{ ...th, textAlign: 'right' }}>Closing</th>
                  <th style={{ ...th, textAlign: 'right' }}>Repeat 14 hari</th>
                </tr>
              </thead>
              <tbody>
                {eff.rows.map(r => (
                  <tr key={r.code ?? '_none'}>
                    <td style={td}>
                      {r.code ? (
                        <><span style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>{r.code}</span>
                          {angleOf.get(r.code.toLowerCase()) && <span style={{ color: 'var(--color-text-secondary)' }}> · {angleOf.get(r.code.toLowerCase())}</span>}</>
                      ) : <span style={{ color: 'var(--color-text-secondary)' }}>Tanpa naskah (CS tulis sendiri)</span>}
                    </td>
                    <td style={num}>{r.dipakai}</td>
                    <td style={num}>{r.dibalas} <span style={{ color: 'var(--color-text-secondary)' }}>{pct(r.dibalas, r.dipakai)}</span></td>
                    <td style={num}>{r.closing} <span style={{ color: 'var(--color-text-secondary)' }}>{pct(r.closing, r.dipakai)}</span></td>
                    <td style={num}>{r.repeat} <span style={{ color: 'var(--color-text-secondary)' }}>{pct(r.repeat, r.dipakai)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="ed-h" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div>
          <h2 id="ed-h" style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)' }}>Naskah {jalurLabel} {cp}</h2>
          <p style={{ margin: '4px 0 0', fontSize: 12.5, lineHeight: 1.5, color: 'var(--color-text-secondary)' }}>
            Penanda yang terisi otomatis di panel CS: [nama], [produk], [resi], [cs]. Naskah tidak bisa dihapus supaya riwayat efektivitasnya tetap ada. Matikan centang Aktif untuk menyembunyikannya dari CS.
          </p>
        </div>

        {loadErr ? (
          <div style={{ ...cardStyle, padding: 16, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--color-danger)', fontSize: 13 }}>Gagal memuat naskah: {loadErr}</span>
            <button type="button" onClick={loadScripts} style={{ ...ghostBtnStyle, height: 44 }}>Coba lagi</button>
          </div>
        ) : !all ? (
          <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Memuat naskah...</div>
        ) : (
          <>
            {drafts.length === 0 && (
              <div style={{ ...cardStyle, padding: 16, fontSize: 13, color: 'var(--color-text-secondary)' }}>Belum ada naskah {jalurLabel} {cp}. Tambah satu supaya CS punya pegangan saat menghubungi customer.</div>
            )}
            {drafts.map((d, i) => (
              <article key={d.key} style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 10, opacity: d.active ? 1 : 0.75 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, alignItems: 'end' }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span style={labelStyle}>Kode</span>
                    <input value={d.code} onChange={e => edit(d.key, { code: e.target.value })} readOnly={d.saved} maxLength={20}
                      aria-describedby={d.saved ? `code-note-${d.key}` : undefined}
                      style={{ ...inputStyle, height: 44, background: d.saved ? 'var(--color-surface-alt)' : undefined }} />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, gridColumn: 'span 2' }}>
                    <span style={labelStyle}>Sudut pesan</span>
                    <input value={d.angle} onChange={e => edit(d.key, { angle: e.target.value })} maxLength={255} placeholder="Contoh: cek paket sampai" style={{ ...inputStyle, height: 44 }} />
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', cursor: 'pointer' }}>
                    <input type="checkbox" checked={d.active} onChange={e => edit(d.key, { active: e.target.checked })} style={{ width: 20, height: 20, accentColor: 'var(--color-primary)' }} />
                    Aktif
                  </label>
                </div>
                {d.saved && <span id={`code-note-${d.key}`} style={{ fontSize: 11.5, color: 'var(--color-text-secondary)' }}>Kode tersimpan tidak bisa diganti karena dipakai di riwayat efektivitas.</span>}
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={labelStyle}>Isi naskah</span>
                  <textarea value={d.body} onChange={e => edit(d.key, { body: e.target.value })} rows={6} maxLength={2000}
                    style={{ ...textareaStyle, minHeight: 140 }} />
                </label>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--color-text-secondary)' }}>
                  <span>Urutan {i + 1} di panel CS</span>
                  <span>{d.body.length} / 2000 karakter</span>
                </div>
                {!d.saved && (
                  <button type="button" onClick={() => setDrafts(ds => ds.filter(x => x.key !== d.key))} style={{ ...ghostBtnStyle, height: 44, alignSelf: 'flex-start', color: 'var(--color-danger)' }}>Batal tambah</button>
                )}
              </article>
            ))}

            {problems.length > 0 && dirty && (
              <div role="alert" style={{ background: '#FFF7ED', border: '1px solid #FED7AA', color: '#9A3412', borderRadius: 10, padding: '10px 12px', fontSize: 12.5, lineHeight: 1.5 }}>
                {problems.map(p => <div key={p}>{p}</div>)}
              </div>
            )}
            {saveErr && <div role="alert" style={{ color: 'var(--color-danger)', fontSize: 13 }}>Gagal menyimpan: {saveErr}</div>}
            {notice && <div role="status" style={{ color: 'var(--color-success)', fontSize: 13, fontWeight: 600 }}>{notice}</div>}

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button type="button" onClick={addDraft} disabled={drafts.length >= 20} style={{ ...ghostBtnStyle, height: 44 }}>Tambah naskah</button>
              <button type="button" onClick={save} disabled={!dirty || saving || drafts.length === 0 || problems.length > 0}
                style={{ ...primaryBtnStyle, height: 44, opacity: !dirty || saving || problems.length > 0 ? 0.55 : 1, cursor: !dirty || saving ? 'default' : 'pointer' }}>
                {saving ? 'Menyimpan...' : `Simpan naskah ${cp}`}
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  )
}
