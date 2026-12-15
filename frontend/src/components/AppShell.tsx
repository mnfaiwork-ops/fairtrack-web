import { useEffect, useState, useSyncExternalStore } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import {
  BarChart2, Upload, Users, ShieldAlert, PieChart, TrendingUp, MessageSquareMore, MessagesSquare,
  FileText, Settings, Sun, Moon, LogOut, Send, Contact, Search, PanelLeftClose, PanelLeftOpen,
  UserCog, CalendarCheck, AlertTriangle, Gauge, Repeat2, Filter, Map, Gem, Activity, LineChart, Package,
  GitCompareArrows, ListChecks, FileCheck2, ChevronDown, UserX, TrendingDown, PackageX, MessageSquareText,
} from 'lucide-react'
import { clearSession, getConfig, getCurrentUser, subscribeCurrentUser } from '../lib/db'
import { api, qs } from '../web/api'
import { subscribeActiveBrand, getActiveBrand, setActiveBrand, type Brand } from '../lib/brandStore'
import CommandPalette, { type PaletteItem } from './CommandPalette'
import Dashboard from '../pages/Dashboard'
import KpiWatch from '../pages/KpiWatch'
import ImportData from '../pages/ImportData'
import MonitorCS from '../pages/MonitorCS'
import DeteksiDuplikasi from '../pages/DeteksiDuplikasi'
import ReturnAlert from '../pages/ReturnAlert'
import DeadCustomer from '../pages/DeadCustomer'
import Pelanggan from '../pages/Pelanggan'
import GeoLocation from '../pages/GeoLocation'
import BlastListBuilder from '../pages/BlastListBuilder'
import Segmentasi from '../pages/Segmentasi'
import EverproBlast from '../pages/EverproBlast'
import CekBroadcast from '../pages/CekBroadcast'
import KirimdevBlast from '../pages/KirimdevBlast'
import AnalisaProduk from '../pages/AnalisaProduk'
import Laporan from '../pages/Laporan'
import MomRunrate from '../pages/MomRunrate'
import Forecast from '../pages/Forecast'
import Stock from '../pages/Stock'
import PageErrorBoundary from './PageErrorBoundary'
import AnalisisKombinasi from '../pages/AnalisisKombinasi'
import FollowUpBulanan from '../pages/FollowUpBulanan'
import BuyingPattern from '../pages/BuyingPattern'
import KonversiRepeat from '../pages/KonversiRepeat'
import CorongDropOff from '../pages/CorongDropOff'
// khusus web
import BuatProgram from '../pages/BuatProgram'
import TodoControlRoom from '../pages/TodoControlRoom'
import NaskahCp from '../pages/NaskahCp'
import Cltv from '../pages/Cltv'
import Pengajuan from '../pages/Pengajuan'
import LaporanIssue from '../pages/LaporanIssue'
import Pengaturan from '../pages/Pengaturan'
import Unassigned from '../pages/Unassigned'
import { FairTrackLogo } from './FairTrackLogo'
import NotificationCenter from './NotificationCenter'
import ProfileSettingsModal from './ProfileSettingsModal'
import UpdateBanner from './UpdateBanner'
import { subscribeBtydStatus, getBtydStatus } from '../lib/btyd/btydEngine'
import ChatDock from './ChatDock'
import ChatList from './ChatList'
import { useChat } from '../lib/chat'
import { LeadBottomNav, LeadMobileMenu, MOBILE_MENU_PATH, MOBILE_TAB_PATHS } from './LeadMobileNav'

// Web: di bawah 768 px shell memakai tata letak HP (header ringkas + nav bar bawah). Batas sama dengan CsShell.
const NARROW_QUERY = '(max-width: 767px)'
function subscribeNarrow(cb: () => void) {
  const m = window.matchMedia(NARROW_QUERY)
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}
const isNarrow = () => window.matchMedia(NARROW_QUERY).matches
const ROLE_LABELS: Record<string, string> = { owner: 'Owner', admin: 'Admin' }

