import { useEffect, useState, useSyncExternalStore } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import {
  BarChart2, Upload, Users, ShieldAlert, PieChart, TrendingUp, MessageSquareMore, MessagesSquare,
  FileText, Settings, Sun, Moon, ChevronLeft, ChevronRight, LogOut, Send, Contact,
  Repeat, UserCog, CalendarCheck, AlertTriangle, Gauge, Repeat2, Filter, Map, Gem, Activity, LineChart, Package,
  GitCompareArrows, ListChecks,
} from 'lucide-react'
import { clearSession, getConfig, getCurrentUser } from '../lib/db'
import { api, qs } from '../web/api'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import Dashboard from '../pages/Dashboard'
import KpiWatch from '../pages/KpiWatch'
import ImportData from '../pages/ImportData'
import MonitorCS from '../pages/MonitorCS'
import DeteksiDuplikasi from '../pages/DeteksiDuplikasi'
import ReturnAlert from '../pages/ReturnAlert'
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
import Cltv from '../pages/Cltv'
import Pengaturan from '../pages/Pengaturan'
import Unassigned from '../pages/Unassigned'
import { FairTrackLogo } from './FairTrackLogo'
import UpdateBanner from './UpdateBanner'
import { subscribeBtydStatus, getBtydStatus } from '../lib/btyd/btydEngine'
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
const WS_COLOR: Record<string, { solid: string, subtle: string }> = {
  amura: { solid: 'var(--color-ws-amura)', subtle: 'var(--color-ws-amura-subtle)' },
  reglow: { solid: 'var(--color-ws-reglow)', subtle: 'var(--color-ws-reglow-subtle)' },
}

interface NavItem {
  to: string
  label: string
  icon: React.ComponentType<{ size?: number }>
  badge?: number
}

