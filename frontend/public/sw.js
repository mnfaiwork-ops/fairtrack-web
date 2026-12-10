// Service worker FairTrack: syarat PWA bisa di-install, plus cache aset statis.
// Data (/api, /mcp, /sanctum) selalu langsung ke server dan tidak pernah disimpan di cache.
const CACHE = 'fairtrack-shell-v2'

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key)
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  // Halaman: selalu ambil versi terbaru; versi tersimpan hanya dipakai saat offline.
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req)
        if (res.ok) (await caches.open(CACHE)).put('/', res.clone())
        return res
      } catch {
        return (await caches.match('/')) || Response.error()
      }
    })())
    return
  }

  // Aset build bernama hash dan ikon: aman diambil dari cache.
  if (url.pathname.startsWith('/app/assets/') || url.pathname.startsWith('/app/pwa/')) {
    event.respondWith((async () => {
      const hit = await caches.match(req)
      if (hit) return hit
      const res = await fetch(req)
      if (res.ok) (await caches.open(CACHE)).put(req, res.clone())
      return res
    })())
  }
})

// Notifikasi browser (Web Push) dari fairtrack:push-notify. Payload: { title, body, url, tag, urgent }.
self.addEventListener('push', event => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { data = { title: 'FairTrack', body: event.data ? event.data.text() : '' } }
  const title = data.title || 'FairTrack'
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    tag: data.tag || undefined,
    renotify: Boolean(data.tag),
    requireInteraction: Boolean(data.urgent),
    icon: '/app/pwa/icon-192.png',
    badge: '/app/pwa/icon-192.png',
    data: { url: data.url || '/' },
  }))
})

// Klik notifikasi: pakai tab FairTrack yang sudah terbuka kalau ada, kalau tidak buka tab baru.
self.addEventListener('notificationclick', event => {
  event.notification.close()
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const tab of tabs) {
      if (new URL(tab.url).origin === self.location.origin && 'focus' in tab) {
        await tab.focus()
        if ('navigate' in tab) return tab.navigate(target)
        return
      }
    }
    return self.clients.openWindow(target)
  })())
})
