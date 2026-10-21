import { getDB } from './db'

export interface CsUser {
  id: number
  name: string
  username: string
  role: 'lead' | 'retention'
  brand: string | null
  is_active: number
  created_at: string
}

export interface NewCsUser {
  name: string
  username: string
  passwordHash: string
  role: 'lead' | 'retention'
  brand: string | null
}

export async function getCsUsers(): Promise<CsUser[]> {
  return getDB().select<CsUser[]>('SELECT id, name, username, role, brand, is_active, created_at FROM cs_users ORDER BY name')
}

export async function createCsUser(data: NewCsUser): Promise<void> {
  await getDB().execute(
    'INSERT INTO cs_users (name, username, password_hash, role, brand) VALUES ($1,$2,$3,$4,$5)',
    [data.name, data.username, data.passwordHash, data.role, data.brand]
  )
}

export async function setCsUserActive(id: number, isActive: boolean): Promise<void> {
  await getDB().execute('UPDATE cs_users SET is_active=$1 WHERE id=$2', [isActive ? 1 : 0, id])
}

export interface CsNewMapping {
  id: number
  cs_new_name: string
  cs_retention_name: string
  brand: string | null
  is_active: number
}

/**
 * Pass a brand to list only that workspace's pairings; omit it to list every brand's, which is what
 * the preset pass needs. Pengaturan passes the active brand: a mapping now carries the brand of the
 * workspace it was created in, so showing the other brand's Retention CS in the same list would
 * invite adding a CS New to a card that belongs to a brand the row will not be written under.
 */
export async function getCsNewMappings(brand?: string | null): Promise<CsNewMapping[]> {
  const cols = 'id, cs_new_name, cs_retention_name, brand, is_active'
  const order = 'ORDER BY cs_retention_name, cs_new_name'
  return brand
    ? getDB().select<CsNewMapping[]>(`SELECT ${cols} FROM cs_new_mappings WHERE is_active=1 AND brand=$1 ${order}`, [brand])
    : getDB().select<CsNewMapping[]>(`SELECT ${cols} FROM cs_new_mappings WHERE is_active=1 ${order}`)
}

/**
 * A CS-New belongs to exactly one Retention CS at a time, so assigning one to a new partner
 * deactivates whatever active mapping it had before — pairings are expected to be reassigned as
 * the teams shuffle, and that is a move, not an addition.
 *
 * This is enforced here rather than by a UNIQUE index because every CS-attribution query reads
 * the mapping through an uncorrelated scalar subquery: two active rows for one `cs_new_name`
 * would make it return an arbitrary one, so the same CS-New could resolve to different owners in
 * different queries and split a cohort non-deterministically. The table has no unique constraint
 * (db.ts:289) and rows are only ever soft-deleted, so historical rows stay readable.
 *
 * The placeholder row Pengaturan inserts to create an empty Retention CS is exempt: it is a
 * sentinel, not a real pairing, and several of them must be able to coexist.
 */
const CS_NEW_PLACEHOLDER = '(belum ada CS New)'

export async function addCsNewMapping(csNewName: string, csRetentionName: string, brand: string | null): Promise<void> {
  const d = getDB()
  const name = csNewName.trim()
  if (name !== CS_NEW_PLACEHOLDER) {
    await d.execute('UPDATE cs_new_mappings SET is_active=0 WHERE cs_new_name=$1 AND is_active=1', [name])
  }
  await d.execute(
    'INSERT INTO cs_new_mappings (cs_new_name, cs_retention_name, brand) VALUES ($1,$2,$3)',
    [name, csRetentionName.trim(), brand]
  )
}

export async function removeCsNewMapping(id: number): Promise<void> {
  await getDB().execute('UPDATE cs_new_mappings SET is_active=0 WHERE id=$1', [id])
}

export interface CsNewNameOption { name: string, orderCount: number, isMapped: boolean }

/**
 * The CS-New names that actually appear in imported orders, newest-volume first.
 *
 * Every CS-attribution query in the app joins `cs_new_mappings.cs_new_name = orders.cs_new_name`
 * on exact string equality, and the warehouse file writes that column verbatim — including the
 * shared-account form "Nama A & Nama B". Typing a mapping by hand therefore silently produces a
 * row that matches nothing, which is what left every pairing unresolved. Offering the real values
 * to pick from is what keeps a mapping joinable.
 */
/**
 * Scoped to a brand when one is given, for the same reason as getCsNewMappings: the picker exists to
 * offer names that really occur in orders, and a name from the other brand's orders can never match
 * a mapping written under this one.
 */
export async function getCsNewNameOptions(brand?: string | null): Promise<CsNewNameOption[]> {
  const where = brand
    ? `o.cs_new_name IS NOT NULL AND TRIM(o.cs_new_name) != '' AND o.brand = $1`
    : `o.cs_new_name IS NOT NULL AND TRIM(o.cs_new_name) != ''`
  const sql =
    `SELECT o.cs_new_name AS name, COUNT(*) AS order_count,
            EXISTS(SELECT 1 FROM cs_new_mappings m WHERE m.cs_new_name = o.cs_new_name AND m.is_active = 1) AS mapped
     FROM orders o
     WHERE ${where}
     GROUP BY o.cs_new_name
     ORDER BY order_count DESC`
  const rows = brand
    ? await getDB().select<{ name: string, order_count: number, mapped: number }[]>(sql, [brand])
    : await getDB().select<{ name: string, order_count: number, mapped: number }[]>(sql)
  return rows.map(r => ({ name: r.name, orderCount: r.order_count, isMapped: r.mapped === 1 }))
}