const BRAND_LABELS: Record<string, string> = { amura: 'Amura', reglow: 'Reglow' }
// Each workspace wears its own colour on the ribbon and the switcher, so an edit made in Amura
// never looks like one made in Reglow.
const WS_COLOR: Record<string, { solid: string, subtle: string, dot: string }> = {
  amura: { solid: 'var(--color-ws-amura)', subtle: 'var(--color-ws-amura-subtle)', dot: 'var(--color-ws-amura-dot)' },
  reglow: { solid: 'var(--color-ws-reglow)', subtle: 'var(--color-ws-reglow-subtle)', dot: 'var(--color-ws-reglow-dot)' },
}

const BRANDS: Brand[] = ['amura', 'reglow']

interface NavItem {
  to: string
  label: string
  icon: React.ComponentType<{ size?: number }>
  badge?: number
}

const PAGE_TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/import': 'Import Data',
  '/lead-chat': 'Lead Chat',
  '/monitor-cs': 'Monitor CS',
  '/deteksi-duplikasi': 'Deteksi Duplikasi',
  '/return-alert': 'Return Alert',
  '/dead-customer': 'Dead Customer',
  '/pelanggan': 'Pelanggan',
  '/geo-location': 'Geo Location',
  '/blast-list-builder': 'Blast List Builder',
  '/segmentasi': 'Segmentasi',
  '/analisis-produk': 'Analisis Produk',
  '/everpro-blast': 'Everpro Blast',
  '/cek-broadcast': 'Cek Broadcast',
  '/kirimdev-blast': 'Kirimdev Blast',
  '/laporan': 'Laporan',
  '/mom-runrate': 'MoM & Runrate',
  '/forecast': 'Forecast',
  '/stock': 'Stock',
  '/analisis-kombinasi': 'Analisis Kombinasi',
  '/follow-up-bulanan': 'Follow Up Bulanan',
  '/buying-pattern': 'Buying Pattern',
  '/konversi-repeat': 'Konversi Repeat',
  '/corong-drop-off': 'Corong Drop-off',
  '/buat-program': 'Buat Program To Do', // khusus web
  '/todo-control-room': 'To Do Control Room', // khusus web
  '/naskah-cp': 'Naskah CP1 & CP2', // khusus web (T16)
  '/cltv': 'CLTV',
  '/pengajuan': 'Pengajuan',
  '/laporan-issue': 'Laporan Issue',
  '/pengaturan': 'Pengaturan',
  '/unassigned': 'Belum Ter-assign',
  '/kpi-watch': 'KPI Watch',
  [MOBILE_MENU_PATH]: 'Semua Menu',
}

