import { getConfig, setConfig } from './db'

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
  const stored = await getConfig('active_brand')
  activeBrand = stored === 'amura' || stored === 'reglow' ? stored : null
  loaded = true
  notify()
  return activeBrand
}

export async function setActiveBrand(brand: Brand): Promise<void> {
  await setConfig('active_brand', brand)
  activeBrand = brand
  loaded = true
  notify()
}
