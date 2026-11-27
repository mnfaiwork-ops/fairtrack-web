import { Link, NavLink, useLocation } from 'react-router-dom'
import { BarChart2, Users, Contact, FileText, Menu, Repeat, Sun, Moon, LogOut, ChevronRight } from 'lucide-react'

// Web saja: FairTrack Lead desktop tidak punya tampilan HP. Desain: kanvas "FTWeb Mobile - Shell Lead"
// (25 Nov 2026). Di bawah 768 px sidebar diganti nav bar bawah berisi empat halaman yang paling sering
// dibuka dari HP, dan tab Lainnya memuat semua menu lain dalam grup yang sama dengan sidebar.

export interface MobileNavItem {
  to: string
  label: string
  icon: React.ComponentType<{ size?: number }>
  badge?: number
  // Tanda "!" tanpa angka, misalnya Daily Tracker CS yang belum diisi setelah jam 9. Isinya dibacakan
  // pembaca layar sebagai keterangan tab.
  alert?: string
}

export const MOBILE_MENU_PATH = '/menu'

const TABS: MobileNavItem[] = [
  { to: '/dashboard', label: 'Dashboard', icon: BarChart2 },
  { to: '/monitor-cs', label: 'Monitor CS', icon: Users },
  { to: '/pelanggan', label: 'Pelanggan', icon: Contact },
  { to: '/laporan', label: 'Laporan', icon: FileText },
]
export const MOBILE_TAB_PATHS = new Set(TABS.map(t => t.to))

const badgeText = (n: number) => (n > 99 ? '99+' : String(n))

// tabs: default empat halaman Lead. Shell CS mengirim empat tabnya sendiri (CS_MOBILE_TABS di CsShell).
export function LeadBottomNav({ otherBadge, tabs = TABS }: { otherBadge: number, tabs?: MobileNavItem[] }) {
  const { pathname } = useLocation()
  // Halaman di luar empat tab (CLTV, Stock, dst.) dibuka dari Lainnya, jadi Lainnya yang menyala.
  const otherActive = !tabs.some(t => t.to === pathname)
  return (
    <nav aria-label="Navigasi utama" className="m-bottom-nav">
      {tabs.map(t => {
        const Icon = t.icon
        return (
          <NavLink
            key={t.to}
            to={t.to}
            className={({ isActive }) => `m-tab${isActive ? ' is-active' : ''}`}
            aria-label={t.badge ? `${t.label}, ${t.badge} perlu dicek` : t.alert ? `${t.label}, ${t.alert}` : undefined}
          >
            <span className="m-tab-pill">
              <Icon size={22} />
              {t.badge
                ? <span className="m-tab-badge" aria-hidden="true">{badgeText(t.badge)}</span>
                : t.alert && <span className="m-tab-badge" aria-hidden="true">!</span>}
            </span>
            <span>{t.label}</span>
          </NavLink>
        )
      })}
      {/* Link biasa: NavLink mengatur aria-current sendiri dan hanya menyala di /menu, padahal tab ini
          juga mewakili semua halaman di luar empat tab. */}
      <Link
        to={MOBILE_MENU_PATH}
        className={`m-tab${otherActive ? ' is-active' : ''}`}
        aria-current={otherActive ? 'page' : undefined}
        aria-label={otherBadge > 0 ? `Lainnya, ${otherBadge} perlu dicek` : 'Lainnya'}
      >
        <span className="m-tab-pill">
          <Menu size={22} />
          {otherBadge > 0 && <span className="m-tab-badge" aria-hidden="true">{badgeText(otherBadge)}</span>}
        </span>
        <span>Lainnya</span>
      </Link>
    </nav>
  )
}

export function LeadMobileMenu({
  groups, displayName, initials, roleLabel, brandLabel, brand, dark, onToggleDark, onSwitchWorkspace, onLogout,
  tabPaths = MOBILE_TAB_PATHS, appLabel = 'FairTrack Lead',
}: {
  groups: { label: string | null, items: MobileNavItem[] }[]
  displayName: string
  initials: string
  roleLabel: string
  brandLabel: string
  brand?: string
  dark: boolean
  onToggleDark: () => void
  // Tanpa onSwitchWorkspace (akun CS memegang satu brand) brand tampil sebagai label, bukan tombol.
  onSwitchWorkspace?: () => void
  onLogout: () => void
  tabPaths?: Set<string>
  appLabel?: string
}) {
  // Empat halaman tab sudah ada di nav bar bawah; daftar ini memuat sisanya.
  const visible = groups
    .map(g => ({ ...g, items: g.items.filter(i => !tabPaths.has(i.to)) }))
    .filter(g => g.items.length > 0)

  return (
    <div className="m-menu">
      <section className="m-menu-card">
        <div className="m-menu-user">
          <span className="m-menu-avatar" aria-hidden="true">{initials}</span>
          <div style={{ minWidth: 0 }}>
            <div className="m-menu-name">{displayName}</div>
            <div className="m-menu-role">{roleLabel} · {appLabel}</div>
          </div>
        </div>
        {onSwitchWorkspace ? (
          <button
            type="button"
            className="m-menu-ws"
            onClick={onSwitchWorkspace}
            data-ws={brand}
          >
            <Repeat size={16} />
            <span style={{ flex: 1, textAlign: 'left' }}>{brandLabel}</span>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Ganti</span>
          </button>
        ) : (
          <div className="m-menu-ws m-menu-ws--static" data-ws={brand}>
            <span style={{ flex: 1 }}>Workspace {brandLabel}</span>
          </div>
        )}
        <div className="m-menu-actions">
          <button type="button" className="m-menu-btn" onClick={onToggleDark} aria-pressed={dark}>
            {dark ? <Sun size={16} /> : <Moon size={16} />}
            {dark ? 'Mode terang' : 'Mode gelap'}
          </button>
          <button type="button" className="m-menu-btn m-menu-btn--danger" onClick={onLogout}>
            <LogOut size={16} />Keluar
          </button>
        </div>
      </section>

      {visible.map((g, gi) => (
        <section key={gi} className="m-menu-group">
          {g.label && <h2 className="m-menu-group-label">{g.label}</h2>}
          <div className="m-menu-list">
            {g.items.map(item => {
              const Icon = item.icon
              return (
                <NavLink key={item.to} to={item.to} className="m-menu-item">
                  <span className="m-menu-icon"><Icon size={17} /></span>
                  <span style={{ flex: 1, minWidth: 0 }}>{item.label}</span>
                  {!!item.badge && (
                    <span className="m-menu-badge" aria-label={`${item.badge} perlu dicek`}>{badgeText(item.badge)}</span>
                  )}
                  <ChevronRight size={16} className="m-menu-chevron" aria-hidden="true" />
                </NavLink>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
