import { useEffect, useState, useSyncExternalStore } from 'react'
import * as XLSX from 'xlsx'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile, writeTextFile } from '@tauri-apps/plugin-fs'
import Papa from 'papaparse'
import { Download } from 'lucide-react'
import {
  getKirimdevSummary, getKirimdevCampaigns, getKirimdevCsOptions, getKirimdevBlastedNotClosing,
  computeKirimdevRoas, getKirimdevDataRange, getKirimdevEverproRows,
  type KirimdevSummary, type KirimdevCampaignRow, type KirimdevCsOption, type KirimdevNotClosingRow, type KirimdevRoas,
} from '../lib/kirimdevQueries'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import { getKirimdevSyncStatus, subscribeKirimdevSync } from '../lib/kirimdevSync'
import { buildKirimdevCsCsv, loadKirimdevBlastsForCs, KIRIMDEV_BLAST_DAYS } from '../lib/csTodoExport'
import Select from '../components/Select'
import DatePicker from '../components/DatePicker'
import Pager, { pageSlice } from '../components/Pager'
import KirimdevReadStatusPanel from '../components/KirimdevReadStatusPanel'
import { SkeletonTableRows } from '../components/Skeleton'
import StatCard from '../components/StatCard'
import KirimdevTemplateManager from '../components/KirimdevTemplateManager'
import { countPendingTemplates } from '../lib/kirimdevTemplateQueries'
import { cardStyle, inputStyle, ghostBtnStyle } from '../lib/styles'
import CardTable from '../components/mobile/CardTable'

// Same attribution window the Dashboard uses for Everpro ROAS, so the two numbers are comparable.
const ROAS_WINDOW_DAYS = 14

type Mode = 'semua' | 'status-baca' | 'belum-closing' | 'template'
const MODES: { id: Mode, label: string }[] = [
  { id: 'semua', label: 'Semua Blast' },
  { id: 'status-baca', label: 'Status Baca' },
  { id: 'belum-closing', label: 'Belum Closing' },
  { id: 'template', label: 'Template' },
]

const rupiah = (n: number) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
const today = () => new Date().toLocaleDateString('sv-SE')

async function exportSheet(rows: Record<string, unknown>[], sheet: string, file: string) {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), sheet)
  const dest = await save({ defaultPath: file, filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
  if (!dest) return
  await writeFile(dest, new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })))
}

