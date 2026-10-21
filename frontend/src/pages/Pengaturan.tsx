import { useEffect, useState, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import { save, open, confirm } from '@tauri-apps/plugin-dialog'
import { copyFile, stat, remove, exists } from '@tauri-apps/plugin-fs'
import { appConfigDir, join } from '@tauri-apps/api/path'
import { GitBranch, SlidersHorizontal, RefreshCw, Settings2, Archive, Plus, Download, DownloadCloud, Upload, AlertTriangle, Trash2, Loader2, DollarSign, UserX, Wand2, ArrowLeftRight, FileCheck2, MessagesSquare, Tags, TrendingUp, Target } from 'lucide-react'
import { getConfig, setConfig, logExport, getBackupHistory, resetAllData, resetBrandData, getBrandDataCount, getDB, closeDB, initDB } from '../lib/db'
import {
  getDeadCustomerExcludeConfig, setDeadCustomerExcludeConfig, getDistinctDeadCustomerCategories,
} from '../lib/deadCustomerQueries'
import { getCsNewMappings, addCsNewMapping, removeCsNewMapping, getCsNewNameOptions, type CsNewMapping, type CsNewNameOption } from '../lib/csManagementQueries'
import { applyCsPairingPresets, CS_PAIRING_PRESETS, type PresetApplyResult } from '../lib/csPairingPresets'
import { getUnassignedCount, deleteUnassignedCustomers } from '../lib/unassignedQueries'
import { getActiveBrand, subscribeActiveBrand } from '../lib/brandStore'
import { calculateRFM } from '../lib/rfm'
import {
  getBroadcastCategories, setBroadcastCategory, getBlastRates, setBlastRates,
  getEverproMarketingRate, setEverproMarketingRate,
  type BroadcastCategoryRow, type BlastCategory, type BlastRates,
} from '../lib/roasEngine'
import {
  exportLeadReport, verifyLeadReport, importLeadDb, getLeadName, setLeadName,
  getLeadDbImportHistory, deleteLeadDbImportRecord,
  type LeadReportMeta, type LeadImportResult, type LeadDbImportRow,
} from '../lib/leadTransfer'
import Select from '../components/Select'
import KirimdevSettings from '../components/KirimdevSettings'
import SkuPriceSettings from '../components/SkuPriceSettings'
import GmvTargetSettings from '../components/GmvTargetSettings'
import BtydModelPanel from '../components/BtydModelPanel'
import { check as checkForUpdate } from '@tauri-apps/plugin-updater'
import { relaunch } from '@tauri-apps/plugin-process'
import { getVersion } from '@tauri-apps/api/app'
import { invoke } from '@tauri-apps/api/core'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle, infoBoxStyle, labelStyle } from '../lib/styles'

type Tab = 'target_gmv' | 'mapping' | 'threshold' | 'rfm' | 'harga_sku' | 'brand' | 'update' | 'backup' | 'blast_cost' | 'btyd' | 'dead_customer' | 'transfer' | 'kirimdev'

const TABS: { id: Tab, label: string, icon: typeof GitBranch }[] = [
  { id: 'mapping', label: 'Mapping CS New', icon: GitBranch },
  { id: 'threshold', label: 'Threshold Deteksi', icon: SlidersHorizontal },
  { id: 'rfm', label: 'Data & RFM', icon: RefreshCw },
  { id: 'harga_sku', label: 'Harga SKU', icon: Tags },
  { id: 'target_gmv', label: 'Target & GMV', icon: Target },
  { id: 'blast_cost', label: 'Biaya Blast (ROAS)', icon: DollarSign },
  { id: 'btyd', label: 'Model Peluang Beli Lagi', icon: TrendingUp },
  { id: 'dead_customer', label: 'Dead Customer', icon: UserX },
  { id: 'brand', label: 'Brand', icon: Settings2 },
  { id: 'kirimdev', label: 'Kirimdev', icon: MessagesSquare },
  { id: 'transfer', label: 'Transfer Laporan', icon: ArrowLeftRight },
  { id: 'update', label: 'App Update', icon: DownloadCloud },
  { id: 'backup', label: 'Backup & Restore', icon: Archive },
]

