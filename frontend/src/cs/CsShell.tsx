import { useEffect, useState, useSyncExternalStore } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { AlertTriangle, BarChart2, ChevronLeft, ChevronRight, ClipboardList, FileCheck2, Gem, Images, ListTodo, LogOut, MessageCircle, MessageSquareText, MessagesSquare, Moon, PackageX, PieChart, FileText, TrendingUp, Repeat, Settings, ShoppingCart, Sun, UserCheck, Users, type LucideIcon } from 'lucide-react'
import { clearSession, getCurrentUser, subscribeCurrentUser } from '../lib/db'
import { getActiveBrand, subscribeActiveBrand } from '../lib/brandStore'
import { FairTrackLogo } from '../components/FairTrackLogo'
import NotificationCenter from '../components/NotificationCenter'
import ChatDock from '../components/ChatDock'
import ChatList from '../components/ChatList'
import { needsReply, useChat } from '../lib/chat'
import ProfileSettingsModal from '../components/ProfileSettingsModal'
import PageErrorBoundary from '../components/PageErrorBoundary'
import { LeadBottomNav, LeadMobileMenu, MOBILE_MENU_PATH, type MobileNavItem } from '../components/LeadMobileNav'
import Dashboard from './pages/Dashboard'
import Pengaturan from './pages/Pengaturan'
import AchievementCelebration from './components/AchievementCelebration'
import DailyTracker from './pages/DailyTracker'
import Onboarding from './pages/Onboarding'
import FollowUp from './pages/FollowUp'
// khusus web: ProgramTodo menggantikan halaman To Do di web (ToDo.tsx salinan desktop dibiarkan utuh)
import ProgramTodo from './pages/ProgramTodo'
import { listCsPrograms } from './lib/programTodo' // khusus web: badge To Do
import ReturnAlert from './pages/ReturnAlert'
import DataPelanggan from './pages/DataPelanggan'
import Cltv from './pages/Cltv'
import FollowUpBulanan from './pages/FollowUpBulanan'
import POS from './pages/POS'
import PesanGabung from './pages/PesanGabung'
import GabungGambar from './pages/GabungGambar'
import Segmentasi from './pages/Segmentasi'
import AnalisaProduk from './pages/AnalisaProduk'
import Laporan from './pages/Laporan'
import Pengajuan from './pages/Pengajuan'
import LaporanIssue from './pages/LaporanIssue'
import { resetAllDrafts } from './lib/draftRegistry'
import { getActivityCountForDate, todayStr } from './lib/trackerQueries'
import { getScheduleCounts } from './lib/scheduleQueries'
import { getReturnAlertCount } from './lib/returnAlertQueries'

const PAGE_TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/chat-prioritas': 'Chat Prioritas',
  '/pengaturan': 'Pengaturan',
  '/onboarding': 'Onboarding',
  '/follow-up': 'Follow Up',
  '/daily-tracker': 'Daily Tracker',
  '/follow-up-bulanan': 'Follow Up Bulanan',
  '/return-alert': 'Return Alert',
  '/data-pelanggan': 'Data Pelanggan',
  '/cltv': 'CLTV',
  '/segmentasi': 'Segmentasi',
  '/analisis-produk': 'Analisis Produk',
  '/laporan': 'Laporan',
  '/todo': 'To Do', // khusus web (ProgramTodo)
  '/pengajuan': 'Pengajuan',
  '/laporan-issue': 'Laporan Issue',
  '/pos': 'POS',
  '/pesan-gabung': 'Gabung Pesan',
  '/gabung-gambar': 'Gabung Gambar',
  [MOBILE_MENU_PATH]: 'Semua Menu',
}

const CS_MOBILE_TAB_PATHS = new Set(['/dashboard', '/onboarding', '/follow-up', '/todo']) // /todo khusus web

// disabled: menu desktop yang belum ada di web, tampil redup dan tidak bisa diklik.
interface NavItem { to: string, label: string, icon: LucideIcon, badge?: { text: string, bg: string } | null, disabled?: boolean }
interface NavGroup { label: string | null, items: NavItem[] }

