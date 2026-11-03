import { appConfigDir, join } from '@tauri-apps/api/path'
import { exists, readTextFile, writeTextFile } from '@tauri-apps/plugin-fs'
import type { Brand } from './brandStore'

// Kept out of the database on purpose: Lead-to-Lead transfer ships the whole .db to other installs.
export type KirimdevKeys = Partial<Record<Brand, string>>

const KEY_PATTERN = /^kdv_live_[A-Za-z0-9_-]{24}$/

async function keyFilePath(): Promise<string> {
  return join(await appConfigDir(), 'kirimdev.json')
}

export function isValidKirimdevKey(key: string): boolean {
  return KEY_PATTERN.test(key)
}

// Baked into the installer by the release workflow (repo secrets KIRIMDEV_KEY_AMURA / _REGLOW), so a
// fresh install syncs without setup. Fai chose this on 2026-10-28 knowing the installers are public.
const BUILT_IN_KEYS: Record<Brand, string | undefined> = {
  amura: import.meta.env.VITE_KIRIMDEV_KEY_AMURA,
  reglow: import.meta.env.VITE_KIRIMDEV_KEY_REGLOW,
}

export function builtInKirimdevKey(brand: Brand): string | undefined {
  const key = BUILT_IN_KEYS[brand]
  return key && isValidKirimdevKey(key) ? key : undefined
}

/** The key each brand syncs with: one saved on this computer wins over the built-in one. */
export async function loadKirimdevKeys(): Promise<KirimdevKeys> {
  const saved = await loadSavedKirimdevKeys()
  const keys: KirimdevKeys = {}
  for (const brand of ['amura', 'reglow'] as const) {
    const key = saved[brand] ?? builtInKirimdevKey(brand)
    if (key) keys[brand] = key
  }
  return keys
}

/** Only the keys saved on this computer in Pengaturan. */
export async function loadSavedKirimdevKeys(): Promise<KirimdevKeys> {
  const path = await keyFilePath()
  if (!(await exists(path))) return {}
  try {
    const parsed = JSON.parse(await readTextFile(path)) as Record<string, unknown>
    const keys: KirimdevKeys = {}
    for (const brand of ['amura', 'reglow'] as const) {
      const v = parsed[brand]
      if (typeof v === 'string' && isValidKirimdevKey(v)) keys[brand] = v
    }
    return keys
  } catch {
    return {}
  }
}

/** Saves one brand's key, or removes it when `key` is null. */
export async function saveKirimdevKey(brand: Brand, key: string | null): Promise<void> {
  if (key !== null && !isValidKirimdevKey(key)) throw new Error('Format API key tidak valid (harus kdv_live_ + 24 karakter).')
  const keys = await loadSavedKirimdevKeys()
  if (key === null) delete keys[brand]
  else keys[brand] = key
  await writeTextFile(await keyFilePath(), JSON.stringify(keys, null, 2), { mode: 0o600 })
}

export function maskKey(key: string): string {
  return `kdv_live_••••${key.slice(-4)}`
}