export default function Pengaturan() {
  const location = useLocation()
  const requested = (location.state as { tab?: string } | null)?.tab
  const [tab, setTab] = useState<Tab>(TABS.some(t => t.id === requested) ? requested as Tab : 'mapping')

  return (
    <div style={{ display: 'flex', gap: 18, alignItems: 'flex-start' }}>
      <div style={{ width: 210, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
        {TABS.map(t => {
          const Icon = t.icon
          const active = tab === t.id
          return (
            <button key={t.id} onClick={() => setTab(t.id)} style={{
              display: 'flex', alignItems: 'center', gap: 10, height: 40, padding: '0 12px',
              borderRadius: 9, border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13,
              textAlign: 'left', fontWeight: active ? 600 : 500,
              background: active ? 'var(--color-primary-subtle)' : 'transparent',
              color: active ? 'var(--color-primary)' : 'var(--color-text-secondary)',
            }}>
              <Icon size={16} /> {t.label}
            </button>
          )
        })}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        {tab === 'mapping' && <TabMapping />}
        {tab === 'threshold' && <TabThreshold />}
        {tab === 'rfm' && <TabRfm />}
        {tab === 'harga_sku' && <SkuPriceSettings />}
        {tab === 'target_gmv' && <GmvTargetSettings />}
        {tab === 'blast_cost' && <TabBlastCost />}
        {tab === 'btyd' && <BtydModelPanel />}
        {tab === 'dead_customer' && <TabDeadCustomer />}
        {tab === 'brand' && <TabBrand />}
        {tab === 'kirimdev' && <KirimdevSettings />}
        {tab === 'update' && <TabUpdate />}
        {tab === 'transfer' && <TabTransfer />}
        {tab === 'backup' && <TabBackup />}
      </div>
    </div>
  )
}

function TabMapping() {
  // Mappings are written WITH the active brand, never with null. loadRetentionRoster() (csRules.ts)
  // skips any mapping whose brand is null, and every brand-scoped CS dropdown filters on brand too,
  // so a null-brand row is invisible to the retention roster that decides which orders count as
  // revenue and to Laporan / Return Alert / Follow Up Bulanan / Analisa Produk alike. Only the
  // preset button used to write a real brand; a pairing added by hand joined nothing.
  const activeBrand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [mappings, setMappings] = useState<CsNewMapping[]>([])
  // Every active pairing, both brands. The cards below render `mappings` (this workspace only), but
  // addCsNewMapping deactivates a CS-New's previous owner by name ALONE, across brands
  // (csManagementQueries.ts: `WHERE cs_new_name=$1 AND is_active=1`) — that global dedupe is
  // deliberate, because the ownership lookups in laporanQueries/MonitorCS/scheduleQueries are
  // themselves unscoped and two active rows would resolve arbitrarily. So the reassignment warning
  // has to see what the action sees; a brand-scoped lookup would show the reassuring "N order
  // tercatat" message and then silently deactivate the other brand's pairing — exactly the quiet
  // disappearance the warning exists to prevent. One name is shared across brands today
  // ('Super Admin Perpack').
  const [allMappings, setAllMappings] = useState<CsNewMapping[]>([])
  const [csNewOptions, setCsNewOptions] = useState<CsNewNameOption[]>([])
  const [newCsNew, setNewCsNew] = useState<Record<string, string>>({})
  const [newRetentionName, setNewRetentionName] = useState('')
  const [presetBusy, setPresetBusy] = useState(false)
  const [presetResult, setPresetResult] = useState<PresetApplyResult | null>(null)

  async function refresh() {
    const [rows, all, options] = await Promise.all([
      getCsNewMappings(activeBrand), getCsNewMappings(), getCsNewNameOptions(activeBrand),
    ])
    setMappings(rows)
    setAllMappings(all)
    setCsNewOptions(options)
  }
  // Re-reads on every brand switch: the list is the active workspace's pairings only, so leaving the
  // other brand's cards on screen would let a CS New be added to a Retention CS the new row cannot
  // belong to.
  useEffect(() => { refresh() }, [activeBrand])

  const grouped = mappings.reduce<Record<string, CsNewMapping[]>>((acc, m) => {
    (acc[m.cs_retention_name] ??= []).push(m)
    return acc
  }, {})
  const retentionNames = Object.keys(grouped).sort()

  async function handleAddExisting(retentionName: string) {
    const csNewName = newCsNew[retentionName]?.trim()
    if (!csNewName || !activeBrand) return
    await addCsNewMapping(csNewName, retentionName, activeBrand)
    setNewCsNew(prev => ({ ...prev, [retentionName]: '' }))
    await refresh()
  }

  async function handleApplyPresets() {
    setPresetBusy(true)
    try {
      setPresetResult(await applyCsPairingPresets())
      await refresh()
    } finally {
      setPresetBusy(false)
    }
  }

  async function handleAddNewRetention() {
    if (!newRetentionName.trim() || !activeBrand) return
    await addCsNewMapping('(belum ada CS New)', newRetentionName.trim(), activeBrand)
    setNewRetentionName('')
    await refresh()
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={infoBoxStyle}>
        <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
          Nama CS New harus <b>persis sama</b> dengan yang tertulis di file warehouse — termasuk bentuk gabungan
          "Nama A &amp; Nama B". Pilih dari dropdown (isinya diambil langsung dari data order) supaya mapping-nya
          nyambung. Mapping ini yang dipakai Konversi Repeat, Laporan, dan Monitor CS untuk memasangkan Team New ↔ Retention.
          {/* The brand is not a field on this form: a mapping belongs to the workspace that is open,
              same as every other brand-scoped thing in the app. Saying so beats a silent surprise
              when a pairing added here does not show up in the other brand. */}
          {activeBrand
            ? <> Mapping baru disimpan untuk brand <b>{activeBrand}</b> (workspace yang sedang aktif).</>
            : <> <b>Pilih workspace brand dulu</b> — mapping tanpa brand tidak terbaca oleh Konversi Repeat maupun Laporan.</>}
        </span>
      </div>

      <div style={{ ...cardStyle, padding: 20 }}>
        <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 4px' }}>Preset Pasangan Tim</h3>
        <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '0 0 12px' }}>
          Isi otomatis {CS_PAIRING_PRESETS.reduce((n, p) => n + p.csNewNames.length, 0)} pasangan Amura &amp; Reglow yang sudah disepakati tim.
          Pasangan yang sudah kamu atur sendiri <b>tidak akan ditimpa</b> — tombol ini cuma mengisi yang masih kosong.
        </p>
        <button onClick={handleApplyPresets} disabled={presetBusy} style={ghostBtnStyle}>
          <Wand2 size={15} /> {presetBusy ? 'Mengisi…' : 'Isi preset pasangan'}
        </button>
        {presetResult && (
          <div style={{ ...infoBoxStyle, marginTop: 12, fontSize: 12 }}>
            {/* applyCsPairingPresets() writes BOTH brands' presets, while the cards below list this
                workspace only — so a count of 16 next to 7 visible cards reads as a bug. Name the
                scope in the message rather than scoping the pass: filling in the other brand's
                pairings is the useful behaviour, it just has to be said out loud. The same goes for
                `skipped` / `notInOrders`, which can name a CS from the brand the user is not
                looking at. */}
            <div>{presetResult.added > 0 ? `${presetResult.added} pasangan ditambahkan untuk kedua brand (Amura + Reglow). Kartu di bawah hanya menampilkan workspace yang sedang dibuka.` : 'Semua pasangan preset sudah terpasang — tidak ada yang diubah.'}</div>
            {presetResult.skipped.length > 0 && (
              <div style={{ marginTop: 6, color: 'var(--color-text-secondary)' }}>
                Dilewati karena sudah dipetakan ke CS lain: {presetResult.skipped.map(s => `${s.csNewName} → ${s.currentOwner}`).join(', ')}.
              </div>
            )}
            {/* A preset name that matches no order joins to nothing, so it would sit in the table
                looking configured while contributing zero customers. Say it now, not after the
                numbers come out empty. */}
            {presetResult.notInOrders.length > 0 && (
              <div style={{ marginTop: 6, color: 'var(--color-warning)' }}>
                Belum ada di data order (mapping tersimpan tapi belum cocok ke order mana pun): {presetResult.notInOrders.join(', ')}.
              </div>
            )}
          </div>
        )}
      </div>

      <div style={{ ...cardStyle, padding: 20 }}>
        <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 12px' }}>Tambah CS Retention Baru</h3>
        <div style={{ display: 'flex', gap: 10 }}>
          <input value={newRetentionName} onChange={e => setNewRetentionName(e.target.value)} placeholder="Nama CS Retention" style={{ ...inputStyle, flex: 1 }} />
          <button onClick={handleAddNewRetention} disabled={!activeBrand} style={primaryBtnStyle}><Plus size={16} /> Tambah</button>
        </div>
      </div>

      {retentionNames.length === 0 ? (
        <div style={{ ...cardStyle, padding: 32, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Belum ada mapping.</div>
      ) : (
        retentionNames.map(retentionName => (
          <div key={retentionName} style={{ ...cardStyle, padding: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>{retentionName}</h3>
              <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 6, background: 'var(--color-primary-subtle)', color: 'var(--color-primary)' }}>{grouped[retentionName].filter(m => m.cs_new_name !== '(belum ada CS New)').length} CS New</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
              {grouped[retentionName].filter(m => m.cs_new_name !== '(belum ada CS New)').map(m => (
                <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', border: '1px solid var(--color-border)', borderRadius: 9 }}>
                  <span style={{ fontSize: 13, color: 'var(--color-text-primary)' }}>{m.cs_new_name}</span>
                  <button onClick={() => removeCsNewMapping(m.id).then(refresh)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-danger)', display: 'flex' }}><Trash2 size={14} /></button>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {/* Picked from the CS-New names that really occur in orders — a hand-typed name that
                  differs by so much as a spacing or an "& partner" suffix joins to nothing. Still
                  allowCustom so a name that hasn't been imported yet can be entered ahead of time.
                  The option label is the bare name and nothing else: Select renders the chosen
                  option's label back into the field, so decorating it with the order count would
                  leave the field reading "Rina — 1.243 order" and reintroduce exactly the "is this
                  the string that gets saved?" doubt this picker exists to remove. */}
              <Select
                value={newCsNew[retentionName] ?? ''}
                onChange={v => setNewCsNew(prev => ({ ...prev, [retentionName]: v }))}
                searchable
                allowCustom
                placeholder="Pilih nama CS New dari data order…"
                style={{ height: 38, flex: 1 }}
              >
                {csNewOptions.map(o => <option key={o.name} value={o.name}>{o.name}</option>)}
              </Select>
              <button onClick={() => handleAddExisting(retentionName)} disabled={!activeBrand} style={{ ...ghostBtnStyle, height: 38 }}>Tambah CS New</button>
            </div>
            {/* A CS-New has exactly one active Retention owner, so adding one that already belongs
                to someone else is a reassignment, not an addition. Say so before the click rather
                than letting the name quietly disappear from another card. */}
            {(() => {
              const picked = newCsNew[retentionName]?.trim()
              if (!picked) return null
              const existing = allMappings.find(m => m.cs_new_name === picked && m.cs_retention_name !== retentionName)
              const stats = csNewOptions.find(o => o.name === picked)
              // Name the brand when the current owner sits in the other workspace: the row is about
              // to be deactivated there and will vanish from a screen the user is not looking at.
              const otherBrand = existing && existing.brand && existing.brand !== activeBrand ? existing.brand : null
              return (
                <div style={{ fontSize: 11, marginTop: 6, color: existing ? 'var(--color-warning)' : 'var(--color-text-muted)' }}>
                  {existing
                    ? otherBrand
                      ? `Saat ini dipetakan ke ${existing.cs_retention_name} di workspace ${otherBrand} — menambahkan di sini akan memindahkannya dari sana.`
                      : `Saat ini dipetakan ke ${existing.cs_retention_name} — menambahkan di sini akan memindahkannya.`
                    : stats
                      ? `${stats.orderCount.toLocaleString('id-ID')} order tercatat atas nama ini.`
                      : 'Nama ini belum pernah muncul di data order — pastikan ejaannya sama persis dengan file warehouse.'}
                </div>
              )
            })()}
          </div>
        ))
      )}
    </div>
  )
}

function TabThreshold() {
  const [nameThreshold, setNameThreshold] = useState(85)
  const [addressThreshold, setAddressThreshold] = useState(80)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    (async () => {
      setNameThreshold(Math.round(Number((await getConfig('name_threshold')) ?? '0.85') * 100))
      setAddressThreshold(Math.round(Number((await getConfig('address_threshold')) ?? '0.80') * 100))
    })()
  }, [])

  async function handleSave() {
    await setConfig('name_threshold', String(nameThreshold / 100))
    await setConfig('address_threshold', String(addressThreshold / 100))
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  return (
    <div style={{ ...cardStyle, padding: 24 }}>
      <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 18px' }}>Threshold Deteksi Duplikasi</h2>

      <label style={labelStyle}>Name Similarity: {nameThreshold}%</label>
      <input type="range" min={70} max={100} value={nameThreshold} onChange={e => setNameThreshold(Number(e.target.value))} style={{ width: '100%', marginBottom: 18 }} />

      <label style={labelStyle}>Address Similarity: {addressThreshold}%</label>
      <input type="range" min={70} max={100} value={addressThreshold} onChange={e => setAddressThreshold(Number(e.target.value))} style={{ width: '100%', marginBottom: 18 }} />

      <div style={{ ...infoBoxStyle, marginBottom: 18 }}>
        <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
          Dengan threshold ini, 'Ibu Sari' dan 'Bu Sari' → <strong>{nameThreshold <= 75 ? 'MATCH' : 'TIDAK MATCH'}</strong>
        </span>
      </div>

      <button onClick={handleSave} style={primaryBtnStyle}>{saved ? 'Tersimpan ✓' : 'Simpan'}</button>
    </div>
  )
}

function formatWib(isoUtc: string): string {
  const wib = new Date(new Date(isoUtc).getTime() + 7 * 60 * 60 * 1000)
  return wib.toISOString().replace('T', ' ').slice(0, 19) + ' WIB'
}

function TabRfm() {
  const [lastCalculated, setLastCalculated] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unassignedCount, setUnassignedCount] = useState(0)
  const [brandCounts, setBrandCounts] = useState<{ amura: number, reglow: number }>({ amura: 0, reglow: 0 })
  const [resetBusy, setResetBusy] = useState<'unassigned' | 'all' | 'amura' | 'reglow' | null>(null)
  const [resetMessage, setResetMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null)

  async function refresh() {
    setLastCalculated(await getConfig('rfm_last_calculated_at'))
    setUnassignedCount(await getUnassignedCount())
    setBrandCounts({ amura: await getBrandDataCount('amura'), reglow: await getBrandDataCount('reglow') })
  }
  useEffect(() => { refresh() }, [])

  async function handleRecalculate() {
    setRunning(true)
    setError(null)
    try {
      await calculateRFM()
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRunning(false)
    }
  }

  async function handleDeleteUnassigned() {
    const ok = await confirm(
      `Menghapus ${unassignedCount} customer yang belum ter-assign brand, beserta semua order, onboarding, follow up, dan tracker terkait. Tindakan ini tidak bisa dibatalkan.`,
      { title: 'Konfirmasi Hapus Data Belum Ter-assign', kind: 'warning' }
    )
    if (!ok) return
    setResetMessage(null)
    setResetBusy('unassigned')
    try {
      const deleted = await deleteUnassignedCustomers()
      await refresh()
      setResetMessage({ type: 'success', text: `${deleted} customer belum ter-assign berhasil dihapus.` })
    } catch (e) {
      setResetMessage({ type: 'error', text: `Gagal menghapus: ${String(e)}` })
    } finally {
      setResetBusy(null)
    }
  }

  async function handleResetBrand(brand: 'amura' | 'reglow') {
    const label = brand === 'amura' ? 'Amura' : 'Reglow'
    const ok = await confirm(
      `Menghapus ${brandCounts[brand]} customer ${label} beserta semua order, onboarding, follow up, tracker, dan riwayat terkait. Data brand lain tidak terpengaruh. Tindakan ini tidak bisa dibatalkan.`,
      { title: `Konfirmasi Hapus Data ${label}`, kind: 'warning' }
    )
    if (!ok) return
    setResetMessage(null)
    setResetBusy(brand)
    try {
      await resetBrandData(brand)
      await refresh()
      setResetMessage({ type: 'success', text: `Semua data ${label} berhasil dihapus.` })
    } catch (e) {
      setResetMessage({ type: 'error', text: `Gagal menghapus: ${String(e)}` })
    } finally {
      setResetBusy(null)
    }
  }

  async function handleResetAll() {
    const ok = await confirm(
      'Menghapus SEMUA data customer, order, onboarding, follow up, tracker, dan riwayat import. Pengaturan (prefix SKU, akun CS, dll) tidak terhapus. Buat backup dulu di tab Backup & Restore sebelum lanjut. Tindakan ini tidak bisa dibatalkan.',
      { title: 'Konfirmasi Hapus SEMUA Data', kind: 'warning' }
    )
    if (!ok) return
    setResetMessage(null)
    setResetBusy('all')
    try {
      await resetAllData()
      await refresh()
      setResetMessage({ type: 'success', text: 'Semua data berhasil dihapus.' })
    } catch (e) {
      setResetMessage({ type: 'error', text: `Gagal menghapus: ${String(e)}` })
    } finally {
      setResetBusy(null)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...cardStyle, padding: 24 }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 14px' }}>Data & RFM</h2>
        <div style={{ ...infoBoxStyle, marginBottom: 18 }}>
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
            Terakhir dihitung: <strong>{lastCalculated ? formatWib(lastCalculated) : 'Belum pernah dihitung'}</strong>
          </span>
        </div>
        <button onClick={handleRecalculate} disabled={running} style={primaryBtnStyle}>
          {running ? <Loader2 size={16} className="spin" /> : <><RefreshCw size={16} /> Recalculate RFM Sekarang</>}
        </button>
        {error && (
          <div style={{ marginTop: 12, fontSize: 12, color: 'var(--color-danger)' }}>
            Gagal menghitung ulang RFM: {error}
          </div>
        )}
      </div>

      {resetMessage && (
        <div style={{
          padding: '12px 14px', borderRadius: 10, fontSize: 13, fontWeight: 500,
          background: resetMessage.type === 'success' ? 'var(--color-success-subtle)' : 'var(--color-danger-subtle)',
          color: resetMessage.type === 'success' ? 'var(--color-success)' : 'var(--color-danger)',
        }}>{resetMessage.text}</div>
      )}

      <div style={{ ...cardStyle, padding: 24, border: '1px solid var(--color-danger-subtle)' }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 14px' }}>Reset Data</h2>

        <div style={{ ...infoBoxStyle, background: 'var(--color-warning-subtle)', marginBottom: 14 }}>
          <AlertTriangle size={14} color="var(--color-warning)" style={{ flexShrink: 0, marginTop: 1 }} />
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Kedua aksi di bawah ini permanen. Buat backup dulu di tab Backup & Restore.</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
          <button onClick={handleDeleteUnassigned} disabled={resetBusy !== null || unassignedCount === 0} style={{
            ...ghostBtnStyle, border: '1px solid var(--color-danger)', color: 'var(--color-danger)', opacity: unassignedCount === 0 ? 0.5 : 1,
          }}>
            {resetBusy === 'unassigned' ? <Loader2 size={16} className="spin" /> : <Trash2 size={16} />} Hapus Data Belum Ter-assign ({unassignedCount})
          </button>

          <button onClick={() => handleResetBrand('amura')} disabled={resetBusy !== null || brandCounts.amura === 0} style={{
            ...ghostBtnStyle, border: '1px solid var(--color-danger)', color: 'var(--color-danger)', opacity: brandCounts.amura === 0 ? 0.5 : 1,
          }}>
            {resetBusy === 'amura' ? <Loader2 size={16} className="spin" /> : <Trash2 size={16} />} Hapus Data Amura ({brandCounts.amura})
          </button>

          <button onClick={() => handleResetBrand('reglow')} disabled={resetBusy !== null || brandCounts.reglow === 0} style={{
            ...ghostBtnStyle, border: '1px solid var(--color-danger)', color: 'var(--color-danger)', opacity: brandCounts.reglow === 0 ? 0.5 : 1,
          }}>
            {resetBusy === 'reglow' ? <Loader2 size={16} className="spin" /> : <Trash2 size={16} />} Hapus Data Reglow ({brandCounts.reglow})
          </button>

          <button onClick={handleResetAll} disabled={resetBusy !== null} style={{
            ...ghostBtnStyle, border: '1px solid var(--color-danger)', color: 'var(--color-danger)', background: 'var(--color-danger-subtle)',
          }}>
            {resetBusy === 'all' ? <Loader2 size={16} className="spin" /> : <Trash2 size={16} />} Hapus SEMUA Data
          </button>
        </div>
      </div>
    </div>
  )
}

const CATEGORY_LABEL: Record<BlastCategory, string> = { marketing: 'Marketing', utility: 'Utility', otp: 'OTP' }

function TabBlastCost() {
  const [rates, setRates] = useState<BlastRates>({ marketing: 650, utility: 350, otp: 438 })
  const [everproRate, setEverproRate] = useState(677.1)
  const [saved, setSaved] = useState(false)
  const [broadcasts, setBroadcasts] = useState<BroadcastCategoryRow[]>([])
  const [filter, setFilter] = useState<'all' | 'uncategorized'>('uncategorized')
  const [search, setSearch] = useState('')

  async function refresh() {
    setRates(await getBlastRates())
    setEverproRate(await getEverproMarketingRate())
    setBroadcasts(await getBroadcastCategories())
  }
  useEffect(() => { refresh() }, [])

  async function handleSaveRates() {
    // A zero/blank Everpro rate would silently remove the budget limit: keep the stored value.
    if (!(everproRate > 0)) {
      setEverproRate(await getEverproMarketingRate())
      return
    }
    await setBlastRates(rates)
    await setEverproMarketingRate(everproRate)
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  async function handleSetCategory(broadcastName: string, category: BlastCategory | '') {
    await setBroadcastCategory(broadcastName, category || null)
    setBroadcasts(rows => rows.map(r => r.broadcast_name === broadcastName ? { ...r, category: (category || null) as BlastCategory | null } : r))
  }

  // Mirrors roasEngine's EFFECTIVE_CATEGORY: a manual tag always wins; otherwise any broadcast
  // not named "Survey..." defaults to marketing. Only Survey-prefixed + untagged broadcasts are
  // a genuine gap (billed as nothing) — everything else is already resolved automatically.
  function effectiveCategory(b: BroadcastCategoryRow): BlastCategory | null {
    return b.category ?? (b.broadcast_name.toLowerCase().startsWith('survey') ? null : 'marketing')
  }

  const uncategorizedCount = broadcasts.filter(b => effectiveCategory(b) === null).length
  const visible = broadcasts
    .filter(b => filter === 'all' || effectiveCategory(b) === null)
    .filter(b => !search.trim() || b.broadcast_name.toLowerCase().includes(search.trim().toLowerCase()))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...cardStyle, padding: 24 }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 6px' }}>Tarif per Kategori (Rp/pesan)</h2>
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 16 }}>
          Everpro tidak mengirim kategori (marketing/utility/otp) di data yang diimport — hanya broadcast_name.
          Tarif di sini dikalikan jumlah pesan sukses (bukan yang gagal) per kategori.
        </div>
        <div style={{ display: 'flex', gap: 14, marginBottom: 18 }}>
          <div style={{ flex: 1 }}>
            <label style={labelStyle}>Marketing</label>
            <input type="number" min={0} style={inputStyle} value={rates.marketing}
              onChange={e => setRates(r => ({ ...r, marketing: Number(e.target.value) }))} />
          </div>
          <div style={{ flex: 1 }}>
            <label style={labelStyle}>Utility</label>
            <input type="number" min={0} style={inputStyle} value={rates.utility}
              onChange={e => setRates(r => ({ ...r, utility: Number(e.target.value) }))} />
          </div>
          <div style={{ flex: 1 }}>
            <label style={labelStyle}>OTP</label>
            <input type="number" min={0} style={inputStyle} value={rates.otp}
              onChange={e => setRates(r => ({ ...r, otp: Number(e.target.value) }))} />
          </div>
        </div>
        <div style={{ marginBottom: 18 }}>
          <label style={labelStyle}>Marketing lewat Everpro, untuk anggaran Blast List (Rp/pesan)</label>
          <input type="number" min={0} step="0.01" style={{ ...inputStyle, width: 180 }} value={everproRate}
            onChange={e => setEverproRate(Number(e.target.value))} />
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 4 }}>
            Rp610 + PPN 11%. Kirimdev memakai tarif Marketing di atas (tarif Meta + PPN). ROAS tidak memakai angka ini.
          </div>
        </div>
        <button onClick={handleSaveRates} style={primaryBtnStyle}>{saved ? 'Tersimpan ✓' : 'Simpan Tarif'}</button>
      </div>

      <div style={{ ...cardStyle, padding: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: 0 }}>Kategori per Broadcast</h2>
          {uncategorizedCount > 0 && (
            <span style={{ padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: 'var(--color-warning-subtle)', color: 'var(--color-warning)' }}>
              {uncategorizedCount} belum ditag
            </span>
          )}
        </div>
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 14 }}>
          Broadcast otomatis dihitung sebagai <strong>Marketing</strong>, kecuali namanya diawali "Survey" —
          itu tidak ikut dihitung sebagai biaya sampai ditag manual. Override kategori kapan pun perlu di sini.
        </div>
        <div style={{ display: 'flex', gap: 10, marginBottom: 14 }}>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Cari nama broadcast..." style={{ ...inputStyle, flex: 1 }} />
          <div style={{ width: 180 }}>
            <Select value={filter} onChange={v => setFilter(v as 'all' | 'uncategorized')}>
              <option value="uncategorized">Belum terhitung saja</option>
              <option value="all">Semua broadcast</option>
            </Select>
          </div>
        </div>
        {visible.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--color-text-muted)', padding: '20px 0', textAlign: 'center' }}>
            {filter === 'uncategorized' ? 'Semua broadcast sudah terhitung.' : 'Tidak ada broadcast cocok.'}
          </div>
        ) : (
          <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Broadcast</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Pesan</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Terakhir</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Kategori</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(b => (
                <tr key={b.broadcast_name} style={{ borderTop: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '10px', maxWidth: 320 }}>{b.broadcast_name}</td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{b.message_count}</td>
                  <td style={{ padding: '10px', color: 'var(--color-text-secondary)' }}>{b.last_sent_at?.slice(0, 10) ?? '-'}</td>
                  <td style={{ padding: '10px' }}>
                    <div style={{ width: 180 }}>
                      <Select value={b.category ?? ''} onChange={v => handleSetCategory(b.broadcast_name, v as BlastCategory | '')}>
                        <option value="">{effectiveCategory(b) === 'marketing' ? 'Marketing (otomatis)' : 'Belum terhitung'}</option>
                        {(Object.keys(CATEGORY_LABEL) as BlastCategory[]).map(c => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
                      </Select>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

function TabDeadCustomer() {
  const [enabled, setEnabled] = useState(false)
  const [categories, setCategories] = useState<string[]>([])
  const [allCategories, setAllCategories] = useState<string[]>([])
  const [saved, setSaved] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    (async () => {
      const cfg = await getDeadCustomerExcludeConfig()
      setEnabled(cfg.enabled)
      setCategories(cfg.categories)
      setAllCategories(await getDistinctDeadCustomerCategories())
      setLoading(false)
    })()
  }, [])

  function toggleCategory(cat: string) {
    setCategories(cur => cur.includes(cat) ? cur.filter(c => c !== cat) : [...cur, cat])
  }

  async function handleSave() {
    await setDeadCustomerExcludeConfig(enabled, categories)
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  if (loading) return null

  return (
    <div style={{ ...cardStyle, padding: 24 }}>
      <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 6px' }}>Dead Customer</h2>
      <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '0 0 18px' }}>
        Saat aktif, customer yang ditandai dead oleh CS otomatis dikeluarkan dari hasil filter di Segmentasi (kartu segmen &amp; filter kustom) dan Blast List Builder — kecuali filter itu sendiri secara eksplisit menargetkan dead customer.
      </p>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 18, cursor: 'pointer', fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>
        <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />
        Auto-exclude dead customer dari filter
      </label>

      {enabled && (
        <div style={{ marginBottom: 18 }}>
          <label style={labelStyle}>Kategori yang di-exclude (kosongkan = semua kategori)</label>
          {allCategories.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Belum ada data dead customer bertanda kategori.</div>
          ) : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {allCategories.map(cat => {
                const active = categories.includes(cat)
                return (
                  <button key={cat} type="button" onClick={() => toggleCategory(cat)} style={{
                    padding: '7px 12px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                    border: active ? 'none' : '1px solid var(--color-border)',
                    background: active ? 'var(--color-primary-subtle)' : 'var(--color-surface)',
                    color: active ? 'var(--color-primary)' : 'var(--color-text-secondary)',
                  }}>{cat}</button>
                )
              })}
            </div>
          )}
        </div>
      )}

      <button onClick={handleSave} style={primaryBtnStyle}>{saved ? 'Tersimpan ✓' : 'Simpan'}</button>
    </div>
  )
}