function SemuaBlast({ brand, csOptions, syncKey }: { brand: 'amura' | 'reglow', csOptions: KirimdevCsOption[], syncKey: string | null }) {
  const [cs, setCs] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [template, setTemplate] = useState('')
  const [summary, setSummary] = useState<KirimdevSummary | null>(null)
  const [campaigns, setCampaigns] = useState<KirimdevCampaignRow[]>([])
  const [roas, setRoas] = useState<KirimdevRoas | null>(null)
  const [roasPeriod, setRoasPeriod] = useState<{ from: string, to: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    const f = { brand, phoneNumberId: cs || undefined, dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, template: template || undefined }
    ;(async () => {
      const [s, c, range] = await Promise.all([getKirimdevSummary(f), getKirimdevCampaigns(f), getKirimdevDataRange(brand)])
      // With no dates picked, ROAS covers all Kirimdev data FT holds for this brand.
      const from = dateFrom || range.minDate || today()
      const to = dateTo || today()
      const r = await computeKirimdevRoas({ from, to, windowDays: ROAS_WINDOW_DAYS, brand })
      if (cancelled) return
      setSummary(s); setCampaigns(c); setRoas(r); setRoasPeriod({ from, to }); setPage(1); setLoading(false)
    })()
    return () => { cancelled = true }
  }, [brand, cs, dateFrom, dateTo, template, syncKey])

  const [exportingCsv, setExportingCsv] = useState(false)

  async function handleExportEverpro() {
    setExportingCsv(true)
    try {
      const rows = await getKirimdevEverproRows({ brand, phoneNumberId: cs || undefined, dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, template: template || undefined })
      const csv = Papa.unparse({ fields: ['broadcast', 'from', 'to', 'status', 'reason', 'msg', 'created_at_wib'], data: rows.map(r => [r.broadcast, r.from, r.to, r.status, r.reason, r.msg, r.created_at_wib]) }, { quotes: true, newline: '\n' })
      const first = rows[0]?.created_at_wib.slice(0, 10).split('-').reverse().join('-') ?? today()
      const last = rows[rows.length - 1]?.created_at_wib.slice(0, 10).split('-').reverse().join('-') ?? today()
      const dest = await save({ defaultPath: `kirimdev_${brand}_${first}_${last}.csv`, filters: [{ name: 'CSV', extensions: ['csv'] }] })
      if (dest) await writeTextFile(dest, csv + '\n')
    } finally {
      setExportingCsv(false)
    }
  }

  const [exportingCs, setExportingCs] = useState(false)
  const [csExportNote, setCsExportNote] = useState<string | null>(null)

  // The file FT CS uploads on Import Data › Everpro & Kirimdev: this brand's blasts of the last
  // KIRIMDEV_BLAST_DAYS days, failed sends left out, so CS knows when each CP3 broadcast went out.
  // Ignores the filters above on purpose: CS needs every CS's blasts to match its own customers.
  async function handleExportForCs() {
    setExportingCs(true)
    setCsExportNote(null)
    try {
      const rows = await loadKirimdevBlastsForCs(brand)
      const stamp = today()
      const dest = await save({ defaultPath: `kirimdev_ftcs_${brand}_${stamp}.csv`, filters: [{ name: 'CSV', extensions: ['csv'] }] })
      if (!dest) return
      await writeTextFile(dest, buildKirimdevCsCsv(brand, rows))
      setCsExportNote(`${rows.length.toLocaleString('id-ID')} blast ${KIRIMDEV_BLAST_DAYS} hari terakhir tersimpan. Upload di FT CS › Import Data › Everpro & Kirimdev.`)
    } catch (e) {
      setCsExportNote(`Gagal export: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setExportingCs(false)
    }
  }

  function handleExport() {
    exportSheet(campaigns.map(c => ({
      Kampanye: c.campaign, Sumber: c.source === 'broadcast' ? 'Broadcast' : 'Template manual', CS: c.cs_name, Template: c.template_name ?? '', Kategori: c.category ?? '', 'Tanggal Kirim': c.send_date,
      Total: c.total, Read: c.read, 'Delivered (belum read)': c.delivered, 'Terkirim (belum delivered)': c.sent, Gagal: c.failed,
      'Cocok ke Customer': c.matched,
    })), 'Kampanye', 'kirimdev_kampanye.xlsx')
  }

  const th = { padding: '8px 10px', fontWeight: 600 } as const
  const num = { padding: '10px', textAlign: 'right' } as const
  const fmt = (n: number | undefined) => (n ?? 0).toLocaleString('id-ID')

  return (
    <>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <Select value={cs} onChange={setCs} style={{ height: 38, width: 180 }}>
          <option value="">Semua CS</option>
          {csOptions.map(o => <option key={o.phone_number_id} value={o.phone_number_id}>{o.cs_name}</option>)}
        </Select>
        <DatePicker value={dateFrom} onChange={setDateFrom} style={{ height: 38, width: 150 }} placeholder="Blast dari" />
        <DatePicker value={dateTo} onChange={setDateTo} style={{ height: 38, width: 150 }} placeholder="Blast s.d." />
        <input value={template} onChange={e => setTemplate(e.target.value)} placeholder="Cari kampanye atau template" style={{ ...inputStyle, height: 38, width: 220, fontSize: 14 }} />
        <button onClick={handleExportEverpro} disabled={campaigns.length === 0 || exportingCsv} title="Satu baris per penerima, kolom sama dengan export Everpro" style={{ ...ghostBtnStyle, height: 38, marginLeft: 'auto', opacity: campaigns.length === 0 ? 0.5 : 1, cursor: campaigns.length === 0 ? 'not-allowed' : 'pointer' }}>
          <Download size={14} /> {exportingCsv ? 'Menyiapkan…' : 'CSV format Everpro'}
        </button>
        <button onClick={handleExportForCs} disabled={exportingCs} title={`Semua blast ${brand} ${KIRIMDEV_BLAST_DAYS} hari terakhir, untuk diupload di FT CS (tanggal broadcast CP3)`} style={{ ...ghostBtnStyle, height: 38 }}>
          <Download size={14} /> {exportingCs ? 'Menyiapkan…' : 'File untuk FT CS'}
        </button>
        <button onClick={handleExport} disabled={campaigns.length === 0} style={{ ...ghostBtnStyle, height: 38, opacity: campaigns.length === 0 ? 0.5 : 1, cursor: campaigns.length === 0 ? 'not-allowed' : 'pointer' }}>
          <Download size={14} /> Export ({campaigns.length})
        </button>
      </div>

      {csExportNote && <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{csExportNote}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 14 }}>
        <StatCard label="Total Blast" value={fmt(summary?.total)} loading={loading} />
        <StatCard label="Terkirim" value={fmt(summary?.terkirim)} loading={loading} />
        <StatCard label="Gagal" value={fmt(summary?.gagal)} loading={loading} />
        <StatCard label="Cocok ke Customer" value={fmt(summary?.cocok)} loading={loading} />
      </div>

      <div style={{ ...cardStyle, padding: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>ROAS Kirimdev</div>
        <div style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '4px 0 12px' }}>
          {roasPeriod ? `Blast ${roasPeriod.from} s.d. ${roasPeriod.to}. ` : ''}
          Order dihitung kalau blast Kirimdev terakhir sebelum order jatuh dalam {ROAS_WINDOW_DAYS} hari. Tarif per pesan memakai Pengaturan &gt; Biaya Blast. Terpisah dari ROAS Everpro di Dashboard.
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 14 }}>
          <StatCard label="Biaya Blast" value={rupiah(roas?.cost ?? 0)} sub={`${fmt(roas?.billedBlastCount)} pesan ditagih`} loading={loading} />
          <StatCard label="Omzet Teratribusi" value={rupiah(roas?.revenue ?? 0)} sub={`${fmt(roas?.attributedOrderCount)} order`} loading={loading} />
          <StatCard label="ROAS" value={roas?.roas == null ? '-' : `${roas.roas.toFixed(1)}x`} loading={loading} />
        </div>
        {!loading && (roas?.uncategorizedBlastCount ?? 0) > 0 && (
          <div style={{ fontSize: 11, color: 'var(--color-warning)', marginTop: 10 }}>
            {fmt(roas?.uncategorizedBlastCount)} blast belum masuk biaya karena kategori template-nya kosong di Kirimdev.
          </div>
        )}
      </div>

      <div style={{ ...cardStyle, padding: 4 }}>
        <div style={{ padding: '12px 10px 4px', fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>Kampanye</div>
        <div style={{ fontSize: 11, color: 'var(--color-text-muted)', padding: '0 10px 8px' }}>
          Broadcast memakai nama dari Kirimdev. Template yang dikirim CS satu per satu dari chat dikelompokkan per CS, template, dan tanggal kirim (WIB).
        </div>
        {!loading && campaigns.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>
            Belum ada blast Kirimdev untuk filter ini. Kalau data baru saja disinkron, cek tab Pengaturan &gt; Kirimdev untuk status sinkronnya.
          </div>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <th style={th}>Kampanye</th>
                    <th style={th}>Kategori</th>
                    {['Total', 'Read', 'Delivered', 'Terkirim', 'Gagal', 'Cocok'].map(h => <th key={h} style={{ ...th, textAlign: 'right' }}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {loading ? <SkeletonTableRows cols={8} /> : pageSlice(campaigns, page).map(c => (
                    <tr key={c.campaign_key} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td style={{ padding: '10px' }}>
                        <div style={{ fontWeight: 600 }}>{c.campaign}</div>
                        {c.source === 'template' && <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>Template manual dari chat</div>}
                      </td>
                      <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{c.category ? c.category.toLowerCase() : '-'}</td>
                      <td style={num}>{c.total}</td>
                      <td style={num}>{c.read}</td>
                      <td style={num}>{c.delivered}</td>
                      <td style={num}>{c.sent}</td>
                      <td style={num}>{c.failed}</td>
                      <td style={num}>{c.matched}</td>
                    </tr>
                  ))}
                </tbody>
              </table></CardTable>
            </div>
            {!loading && <Pager page={page} total={campaigns.length} onPage={setPage} />}
          </>
        )}
      </div>
    </>
  )
}

function BelumClosing({ brand, csOptions, syncKey }: { brand: 'amura' | 'reglow', csOptions: KirimdevCsOption[], syncKey: string | null }) {
  const [cs, setCs] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [closingStatus, setClosingStatus] = useState<'' | KirimdevNotClosingRow['status']>('')
  const [rows, setRows] = useState<KirimdevNotClosingRow[]>([])
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    getKirimdevBlastedNotClosing({
      brand, phoneNumberId: cs || undefined, dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, closingStatus: closingStatus || undefined,
    }).then(r => { if (!cancelled) { setRows(r); setPage(1); setLoading(false) } })
    return () => { cancelled = true }
  }, [brand, cs, dateFrom, dateTo, closingStatus, syncKey])

  const label = (s: KirimdevNotClosingRow['status']) => (s === 'belum_pernah_beli' ? 'Belum Pernah Beli' : 'Belum Closing Lagi')

  function handleExport() {
    exportSheet(rows.map(r => ({
      Nama: r.customer_name ?? '', HP: r.customer_phone ?? '', Segmen: r.rfm_segment ?? '', Status: label(r.status),
      Kampanye: r.campaign ?? '', 'Last Blast (WIB)': r.last_blast, 'Last Closing': r.last_closing_at ?? '',
    })), 'BelumClosing', 'kirimdev_belum_closing.xlsx')
  }

  const th = { padding: '6px 8px', fontWeight: 600 } as const

  return (
    <div style={cardStyle}>
      <div style={{ padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>Customer yang di-blast lewat Kirimdev tapi belum closing</div>
        <button onClick={handleExport} disabled={rows.length === 0} style={{ ...ghostBtnStyle, opacity: rows.length === 0 ? 0.5 : 1, cursor: rows.length === 0 ? 'not-allowed' : 'pointer' }}>
          <Download size={14} /> Export ({rows.length})
        </button>
      </div>
      <div style={{ padding: '0 16px 14px', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Select value={cs} onChange={setCs} style={{ height: 38, width: 180 }}>
          <option value="">Semua CS</option>
          {csOptions.map(o => <option key={o.phone_number_id} value={o.phone_number_id}>{o.cs_name}</option>)}
        </Select>
        <DatePicker value={dateFrom} onChange={setDateFrom} style={{ height: 38, width: 150 }} placeholder="Blast dari" />
        <DatePicker value={dateTo} onChange={setDateTo} style={{ height: 38, width: 150 }} placeholder="Blast s.d." />
        <Select value={closingStatus} onChange={v => setClosingStatus(v as typeof closingStatus)} style={{ height: 38, width: 190 }}>
          <option value="">Semua Status</option>
          <option value="belum_pernah_beli">Belum Pernah Beli</option>
          <option value="belum_closing_lagi">Belum Closing Lagi</option>
        </Select>
      </div>
      {!loading && rows.length === 0 ? (
        <div style={{ padding: '0 16px 16px', fontSize: 13, color: 'var(--color-text-muted)' }}>
          Tidak ada customer yang belum closing untuk filter ini. Blast yang gagal tidak dihitung karena tidak sampai ke customer.
        </div>
      ) : (
        <>
          <div style={{ padding: '0 16px', overflowX: 'auto' }}>
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                  {['Nama', 'HP', 'Segmen', 'Status', 'Kampanye', 'Last Blast', 'Last Closing'].map(h => <th key={h} style={th}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {loading ? <SkeletonTableRows cols={7} /> : pageSlice(rows, page).map((r, i) => (
                  <tr key={`${r.customer_phone}-${i}`} style={{ borderTop: '1px solid var(--color-border)' }}>
                    <td style={{ padding: '8px' }}>{r.customer_name ?? '-'}</td>
                    <td className="font-mono" style={{ padding: '8px', color: 'var(--color-text-secondary)' }}>{r.customer_phone ?? '-'}</td>
                    <td style={{ padding: '8px', color: 'var(--color-text-secondary)' }}>{r.rfm_segment ?? '-'}</td>
                    <td style={{ padding: '8px' }}>
                      <span style={{
                        padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700,
                        background: r.status === 'belum_pernah_beli' ? 'var(--color-danger-subtle)' : 'var(--color-warning-subtle)',
                        color: r.status === 'belum_pernah_beli' ? 'var(--color-danger)' : 'var(--color-warning)',
                      }}>{label(r.status)}</span>
                    </td>
                    <td style={{ padding: '8px', color: 'var(--color-text-secondary)' }}>{r.campaign ?? '-'}</td>
                    <td style={{ padding: '8px', color: 'var(--color-text-secondary)' }}>{r.last_blast?.slice(0, 10)}</td>
                    <td style={{ padding: '8px', color: 'var(--color-text-secondary)' }}>{r.last_closing_at?.slice(0, 10) ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table></CardTable>
          </div>
          {!loading && <Pager page={page} total={rows.length} onPage={setPage} />}
        </>
      )}
    </div>
  )
}

export default function KirimdevBlast() {
  const activeBrand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const sync = useSyncExternalStore(subscribeKirimdevSync, getKirimdevSyncStatus)
  const [mode, setMode] = useState<Mode>('semua')
  const [csOptions, setCsOptions] = useState<KirimdevCsOption[]>([])
  const [pendingTemplates, setPendingTemplates] = useState(0)
  const [templateVersion, setTemplateVersion] = useState(0)

  useEffect(() => {
    if (activeBrand) getKirimdevCsOptions(activeBrand).then(setCsOptions)
  }, [activeBrand, sync.lastFinishedAt])

  useEffect(() => {
    if (activeBrand) countPendingTemplates(activeBrand).then(setPendingTemplates).catch(() => setPendingTemplates(0))
  }, [activeBrand, sync.lastFinishedAt, templateVersion])

  if (!activeBrand) return null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div role="tablist" style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--color-border)' }}>
        {MODES.map(m => (
          <button key={m.id} role="tab" aria-selected={mode === m.id} onClick={() => setMode(m.id)} style={{
            border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
            padding: '10px 16px', fontSize: 13, fontWeight: 600,
            color: mode === m.id ? 'var(--color-primary)' : 'var(--color-text-secondary)',
            borderBottom: mode === m.id ? '2px solid var(--color-primary)' : '2px solid transparent',
            display: 'flex', alignItems: 'center', gap: 6,
          }}>
            {m.label}
            {m.id === 'template' && pendingTemplates > 0 && (
              <span style={{ padding: '1px 7px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: 'var(--color-stock-low-subtle)', color: 'var(--color-stock-low)' }}>
                {pendingTemplates} pending
              </span>
            )}
          </button>
        ))}
      </div>
      {mode === 'semua' && <SemuaBlast brand={activeBrand} csOptions={csOptions} syncKey={sync.lastFinishedAt} />}
      {mode === 'status-baca' && <KirimdevReadStatusPanel brand={activeBrand} refreshKey={sync.lastFinishedAt} />}
      {mode === 'belum-closing' && <BelumClosing brand={activeBrand} csOptions={csOptions} syncKey={sync.lastFinishedAt} />}
      {mode === 'template' && <KirimdevTemplateManager brand={activeBrand} syncKey={sync.lastFinishedAt} onChanged={() => setTemplateVersion(v => v + 1)} />}
    </div>
  )
}