const PAGE_TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/import': 'Import Data',
  '/monitor-cs': 'Monitor CS',
  '/deteksi-duplikasi': 'Deteksi Duplikasi',
  '/return-alert': 'Return Alert',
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
  '/cltv': 'CLTV',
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
  const location = useLocation()
  const activeBrand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const btyd = useSyncExternalStore(subscribeBtydStatus, getBtydStatus)
  const narrow = useSyncExternalStore(subscribeNarrow, isNarrow)

  useEffect(() => {
    (async () => {
      const session = await getConfig('session_user')
      setDisplayName(session ?? 'Lead')
      // Web: tiga badge dihitung server dengan query yang sama (getActiveCount,
      // getReturnAlertCount, customer tanpa brand).
      const counts = await api.get<{ duplicates: number, return_alerts: number, unassigned: number }>(
        `/lead/shell-counts${qs({ brand: activeBrand })}`
      )
      setDuplicateCount(counts.duplicates)
      setReturnAlertCount(counts.return_alerts)
      setUnassignedCount(counts.unassigned)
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
      { to: '/monitor-cs', label: 'Monitor CS', icon: Users },
      { to: '/follow-up-bulanan', label: 'Follow Up Bulanan', icon: CalendarCheck },
      { to: '/return-alert', label: 'Return Alert', icon: AlertTriangle, badge: returnAlertCount },
      { to: '/buying-pattern', label: 'Buying Pattern', icon: Repeat2 },
      { to: '/konversi-repeat', label: 'Konversi Repeat', icon: Filter },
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

  const pageTitle = PAGE_TITLES[location.pathname] ?? 'FairTrack Lead'
  const ws = activeBrand ? WS_COLOR[activeBrand] : undefined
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
      <Route path="/monitor-cs" element={<MonitorCS />} />
      <Route path="/follow-up-bulanan" element={<FollowUpBulanan />} />
      <Route path="/deteksi-duplikasi" element={<DeteksiDuplikasi />} />
      <Route path="/return-alert" element={<ReturnAlert />} />
      <Route path="/buying-pattern" element={<BuyingPattern />} />
      <Route path="/konversi-repeat" element={<KonversiRepeat />} />
      <Route path="/cltv" element={<Cltv />} />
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
        <button
          type="button"
          className="m-ws-chip"
          onClick={onSwitchWorkspace}
          aria-label={`Workspace ${brandLabel}, ganti workspace`}
          data-ws={activeBrand ?? undefined}
        >
          <Repeat size={14} />{brandLabel}
        </button>
      </header>
      <div aria-hidden="true" className="m-ws-line" style={{ background: ws?.solid ?? 'var(--color-primary)' }} />
      <main className="m-main">
        {pageRoutes}
      </main>
      {btyd.running && <div className="m-toast" role="status">Menghitung peluang beli lagi…</div>}
      <LeadBottomNav otherBadge={otherBadge} />
    </div>
  )

  return (
    <div style={{ display: 'flex', height: '100%', width: '100%' }}>
      <aside style={{
        width: sidebarOpen ? 240 : 60, flexShrink: 0, display: 'flex', flexDirection: 'column',
        background: 'var(--color-surface)', borderRight: '1px solid var(--color-border)',
        transition: 'width 0.15s ease', overflow: 'hidden',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '18px 16px', height: 64, borderBottom: '1px solid var(--color-border)', flexShrink: 0 }}>
          <FairTrackLogo size={34} showText={sidebarOpen} appLabel="Lead" />
        </div>

        <button
          onClick={onSwitchWorkspace}
          title="Ganti workspace"
          style={{
            display: 'flex', alignItems: 'center', gap: 8, margin: '10px 10px 0', height: 44, padding: '0 12px',
            borderRadius: 11, border: `1px solid ${ws?.solid ?? 'var(--color-border)'}`, background: ws?.subtle ?? 'var(--color-primary-subtle)',
            color: ws?.solid ?? 'var(--color-primary)', cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, fontWeight: 700, flexShrink: 0,
          }}
        >
          <Repeat size={15} />
          {sidebarOpen && <span style={{ flex: 1, textAlign: 'left' }}>{BRAND_LABELS[activeBrand ?? ''] ?? 'Workspace'}</span>}
          {sidebarOpen && <span style={{ fontSize: 12, fontWeight: 600 }}>Ganti</span>}
        </button>

        <nav style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', padding: '12px 10px', display: 'flex', flexDirection: 'column', gap: 3 }}>
          {navGroups.map((group, gi) => (
            <div key={gi} style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: gi > 0 ? 12 : 0 }}>
              {group.label && sidebarOpen && (
                <div style={{
                  padding: '0 11px', margin: '4px 0 2px', fontSize: 11, fontWeight: 700,
                  letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-muted)',
                }}>{group.label}</div>
              )}
              {group.items.map(item => {
                const Icon = item.icon
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    title={sidebarOpen || !item.badge ? item.label : `${item.label} (${item.badge})`}
                    style={({ isActive }) => ({
                      display: 'flex', alignItems: 'center', gap: 11, height: 38, padding: '0 11px',
                      borderRadius: 9, textDecoration: 'none', cursor: 'pointer', flexShrink: 0,
                      background: isActive ? 'var(--color-primary-subtle)' : 'transparent',
                      color: isActive ? 'var(--color-primary)' : 'var(--color-text-secondary)',
                      fontWeight: isActive ? 600 : 500, fontSize: 13,
                    })}
                  >
                    <span style={{ display: 'flex', flexShrink: 0, position: 'relative' }}>
                      <Icon size={17} />
                      {/* Collapsed rail has no inline space for the badge, so it overlaps the
                          icon's top-right corner instead of spilling sideways — the nav's
                          own scrollbar gutter was eating the side spill room and clipping it. */}
                      {!sidebarOpen && !!item.badge && (
                        <span style={{
                          position: 'absolute', top: -4, right: -4,
                          minWidth: 16, height: 16, borderRadius: 8,
                          padding: '0 4px', fontSize: 10, fontWeight: 700, lineHeight: '14px', textAlign: 'center',
                          background: 'var(--color-danger)', color: '#fff', border: '2px solid var(--color-surface)',
                          boxShadow: '0 1px 3px rgba(0,0,0,0.25)',
                        }}>{item.badge > 99 ? '99+' : item.badge}</span>
                      )}
                    </span>
                    {sidebarOpen && <span style={{ flex: 1, textAlign: 'left', whiteSpace: 'nowrap', overflow: 'hidden' }}>{item.label}</span>}
                    {sidebarOpen && !!item.badge && (
                      <span style={{
                        minWidth: 18, height: 18, borderRadius: 9, padding: '0 5px', fontSize: 11, fontWeight: 700,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        background: 'var(--color-danger)', color: '#fff',
                      }}>{item.badge > 99 ? '99+' : item.badge}</span>
                    )}
                  </NavLink>
                )
              })}
            </div>
          ))}
        </nav>

        <div style={{ borderTop: '1px solid var(--color-border)', padding: '12px 10px', flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 4px' }}>
            <div style={{ width: 34, height: 34, borderRadius: '50%', background: 'var(--color-primary-subtle)', color: 'var(--color-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 600, flexShrink: 0 }}>{initials}</div>
            {sidebarOpen && (
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{displayName}</div>
              </div>
            )}
          </div>
          <div style={{ display: 'flex', flexDirection: sidebarOpen ? 'row' : 'column', gap: 6 }}>
            <button onClick={() => setDark(d => !d)} title="Tema terang/gelap" style={{
              flex: sidebarOpen ? 1 : undefined, width: sidebarOpen ? undefined : 36, height: 36, borderRadius: 9,
              border: '1px solid var(--color-border)', background: 'transparent', flexShrink: 0,
              color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, cursor: 'pointer', fontSize: 12, fontFamily: 'inherit',
            }}>
              {dark ? <Sun size={15} /> : <Moon size={15} />}
              {sidebarOpen && <span>{dark ? 'Terang' : 'Gelap'}</span>}
            </button>
            <button onClick={() => setSidebarOpen(o => !o)} title="Lebarkan/ciutkan" style={{
              width: 36, height: 36, borderRadius: 9, border: '1px solid var(--color-border)', background: 'transparent',
              color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0,
            }}>{sidebarOpen ? <ChevronLeft size={15} /> : <ChevronRight size={15} />}</button>
          </div>
        </div>
      </aside>

      <main style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, background: 'var(--color-bg)' }}>
        {/* Above the header, not inside a page: it is mounted once here so the launch check runs
            once per session instead of on every navigation. */}
        <UpdateBanner />
        {btyd.running && (
          <div style={{
            position: 'fixed', right: 16, bottom: 16, zIndex: 50, padding: '8px 12px', borderRadius: 10,
            background: 'var(--color-surface)', border: '1px solid var(--color-border)', fontSize: 12,
            color: 'var(--color-text-secondary)', boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
          }}>Menghitung peluang beli lagi…</div>
        )}
        <header style={{
          height: 64, flexShrink: 0, borderBottom: '1px solid var(--color-border)', background: 'var(--color-surface)',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 24px', gap: 16,
        }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 2 }}>
              <span>FairTrack Lead</span><span>/</span><span style={{ color: 'var(--color-text-secondary)' }}>{pageTitle}</span>
            </div>
            <h1 style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0, letterSpacing: '-0.01em', lineHeight: 1 }}>{pageTitle}</h1>
          </div>
          <button onClick={handleLogout} title="Keluar" style={{
            width: 38, height: 38, borderRadius: 10, border: '1px solid var(--color-border)', background: 'var(--color-surface)',
            color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0,
          }}><LogOut size={16} /></button>
        </header>

        <div style={{ flex: 1, overflow: 'auto' }}>
          <div style={{ maxWidth: 1400, margin: '0 auto', padding: 24 }}>
            {pageRoutes}
          </div>
        </div>
      </main>
    </div>
  )
}