export default function AppShell({ onLogout, onSwitchWorkspace }: { onLogout: () => void, onSwitchWorkspace: () => void }) {
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [dark, setDark] = useState(false)
  const [displayName, setDisplayName] = useState('')
  const [duplicateCount, setDuplicateCount] = useState(0)
  const [unassignedCount, setUnassignedCount] = useState(0)
  const [returnAlertCount, setReturnAlertCount] = useState(0)
  const [deadCustomerCount, setDeadCustomerCount] = useState(0)
  const [newIssueCount, setNewIssueCount] = useState(0)
  const [pendingPengajuanCount, setPendingPengajuanCount] = useState(0)
  const chatCount = useChat().conversations.filter(c => c.status === 'waiting_lead').length
  const [profileOpen, setProfileOpen] = useState(false)
  const currentUser = useSyncExternalStore(subscribeCurrentUser, getCurrentUser)
  const location = useLocation()
  const navigate = useNavigate()
  const activeBrand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const btyd = useSyncExternalStore(subscribeBtydStatus, getBtydStatus)
  const narrow = useSyncExternalStore(subscribeNarrow, isNarrow)

  useEffect(() => {
    (async () => {
      const session = await getConfig('session_user')
      setDisplayName(session ?? 'Lead')
      // Web: tiga badge dihitung server dengan query yang sama (getActiveCount,
      // getReturnAlertCount, customer tanpa brand).
      const counts = await api.get<{ duplicates: number, return_alerts: number, unassigned: number, pending_pengajuan?: number, dead_customers?: number, new_issues?: number }>(
        `/lead/shell-counts${qs({ brand: activeBrand })}`
      )
      setDuplicateCount(counts.duplicates)
      setReturnAlertCount(counts.return_alerts)
      setUnassignedCount(counts.unassigned)
      setPendingPengajuanCount(counts.pending_pengajuan ?? 0)
      setDeadCustomerCount(counts.dead_customers ?? 0)
      setNewIssueCount(counts.new_issues ?? 0)
    })()
  }, [location.pathname, activeBrand])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
  }, [dark])

  // Web: RFM, CLTV, dan BTYD dihitung server tiap malam (fairtrack:derived-refresh), bukan di browser.

  async function handleLogout() {
    await clearSession()
    onLogout()
  }

  const navGroups: { label: string | null, items: NavItem[] }[] = [
    { label: null, items: [
      { to: '/dashboard', label: 'Dashboard', icon: BarChart2 },
      { to: '/kpi-watch', label: 'KPI Watch', icon: Gauge },
    ] },
    { label: 'Data', items: [
      { to: '/import', label: 'Import Data', icon: Upload },
      { to: '/pelanggan', label: 'Pelanggan', icon: Contact },
      { to: '/geo-location', label: 'Geo Location', icon: Map },
      { to: '/deteksi-duplikasi', label: 'Deteksi Duplikasi', icon: ShieldAlert, badge: duplicateCount },
      ...(unassignedCount > 0 ? [{ to: '/unassigned', label: 'Belum Ter-assign', icon: UserCog, badge: unassignedCount }] : []),
    ] },
    { label: 'CS & Retensi', items: [
      { to: '/lead-chat', label: 'Lead Chat', icon: MessagesSquare, badge: chatCount },
      { to: '/monitor-cs', label: 'Monitor CS', icon: Users },
      { to: '/follow-up-bulanan', label: 'Follow Up Bulanan', icon: CalendarCheck },
      { to: '/return-alert', label: 'Return Alert', icon: AlertTriangle, badge: returnAlertCount },
      { to: '/dead-customer', label: 'Dead Customer', icon: UserX, badge: deadCustomerCount },
      { to: '/pengajuan', label: 'Pengajuan', icon: FileCheck2, badge: pendingPengajuanCount },
      { to: '/laporan-issue', label: 'Laporan Issue', icon: PackageX, badge: newIssueCount },
      { to: '/buying-pattern', label: 'Buying Pattern', icon: Repeat2 },
      { to: '/konversi-repeat', label: 'Konversi Repeat', icon: Filter },
      { to: '/corong-drop-off', label: 'Corong Drop-off', icon: TrendingDown },
      { to: '/todo-control-room', label: 'To Do Control Room', icon: ListChecks }, // khusus web
      { to: '/naskah-cp', label: 'Naskah CP', icon: MessageSquareText }, // khusus web (T16)
      { to: '/cltv', label: 'CLTV', icon: Gem },
    ] },
    { label: 'Marketing', items: [
      { to: '/blast-list-builder', label: 'Blast List Builder', icon: Send },
      { to: '/cek-broadcast', label: 'Cek Broadcast', icon: ListChecks },
      { to: '/everpro-blast', label: 'Everpro Blast', icon: MessageSquareMore },
      { to: '/kirimdev-blast', label: 'Kirimdev Blast', icon: MessagesSquare },
      { to: '/segmentasi', label: 'Segmentasi', icon: PieChart },
      { to: '/analisis-produk', label: 'Analisis Produk', icon: TrendingUp },
    ] },
    { label: 'Laporan', items: [
      { to: '/laporan', label: 'Laporan', icon: FileText },
      { to: '/mom-runrate', label: 'MoM & Runrate', icon: Activity },
      { to: '/forecast', label: 'Forecast', icon: LineChart },
      { to: '/stock', label: 'Stock', icon: Package },
      { to: '/analisis-kombinasi', label: 'Analisis Kombinasi', icon: GitCompareArrows },
    ] },
    { label: null, items: [
      { to: '/pengaturan', label: 'Pengaturan', icon: Settings },
    ] },
  ]

  // Ctrl K / Cmd K membuka palette dari halaman mana pun (layar lebar saja).
  const [paletteOpen, setPaletteOpen] = useState(false)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen(o => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const paletteItems: PaletteItem[] = [
    ...navGroups.flatMap(g => g.items.map(i => ({
      id: `page${i.to.replace(/\//g, '-')}`, label: i.label, group: 'Halaman',
      hint: i.badge ? `${i.badge > 99 ? '99+' : i.badge} perlu dicek` : g.label ?? undefined,
      run: () => navigate(i.to),
    }))),
    ...BRANDS.filter(b => b !== activeBrand).map(b => ({
      id: `ws-${b}`, label: `Pindah ke workspace ${BRAND_LABELS[b]}`, group: 'Perintah', run: () => { void setActiveBrand(b) },
    })),
    { id: 'ws-select', label: 'Buka layar Pilih Workspace', group: 'Perintah', run: onSwitchWorkspace },
    { id: 'theme', label: dark ? 'Pakai tema terang' : 'Pakai tema gelap', group: 'Perintah', run: () => setDark(d => !d) },
    { id: 'sidebar', label: sidebarOpen ? 'Ciutkan sidebar' : 'Lebarkan sidebar', group: 'Perintah', run: () => setSidebarOpen(o => !o) },
    { id: 'logout', label: 'Keluar', group: 'Perintah', run: () => { void handleLogout() } },
  ]

  const pageTitle = PAGE_TITLES[location.pathname] ?? 'FairTrack Lead'
  const initials = displayName.split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase() || 'L'

  const brandLabel = BRAND_LABELS[activeBrand ?? ''] ?? 'Workspace'
  // Badge di tab Lainnya = jumlah badge menu yang ada di dalamnya (duplikasi, return alert, belum ter-assign).
  const otherBadge = navGroups.flatMap(g => g.items).filter(i => !MOBILE_TAB_PATHS.has(i.to)).reduce((n, i) => n + (i.badge ?? 0), 0)
  const mobileMenu = (
    <LeadMobileMenu
      groups={navGroups}
      displayName={displayName}
      initials={initials}
      roleLabel={ROLE_LABELS[getCurrentUser()?.role ?? ''] ?? 'Lead'}
      brandLabel={brandLabel}
      brand={activeBrand ?? undefined}
      dark={dark}
      onToggleDark={() => setDark(d => !d)}
      onSwitchWorkspace={onSwitchWorkspace}
      onLogout={handleLogout}
    />
  )
  const pageRoutes = (
    <PageErrorBoundary key={location.pathname}>
    <Routes>
      <Route path="/dashboard" element={<Dashboard />} />
      <Route path="/kpi-watch" element={<KpiWatch />} />
      <Route path="/import" element={<ImportData />} />
      <Route path="/lead-chat" element={<ChatList scope="lead" />} />
      <Route path="/monitor-cs" element={<MonitorCS />} />
      <Route path="/follow-up-bulanan" element={<FollowUpBulanan />} />
      <Route path="/deteksi-duplikasi" element={<DeteksiDuplikasi />} />
      <Route path="/return-alert" element={<ReturnAlert />} />
      <Route path="/dead-customer" element={<DeadCustomer />} />
      <Route path="/buying-pattern" element={<BuyingPattern />} />
      <Route path="/konversi-repeat" element={<KonversiRepeat />} />
      <Route path="/corong-drop-off" element={<CorongDropOff />} />
      {/* khusus web */}
      <Route path="/todo-control-room" element={<TodoControlRoom />} />
      <Route path="/naskah-cp" element={<NaskahCp />} />
      <Route path="/buat-program" element={<BuatProgram />} />
      <Route path="/cltv" element={<Cltv />} />
      <Route path="/pengajuan" element={<Pengajuan />} />
      <Route path="/laporan-issue" element={<LaporanIssue />} />
      <Route path="/pelanggan" element={<Pelanggan />} />
      <Route path="/geo-location" element={<GeoLocation />} />
      <Route path="/blast-list-builder" element={<BlastListBuilder />} />
      <Route path="/segmentasi" element={<Segmentasi />} />
      <Route path="/analisis-produk" element={<AnalisaProduk />} />
      <Route path="/everpro-blast" element={<EverproBlast />} />
      <Route path="/kirimdev-blast" element={<KirimdevBlast />} />
      <Route path="/cek-broadcast" element={<CekBroadcast />} />
      <Route path="/laporan" element={<Laporan />} />
      <Route path="/mom-runrate" element={<MomRunrate />} />
      <Route path="/forecast" element={<Forecast />} />
      <Route path="/stock" element={<Stock />} />
      <Route path="/analisis-kombinasi" element={<AnalisisKombinasi />} />
      <Route path="/unassigned" element={<Unassigned />} />
      <Route path="/pengaturan" element={<Pengaturan />} />
      <Route path={MOBILE_MENU_PATH} element={narrow ? mobileMenu : <Navigate to="/dashboard" replace />} />
      <Route path="*" element={<Dashboard />} />
    </Routes>
    </PageErrorBoundary>
  )

  if (narrow) return (
    <div className="m-shell">
      <UpdateBanner />
      <header className="m-header">
        <FairTrackLogo size={28} showText={false} />
        <h1 className="m-title">{pageTitle}</h1>
        {/* khusus web: lonceng & izin notifikasi layar di HP / PWA */}
        <NotificationCenter scope="lead" brand={activeBrand} compact />
        <button
          type="button"
          className="m-ws-chip"
          onClick={onSwitchWorkspace}
          aria-label={`Workspace ${brandLabel}, ganti workspace`}
          data-ws={activeBrand ?? undefined}
        >
          <span className="m-ws-dot" aria-hidden="true" />
          <span>{brandLabel}</span>
          <ChevronDown size={14} aria-hidden="true" style={{ color: 'var(--color-text-secondary)' }} />
        </button>
      </header>
      <main className="m-main">
        {pageRoutes}
      </main>
      {btyd.running && <div className="m-toast" role="status">Menghitung peluang beli lagi…</div>}
      <ChatDock scope="lead" />
      <LeadBottomNav otherBadge={otherBadge} />
    </div>
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%' }}>
      {/* Top bar (Clean Linear): hairline 1px, elevated pill switcher + live dot brand, ghost icon buttons. */}
      <header style={{
        height: 56, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 14, padding: '0 16px',
        background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)',
      }}>
        <FairTrackLogo size={26} showText appLabel="Lead" />
        <div aria-hidden="true" style={{ width: 1, height: 20, background: 'var(--color-border)', flexShrink: 0 }} />
        <div role="group" aria-label="Workspace" style={{
          display: 'flex', gap: 2, padding: 3, background: 'var(--color-surface-alt)', borderRadius: 10, flexShrink: 0,
        }}>
          {BRANDS.map(b => {
            const on = activeBrand === b
            return (
              <button
                key={b}
                type="button"
                aria-pressed={on}
                onClick={() => { if (!on) void setActiveBrand(b) }}
                title={on ? `Workspace aktif: ${BRAND_LABELS[b]}` : `Pindah ke ${BRAND_LABELS[b]}`}
                style={{
                  height: 30, padding: '0 12px', border: 'none', borderRadius: 7, cursor: 'pointer', fontFamily: 'inherit',
                  fontSize: 13, fontWeight: on ? 600 : 500, display: 'flex', alignItems: 'center', gap: 6,
                  background: on ? 'var(--color-surface)' : 'transparent',
                  color: on ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                  boxShadow: on ? '0 1px 3px rgba(15, 23, 42, 0.08), 0 1px 1px rgba(15, 23, 42, 0.04)' : 'none',
                  transition: 'background 0.12s ease, color 0.12s ease, box-shadow 0.12s ease',
                }}
              >
                <span aria-hidden="true" style={{
                  width: on ? 7 : 6, height: on ? 7 : 6, borderRadius: '50%', flexShrink: 0,
                  background: on ? WS_COLOR[b].dot : 'var(--color-border-strong)',
                }} />
                <span>{BRAND_LABELS[b]}</span>
              </button>
            )
          })}
        </div>
        <button
          type="button"
          className="ft-search-btn"
          onClick={() => setPaletteOpen(true)}
          aria-label="Cari halaman atau perintah (Ctrl K)"
          style={{
            flex: '1 1 auto', maxWidth: 420, margin: '0 auto', height: 36, display: 'flex', alignItems: 'center', gap: 8, padding: '0 8px 0 12px',
            border: '1px solid var(--color-border)', borderRadius: 10, background: 'var(--color-bg)', color: 'var(--color-text-muted)',
            cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, minWidth: 0,
          }}
        >
          <Search size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
          <span style={{ flex: 1, textAlign: 'left', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Cari halaman atau perintah...</span>
          <kbd style={{ fontFamily: 'inherit', fontSize: 11, fontWeight: 500, padding: '2px 7px', border: '1px solid var(--color-border)', borderRadius: 6, background: 'var(--color-surface)', color: 'var(--color-text-secondary)' }}>Ctrl K</kbd>
        </button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <NotificationCenter scope="lead" brand={activeBrand} />
          <button type="button" className="ft-ghost-btn" onClick={() => setDark(d => !d)} aria-label={dark ? 'Pakai tema terang' : 'Pakai tema gelap'} title={dark ? 'Tema terang' : 'Tema gelap'}>
            {dark ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <div aria-hidden="true" style={{ width: 1, height: 20, background: 'var(--color-border)', flexShrink: 0 }} />
          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            title={`${displayName} — Pengaturan Profil & Password`}
            style={{
              height: 34, display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px 0 4px', maxWidth: 200,
              borderRadius: 999, background: 'var(--color-bg)', border: '1px solid var(--color-border)',
              cursor: 'pointer', fontFamily: 'inherit',
            }}
          >
            <span aria-hidden="true" style={{ width: 26, height: 26, borderRadius: '50%', overflow: 'hidden', background: 'var(--color-primary-subtle)', color: 'var(--color-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, flexShrink: 0 }}>
              {currentUser?.avatar_path ? (
                <img src={currentUser.avatar_path} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : initials}
            </span>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{displayName}</span>
          </button>
          <button type="button" className="ft-ghost-btn" onClick={handleLogout} aria-label="Keluar" title="Keluar"><LogOut size={16} /></button>
        </div>
      </header>

      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <aside style={{
          width: sidebarOpen ? 232 : 60, flexShrink: 0, display: 'flex', flexDirection: 'column',
          background: 'var(--color-surface)', borderRight: '1px solid var(--color-border)',
          transition: 'width 0.15s ease', overflow: 'hidden',
        }}>
          <nav aria-label="Navigasi utama" style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', padding: '12px 10px', display: 'flex', flexDirection: 'column', gap: 2 }}>
            {navGroups.map((group, gi) => (
              <div key={gi} style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: gi > 0 ? 12 : 0 }}>
                {group.label && sidebarOpen && (
                  <div style={{ padding: '0 10px 4px', fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)' }}>{group.label}</div>
                )}
                {group.items.map(item => {
                  const Icon = item.icon
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      title={sidebarOpen || !item.badge ? item.label : `${item.label} (${item.badge})`}
                      style={({ isActive }) => ({
                        display: 'flex', alignItems: 'center', gap: 10, height: 36, padding: '0 10px',
                        borderRadius: 9, textDecoration: 'none', cursor: 'pointer', flexShrink: 0,
                        background: isActive ? 'var(--color-primary-subtle)' : 'transparent',
                        color: isActive ? 'var(--color-primary)' : 'var(--color-text-secondary)',
                        fontWeight: isActive ? 600 : 500, fontSize: 13,
                      })}
                    >
                      <span style={{ display: 'flex', flexShrink: 0, position: 'relative' }}>
                        <Icon size={16} />
                        {/* Collapsed rail has no inline space for the badge, so it overlaps the
                            icon's top-right corner instead of spilling sideways. */}
                        {!sidebarOpen && !!item.badge && (
                          <span style={{
                            position: 'absolute', top: -4, right: -4,
                            minWidth: 16, height: 16, borderRadius: 8,
                            padding: '0 4px', fontSize: 10, fontWeight: 700, lineHeight: '14px', textAlign: 'center',
                            background: 'var(--color-danger-text)', color: '#fff', border: '2px solid var(--color-surface)',
                          }}>{item.badge > 99 ? '99+' : item.badge}</span>
                        )}
                      </span>
                      {sidebarOpen && <span style={{ flex: 1, textAlign: 'left', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</span>}
                      {sidebarOpen && !!item.badge && (
                        <span style={{
                          minWidth: 18, height: 18, borderRadius: 9, padding: '0 5px', fontSize: 11, fontWeight: 700,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          background: 'var(--color-danger-text)', color: '#fff',
                        }}>{item.badge > 99 ? '99+' : item.badge}</span>
                      )}
                    </NavLink>
                  )
                })}
              </div>
            ))}
          </nav>
          <div style={{ borderTop: '1px solid var(--color-border)', padding: 10, flexShrink: 0 }}>
            <button
              type="button"
              onClick={() => setSidebarOpen(o => !o)}
              aria-label={sidebarOpen ? 'Ciutkan sidebar' : 'Lebarkan sidebar'}
              title={sidebarOpen ? 'Ciutkan sidebar' : 'Lebarkan sidebar'}
              style={{
                width: '100%', height: 36, display: 'flex', alignItems: 'center', gap: 10, padding: '0 10px', border: 'none', borderRadius: 9,
                background: 'transparent', color: 'var(--color-text-secondary)', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, fontWeight: 500,
              }}
            >
              {sidebarOpen ? <PanelLeftClose size={16} style={{ flexShrink: 0 }} /> : <PanelLeftOpen size={16} style={{ flexShrink: 0 }} />}
              {sidebarOpen && <span style={{ whiteSpace: 'nowrap' }}>Ciutkan sidebar</span>}
            </button>
          </div>
        </aside>

        <main style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, background: 'var(--color-bg)' }}>
          {/* Above the page, not inside one: mounted once here so the launch check runs once
              per session instead of on every navigation. */}
          <UpdateBanner />
          {btyd.running && (
            <div role="status" style={{
              position: 'fixed', right: 16, bottom: 16, zIndex: 50, padding: '8px 12px', borderRadius: 10,
              background: 'var(--color-surface)', border: '1px solid var(--color-border)', fontSize: 12,
              color: 'var(--color-text-secondary)', boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
            }}>Menghitung peluang beli lagi…</div>
          )}
          <div style={{ flex: 1, overflow: 'auto' }}>
            <div style={{ maxWidth: 1400, margin: '0 auto', padding: '20px 24px 32px' }}>
              <h1 style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 20px', letterSpacing: '-0.01em', lineHeight: 1.1 }}>{pageTitle}</h1>
              {pageRoutes}
            </div>
          </div>
        </main>
      </div>

      <ChatDock scope="lead" />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={paletteItems} />
      {profileOpen && <ProfileSettingsModal onClose={() => setProfileOpen(false)} />}
    </div>
  )
}