function TabBrand() {
  const [amuraPrefix, setAmuraPrefix] = useState('AM-')
  const [reglowPrefix, setReglowPrefix] = useState('RG-')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    (async () => {
      setAmuraPrefix((await getConfig('amura_prefix')) ?? 'AM-')
      setReglowPrefix((await getConfig('reglow_prefix')) ?? 'RG-')
    })()
  }, [])

  async function handleSave() {
    await setConfig('amura_prefix', amuraPrefix.trim())
    await setConfig('reglow_prefix', reglowPrefix.trim())
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  return (
    <div style={{ ...cardStyle, padding: 24 }}>
      <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 6px' }}>Brand</h2>
      <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '0 0 18px' }}>
        Prefix SKU yang dipakai untuk menentukan sebuah order milik brand yang mana.
      </p>
      <label style={labelStyle}>Prefix SKU Amura</label>
      <input value={amuraPrefix} onChange={e => setAmuraPrefix(e.target.value)} style={{ ...inputStyle, height: 40, fontSize: 13, textAlign: 'left', marginBottom: 14, maxWidth: 200 }} />
      <label style={labelStyle}>Prefix SKU Reglow</label>
      <input value={reglowPrefix} onChange={e => setReglowPrefix(e.target.value)} style={{ ...inputStyle, height: 40, fontSize: 13, textAlign: 'left', marginBottom: 18, maxWidth: 200 }} />
      <button onClick={handleSave} style={primaryBtnStyle}>{saved ? 'Tersimpan \u2713' : 'Simpan'}</button>
    </div>
  )
}

