// Service worker FairTrack: syarat PWA bisa di-install, plus cache aset statis.
// Data (/api, /mcp, /sanctum) selalu langsung ke server dan tidak pernah disimpan di cache.
const CACHE = 'fairtrack-shell-v1'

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
