import { api } from '../web/api'

export type Brand = 'amura' | 'reglow'

// Module-level store (same pattern as importStore.ts) so the active workspace survives
// route navigation and is readable outside React (e.g. from AppShell and every page at once).
let activeBrand: Brand | null = null
let loaded = false
const listeners = new Set<() => void>()

function notify(): void {
  listeners.forEach(l => l())
}

export function subscribeActiveBrand(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

export function getActiveBrand(): Brand | null {
  return activeBrand
}

export async function loadActiveBrand(): Promise<Brand | null> {
  if (loaded) return activeBrand
  // Web: workspace aktif per akun (user_preferences), bukan app_config yang dipakai bersama.
  const stored = (await api.get<{ value: string | null }>('/me/preferences/active_brand')).value
  activeBrand = stored === 'amura' || stored === 'reglow' ? stored : null
  loaded = true
  notify()
  return activeBrand
}

export async function setActiveBrand(brand: Brand): Promise<void> {
  await api.put('/me/preferences/active_brand', { value: brand })
  activeBrand = brand
  loaded = true
  notify()
}

/** Web: dipanggil saat logout, supaya akun berikutnya di browser yang sama memuat pilihannya sendiri. */
export function resetActiveBrand(): void {
  activeBrand = null
  loaded = false
  notify()
}
