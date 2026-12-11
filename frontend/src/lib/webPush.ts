// Notifikasi browser (Web Push), khusus web. Server mengirim lewat fairtrack:push-notify;
// di sini hanya alur izin dan langganan per perangkat.
import { api } from '../web/api'

export type PushState =
  | 'loading'
  | 'unsupported'    // browser tidak punya Push API
  | 'needs_install'  // iPhone/iPad: Web Push hanya jalan dari aplikasi yang dipasang ke layar utama
  | 'server_off'     // kunci VAPID belum disetel di server
  | 'denied'         // izin diblokir di pengaturan browser
  | 'off'            // belum dinyalakan di perangkat ini
  | 'on'

interface PushConfig { enabled: boolean, public_key: string | null, devices: number }

function isIos(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

export function isStandalonePwa(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true
}

function isStandalone(): boolean {
  return isStandalonePwa()
}

function supported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/')
  if (existing) return existing
  await navigator.serviceWorker.register('/sw.js')
  return navigator.serviceWorker.ready
}

function keyToBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4)
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

let cachedConfig: PushConfig | null = null
async function config(): Promise<PushConfig> {
  cachedConfig ??= await api.get<PushConfig>('/push/config')
  return cachedConfig
}

export async function getPushState(): Promise<PushState> {
  if (!supported()) return isIos() && !isStandalone() ? 'needs_install' : 'unsupported'
  let cfg: PushConfig
  try { cfg = await config() } catch { return 'server_off' }
  if (!cfg.enabled || !cfg.public_key) return 'server_off'
  if (Notification.permission === 'denied') return 'denied'
  if (Notification.permission !== 'granted') return 'off'
  const reg = await navigator.serviceWorker.getRegistration('/')
  const sub = reg ? await reg.pushManager.getSubscription() : null
  if (!sub) return 'off'
  // Langganan perangkat ini dikirim ulang supaya server tetap punya data terbaru.
  await api.post('/push/subscribe', sub.toJSON()).catch(() => {})
  return 'on'
}

/** Minta izin lalu daftarkan perangkat ini. Harus dipanggil dari klik pengguna. */
export async function enablePush(): Promise<PushState> {
  const cfg = await config()
  if (!cfg.enabled || !cfg.public_key) return 'server_off'
  const permission = await Notification.requestPermission()
  if (permission === 'denied') return 'denied'
  if (permission !== 'granted') return 'off'
  const reg = await registration()
  const sub = (await reg.pushManager.getSubscription())
    ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(cfg.public_key) })
  await api.post('/push/subscribe', sub.toJSON())
  return 'on'
}

export async function disablePush(): Promise<PushState> {
  const reg = await navigator.serviceWorker.getRegistration('/')
  const sub = reg ? await reg.pushManager.getSubscription() : null
  if (sub) {
    await api.post('/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {})
    await sub.unsubscribe().catch(() => false)
  }
  return 'off'
}

export async function sendTestPush(): Promise<boolean> {
  const res = await api.post<{ ok: boolean }>('/push/test', {})
  return res.ok
}

const DISMISS_KEY = 'ft-push-prompt-dismissed-until'
export function promptDismissed(): boolean {
  return Number(localStorage.getItem(DISMISS_KEY) || 0) > Date.now()
}
export function dismissPrompt(days = 7): void {
  localStorage.setItem(DISMISS_KEY, String(Date.now() + days * 86_400_000))
}