const BRAND_LABELS: Record<string, string> = { amura: 'Amura', reglow: 'Reglow' }
const WS_COLOR: Record<string, { solid: string, subtle: string }> = {
  amura: { solid: 'var(--color-ws-amura)', subtle: 'var(--color-ws-amura-subtle)' },
  reglow: { solid: 'var(--color-ws-reglow)', subtle: 'var(--color-ws-reglow-subtle)' },
}

// Web: di bawah 768 px shell memakai tata letak HP (header ringkas + nav bar bawah), sama dengan AppShell Lead.
const NARROW_QUERY = '(max-width: 767px)'
function subscribeNarrow(cb: () => void) {
  const m = window.matchMedia(NARROW_QUERY)
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}
const isNarrow = () => window.matchMedia(NARROW_QUERY).matches

// Shell akun CS. Tampilan mengikuti AppShell FT CS desktop; menu bertambah tiap halaman CS dipindah.
// Web: CS memegang satu brand penuh, jadi tidak ada tombol ganti workspace (onSwitchWorkspace tidak dipakai).
export default function CsShell({ onLogout }: { onLogout: () => void, onSwitchWorkspace?: () => void }) {
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const narrow = useSyncExternalStore(subscribeNarrow, isNarrow)
  const [dark, setDark] = useState(false)
  const [trackerCount, setTrackerCount] = useState(0)
  const [onboardingCount, setOnboardingCount] = useState(0)
  const [followUpCount, setFollowUpCount] = useState(0)
  const [returnCount, setReturnCount] = useState(0)
  const [todoCount, setTodoCount] = useState(0) // khusus web: customer belum dichat di program jalan
  const location = useLocation()
  const activeBrand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const user = useSyncExternalStore(subscribeCurrentUser, getCurrentUser)
  const [profileOpen, setProfileOpen] = useState(false)
  const displayName = user?.display_name || user?.username || 'CS'
  const ws = activeBrand ? WS_COLOR[activeBrand] : undefined
  const chatCount = useChat().conversations.filter(needsReply).length
  const initials = displayName.split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase() || 'CS'

  useEffect(() => {
    if (!activeBrand) return // baru keluar: sesi sudah habis, tidak ada yang perlu dihitung
    const today = todayStr()
    getActivityCountForDate(today).then(setTrackerCount).catch(console.error)
    getScheduleCounts('onboarding', { statuses: ['belum'], dateTo: today }).then(c => setOnboardingCount(c.all)).catch(console.error)
    getScheduleCounts('follow_ups', { statuses: ['belum'], dateTo: today }).then(c => setFollowUpCount(c.all)).catch(console.error)
    getReturnAlertCount({ isHandled: false, brand: activeBrand ?? undefined }).then(setReturnCount).catch(console.error)
    // khusus web: badge To Do
    listCsPrograms()
      .then(r => setTodoCount(r.programs.filter(p => p.status === 'aktif' && !p.not_started).reduce((n, p) => n + p.needs_unsent, 0)))
      .catch(console.error)
  }, [location.pathname, activeBrand])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
  }, [dark])

  // Token warna CS (index.css .cs-shell) dipasang di body, supaya dropdown yang dirender lewat portal ikut.
  useEffect(() => {
    document.body.classList.add('cs-shell')
    return () => document.body.classList.remove('cs-shell')
  }, [])

  // Keluar atau ganti workspace menutup shell: draft POS dan Gabung tidak boleh ikut ke akun/brand berikutnya.
  useEffect(() => resetAllDrafts, [])

  async function handleLogout() {
    await clearSession()
    onLogout()
  }

  const countBadge = (n: number) => n > 0 ? { text: n > 99 ? '99+' : String(n), bg: 'var(--color-danger)' } : null
  // Kelompok dan urutan sama dengan AppShell FT CS desktop.
  const navGroups: NavGroup[] = [
    { label: null, items: [
      { to: '/dashboard', label: 'Dashboard', icon: BarChart2 },
    ] },
    { label: 'Data', items: [
      { to: '/data-pelanggan', label: 'Data Pelanggan', icon: Users },
    ] },
    { label: 'Follow Up & Retensi', items: [
      { to: '/chat-prioritas', label: 'Chat Prioritas', icon: MessagesSquare, badge: countBadge(chatCount) },
      { to: '/onboarding', label: 'Onboarding', icon: UserCheck, badge: countBadge(onboardingCount) },
      { to: '/follow-up', label: 'Follow Up', icon: MessageCircle, badge: countBadge(followUpCount) },
      {
        to: '/daily-tracker', label: 'Daily Tracker', icon: ClipboardList,
        badge: trackerCount > 0
          ? { text: String(trackerCount), bg: 'var(--color-success)' }
          : new Date().getHours() >= 9 ? { text: '!', bg: 'var(--color-danger)' } : null,
      },
      { to: '/follow-up-bulanan', label: 'Follow Up Bulanan', icon: Repeat },
      { to: '/return-alert', label: 'Return Alert', icon: AlertTriangle, badge: countBadge(returnCount) },
      { to: '/todo', label: 'To Do', icon: ListTodo, badge: countBadge(todoCount) }, // khusus web (ProgramTodo)
      { to: '/pengajuan', label: 'Pengajuan', icon: FileCheck2 },
      { to: '/laporan-issue', label: 'Laporan Issue', icon: PackageX },
    ] },
    { label: 'Analisis', items: [
      { to: '/cltv', label: 'CLTV', icon: Gem },
      { to: '/segmentasi', label: 'Segmentasi', icon: PieChart },
      { to: '/analisis-produk', label: 'Analisis Produk', icon: TrendingUp },
      { to: '/laporan', label: 'Laporan', icon: FileText },
    ] },
    { label: 'Tools', items: [
      { to: '/pos', label: 'POS', icon: ShoppingCart },
      { to: '/pesan-gabung', label: 'Gabung Pesan', icon: MessageSquareText },
      { to: '/gabung-gambar', label: 'Gabung Gambar', icon: Images },
    ] },
    { label: null, items: [
      { to: '/pengaturan', label: 'Pengaturan', icon: Settings },
    ] },
  ]
  const pageTitle = PAGE_TITLES[location.pathname] ?? 'Dashboard'
  const brandLabel = BRAND_LABELS[activeBrand ?? ''] ?? 'Workspace'
  const trackerAlert = trackerCount === 0 && new Date().getHours() >= 9 ? 'belum diisi hari ini' : undefined
  const csMobileTabs: MobileNavItem[] = [
    { to: '/dashboard', label: 'Dashboard', icon: BarChart2 },
    { to: '/onboarding', label: 'Onboarding', icon: UserCheck, badge: onboardingCount || undefined },
    { to: '/follow-up', label: 'Follow Up', icon: MessageCircle, badge: followUpCount || undefined },
    { to: '/todo', label: 'To Do', icon: ListTodo, badge: todoCount || undefined }, // khusus web
  ]
  const mobileMenuGroups = navGroups.map(g => ({
    label: g.label,
    items: g.items
      .filter(i => !i.disabled)
      .map(i => ({
        to: i.to,
        label: i.label,
        icon: i.icon,
        badge: i.to === '/chat-prioritas'
          ? (chatCount || undefined)
          : i.to === '/return-alert'
            ? (returnCount || undefined)
            : undefined,
        alert: i.to === '/daily-tracker' ? trackerAlert : undefined,
      })),
  }))
  const mobileMenu = (
    <LeadMobileMenu
      groups={mobileMenuGroups}
      displayName={displayName}
      initials={initials}
      roleLabel="CS"
      brandLabel={brandLabel}
      brand={activeBrand ?? undefined}
      dark={dark}
      onToggleDark={() => setDark(d => !d)}
      onLogout={handleLogout}
      tabPaths={CS_MOBILE_TAB_PATHS}
      appLabel="FairTrack CS"
    />
  )
  const pageRoutes = (
    <PageErrorBoundary key={location.pathname}>
      <Routes>
        <Route path="/chat-prioritas" element={<ChatList scope="cs" />} />
        <Route path="/daily-tracker" element={<DailyTracker />} />
        <Route path="/pengaturan" element={<Pengaturan />} />
        <Route path="/onboarding" element={<Onboarding />} />
        <Route path="/follow-up" element={<FollowUp />} />
        <Route path="/follow-up-bulanan" element={<FollowUpBulanan />} />
        <Route path="/return-alert" element={<ReturnAlert />} />
        <Route path="/cltv" element={<Cltv />} />
        <Route path="/segmentasi" element={<Segmentasi />} />
        <Route path="/analisis-produk" element={<AnalisaProduk />} />
        <Route path="/laporan" element={<Laporan />} />
        <Route path="/data-pelanggan" element={<DataPelanggan />} />
        {/* khusus web: To Do CS memakai ProgramTodo */}
        <Route path="/todo" element={<ProgramTodo />} />
        <Route path="/program-todo" element={<Navigate to="/todo" replace />} />
        <Route path="/pengajuan" element={<Pengajuan />} />
        <Route path="/laporan-issue" element={<LaporanIssue />} />
        <Route path="/pos" element={<POS />} />
        <Route path="/pesan-gabung" element={<PesanGabung />} />
        <Route path="/gabung-gambar" element={<GabungGambar />} />
        <Route path={MOBILE_MENU_PATH} element={narrow ? mobileMenu : <Navigate to="/dashboard" replace />} />
        <Route path="*" element={<Dashboard />} />
      </Routes>
    </PageErrorBoundary>
  )

  if (narrow) return (
    <div className="focus-scope m-shell">
      <AchievementCelebration />
      <ChatDock scope="cs" />
      <header className="m-header">
        <FairTrackLogo size={28} showText={false} />
        <h1 className="m-title">{pageTitle}</h1>
        {/* khusus web: lonceng & izin notifikasi layar di HP / PWA */}
        <NotificationCenter scope="cs" brand={activeBrand} compact />
        {activeBrand && (
          <div className="m-ws-chip m-ws-chip--static" data-ws={activeBrand}>
            <span className="m-ws-dot" aria-hidden="true" />
            <span>{brandLabel}</span>
          </div>
        )}
      </header>
      <main className="m-main">
        {pageRoutes}
      </main>
      <LeadBottomNav otherBadge={returnCount + chatCount} tabs={csMobileTabs} />
    </div>
  )

  return (
    <div className="focus-scope" style={{ display: 'flex', height: '100%', width: '100%' }}>
      <aside id="cs-sidebar" style={{
        width: sidebarOpen ? 240 : 60, flexShrink: 0, display: 'flex', flexDirection: 'column',
        background: 'var(--color-surface)', borderRight: '1px solid var(--color-border)',
        transition: 'width 0.15s ease',
        overflow: 'hidden',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '18px 16px', height: 64, borderBottom: '1px solid var(--color-border)', flexShrink: 0 }}>
          <FairTrackLogo size={34} showText={sidebarOpen} appLabel="CS" />
        </div>

        <nav style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', padding: '12px 10px', display: 'flex', flexDirection: 'column', gap: 3 }}>
          {navGroups.map((group, groupIndex) => (
            <div key={group.label ?? `group-${groupIndex}`} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              {group.label && (
                sidebarOpen ? (
                  <span style={{
                    padding: '14px 11px 4px', fontSize: 11, fontWeight: 700, letterSpacing: '0.04em',
                    textTransform: 'uppercase', color: 'var(--color-text-muted)',
                  }}>{group.label}</span>
                ) : (
                  <div style={{ height: 1, margin: '8px 8px 4px', background: 'var(--color-border)', flexShrink: 0 }} />
                )
              )}
              {group.items.map(item => {
                const Icon = item.icon
                const rowStyle = {
                  display: 'flex', alignItems: 'center', gap: 11, height: 38, padding: '0 11px',
                  borderRadius: 9, textDecoration: 'none', flexShrink: 0, fontSize: 13,
                } as const
                const content = (
                  <>
                    <span style={{ display: 'flex', flexShrink: 0 }}><Icon size={17} /></span>
                    {sidebarOpen && <span style={{ flex: 1, textAlign: 'left', whiteSpace: 'nowrap', overflow: 'hidden' }}>{item.label}</span>}
                    {sidebarOpen && item.badge && (
                      <span style={{
                        minWidth: 18, height: 18, borderRadius: 9, padding: '0 5px', fontSize: 11, fontWeight: 700,
                        display: 'flex', alignItems: 'center', justifyContent: 'center', background: item.badge.bg, color: '#fff',
                      }}>{item.badge.text}</span>
                    )}
                  </>
                )
                if (item.disabled) {
                  return (
                    <span key={item.to} aria-disabled="true" title={`${item.label}: belum tersedia di versi web`} style={{
                      ...rowStyle, cursor: 'not-allowed', opacity: 0.5, color: 'var(--color-text-secondary)', fontWeight: 500,
                    }}>{content}</span>
                  )
                }
                return (
                  <NavLink key={item.to} to={item.to} title={item.label} style={({ isActive }) => ({
                    ...rowStyle, cursor: 'pointer',
                    background: isActive ? 'var(--color-primary-subtle)' : 'transparent',
                    color: isActive ? 'var(--color-primary-text)' : 'var(--color-text-secondary)',
                    fontWeight: isActive ? 600 : 500,
                  })}>{content}</NavLink>
                )
              })}
            </div>
          ))}
        </nav>

        <div style={{ borderTop: '1px solid var(--color-border)', padding: '12px 10px', flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            title={`${displayName} — Pengaturan Profil & Password`}
            style={{
              display: 'flex', alignItems: 'center', gap: 10, padding: '6px 4px',
              background: 'transparent', border: 'none', borderRadius: 10, cursor: 'pointer',
              textAlign: 'left', fontFamily: 'inherit', width: '100%',
            }}
          >
            <div style={{ width: 34, height: 34, borderRadius: '50%', overflow: 'hidden', background: 'var(--color-primary-subtle)', color: 'var(--color-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700, flexShrink: 0 }}>
              {user?.avatar_path ? (
                <img src={user.avatar_path} alt={displayName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : initials}
            </div>
            {sidebarOpen && (
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{displayName}</div>
                {activeBrand && (
                  <div style={{ display: 'flex', gap: 5, marginTop: 3 }}>
                    <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 7px', borderRadius: 6, background: ws?.subtle ?? 'var(--color-surface-alt)', color: ws?.solid ?? 'var(--color-text-secondary)' }}>{BRAND_LABELS[activeBrand]}</span>
                  </div>
                )}
              </div>
            )}
          </button>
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

      <AchievementCelebration />
      <ChatDock scope="cs" />
      <main style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, background: 'var(--color-bg)' }}>
        <header style={{
          height: 64, flexShrink: 0, borderBottom: '1px solid var(--color-border)', background: 'var(--color-surface)',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 24px', gap: 16,
        }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 2 }}>
              <span>FairTrack CS</span><span>/</span><span style={{ color: 'var(--color-text-secondary)' }}>{pageTitle}</span>
            </div>
            <h1 style={{ fontSize: 22, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: 700, color: 'var(--color-text-primary)', margin: 0, letterSpacing: '-0.01em', lineHeight: 1 }}>{pageTitle}</h1>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
            <NotificationCenter scope="cs" brand={activeBrand} />
            <button onClick={handleLogout} title="Keluar" aria-label="Keluar" style={{
              width: 38, height: 38, borderRadius: 10, border: '1px solid var(--color-border)', background: 'var(--color-surface)',
              color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0,
            }}><LogOut size={16} /></button>
          </div>
        </header>

        <div style={{ flex: 1, overflow: 'auto' }}>
          <div style={{ maxWidth: 1400, margin: '0 auto', padding: 24 }}>
            {pageRoutes}
          </div>
        </div>
      </main>
      {profileOpen && <ProfileSettingsModal onClose={() => setProfileOpen(false)} />}
    </div>
  )
}
