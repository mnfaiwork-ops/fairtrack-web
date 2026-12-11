// Khusus web: alur izin notifikasi browser. Kartu ajakan muncul sekali per 7 hari selama
// perangkat belum memberi izin; baris status ada di panel lonceng.
import { useCallback, useEffect, useState } from 'react'
import { BellRing, Loader2 } from 'lucide-react'
import {
  disablePush, dismissPrompt, enablePush, getPushState, isStandalonePwa, promptDismissed, sendTestPush,
  type PushState,
} from '../lib/webPush'
import { useNarrow } from '../lib/useNarrow'

export function usePushState() {
  const [state, setState] = useState<PushState>('loading')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    getPushState().then(s => { if (alive) setState(s) }).catch(() => { if (alive) setState('unsupported') })
    return () => { alive = false }
  }, [])

  const run = useCallback(async (fn: () => Promise<PushState>, okMessage?: string) => {
    setBusy(true)
    setMessage(null)
    try {
      const next = await fn()
      setState(next)
      if (next === 'on' && okMessage) setMessage(okMessage)
      if (next === 'denied') setMessage('Izin diblokir. Buka ikon gembok di kolom alamat, izinkan Notifikasi, lalu muat ulang halaman.')
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Gagal menyalakan notifikasi.')
    } finally {
      setBusy(false)
    }
  }, [])

  const enable = useCallback(() => run(enablePush, 'Notifikasi browser aktif di perangkat ini.'), [run])
  const disable = useCallback(() => run(disablePush), [run])
  const test = useCallback(async () => {
    setBusy(true)
    setMessage(null)
    try {
      setMessage(await sendTestPush() ? 'Notifikasi tes dikirim. Cek pojok layar.' : 'Tes tidak sampai. Coba matikan lalu nyalakan lagi.')
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Tes gagal dikirim.')
    } finally {
      setBusy(false)
    }
  }, [])

  return { state, busy, message, enable, disable, test }
}

const btn: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
  minHeight: 32, padding: '0 12px', borderRadius: 8, cursor: 'pointer',
  fontSize: 12, fontWeight: 600, fontFamily: 'inherit',
}
const primary: React.CSSProperties = { ...btn, border: 'none', background: 'var(--color-primary)', color: '#FFFFFF' }
const ghost: React.CSSProperties = { ...btn, border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text-secondary)' }
const linkBtn: React.CSSProperties = {
  border: 'none', background: 'transparent', padding: 0, cursor: 'pointer',
  fontSize: 11, fontWeight: 600, fontFamily: 'inherit', color: 'var(--color-primary)',
}

/** Kartu ajakan di layar: muncul saat izin belum pernah diminta di perangkat ini (desktop, HP, maupun PWA). */
export function PushPrompt({ push }: { push: ReturnType<typeof usePushState> }) {
  const [hidden, setHidden] = useState(() => promptDismissed())
  const narrow = useNarrow()
  const standalone = isStandalonePwa()
  const permissionUnasked = typeof Notification !== 'undefined' && Notification.permission === 'default'
  const showInstallHint = push.state === 'needs_install'
  const canPromptEnable = push.state === 'off' && (permissionUnasked || standalone)
  if (hidden || (!canPromptEnable && !showInstallHint)) return null

  function later() {
    dismissPrompt()
    setHidden(true)
  }

  return (
    <div role="dialog" aria-labelledby="push-prompt-title" style={{
      position: 'fixed',
      right: narrow ? 12 : 16,
      left: narrow ? 12 : undefined,
      bottom: narrow ? 'calc(76px + env(safe-area-inset-bottom, 0px))' : 16,
      zIndex: 70,
      width: narrow ? 'auto' : 'min(360px, calc(100vw - 32px))',
      maxWidth: narrow ? 420 : undefined,
      marginLeft: narrow ? 'auto' : undefined,
      background: 'var(--color-surface)', border: '1px solid var(--color-border-strong)',
      borderRadius: 12, boxShadow: '0 12px 28px rgba(15,23,42,0.16)',
      padding: 14, display: 'flex', gap: 12,
    }}>
      <BellRing size={20} style={{ flexShrink: 0, marginTop: 2, color: 'var(--color-primary)' }} aria-hidden />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
        <div>
          <strong id="push-prompt-title" style={{ display: 'block', fontSize: 14, color: 'var(--color-text-primary)' }}>
            {standalone || narrow ? 'Nyalakan notifikasi di HP ini?' : 'Nyalakan notifikasi browser?'}
          </strong>
          <p style={{ margin: '4px 0 0', fontSize: 12.5, lineHeight: 1.5, color: 'var(--color-text-secondary)' }}>
            {showInstallHint
              ? 'Di iPhone, notifikasi hanya bisa dari aplikasi FairTrack yang dipasang. Ketuk Bagikan, pilih Tambah ke Layar Utama, lalu buka FairTrack dari ikon itu.'
              : standalone || narrow
                ? 'To Do baru, paket bermasalah, dan pengingat akan muncul di layar HP walau aplikasi FairTrack sedang ditutup. Ketuk Nyalakan lalu izinkan notifikasi.'
                : 'To Do baru, paket bermasalah, dan pengingat akan muncul di layar walau tab FairTrack sedang tertutup. Browser akan menanyakan izin setelah kamu menekan Nyalakan.'}
          </p>
          {push.message && (
            <p role="status" style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--color-text-muted)' }}>{push.message}</p>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {!showInstallHint && (
            <button type="button" onClick={push.enable} disabled={push.busy} style={primary}>
              {push.busy && <Loader2 size={14} className="animate-spin" />} Nyalakan
            </button>
          )}
          <button type="button" onClick={later} style={ghost}>{showInstallHint ? 'Mengerti' : 'Nanti saja'}</button>
        </div>
      </div>
    </div>
  )
}

/** Satu baris status di panel lonceng: nyalakan, matikan, atau kirim tes. */
export function PushStatusRow({ push }: { push: ReturnType<typeof usePushState> }) {
  const { state, busy } = push
  if (state === 'loading' || state === 'unsupported' || state === 'server_off') return null

  const text: Record<Exclude<PushState, 'loading' | 'unsupported' | 'server_off'>, string> = {
    on: 'Notifikasi aktif di perangkat ini.',
    off: 'Notifikasi belum aktif di perangkat ini.',
    denied: 'Notifikasi diblokir browser. Izinkan lewat pengaturan situs/aplikasi.',
    needs_install: 'Di iPhone, pasang FairTrack ke Layar Utama dulu untuk menerima notifikasi.',
  }

  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap',
      fontSize: 11.5, color: 'var(--color-text-secondary)',
    }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <BellRing size={13} aria-hidden style={{ color: state === 'on' ? 'var(--color-success-text)' : 'var(--color-text-muted)' }} />
        {push.message ?? text[state]}
      </span>
      <span style={{ display: 'inline-flex', gap: 10 }}>
        {busy && <Loader2 size={13} className="animate-spin" />}
        {state === 'off' && <button type="button" style={linkBtn} disabled={busy} onClick={push.enable}>Nyalakan</button>}
        {state === 'on' && (
          <>
            <button type="button" style={linkBtn} disabled={busy} onClick={push.test}>Kirim tes</button>
            <button type="button" style={{ ...linkBtn, color: 'var(--color-text-muted)' }} disabled={busy} onClick={push.disable}>Matikan</button>
          </>
        )}
      </span>
    </div>
  )
}
