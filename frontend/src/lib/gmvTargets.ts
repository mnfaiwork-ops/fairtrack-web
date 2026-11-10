import { getDB, setConfig } from './db'
import { api } from '../web/api'
import type { GmvBasis } from './gmvValue'
import { KPI_JUNE_CS_TARGETS, KPI_SEED_MONTH, REGLOW_TEAM_TARGET_SEED, FINANCE_CS_TARGETS, FINANCE_CS_TARGETS_MONTH } from './targetCompare'

export type TargetBrand = 'amura' | 'reglow'
const BRANDS: TargetBrand[] = ['amura', 'reglow']

const BASIS_KEY = 'gmv_basis'

export async function getGmvBasis(): Promise<GmvBasis> {
  const rows = await getDB().select<{ value: string }[]>(`SELECT value FROM app_config WHERE key = $1`, [BASIS_KEY])
  return rows[0]?.value === 'omzet' ? 'omzet' : 'finance'
}

export async function setGmvBasis(basis: GmvBasis): Promise<void> {
  await setConfig(BASIS_KEY, basis)
}

export interface GmvTargetRow { brand: TargetBrand, month: string, amount: number }

export async function getGmvTargetsForYear(year: number): Promise<GmvTargetRow[]> {
  return getDB().select<GmvTargetRow[]>(
    `SELECT brand, month, amount FROM gmv_targets WHERE month LIKE $1 ORDER BY month, brand`, [`${year}-%`]
  )
}

/** A null or non-positive amount deletes the target: "no target" is a missing row, never Rp 0. */
export async function setGmvTarget(brand: TargetBrand, month: string, amount: number | null): Promise<void> {
  await api.put('/lead/gmv-targets', { brand, month, amount })
}

/**
 * The target the Dashboard compares against. With no brand selected it is the sum of both
 * brands; `missing` names the brands with no target that month, so a half-filled sum is never
 * shown as if it were the whole.
 */
export async function getGmvTarget(brand: TargetBrand | null, month: string): Promise<{ amount: number | null, missing: TargetBrand[] }> {
  const wanted = brand ? [brand] : BRANDS
  const rows = await getDB().select<{ brand: TargetBrand, amount: number }[]>(
    `SELECT brand, amount FROM gmv_targets WHERE month = $1`, [month]
  )
  const found = rows.filter(r => wanted.includes(r.brand))
  const missing = wanted.filter(b => !found.some(r => r.brand === b))
  return { amount: found.length > 0 ? found.reduce((s, r) => s + r.amount, 0) : null, missing }
}

// ---- Target per CS (2026-10-06) ----

export interface CsTargetEntry { brand: TargetBrand, month: string, cs_name: string, amount: number }

export async function getCsTargetsForMonth(month: string, brand: TargetBrand | null = null): Promise<CsTargetEntry[]> {
  return brand
    ? getDB().select<CsTargetEntry[]>(`SELECT brand, month, cs_name, amount FROM cs_targets WHERE month = $1 AND brand = $2 ORDER BY amount DESC`, [month, brand])
    : getDB().select<CsTargetEntry[]>(`SELECT brand, month, cs_name, amount FROM cs_targets WHERE month = $1 ORDER BY amount DESC`, [month])
}

/** cs_name -> month target for one month; both brands when `brand` is null (CS names do not overlap). */
export async function getCsTargetMap(month: string, brand: TargetBrand | null): Promise<Map<string, number>> {
  return new Map((await getCsTargetsForMonth(month, brand)).map(r => [r.cs_name, r.amount]))
}

/** A null or non-positive amount deletes the target. */
export async function setCsTarget(brand: TargetBrand, month: string, csName: string, amount: number | null): Promise<void> {
  await api.put('/lead/cs-targets', { brand, month, cs_name: csName, amount })
}

/** Team target per month for a set of months; both brands summed when `brand` is null. */
export async function getTeamTargetsByMonth(months: string[], brand: TargetBrand | null): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  for (const m of months) {
    const t = await getGmvTarget(brand, m)
    if (t.amount != null) out.set(m, t.amount)
  }
  return out
}

/** Per month, cs_name -> target, for every month a period touches. */
export async function getCsTargetsByMonth(months: string[], brand: TargetBrand | null): Promise<Map<string, Map<string, number>>> {
  const out = new Map<string, Map<string, number>>()
  for (const m of months) out.set(m, await getCsTargetMap(m, brand))
  return out
}

const SEED_KEY = 'cs_targets_seeded_2026_10'

/**
 * Once per database: October 2026 per-CS targets from the June KPI and Reglow's team target of
 * Rp 400 jt (Fai, 2026-10-06). The flag stops a deleted target from coming back on the next start.
 * Rows someone already entered are kept (INSERT OR IGNORE).
 */
export async function seedCsTargetsOnce(): Promise<void> {
  const d = getDB()
  const done = await d.select<{ value: string }[]>(`SELECT value FROM app_config WHERE key = $1`, [SEED_KEY])
  if (done.length > 0) return
  for (const brand of ['amura', 'reglow'] as const) {
    for (const [cs, amount] of KPI_JUNE_CS_TARGETS[brand]) {
      await d.execute(`INSERT OR IGNORE INTO cs_targets (brand, month, cs_name, amount) VALUES ($1, $2, $3, $4)`, [brand, KPI_SEED_MONTH, cs, amount])
    }
  }
  await d.execute(`INSERT OR IGNORE INTO gmv_targets (brand, month, amount) VALUES ('reglow', $1, $2)`, [KPI_SEED_MONTH, REGLOW_TEAM_TARGET_SEED])
  await d.execute(`INSERT OR REPLACE INTO app_config (key, value) VALUES ($1, $2)`, [SEED_KEY, new Date().toISOString()])
}

const FINANCE_SEED_KEY = `cs_targets_finance_${FINANCE_CS_TARGETS_MONTH.replace('-', '_')}`

/**
 * Once per database: the November 2026 per-CS targets on the Finance basis (targetCompare
 * FINANCE_CS_TARGETS). They replace any November row already there, because they are the official
 * split; an edit made afterwards in Pengaturan stays. The To Do file carries them to each CS.
 */
export async function seedFinanceCsTargetsOnce(): Promise<void> {
  const d = getDB()
  const done = await d.select<{ value: string }[]>(`SELECT value FROM app_config WHERE key = $1`, [FINANCE_SEED_KEY])
  if (done.length > 0) return
  for (const brand of ['amura', 'reglow'] as const) {
    for (const [cs, amount] of FINANCE_CS_TARGETS[brand]) {
      await d.execute(`DELETE FROM cs_targets WHERE brand = $1 AND month = $2 AND lower(trim(cs_name)) = lower($3)`, [brand, FINANCE_CS_TARGETS_MONTH, cs])
      await d.execute(`INSERT INTO cs_targets (brand, month, cs_name, amount) VALUES ($1, $2, $3, $4)`, [brand, FINANCE_CS_TARGETS_MONTH, cs, amount])
    }
  }
  await d.execute(`INSERT OR REPLACE INTO app_config (key, value) VALUES ($1, $2)`, [FINANCE_SEED_KEY, new Date().toISOString()])
}
