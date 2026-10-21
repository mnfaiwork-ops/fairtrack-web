import { getDB } from './db'
import { addCsNewMapping, getCsNewMappings } from './csManagementQueries'

// The CS New → CS Retention pairings the retention lead maintains, as of 2026-09-01.
//
// Both sides are stored EXACTLY as they appear in the database, not as the team's nicknames:
// `csNewName` must equal `orders.cs_new_name` (which the warehouse file writes verbatim, including
// the shared-account "Nama A & Nama B" form), and `csRetentionName` must equal
// `orders.cs_retention_name` (which is what Monitor CS filters on). A nickname like "Dilla" or
// "Tia" joins to nothing on either column, which is how the mapping table ended up empty the
// first time round — see csManagementQueries.getCsNewNameOptions.
//
// This is a starting point, not a lock: pairings get reshuffled, so Pengaturan → Mapping CS New
// stays the source of truth and applying this preset never overwrites a pairing already set there.
export interface CsPairingPreset {
  brand: 'amura' | 'reglow'
  csRetentionName: string
  csNewNames: string[]
}

export const CS_PAIRING_PRESETS: CsPairingPreset[] = [
  // Amura — nicknames from the lead's list in brackets.
  { brand: 'amura', csRetentionName: 'Siti Asiah', csNewNames: ['Herni Dwi Yanti & Siti Nur Fadillah', 'Nabila Priscilia Suhendar & Jahrotunnisa'] }, // Asiah ← Herni & Dilla + Nabilla & Jahro
  { brand: 'amura', csRetentionName: 'Dwi Lestari', csNewNames: ['Euis Malihatusolihah & Devina Anggraini Putri'] }, // Dwi ← Euis & Devina
  { brand: 'amura', csRetentionName: 'Maudy Fitri Fazriani', csNewNames: ['Siti Ulfa Fatimah'] }, // Maudy ← Ulfa
  { brand: 'amura', csRetentionName: 'Melisa', csNewNames: ['Futri Luluil Maknun'] }, // Melisa ← Lulu
  { brand: 'amura', csRetentionName: 'Nurul Khadijah', csNewNames: ['Eliyana & Rossita Septiyani', 'Nur Aeni'] }, // Nurul ← Eliyana & Rossita + Nur Aeni
  { brand: 'amura', csRetentionName: 'Putri Fauziah', csNewNames: ['Femi Nurliana & Manasalwa'] }, // Putri Fauziah ← Femi & Salwa
  { brand: 'amura', csRetentionName: 'Fetiya Rahmawati', csNewNames: ['Agnes'] }, // Tia ← Agnes

  // Reglow.
  { brand: 'reglow', csRetentionName: 'CS Dilla', csNewNames: ['Siti Salamah'] },
  { brand: 'reglow', csRetentionName: 'CS Indah', csNewNames: ['Arliane Gentari'] },
  { brand: 'reglow', csRetentionName: 'Agita', csNewNames: ['Riana Desvira'] }, // Gita ← Riana
  { brand: 'reglow', csRetentionName: 'CS Rizka', csNewNames: ['Tri Rahayu Widayanti'] }, // Rizka ← Tri
  { brand: 'reglow', csRetentionName: 'CS Regina', csNewNames: ['CS Adha', 'Susi Rahmawati'] },
  { brand: 'reglow', csRetentionName: 'CS Sefti', csNewNames: ['Windi Nur Auwaliah'] }, // Sefti ← Windi
]

export interface PresetApplyResult {
  added: number
  /** Already mapped to somebody — left exactly as the user had set it. */
  skipped: { csNewName: string, currentOwner: string }[]
  /** In the preset but absent from `orders.cs_new_name`, so the mapping would join to nothing. */
  notInOrders: string[]
}

/**
 * Writes any preset pairing that is not already mapped.
 *
 * Existing pairings win: `addCsNewMapping` deactivates a CS-New's previous owner when it writes,
 * so blindly replaying the preset would silently undo hand-made reassignments. The point of the
 * button is "fill in what's missing", not "reset to my defaults".
 */
export async function applyCsPairingPresets(): Promise<PresetApplyResult> {
  const existing = await getCsNewMappings()
  const owner = new Map(existing.map(m => [m.cs_new_name, m.cs_retention_name]))

  const known = new Set(
    (await getDB().select<{ name: string }[]>(
      `SELECT DISTINCT cs_new_name AS name FROM orders WHERE cs_new_name IS NOT NULL AND TRIM(cs_new_name) != ''`
    )).map(r => r.name)
  )

  const result: PresetApplyResult = { added: 0, skipped: [], notInOrders: [] }
  for (const preset of CS_PAIRING_PRESETS) {
    for (const csNewName of preset.csNewNames) {
      const currentOwner = owner.get(csNewName)
      if (currentOwner !== undefined) {
        // Silent no-op when it already points where the preset wants it; only a genuine difference
        // is worth reporting back.
        if (currentOwner !== preset.csRetentionName) result.skipped.push({ csNewName, currentOwner })
        continue
      }
      if (!known.has(csNewName)) result.notInOrders.push(csNewName)
      await addCsNewMapping(csNewName, preset.csRetentionName, preset.brand)
      result.added++
    }
  }
  return result
}