// Updating the app has nothing to do with the SKU prefixes it used to share a tab with — it is
// the thing people come to Pengaturan for most often, so it gets its own entry rather than being
// something you have to already know is filed under "Brand & App".
function TabUpdate() {
  const [updateState, setUpdateState] = useState<'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'error'>('idle')
  const [updateInfo, setUpdateInfo] = useState<{ version: string, body: string | null } | null>(null)
  const [updateError, setUpdateError] = useState<string | null>(null)
  const [pendingUpdate, setPendingUpdate] = useState<Awaited<ReturnType<typeof checkForUpdate>> | null>(null)
  const [appVersion, setAppVersion] = useState('')
  const [gpuFallbackActive, setGpuFallbackActive] = useState(false)

  useEffect(() => { getVersion().then(setAppVersion) }, [])
  useEffect(() => { invoke<boolean>('gpu_software_fallback_active').then(setGpuFallbackActive) }, [])

  async function handleCheckUpdate() {
    setUpdateState('checking')
    setUpdateError(null)
    try {
      const update = await checkForUpdate()
      if (update) {
        setPendingUpdate(update)
        setUpdateInfo({ version: update.version, body: update.body ?? null })
        setUpdateState('available')
      } else {
        setUpdateState('none')
      }
    } catch (e) {
      setUpdateError(e instanceof Error ? e.message : String(e))
      setUpdateState('error')
    }
  }

  async function handleInstallUpdate() {
    if (!pendingUpdate) return
    setUpdateState('downloading')
    setUpdateError(null)
    try {
      await pendingUpdate.downloadAndInstall()
      await relaunch()
    } catch (e) {
      setUpdateError(e instanceof Error ? e.message : String(e))
      setUpdateState('error')
    }
  }

  return (
    <div style={{ ...cardStyle, padding: 24 }}>
      <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 6px' }}>App Update</h2>
      <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 18 }} className="font-mono">{`FairTrack Lead v${appVersion}`}</div>

      {updateState === 'available' && updateInfo ? (
        <div style={{ ...infoBoxStyle, marginBottom: 12 }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Update v{updateInfo.version} tersedia</div>
          {updateInfo.body && <div style={{ fontSize: 12, whiteSpace: 'pre-wrap', marginBottom: 8 }}>{updateInfo.body}</div>}
          <button onClick={handleInstallUpdate} disabled={updateState !== 'available'} style={primaryBtnStyle}>Update Sekarang</button>
        </div>
      ) : updateState === 'downloading' ? (
        <div style={{ ...infoBoxStyle, marginBottom: 12 }}>Mengunduh &amp; menginstal update...</div>
      ) : updateState === 'none' ? (
        <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 12 }}>Sudah versi terbaru.</div>
      ) : updateState === 'error' ? (
        <div style={{ ...infoBoxStyle, marginBottom: 12, color: 'var(--color-danger)' }}>Gagal cek update: {updateError}</div>
      ) : null}
      <button onClick={handleCheckUpdate} disabled={updateState === 'checking' || updateState === 'downloading'} style={ghostBtnStyle}>
        {updateState === 'checking' ? 'Mengecek...' : 'Cek Update'}
      </button>

      {gpuFallbackActive && (
        <div style={{ ...infoBoxStyle, marginTop: 18, fontSize: 12 }}>
          Mode render software aktif \u2014 GPU render node tidak terdeteksi, performa mungkin lebih lambat.
        </div>
      )}
    </div>
  )
}

