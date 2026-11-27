import { useCallback, useEffect, useMemo, useState } from 'react'
import { Copy, Lock, Plus, RefreshCw, X, FileText, AlertCircle } from 'lucide-react'
import type { Brand } from '../lib/brandStore'
import {
  buildTemplateMatrix, filterMatrix, templateKpis, formatShortDate, copySource, formFromTemplate, substituteCsName,
  type CsAccount, type StoredTemplate, type MatrixRow, type MatrixStatusFilter,
} from '../lib/kirimdevTemplateForm'
import { loadBrandTemplates, loadBrandCs, getTemplateWriteAccess } from '../lib/kirimdevTemplateQueries'
import { syncBrandTemplates } from '../lib/kirimdevSync'
import { cardStyle, ghostBtnStyle, primaryBtnStyle, inputStyle, infoBoxStyle } from '../lib/styles'
import Select from './Select'
import Pager, { pageSlice } from './Pager'
import StatCard from './StatCard'
import { SkeletonTableRows } from './Skeleton'
import WhatsAppPreview from './WhatsAppPreview'
import { StatusCell, StatusPill, CategoryPill, LanguageBadge, STATUS_META } from './TemplateBadges'
import KirimdevTemplateForm, { type TemplatePrefill } from './KirimdevTemplateForm'
import CardTable from './mobile/CardTable'

const BRAND_LABEL: Record<Brand, string> = { amura: 'Amura', reglow: 'Reglow' }
const fmt = (n: number) => n.toLocaleString('id-ID')
const clock = (iso: string) => new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })

type Access = Awaited<ReturnType<typeof getTemplateWriteAccess>>

/** Form prefilled from a matrix row: the best existing cell is the source, CS without the template are pre-ticked. */
function prefillFromRow(row: MatrixRow, cs: CsAccount[]): TemplatePrefill | null {
  const src = copySource(row, cs)
  if (!src) return null
  const { form, nameReplaced } = formFromTemplate(src.source.template, row.base, src.sourceCs.csName)
  return {
    form: { ...form, selectedCs: row.missing },
    note: nameReplaced > 0
      ? `Disalin dari ${src.source.name}. Nama "${src.sourceCs.csName}" diganti {nama_cs} (${nameReplaced}×), cek lagi sebelum mengajukan.`
      : `Disalin dari ${src.source.name}.`,
  }
}

