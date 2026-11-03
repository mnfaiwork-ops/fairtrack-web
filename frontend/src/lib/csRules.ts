import { getDB } from './db'

// The retention roster used to be a hardcoded six-name set here, which meant adding a CS required
// a release — and an amura order was classified as retention on `Leads = 'REPEAT'` alone, so a
// retention CS handling an order that carried an acquisition Leads value (Tiktok BHM, Meta PRD,
// MO PRD, Meta KCT) was written into cs_new_name instead. 18 orders were affected as of
// 2026-09-03, which was enough to render a retention CS as a CS New in Konversi Repeat.
//
// cs_new_mappings is the same table Pengaturan > "Mapping CS New" already edits, so the roster now
// moves with the pairings the user maintains rather than with the source code.
export type RetentionRoster = Map<string, Set<string>>

export async function loadRetentionRoster(): Promise<RetentionRoster> {
  // Two sources, unioned per brand.
  //
  // (1) cs_new_mappings - the pairings the user maintains in Pengaturan.
  //
  // (2) The retention names already stored on orders. Without this the roster is only ever as
  // current as the mapping table, and removing one pairing takes its CS off the roster entirely -
  // which matters because loadRetentionRoster() also feeds parseWarehouseFile(). The guard in
  // reclassifyOrderCsSplit() protects rows that are ALREADY attributed, but nothing protected the
  // next import: every new order that CS handled was written straight to cs_new_name, outside the
  // revenue scope, and the reclassify pass could not repair it (the stored value already equals the
  // recomputed one, so the guard is never reached). 5 of 6 reglow retention CS hang on exactly one
  // pairing row, so one ordinary reassignment in Pengaturan was enough to start the leak.
  //
  // A CS who has ever been credited with retention orders in a brand therefore stays on that
  // brand's roster. This is the same principle the reclassify guard already applies - roster
  // absence is not positive evidence that an attribution is wrong - just applied at import time,
  // and it covers amura too, which the parser-side guard never did.
  //
  // Combined "A & B" handles are excluded. amura's stored cs_retention_name holds them
  // ('Putri Fauziah & Melisa', 3,713 orders) while cs_new_mappings stores single names, so folding
  // them in would move 5,936 amura orders / Rp 1.06 B into the revenue scope on the next launch.
  // They are unmatchable by the roster by construction; amura's `leads` signal covers those rows.
  //
  // Measured on the 2026-09-04 snapshot: this adds exactly one name (reglow 'Maudy Fitri
  // Fazriani', whose single order is already attributed) and moves 0 rows / Rp 0 in both brands.
  //
  // Source (2) leaks the other way too, so a name mapped as a CS New in the same brand never joins
  // the roster. One 2023 amura order by "CS EUIS" carried Leads = REPEAT, the leads rule stored it as
  // retention, and from then on (2) put "cs euis" on the roster. When the warehouse started writing
  // Team New as "CS <first name>" on 31 Oct 2026, every "CS Euis" order was classified as retention
  // and she showed up as her own bar in Breakdown per CS (41 orders by 2 Nov 2026).
  const rows = await getDB().select<{ brand: string | null, cs_retention_name: string | null }[]>(
    `SELECT brand, cs_retention_name FROM (
       SELECT brand, cs_retention_name FROM cs_new_mappings WHERE is_active = 1
       UNION
       SELECT brand, cs_retention_name FROM orders
       WHERE brand IS NOT NULL AND cs_retention_name IS NOT NULL
         AND TRIM(cs_retention_name) <> '' AND cs_retention_name NOT LIKE '%&%'
     ) r
     WHERE NOT EXISTS (
       SELECT 1 FROM cs_new_mappings m
       WHERE m.is_active = 1 AND m.brand = r.brand
         AND LOWER(TRIM(m.cs_new_name)) = LOWER(TRIM(r.cs_retention_name))
     )`
  )
  const roster: RetentionRoster = new Map()
  for (const r of rows) {
    // Emptiness is tested AFTER trimming, so a whitespace-only cs_retention_name never lands in the
    // Set as '' and matches every order whose cs_raw is blank.
    //
    // This is defensive, not a repair: such a match could not actually move an order between
    // columns. For a blank cs_raw both branches in reclassifyOrderCsSplit() produce null
    // (`csNew = retention ? null : (csRaw || null)` and `csRetention = retention ? (csRaw || null)
    // : null`), and parseWarehouseFile() computes it identically — so the observable outcome is the
    // same either way. An earlier version of this comment claimed those rows were "silently moved
    // into the revenue scope"; that consequence does not exist. Keep the guard anyway: it is what
    // lets the verify script's TRIM(...)<>'' clause be a true mirror of this function.
    const name = (r.cs_retention_name ?? '').trim().toLowerCase()
    if (!r.brand || !name) continue
    let set = roster.get(r.brand)
    if (!set) { set = new Set(); roster.set(r.brand, set) }
    set.add(name)
  }
  return roster
}