function TabBackup() {
  const [history, setHistory] = useState<{ id: number, filename: string, file_size: number, exported_at: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null)

  async function refresh() { setHistory(await getBackupHistory()) }
  useEffect(() => { refresh() }, [])

  function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  async function handleBackup() {
    setMessage(null)
    setBusy(true)
    try {
      const now = new Date()
      const stamp = now.toISOString().slice(0, 19).replace(/[-:T]/g, '').replace(/(\d{8})(\d{6})/, '$1_$2')
      const filename = `fairtrack_lead_backup_${stamp}.db`

      const dest = await save({ defaultPath: filename, filters: [{ name: 'Database', extensions: ['db'] }] })
      if (!dest) { setBusy(false); return }

      // The live db runs in WAL mode (db.ts), so recent writes can sit in a separate -wal file
      // instead of the main .db file. Checkpointing first flushes those writes into fairtrack-lead.db
      // so a plain file copy is a complete, self-contained snapshot instead of missing recent data.
      await getDB().execute('PRAGMA wal_checkpoint(TRUNCATE)')

      const dataDir = await appConfigDir()
      const srcPath = await join(dataDir, 'fairtrack-lead.db')
      await copyFile(srcPath, dest)

      const info = await stat(dest)
      await logExport('backup', dest.split(/[/\\]/).pop() ?? filename, info.size, null)
      await refresh()
      setMessage({ type: 'success', text: `Backup berhasil disimpan di: ${dest}.` })
    } catch (e) {
      setMessage({ type: 'error', text: `Gagal membuat backup: ${String(e)}` })
    } finally {
      setBusy(false)
    }
  }

  async function handleRestore() {
    setMessage(null)
    const selected = await open({ multiple: false, filters: [{ name: 'Database', extensions: ['db'] }] })
    if (!selected || Array.isArray(selected)) return

    const ok = await confirm(
      'Restore akan menggantikan SEMUA data saat ini dengan isi file backup. Pastikan kamu sudah membuat backup terbaru sebelum lanjut.',
      { title: 'Konfirmasi Restore', kind: 'warning' }
    )
    if (!ok) return

    setBusy(true)
    try {
      const dataDir = await appConfigDir()
      const destPath = await join(dataDir, 'fairtrack-lead.db')

      // Close the live connection BEFORE touching the file on disk. Leaving it open while we
      // overwrite the file underneath it was the actual cause of "malformed database schema"
      // surviving even a reinstall: any query still landing on the pool during the swap could
      // write into the file mid-copy and corrupt it for good, baking the corruption into the
      // restored file itself.
      await closeDB()

      await copyFile(selected, destPath)

      // Clear leftover WAL/SHM sidecar files from the db we just replaced — they hold
      // write-ahead frames keyed to the OLD file's pages, and SQLite replaying them against the
      // just-restored file's content on next open is what produces "malformed database schema".
      for (const suffix of ['-wal', '-shm']) {
        const sidecar = destPath + suffix
        if (await exists(sidecar)) await remove(sidecar)
      }

      // Reopen against the restored file immediately — no reliance on the user remembering to
      // fully close and relaunch before anything else in the app queries the db again.
      await initDB()

      setMessage({ type: 'success', text: 'Restore berhasil. Reload halaman ini (F5) supaya tampilan yang lain ikut ter-update.' })
    } catch (e) {
      setMessage({ type: 'error', text: `Gagal restore: ${String(e)}` })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {message && (
        <div style={{
          padding: '12px 14px', borderRadius: 10, fontSize: 13, fontWeight: 500,
          background: message.type === 'success' ? 'var(--color-success-subtle)' : 'var(--color-danger-subtle)',
          color: message.type === 'success' ? 'var(--color-success)' : 'var(--color-danger)',
        }}>{message.text}</div>
      )}

      <div style={{ ...cardStyle, padding: 24 }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 14px' }}>Backup</h2>
        <button onClick={handleBackup} disabled={busy} style={primaryBtnStyle}><Download size={16} /> Buat Backup Sekarang</button>

        {history.length > 0 && (
          <div style={{ marginTop: 20, borderTop: '1px solid var(--color-border)', paddingTop: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 10, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Riwayat Backup</div>
            {history.map(h => (
              <div key={h.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', fontSize: 13, gap: 12 }}>
                <span className="font-mono" style={{ color: 'var(--color-text-primary)', fontSize: 12, flex: 1 }}>{h.filename}</span>
                <span style={{ color: 'var(--color-text-muted)' }}>{formatSize(h.file_size)}</span>
                <span style={{ color: 'var(--color-text-muted)' }}>{h.exported_at}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={{ ...cardStyle, padding: 24, border: '1px solid var(--color-danger-subtle)' }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 14px' }}>Restore</h2>
        <div style={{ ...infoBoxStyle, background: 'var(--color-warning-subtle)', marginBottom: 14 }}>
          <AlertTriangle size={14} color="var(--color-warning)" style={{ flexShrink: 0, marginTop: 1 }} />
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Restore akan menggantikan SEMUA data saat ini. Buat backup terlebih dahulu.</span>
        </div>
        <button onClick={handleRestore} disabled={busy} style={{
          ...ghostBtnStyle, border: '1px solid var(--color-danger)', color: 'var(--color-danger)',
        }}><Upload size={16} /> Restore dari Backup</button>
      </div>
    </div>
  )
}

/**
 * Pengaturan > Transfer Laporan — the Lead-to-Lead report handover.
 *
 * Kept out of Import Data on purpose. That page takes CS exports, one per CS, and its history, its
 * per-file verification and its "which CS sent this" column all mean CS. A whole Lead database
 * arriving there would read as just another CS file and be impossible to tell apart afterwards.
 */
function TabTransfer() {
  const [leadName, setLeadNameState] = useState('')
  const [busy, setBusy] = useState<'export' | 'verify' | 'import' | null>(null)
  const [message, setMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null)
  const [picked, setPicked] = useState<{ path: string, filename: string, meta: LeadReportMeta } | null>(null)
  const [result, setResult] = useState<LeadImportResult | null>(null)
  const [history, setHistory] = useState<LeadDbImportRow[]>([])

  async function refresh() { setHistory(await getLeadDbImportHistory()) }
  useEffect(() => { getLeadName().then(setLeadNameState); refresh() }, [])

  function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  async function handleExport() {
    setMessage(null)
    const name = leadName.trim()
    if (!name) { setMessage({ type: 'error', text: 'Isi dulu nama pengirim — nama itu yang dipakai penerima untuk membedakan file dari tiap Lead.' }); return }

    const stamp = new Date().toISOString().slice(0, 10)
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
    const dest = await save({
      defaultPath: `fairtrack_lead_${slug}_${stamp}.db.gz`,
      filters: [{ name: 'Laporan Terkompress', extensions: ['gz'] }],
    })
    if (!dest) return

    setBusy('export')
    try {
      await setLeadName(name)
      const res = await exportLeadReport(dest, name)
      const ratio = res.rawBytes > 0 ? Math.round((1 - res.compressedBytes / res.rawBytes) * 100) : 0
      setMessage({
        type: 'success',
        text: `Laporan tersimpan di ${res.path} — ${formatSize(res.compressedBytes)} (dari ${formatSize(res.rawBytes)}, ${ratio}% lebih kecil). Kirim file ini ke penerima.`,
      })
    } catch (e) {
      setMessage({ type: 'error', text: `Gagal membuat file laporan: ${String(e)}` })
    } finally {
      setBusy(null)
    }
  }

  async function handlePick() {
    setMessage(null)
    setResult(null)
    // Both extensions, because a sender who used Backup instead of the button above hands over a
    // plain .db — verifyLeadReport accepts that shape too rather than rejecting a valid database on
    // a filename.
    const selected = await open({ multiple: false, filters: [{ name: 'Laporan Lead', extensions: ['gz', 'db'] }] })
    if (!selected || Array.isArray(selected)) return

    setBusy('verify')
    try {
      const meta = await verifyLeadReport(selected)
      setPicked({ path: selected, filename: selected.split(/[/\\]/).pop() ?? selected, meta })
      if (!meta.isValid) setMessage({ type: 'error', text: meta.errorMessage ?? 'File tidak bisa dibaca.' })
    } finally {
      setBusy(null)
    }
  }

  async function handleImport() {
    if (!picked?.meta.isValid) return
    const ok = await confirm(
      `Gabungkan laporan dari ${picked.meta.leadName ?? 'Lead'} (${picked.meta.customers.toLocaleString('id-ID')} customer, ${picked.meta.orders.toLocaleString('id-ID')} order) ke database ini?\n\n`
      + 'Data lama TIDAK dihapus — baris yang sama tidak akan dobel, dan pengaturan (mapping CS, threshold, tarif blast) akan mengikuti pengirim.',
      { title: 'Konfirmasi Import Laporan', kind: 'warning' }
    )
    if (!ok) return

    setBusy('import')
    setMessage(null)
    try {
      const res = await importLeadDb(picked.path, picked.filename)
      setResult(res)
      setPicked(null)
      await refresh()
      setMessage({ type: 'success', text: 'Laporan berhasil digabungkan. Reload halaman (F5) supaya angka di halaman lain ikut ter-update.' })
    } catch (e) {
      setMessage({ type: 'error', text: `Gagal import laporan: ${String(e)}` })
      await refresh()
    } finally {
      setBusy(null)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {message && (
        <div style={{
          padding: '12px 14px', borderRadius: 10, fontSize: 13, fontWeight: 500, lineHeight: 1.5,
          background: message.type === 'success' ? 'var(--color-success-subtle)' : 'var(--color-danger-subtle)',
          color: message.type === 'success' ? 'var(--color-success)' : 'var(--color-danger)',
        }}>{message.text}</div>
      )}

      <div style={{ ...cardStyle, padding: 24 }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 6px' }}>Kirim Laporan</h2>
        <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '0 0 16px', lineHeight: 1.6 }}>
          Simpan seluruh database ini jadi satu file <span className="font-mono">.db.gz</span> yang bisa dikirim lewat WhatsApp atau Drive.
          File sudah dipadatkan, jadi ukurannya jauh di bawah database aslinya.
        </p>

        <label style={labelStyle}>Nama Pengirim</label>
        <input
          value={leadName}
          onChange={e => setLeadNameState(e.target.value)}
          placeholder="cth. Lead CRM Amura"
          style={{ ...inputStyle, maxWidth: 320, marginBottom: 6 }}
        />
        <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginBottom: 16 }}>
          Ikut tersimpan di dalam file, supaya penerima tahu laporan ini dari siapa.
        </div>

        <button onClick={handleExport} disabled={busy !== null} style={primaryBtnStyle}>
          {busy === 'export' ? <Loader2 size={16} className="spin" /> : <Download size={16} />} Buat File Laporan
        </button>
      </div>

      <div style={{ ...cardStyle, padding: 24 }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', margin: '0 0 6px' }}>Terima Laporan</h2>
        <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '0 0 16px', lineHeight: 1.6 }}>
          Gabungkan file laporan dari Lead lain. Aman dijalankan berkali-kali: baris yang sudah ada tidak digandakan,
          jadi laporan mingguan berikutnya cukup di-import seperti biasa.
        </p>

        <div style={{ ...infoBoxStyle, marginBottom: 16 }}>
          <FileCheck2 size={14} color="var(--color-text-secondary)" style={{ flexShrink: 0, marginTop: 1 }} />
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
            Untuk laporan dari <strong>CS</strong>, pakai halaman Import Data — bukan di sini.
          </span>
        </div>

        <button onClick={handlePick} disabled={busy !== null} style={ghostBtnStyle}>
          {busy === 'verify' ? <Loader2 size={16} className="spin" /> : <Upload size={16} />} Pilih File Laporan
        </button>

        {picked && picked.meta.isValid && (
          <div style={{ marginTop: 16, padding: 16, borderRadius: 10, background: 'var(--color-surface-alt)' }}>
            <div className="font-mono" style={{ fontSize: 12, color: 'var(--color-text-primary)', marginBottom: 10 }}>{picked.filename}</div>
            <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap', fontSize: 13, color: 'var(--color-text-secondary)', marginBottom: 14 }}>
              <span>Dari: <strong style={{ color: 'var(--color-text-primary)' }}>{picked.meta.leadName ?? '—'}</strong></span>
              <span>Dibuat: <strong style={{ color: 'var(--color-text-primary)' }}>{picked.meta.exportedAt ?? '—'}</strong></span>
              <span>Customer: <strong style={{ color: 'var(--color-text-primary)' }}>{picked.meta.customers.toLocaleString('id-ID')}</strong></span>
              <span>Order: <strong style={{ color: 'var(--color-text-primary)' }}>{picked.meta.orders.toLocaleString('id-ID')}</strong></span>
            </div>
            <button onClick={handleImport} disabled={busy !== null} style={primaryBtnStyle}>
              {busy === 'import' ? <Loader2 size={16} className="spin" /> : <ArrowLeftRight size={16} />} Gabungkan ke Database Ini
            </button>
          </div>
        )}

        {result && (
          <div style={{ marginTop: 16, padding: 16, borderRadius: 10, background: 'var(--color-success-subtle)', fontSize: 13, color: 'var(--color-text-primary)', lineHeight: 1.7 }}>
            <div><strong>{result.customersInserted.toLocaleString('id-ID')}</strong> customer baru · <strong>{result.ordersInserted.toLocaleString('id-ID')}</strong> order baru</div>
            <div><strong>{result.returnsMerged.toLocaleString('id-ID')}</strong> data retur · <strong>{result.settingsMerged.toLocaleString('id-ID')}</strong> baris pengaturan</div>
            {result.duplicatesFound > 0 && (
              <div style={{ color: 'var(--color-warning)' }}>{result.duplicatesFound.toLocaleString('id-ID')} kemungkinan duplikat terdeteksi — cek halaman Deteksi Duplikasi.</div>
            )}
          </div>
        )}

        {history.length > 0 && (
          <div style={{ marginTop: 20, borderTop: '1px solid var(--color-border)', paddingTop: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 10, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Riwayat Import Laporan</div>
            {history.map(h => (
              <div key={h.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 0', fontSize: 13, gap: 12 }}>
                <span className="font-mono" style={{ fontSize: 12, flex: 1, color: h.is_valid ? 'var(--color-text-primary)' : 'var(--color-danger)' }}>{h.filename}</span>
                <span style={{ color: 'var(--color-text-muted)' }}>{h.lead_name ?? '—'}</span>
                <span style={{ color: 'var(--color-text-muted)' }}>+{h.customers_merged.toLocaleString('id-ID')} cust / +{h.orders_merged.toLocaleString('id-ID')} order</span>
                <span style={{ color: 'var(--color-text-muted)' }}>{h.imported_at}</span>
                <button onClick={async () => { await deleteLeadDbImportRecord(h.id); refresh() }} title="Hapus catatan riwayat" style={{
                  border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex', padding: 4,
                }}><Trash2 size={14} /></button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
