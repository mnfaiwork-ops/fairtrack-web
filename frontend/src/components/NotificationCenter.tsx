import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, Volume2, VolumeX, X, ArrowRight, Play } from 'lucide-react'
import { api, qs } from '../web/api'
import {
  isNotificationSoundEnabled,
  playNotificationSound,
  setNotificationSoundEnabled,
  type NotificationSoundKind,
} from '../lib/notificationSound'
import { PushPrompt, PushStatusRow, usePushState } from './PushPermission' // khusus web

export interface NotificationItem {
  key: string
  kind: string
  severity: 'danger' | 'warning' | 'success'
  sound: NotificationSoundKind
  badge: string
  title: string
  body: string
  action_label: string
  action_path: string
  timestamp: string
}

interface NotificationsResponse {
  scope: 'cs' | 'lead'
  server_time_wib: string
  items: NotificationItem[]
}

const READ_STORAGE_PREFIX = 'ftweb_notif_read_'
const POLL_MS = 45_000

function loadReadKeys(scope: string): Set<string> {
  try {
    const raw = localStorage.getItem(READ_STORAGE_PREFIX + scope)
    if (!raw) return new Set()
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? new Set(arr.slice(-200)) : new Set()
  } catch {
    return new Set()
  }
}

function saveReadKeys(scope: string, keys: Set<string>): void {
  try {
    localStorage.setItem(READ_STORAGE_PREFIX + scope, JSON.stringify([...keys].slice(-200)))
  } catch { /* ignore */ }
}

const SEVERITY_STYLE: Record<NotificationItem['severity'], { bg: string, border: string, badgeBg: string, badgeFg: string, btnBg: string, btnFg: string }> = {
  danger: {
    bg: 'var(--color-danger-subtle)',
    border: 'rgba(239,68,68,0.35)',
    badgeBg: 'var(--color-danger)',
    badgeFg: '#FFFFFF',
    btnBg: 'var(--color-danger-text)',
    btnFg: '#FFFFFF',
  },
  warning: {
    bg: 'var(--color-warning-subtle)',
    border: 'rgba(245,158,11,0.4)',
    badgeBg: 'var(--color-warning-text)',
    badgeFg: '#FFFFFF',
    btnBg: 'var(--color-surface)',
    btnFg: 'var(--color-warning-text)',
  },
  success: {
    bg: 'var(--color-surface)',
    border: 'var(--color-border)',
    badgeBg: 'var(--color-success-subtle)',
    badgeFg: 'var(--color-success-text)',
    btnBg: 'var(--color-success-subtle)',
    btnFg: 'var(--color-success-text)',
  },
}