// Brands whose retention split has NO signal other than the roster.
//
// For these, roster ABSENCE is not positive evidence that a stored attribution was wrong — it is
// equally consistent with the roster itself having been edited (a pairing reassigned or removed in
// Pengaturan soft-deletes the row that put that CS on the roster). Since cs_retention_name IS the
// revenue scope, treating absence as evidence lets one Pengaturan click null out a whole retention
// CS's revenue on the next launch. reclassifyOrderCsSplit() therefore never clears a non-null
// cs_retention_name for a roster-only brand; see the guard there.
//
// Amura is deliberately NOT roster-only: `leads` is an independent column stored on the order
// itself, not derived from cs_new_mappings, so amura keeps full two-way correction.
//
// That rationale covers amura rows that are retention BY LEADS. It does not cover amura rows that
// are retention by a roster hit alone — 18 orders / Rp 5,470,332 as of 2026-09-04 — whose stored
// attribution is not re-derivable once the pairing behind it is removed, and which this guard does
// not protect. What protects them is loadRetentionRoster() keeping any CS with historical
// retention orders on the roster, not this function. Do not read "amura keeps two-way correction"
// as "amura is structurally immune".
export function isRosterOnlyBrand(brand: string | null): boolean {
  return brand === 'reglow'
}

// Whether this order is a repeat-customer purchase (drives onboarding vs follow_ups table).
export function isRepeatLeads(leads: string | null, brand: string | null): boolean {
  const v = (leads ?? '').trim().toUpperCase()
  if (brand === 'reglow') return v === 'RO'
  return v === 'REPEAT'
}

// Whether the handling CS (cs_raw) is on the retention team (drives cs_new_name vs
// cs_retention_name). The roster is the primary signal for both brands. The Leads value is an
// ADDITIONAL signal for amura only, where the roster cannot cover combined "A & B" handles; reglow
// keeps its long-standing roster-only rule.
//
// A null brand no longer falls through to the amura rule. Brand is resolved from the row's own SKU
// (parser.ts detectBrand), and when it cannot be resolved there is no basis for applying one
// brand's convention to the row — such a row is left unclassified for redetectOrderBrands() and
// reclassifyOrderCsSplit() to revisit once its brand is known.
export function isRetentionRow(
  leads: string | null,
  brand: string | null,
  csRaw: string | null,
  roster: RetentionRoster,
): boolean {
  if (!brand) return false
  if (roster.get(brand)?.has((csRaw ?? '').trim().toLowerCase())) return true
  // Reglow classifies by WHO handled the order, not by what kind of lead it was: its roster is
  // authoritative (9,708 of 9,729 RO orders are already handled by a roster CS), and an acquisition
  // CS who happens to take an RO lead is still an acquisition CS. Falling through to the leads
  // signal here would move 21 orders into cs_retention_name - and so into the revenue scope - on a
  // rule this file had already rejected on purpose.
  if (isRosterOnlyBrand(brand)) return false
  // Amura must keep the leads signal: cs_raw there carries combined handles ("Putri Fauziah &
  // Melisa", 33,763 amura orders contain '&') while cs_new_mappings stores single names, so an
  // exact roster match can never cover them. 3,714 amura orders are retention by leads alone.
  return isRepeatLeads(leads, brand)
}
