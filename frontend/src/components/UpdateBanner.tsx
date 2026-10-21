import { useEffect, useState } from 'react'
import { Download, X } from 'lucide-react'
import { check as checkForUpdate } from '@tauri-apps/plugin-updater'
import { relaunch } from '@tauri-apps/plugin-process'

type Update = NonNullable<Awaited<ReturnType<typeof checkForUpdate>>>

/**
 * Checks for an update once on launch and offers it as a bar above the page.
 *
 * The check is automatic; installing is not. downloadAndInstall() runs `pkexec dpkg -i` and the
 * app then has to relaunch, so doing it unprompted would interrupt whatever the user is in the
 * middle of — a warehouse import can run for minutes — and would pop a polkit password prompt out
 * of nowhere. One click is the whole difference, and it keeps the moment the app restarts under
 * the user's control.
 *
 * A failed check stays silent: no network, GitHub down, or a machine behind a proxy is not
 * something the user asked about at launch, and Pengaturan → Update still reports the real error
 * for anyone who goes looking.
 *
 * Deliberately mounted once, in AppShell — not per page, which would re-check on every navigation.
 */
export default function UpdateBanner() {
  const [update, setUpdate] = useState<Update | null>(null)
  const [state, setState] = useState<'idle' | 'downloading' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const found = await checkForUpdate()
        if (!cancelled && found) setUpdate(found)
      } catch {
        /* offline or unreachable — Pengaturan → Update reports it properly if asked */
      }
    })()
    return () => { cancelled = true }
  }, [])

  if (!update || dismissed) return null

  async function handleInstall() {
    if (!update) return
    setState('downloading')
    setError(null)
    try {
      await update.downloadAndInstall()
      await relaunch()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setState('error')
    }
  }

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 12, padding: '10px 24px', flexShrink: 0,
      background: 'var(--color-primary-subtle)', borderBottom: '1px solid var(--color-border)',
      color: 'var(--color-primary)', fontSize: 13,
    }}>
      <Download size={15} style={{ flexShrink: 0 }} />
      <span style={{ flex: 1, minWidth: 0 }}>
        {state === 'downloading'
          ? `Mengunduh v${update.version}... aplikasi akan restart sendiri setelah selesai.`
          : state === 'error'
            ? `Gagal update: ${error}`
            : `Update v${update.version} tersedia.`}
      </span>
      {state !== 'downloading' && (
        <button onClick={handleInstall} style={{
          height: 32, padding: '0 14px', borderRadius: 9, border: 'none', flexShrink: 0,
          background: 'var(--color-primary)', color: '#fff', fontSize: 12, fontWeight: 700,
          cursor: 'pointer', fontFamily: 'inherit',
        }}>
          {state === 'error' ? 'Coba Lagi' : 'Update Sekarang'}
        </button>
      )}
      <button onClick={() => setDismissed(true)} title="Nanti saja" style={{
        width: 30, height: 30, borderRadius: 8, border: 'none', background: 'transparent', flexShrink: 0,
        color: 'var(--color-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
      }}><X size={15} /></button>
    </div>
  )
}