export default function KirimdevTemplateManager({ brand, syncKey, onChanged }: { brand: Brand, syncKey: string | null, onChanged: () => void }) {
  const [cs, setCs] = useState<CsAccount[]>([])
  const [templates, setTemplates] = useState<StoredTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [access, setAccess] = useState<Access | null>(null)
  const [status, setStatus] = useState<MatrixStatusFilter>('all')
  const [category, setCategory] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const [drawerKey, setDrawerKey] = useState<string | null>(null)
  const [view, setView] = useState<'list' | 'form'>('list')
  const [prefill, setPrefill] = useState<TemplatePrefill | null>(null)

  const reload = useCallback(async () => {
    const [c, t, a] = await Promise.all([loadBrandCs(brand), loadBrandTemplates(brand), getTemplateWriteAccess(brand)])
    setCs(c); setTemplates(t); setAccess(a); setLoading(false)
  }, [brand])

  useEffect(() => { setLoading(true); reload() }, [reload, syncKey])
  useEffect(() => { setPage(1) }, [status, category, query, brand])

  const matrix = useMemo(() => buildTemplateMatrix(templates, cs), [templates, cs])
  const rows = useMemo(() => filterMatrix(matrix, { status, category, query }), [matrix, status, category, query])
  const kpi = useMemo(() => templateKpis(templates, cs), [templates, cs])
  const drawerRow = drawerKey ? matrix.find(r => r.key === drawerKey) ?? null : null
  const lastSync = [refreshedAt, syncKey].filter((x): x is string => !!x).sort().pop() ?? null
  const locked = access != null && !access.allowed

  async function handleRefresh() {
    setRefreshing(true); setRefreshError(null)
    try {
      const r = await syncBrandTemplates(brand)
      if (r.errors.length) setRefreshError(r.errors.join(' · '))
      setRefreshedAt(new Date().toISOString())
      await reload()
      onChanged()
    } catch (e) {
      setRefreshError(e instanceof Error ? e.message : String(e))
    } finally {
      setRefreshing(false)
    }
  }

  function openForm(p: TemplatePrefill | null) {
    setPrefill(p); setDrawerKey(null); setView('form')
  }

  if (view === 'form') {
    return (
      <KirimdevTemplateForm
        brand={brand} cs={cs} templates={templates} access={access} prefill={prefill}
        onSubmitted={async () => { await reload(); onChanged() }}
        onBack={() => { setView('list'); setPrefill(null); reload() }}
      />
    )
  }

  const th = { padding: '10px', fontWeight: 600, background: 'var(--color-surface)', position: 'sticky', top: 0, zIndex: 2, whiteSpace: 'nowrap' } as const

  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 14 }}>
        <StatCard label="Total Template" value={fmt(kpi.total)} sub={`${cs.length} nomor CS ${BRAND_LABEL[brand]}`} loading={loading} />
        <StatCard label="Approved" value={fmt(kpi.approved)} sub="Siap dipakai blast" loading={loading} />
        <StatCard label="Menunggu Review" value={fmt(kpi.pending)} sub="Update tiap sinkron 15 mnt" loading={loading} />
        <StatCard label="Ditolak Meta" value={fmt(kpi.rejected)} sub="Cek detail di Kirimdev" loading={loading} />
      </div>

      <div className="focus-scope" style={cardStyle}>
        <div style={{ padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>Template per CS</div>
            <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 3 }}>
              Satu baris per nama dasar template, satu kolom per nomor CS {BRAND_LABEL[brand]}.
              {lastSync ? ` Sinkron terakhir ${clock(lastSync)}.` : ''}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <button onClick={handleRefresh} disabled={refreshing} style={{ ...ghostBtnStyle, height: 38, cursor: refreshing ? 'wait' : 'pointer' }}>
              <RefreshCw size={14} className={refreshing ? 'spin' : undefined} aria-hidden /> {refreshing ? 'Menyinkron…' : 'Refresh'}
            </button>
            <button
              onClick={() => openForm(null)} disabled={locked} title={locked ? access?.reason ?? undefined : 'Tulis sekali, ajukan ke satu atau beberapa CS'}
              style={{ ...primaryBtnStyle, height: 38, fontSize: 14, padding: '0 16px', opacity: locked ? 0.55 : 1, cursor: locked ? 'not-allowed' : 'pointer' }}
            >
              {locked ? <Lock size={14} aria-hidden /> : <Plus size={15} aria-hidden />} Template baru
            </button>
          </div>
        </div>

        {locked && access?.reason && (
          <div style={{ ...infoBoxStyle, margin: '0 16px 12px', background: 'var(--color-stock-low-subtle)' }}>
            <Lock size={14} color="var(--color-stock-low)" style={{ flexShrink: 0, marginTop: 2 }} aria-hidden />
            <span style={{ fontSize: 12, color: 'var(--color-text-primary)' }}>
              {access.reason} Daftar dan preview tetap bisa dilihat.
            </span>
          </div>
        )}
        {refreshError && (
          <div style={{ ...infoBoxStyle, margin: '0 16px 12px', background: 'var(--color-stock-critical-subtle)' }}>
            <AlertCircle size={14} color="var(--color-stock-critical)" style={{ flexShrink: 0, marginTop: 2 }} aria-hidden />
            <span style={{ fontSize: 12, color: 'var(--color-text-primary)' }}>Sebagian template gagal disinkron: {refreshError}</span>
          </div>
        )}

        <div style={{ padding: '0 16px 14px', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <Select value={status} onChange={v => setStatus(v as MatrixStatusFilter)} style={{ height: 38, width: 230 }} ariaLabel="Status">
            <option value="all">Semua status</option>
            <option value="pending">Ada pending</option>
            <option value="rejected">Ada rejected</option>
            <option value="incomplete">Belum lengkap di semua CS</option>
          </Select>
          <Select value={category} onChange={setCategory} style={{ height: 38, width: 190 }} ariaLabel="Kategori">
            <option value="">Semua kategori</option>
            <option value="MARKETING">MARKETING</option>
            <option value="UTILITY">UTILITY</option>
          </Select>
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Cari nama template..." aria-label="Cari nama template"
            style={{ ...inputStyle, height: 38, width: 240, fontSize: 14 }} />
        </div>

        {!loading && cs.length === 0 ? (
          <Empty icon text={`Belum ada nomor CS Kirimdev untuk ${BRAND_LABEL[brand]}. Simpan API key dan sinkron dulu di Pengaturan › Kirimdev.`} />
        ) : !loading && rows.length === 0 ? (
          <Empty text={matrix.length === 0 ? 'Belum ada template tersinkron. Tekan Refresh untuk mengambil daftar template dari Kirimdev.' : 'Tidak ada template yang cocok dengan filter ini.'} />
        ) : (
          <>
            <div style={{ overflow: 'auto', maxHeight: 560, borderTop: '1px solid var(--color-border)' }}>
              <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'separate', borderSpacing: 0 }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <th style={{ ...th, left: 0, zIndex: 3, paddingLeft: 16, minWidth: 220, borderBottom: '1px solid var(--color-border)' }}>Nama Dasar</th>
                    <th style={{ ...th, borderBottom: '1px solid var(--color-border)' }}>Kategori</th>
                    {cs.map(c => (
                      <th key={c.phoneNumberId} title={c.csName} style={{ ...th, textAlign: 'center', width: 72, maxWidth: 72, overflow: 'hidden', textOverflow: 'ellipsis', borderBottom: '1px solid var(--color-border)' }}>
                        {c.csName}
                      </th>
                    ))}
                    <th style={{ ...th, borderBottom: '1px solid var(--color-border)' }}>Dibuat</th>
                    <th style={{ ...th, paddingRight: 16, borderBottom: '1px solid var(--color-border)' }}>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? <SkeletonTableRows cols={cs.length + 4 || 6} rows={6} /> : pageSlice(rows, page).map(r => {
                    const td = { padding: '10px', borderBottom: '1px solid var(--color-border)' } as const
                    return (
                      <tr key={r.key} className="tpl-row" onClick={() => setDrawerKey(r.key)} style={{ cursor: 'pointer' }}>
                        <td style={{ ...td, position: 'sticky', left: 0, zIndex: 1, paddingLeft: 16 }} className="tpl-sticky">
                          <button onClick={e => { e.stopPropagation(); setDrawerKey(r.key) }} className="font-mono" style={{
                            border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', textAlign: 'left',
                            fontSize: 13, fontWeight: 500, color: 'var(--color-text-primary)', overflowWrap: 'anywhere',
                          }}>{r.base}</button>
                          {r.language !== 'id' && <span style={{ marginLeft: 6 }}><LanguageBadge language={r.language} /></span>}
                        </td>
                        <td style={td}><CategoryPill category={r.category} /></td>
                        {cs.map(c => {
                          const cell = r.cells[c.phoneNumberId]
                          return (
                            <td key={c.phoneNumberId} style={{ ...td, textAlign: 'center' }}>
                              <StatusCell status={cell?.status ?? 'missing'} title={cell ? `${c.csName}: ${cell.name} · ${cell.rawStatus || cell.status}` : `${c.csName}: belum ada`} />
                            </td>
                          )
                        })}
                        <td style={{ ...td, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>{formatShortDate(r.createdAt)}</td>
                        <td style={{ ...td, paddingRight: 16 }}>
                          {r.missing.length === 0 ? (
                            <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Lengkap</span>
                          ) : (
                            <button
                              onClick={e => { e.stopPropagation(); openForm(prefillFromRow(r, cs)) }} disabled={locked}
                              title={locked ? access?.reason ?? undefined : `Salin ke ${r.missing.length} CS yang belum punya`}
                              style={{ ...ghostBtnStyle, height: 32, padding: '0 10px', fontSize: 12, whiteSpace: 'nowrap', opacity: locked ? 0.55 : 1, cursor: locked ? 'not-allowed' : 'pointer' }}
                            >
                              <Copy size={13} aria-hidden /> Salin ({r.missing.length} CS)
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table></CardTable>
            </div>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center', padding: '10px 16px', fontSize: 12, color: 'var(--color-text-secondary)' }}>
              {(['approved', 'pending', 'rejected', 'missing'] as const).map(s => (
                <span key={s} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <StatusCell status={s} title={STATUS_META[s].label} /> {STATUS_META[s].label}
                </span>
              ))}
            </div>
            {!loading && <Pager page={page} total={rows.length} onPage={setPage} />}
          </>
        )}
      </div>

      {drawerRow && (
        <TemplateDrawer row={drawerRow} cs={cs} locked={locked} lockReason={access?.reason ?? null}
          onClose={() => setDrawerKey(null)} onCopy={() => openForm(prefillFromRow(drawerRow, cs))} />
      )}
    </>
  )
}

function Empty({ text, icon }: { text: string, icon?: boolean }) {
  return (
    <div style={{ padding: '36px 24px', textAlign: 'center', color: 'var(--color-text-secondary)', fontSize: 13, borderTop: '1px solid var(--color-border)' }}>
      {icon && <FileText size={22} color="var(--color-text-secondary)" style={{ marginBottom: 8 }} aria-hidden />}
      <div style={{ maxWidth: 460, margin: '0 auto' }}>{text}</div>
    </div>
  )
}

function TemplateDrawer({ row, cs, locked, lockReason, onClose, onCopy }: {
  row: MatrixRow, cs: CsAccount[], locked: boolean, lockReason: string | null, onClose: () => void, onCopy: () => void
}) {
  const first = cs.find(c => row.cells[c.phoneNumberId]?.status === 'approved') ?? cs.find(c => row.cells[c.phoneNumberId]) ?? cs[0]
  const [pnid, setPnid] = useState(first?.phoneNumberId ?? '')
  const current = cs.find(c => c.phoneNumberId === pnid)
  const cell = row.cells[pnid]

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const preview = useMemo(() => {
    if (!cell || !current) return null
    const { form } = formFromTemplate(cell.template, row.base, '')
    const sub = (s: string) => substituteCsName(s, current.csName)
    return { ...form, headerText: sub(form.headerText), body: sub(form.body), footer: sub(form.footer) }
  }, [cell, current, row.base])

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000 }} role="dialog" aria-modal="true" aria-label={`Detail template ${row.base}`}>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(15,23,42,0.45)' }} onClick={onClose} />
      <div className="focus-scope" style={{
        position: 'absolute', top: 0, right: 0, height: '100%', width: 480, maxWidth: '100%', background: 'var(--color-surface)',
        borderLeft: '1px solid var(--color-border)', boxShadow: 'var(--shadow)', display: 'flex', flexDirection: 'column',
      }}>
        <div style={{ padding: 24, paddingBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <h2 className="font-mono" style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 8px', overflowWrap: 'anywhere' }}>{row.base}</h2>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <CategoryPill category={row.category} />
              <LanguageBadge language={row.language} />
              <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                {row.counts.approved} approved · {row.counts.pending} pending · {row.missing.length} belum ada
              </span>
            </div>
          </div>
          <button onClick={onClose} aria-label="Tutup" style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-secondary)', display: 'flex' }}><X size={20} /></button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '0 24px 24px' }}>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--color-text-secondary)', marginBottom: 8 }}>Lihat sebagai CS</label>
          <Select value={pnid} onChange={setPnid} style={{ height: 38 }} ariaLabel="Lihat sebagai CS">
            {cs.map(c => {
              const st = row.cells[c.phoneNumberId]?.status ?? 'missing'
              return <option key={c.phoneNumberId} value={c.phoneNumberId}>{`${c.csName} · ${STATUS_META[st].label}`}</option>
            })}
          </Select>

          <div style={{ margin: '14px 0 10px', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <StatusPill status={cell?.status ?? 'missing'} />
            {cell && <span className="font-mono" style={{ fontSize: 12, color: 'var(--color-text-secondary)', overflowWrap: 'anywhere' }}>{cell.name}</span>}
          </div>

          {preview ? <WhatsAppPreview data={preview} /> : (
            <div style={{ padding: 24, textAlign: 'center', fontSize: 13, color: 'var(--color-text-secondary)', border: '1px dashed var(--color-border-strong)', borderRadius: 12 }}>
              {current?.csName ?? 'CS ini'} belum punya template ini.
            </div>
          )}
          {cell?.status === 'rejected' && (
            <div style={{ ...infoBoxStyle, marginTop: 12, background: 'var(--color-stock-critical-subtle)' }}>
              <AlertCircle size={14} color="var(--color-stock-critical)" style={{ flexShrink: 0, marginTop: 2 }} aria-hidden />
              <span style={{ fontSize: 12, color: 'var(--color-text-primary)' }}>Status "{cell.rawStatus}". Alasan penolakan Meta bisa dicek di dashboard Kirimdev.</span>
            </div>
          )}
        </div>

        <div style={{ padding: '14px 24px', borderTop: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ flex: 1, fontSize: 12, color: 'var(--color-text-secondary)' }}>
            {row.missing.length === 0 ? 'Sudah ada di semua CS.' : `${row.missing.length} CS belum punya template ini.`}
          </span>
          <button onClick={onCopy} disabled={locked || row.missing.length === 0} title={locked ? lockReason ?? undefined : undefined}
            style={{ ...primaryBtnStyle, height: 38, fontSize: 14, padding: '0 14px', opacity: locked || row.missing.length === 0 ? 0.55 : 1, cursor: locked || row.missing.length === 0 ? 'not-allowed' : 'pointer' }}>
            {locked ? <Lock size={14} aria-hidden /> : <Copy size={14} aria-hidden />} Salin ke CS yang belum punya
          </button>
        </div>
      </div>
    </div>
  )
}
