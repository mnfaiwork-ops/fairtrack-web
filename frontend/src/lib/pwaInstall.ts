// Tombol "Pasang aplikasi": browser Chromium mengirim beforeinstallprompt sekali, sering sebelum
// halaman login dirender, jadi event ditangkap di sini sejak awal lalu dibaca lewat hook.
import { useEffect, useState } from 'react'

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: InstallPromptEvent | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(fn => fn())

export function initPwa(): void {
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault()
    deferred = e as InstallPromptEvent
    notify()
  })
  window.addEventListener('appinstalled', () => { deferred = null; notify() })
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}) })
  }
}

function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true
}

/** canInstall: tombol pasang bisa dipakai. iosHint: iPhone/iPad Safari, pasang lewat menu Bagikan. */
export function usePwaInstall(): { canInstall: boolean, iosHint: boolean, install: () => Promise<void> } {
  const [, force] = useState(0)
  useEffect(() => {
    const fn = () => force(n => n + 1)
    listeners.add(fn)
    return () => { listeners.delete(fn) }
  }, [])
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !isStandalone()
  return {
    canInstall: deferred !== null && !isStandalone(),
    iosHint: ios,
    install: async () => {
      if (!deferred) return
      const ev = deferred
      await ev.prompt()
      await ev.userChoice
      deferred = null
      notify()
    },
  }
}