export default function NotificationCenter({
  scope,
  brand,
  compact = false,
}: {
  scope: 'cs' | 'lead'
  brand?: string | null
  compact?: boolean // khusus web: mode ringkas di header HP / PWA
}) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const push = usePushState() // khusus web: notifikasi browser

  // Notifikasi ringkasan dari push membuka '/?notif=1': langsung buka panel lonceng.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('notif') === '1') {
      setOpen(true)
      params.delete('notif')
      const q = params.toString()
      window.history.replaceState(null, '', window.location.pathname + (q ? `?${q}` : '') + window.location.hash)
    }
  }, [])
  const [filter, setFilter] = useState<'all' | 'urgent' | 'reminder'>('all')
  const [items, setItems] = useState<NotificationItem[]>([])
  const [readKeys, setReadKeys] = useState<Set<string>>(() => loadReadKeys(scope))
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => isNotificationSoundEnabled())
  const [toast, setToast] = useState<NotificationItem | null>(null)
  const seenKeysRef = useRef<Set<string>>(new Set())
  const initializedRef = useRef(false)
  const panelRef = useRef<HTMLDivElement>(null)

  const fetchNotifications = useCallback(async () => {
    try {
      const res = await api.get<NotificationsResponse>(`/notifications${qs({ scope, brand: brand ?? undefined })}`)
      const incoming = res.items ?? []
      setItems(incoming)

      if (!initializedRef.current) {
        initializedRef.current = true
        for (const it of incoming) seenKeysRef.current.add(it.key)
        return
      }

      // Cari item baru yang belum pernah dilihat pada sesi ini -> bunyikan nada & tampilkan floating toast
      const newlyArrived = incoming.find(it => !seenKeysRef.current.has(it.key))
      for (const it of incoming) seenKeysRef.current.add(it.key)
      if (newlyArrived) {
        setToast(newlyArrived)
        playNotificationSound(newlyArrived.sound)
      }
    } catch {
      // Abaikan error jaringan sementara agar tidak mengganggu kerja CS/Lead
    }
  }, [scope, brand])

  useEffect(() => {
    fetchNotifications()
    const id = window.setInterval(fetchNotifications, POLL_MS)
    return () => window.clearInterval(id)
  }, [fetchNotifications])

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 8000)
    return () => window.clearTimeout(t)
  }, [toast])

  useEffect(() => {
    if (!open) return
    function handleOutside(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [open])

  const unreadCount = useMemo(() => items.filter(i => !readKeys.has(i.key)).length, [items, readKeys])

  const filteredItems = useMemo(() => {
    if (filter === 'all') return items
    if (filter === 'urgent') return items.filter(i => i.severity === 'danger')
    return items.filter(i => i.severity === 'warning' || i.severity === 'success')
  }, [items, filter])

  function markRead(key: string) {
    setReadKeys(prev => {
      if (prev.has(key)) return prev
      const next = new Set(prev)
      next.add(key)
      saveReadKeys(scope, next)
      return next
    })
  }

  function markAllRead() {
    const next = new Set(readKeys)
    for (const it of items) next.add(it.key)
    saveReadKeys(scope, next)
    setReadKeys(next)
  }

  function toggleSound() {
    const next = !soundEnabled
    setSoundEnabled(next)
    setNotificationSoundEnabled(next)
    if (next) playNotificationSound('reminder', true)
  }

  function handleAction(item: NotificationItem) {
    markRead(item.key)
    setOpen(false)
    setToast(null)
    navigate(item.action_path)
  }

  const caption = scope === 'cs' ? 'Notifikasi' : 'Alert'
  const isLead = scope === 'lead'

  return (
    <>
      <PushPrompt push={push} />
      <div ref={panelRef} style={{ position: 'relative', display: 'inline-flex' }}>
        <button
          type="button"
          onClick={() => { setOpen(o => !o); if (!open) fetchNotifications() }}
          aria-label={unreadCount > 0 ? `${caption}, ${unreadCount} belum dibaca` : caption}
          style={compact ? {
            position: 'relative',
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: 36, height: 36, padding: 0, borderRadius: 999, cursor: 'pointer', fontFamily: 'inherit',
            border: `1px solid ${open || unreadCount > 0 ? (isLead ? 'var(--color-ws-reglow)' : 'var(--color-primary)') : 'var(--color-border)'}`,
            background: open || unreadCount > 0
              ? (isLead ? 'var(--color-ws-reglow-subtle)' : 'var(--color-primary-subtle)')
              : 'var(--color-surface)',
            color: open || unreadCount > 0
              ? (isLead ? 'var(--color-ws-reglow)' : 'var(--color-primary)')
              : 'var(--color-text-secondary)',
            flexShrink: 0,
          } : {
            display: 'inline-flex', alignItems: 'center', gap: 6,
            padding: '5px 10px', borderRadius: 8, cursor: 'pointer', fontFamily: 'inherit',
            fontSize: 12, fontWeight: 600,
            border: `1px solid ${open || unreadCount > 0 ? (isLead ? 'var(--color-ws-reglow)' : 'var(--color-primary)') : 'var(--color-border)'}`,
            background: open || unreadCount > 0
              ? (isLead ? 'var(--color-ws-reglow-subtle)' : 'var(--color-primary-subtle)')
              : 'var(--color-surface)',
            color: open || unreadCount > 0
              ? (isLead ? 'var(--color-ws-reglow)' : 'var(--color-primary)')
              : 'var(--color-text-secondary)',
          }}
        >
          <Bell size={compact ? 17 : 15} />
          {!compact && <span>{caption}</span>}
          {unreadCount > 0 && (
            <span style={compact ? {
              position: 'absolute', top: -4, right: -4,
              minWidth: 18, height: 18, padding: '0 4px', borderRadius: 99,
              border: '2px solid var(--color-surface)', boxSizing: 'border-box',
              background: isLead ? '#EA580C' : 'var(--color-danger)',
              color: '#FFFFFF', fontSize: 10, fontWeight: 700, lineHeight: '14px',
              fontFamily: "'JetBrains Mono', monospace",
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            } : {
              minWidth: 18, height: 18, padding: '0 5px', borderRadius: 99,
              background: isLead ? '#EA580C' : 'var(--color-danger)',
              color: '#FFFFFF', fontSize: 10, fontWeight: 700,
              fontFamily: "'JetBrains Mono', monospace",
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            }}>
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>

        {open && (
          <div style={compact ? {
            position: 'fixed', top: 'calc(56px + env(safe-area-inset-top, 0px) + 6px)',
            left: 12, right: 12, zIndex: 65,
            maxWidth: 420, marginLeft: 'auto', maxHeight: '72vh',
            background: 'var(--color-surface)', border: '1px solid var(--color-border-strong)',
            borderRadius: 14, boxShadow: '0 14px 34px rgba(15,23,42,0.18)',
            display: 'flex', flexDirection: 'column', overflow: 'hidden',
          } : {
            position: 'absolute', right: 0, top: 'calc(100% + 8px)', zIndex: 60,
            width: 'min(400px, calc(100vw - 24px))', maxHeight: '78vh',
            background: 'var(--color-surface)', border: '1px solid var(--color-border-strong)',
            borderRadius: 14, boxShadow: '0 14px 34px rgba(15,23,42,0.16)',
            display: 'flex', flexDirection: 'column', overflow: 'hidden',
          }}>
            {/* Popover Header */}
            <div style={{
              padding: '12px 14px 10px', borderBottom: '1px solid var(--color-border)',
              display: 'flex', flexDirection: 'column', gap: 10,
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Bell size={15} style={{ color: 'var(--color-primary)' }} />
                  <strong style={{ fontSize: 14, color: 'var(--color-text-primary)' }}>
                    {scope === 'cs' ? 'Notifikasi CS' : 'Alert KPI Lead'}
                  </strong>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    onClick={toggleSound}
                    title={soundEnabled ? 'Matikan suara notifikasi' : 'Aktifkan suara notifikasi'}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: 4,
                      border: 'none', borderRadius: 99, padding: '3px 8px', cursor: 'pointer',
                      fontSize: 10, fontWeight: 700, fontFamily: 'inherit',
                      background: soundEnabled ? 'var(--color-success-subtle)' : 'var(--color-surface-alt)',
                      color: soundEnabled ? 'var(--color-success-text)' : 'var(--color-text-muted)',
                    }}
                  >
                    {soundEnabled ? <Volume2 size={12} /> : <VolumeX size={12} />}
                    {soundEnabled ? 'Suara Aktif' : 'Bisu'}
                  </button>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={markAllRead}
                      style={{
                        border: 'none', background: 'transparent', cursor: 'pointer', padding: 0,
                        fontSize: 11, fontWeight: 600, color: 'var(--color-primary)', fontFamily: 'inherit',
                      }}
                    >
                      Tandai dibaca
                    </button>
                  )}
                </div>
              </div>

              <PushStatusRow push={push} />

              <div style={{ display: 'flex', gap: 6 }}>
                {([
                  { id: 'all', label: `Semua (${items.length})` },
                  { id: 'urgent', label: scope === 'cs' ? 'Paket Bermasalah' : 'KPI Turun' },
                  { id: 'reminder', label: scope === 'cs' ? 'Reminder & Reward' : 'Target Runrate' },
                ] as const).map(f => {
                  const active = filter === f.id
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFilter(f.id)}
                      style={{
                        borderRadius: 99, padding: '3px 10px', fontSize: 11,
                        fontWeight: active ? 600 : 500, cursor: 'pointer', fontFamily: 'inherit',
                        border: `1px solid ${active ? 'var(--color-primary)' : 'var(--color-border)'}`,
                        background: active ? 'var(--color-primary-subtle)' : 'var(--color-bg)',
                        color: active ? 'var(--color-primary)' : 'var(--color-text-secondary)',
                      }}
                    >
                      {f.label}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Notification List */}
            <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
              {filteredItems.length === 0 ? (
                <div style={{ padding: '28px 16px', textAlign: 'center', fontSize: 12, color: 'var(--color-text-muted)' }}>
                  Tidak ada notifikasi aktif saat ini. Semua terpantau aman.
                </div>
              ) : (
                filteredItems.map(item => {
                  const st = SEVERITY_STYLE[item.severity]
                  const unread = !readKeys.has(item.key)
                  return (
                    <div
                      key={item.key}
                      onClick={() => markRead(item.key)}
                      style={{
                        padding: '12px 14px',
                        background: unread ? st.bg : 'var(--color-surface)',
                        borderBottom: `1px solid ${unread ? st.border : 'var(--color-border)'}`,
                        display: 'flex', flexDirection: 'column', gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{
                          fontSize: 9, fontWeight: 700, padding: '2px 6px', borderRadius: 4,
                          background: st.badgeBg, color: st.badgeFg, letterSpacing: '0.03em',
                        }}>
                          {item.badge}
                        </span>
                        <span style={{ fontSize: 10, color: 'var(--color-text-muted)', fontFamily: "'JetBrains Mono', monospace" }}>
                          {item.timestamp}{unread ? ' · ●' : ''}
                        </span>
                      </div>

                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', lineHeight: 1.3 }}>
                        {item.title}
                      </div>

                      <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', lineHeight: 1.4 }}>
                        {item.body}
                      </div>

                      <div>
                        <button
                          type="button"
                          onClick={e => { e.stopPropagation(); handleAction(item) }}
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: 5,
                            padding: '5px 10px', borderRadius: 6, fontSize: 11, fontWeight: 600,
                            cursor: 'pointer', fontFamily: 'inherit',
                            background: st.btnBg, color: st.btnFg,
                            border: item.severity === 'warning' ? '1px solid var(--color-warning)' : 'none',
                          }}
                        >
                          {item.action_label} <ArrowRight size={12} />
                        </button>
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            {/* Footer Audio Cue Test */}
            <div style={{
              padding: '8px 14px', borderTop: '1px solid var(--color-border)',
              background: 'var(--color-bg)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6,
            }}>
              <span style={{ fontSize: 10, color: 'var(--color-text-muted)', fontWeight: 600 }}>Tes Nada:</span>
              <div style={{ display: 'flex', gap: 6 }}>
                {([
                  { id: 'urgent', label: 'Alert' },
                  { id: 'reminder', label: 'Reminder' },
                  { id: 'reward', label: 'Reward' },
                ] as const).map(s => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => playNotificationSound(s.id, true)}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: 3,
                      border: '1px solid var(--color-border)', borderRadius: 6, padding: '2px 7px',
                      background: 'var(--color-surface)', color: 'var(--color-text-secondary)',
                      fontSize: 10, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                    }}
                  >
                    <Play size={9} /> {s.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Floating Live Toast (Pojok Kanan Bawah) */}
      {toast && (
        <div
          role="status"
          style={{
            position: 'fixed',
            right: compact ? 12 : 20,
            left: compact ? 12 : undefined,
            bottom: compact ? 'calc(76px + env(safe-area-inset-bottom, 0px))' : 20,
            zIndex: 70,
            width: compact ? 'auto' : 'min(380px, calc(100vw - 32px))',
            maxWidth: compact ? 420 : undefined,
            marginLeft: compact ? 'auto' : undefined,
            background: '#0F172A', color: '#F8FAFC',
            borderRadius: 12, padding: '12px 14px',
            border: `1.5px solid ${toast.severity === 'danger' ? '#EF4444' : toast.severity === 'warning' ? '#F59E0B' : '#10B981'}`,
            boxShadow: '0 12px 28px rgba(15,23,42,0.35)',
            display: 'flex', flexDirection: 'column', gap: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{
              fontSize: 10, fontWeight: 700, letterSpacing: '0.03em',
              color: toast.severity === 'danger' ? '#FCA5A5' : toast.severity === 'warning' ? '#FCD34D' : '#6EE7B7',
            }}>
              {toast.badge}
            </span>
            <button
              type="button"
              onClick={() => setToast(null)}
              style={{ border: 'none', background: 'transparent', color: '#94A3B8', cursor: 'pointer', padding: 2 }}
            >
              <X size={14} />
            </button>
          </div>
          <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.3 }}>{toast.title}</div>
          <div style={{ fontSize: 11, color: '#CBD5E1', lineHeight: 1.35 }}>{toast.body}</div>
          <div>
            <button
              type="button"
              onClick={() => handleAction(toast)}
              style={{
                border: 'none', borderRadius: 6, padding: '5px 10px', cursor: 'pointer',
                background: '#4F46E5', color: '#FFFFFF', fontSize: 11, fontWeight: 600, fontFamily: 'inherit',
                display: 'inline-flex', alignItems: 'center', gap: 4,
              }}
            >
              {toast.action_label} <ArrowRight size={12} />
            </button>
          </div>
        </div>
      )}
    </>
  )
}
