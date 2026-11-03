import { getDB } from './db'
import { normalizePhone } from './parser'
import type { Brand } from './brandStore'
import { loadKirimdevKeys } from './kirimdevKeys'
import { templateMatchKey, templateShingles, matchTemplate } from './kirimdevMatch'
import {
  listAccounts, listBroadcasts, listBroadcastRecipients, listConversations, listMessages, listTemplates,
  type KdAccount, type KdBroadcast, type KdConversation, type KdMessage, type KdTemplate,
} from './kirimdevApi'

// Message status keeps moving after the first pull (sent → delivered → read), so every run re-reads this window.
const STATUS_REFRESH_DAYS = 7
const AUTO_SYNC_MS = 15 * 60 * 1000
const CHUNK = 500

export interface KirimdevAccountResult {
  phoneNumberId: string
  csName: string
  messages: number
  conversations: number
  templates: number
  blastsTagged: number
  error: string | null
}

export interface KirimdevBrandResult {
  brand: Brand
  accounts: KirimdevAccountResult[]
  broadcasts: number
  broadcastRecipients: number
  error: string | null
  broadcastError: string | null
}

export interface KirimdevSyncStatus {
  running: boolean
  lastFinishedAt: string | null
  lastResults: KirimdevBrandResult[]
}

let status: KirimdevSyncStatus = { running: false, lastFinishedAt: null, lastResults: [] }
const listeners = new Set<() => void>()
let inFlight: Promise<KirimdevBrandResult[]> | null = null

function setStatus(next: Partial<KirimdevSyncStatus>) {
  status = { ...status, ...next }
  listeners.forEach(l => l())
}

export function getKirimdevSyncStatus(): KirimdevSyncStatus {
  return status
}

export function subscribeKirimdevSync(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

/** "Cs Amura Tia" → "Tia", "Asiah Beauty Consultan Amura" → "Asiah". */
export function csNameFromAccount(name: string | null): string {
  const rest = (name ?? '').split(/\s+/).filter(w => !/^(cs|amura|reglow|beauty|consultan|consultant)$/i.test(w))
  return rest.join(' ') || (name ?? '')
}

function nowIso(): string {
  return new Date().toISOString()
}

async function upsertChunked(table: string, cols: string[], conflict: string, update: string, rows: unknown[][]) {
  const d = getDB()
  for (let start = 0; start < rows.length; start += CHUNK) {
    const chunk = rows.slice(start, start + CHUNK)
    const values: unknown[] = []
    const tuples = chunk.map(row => {
      const base = values.length
      values.push(...row)
      return `(${row.map((_, i) => `$${base + i + 1}`).join(',')})`
    })
    await d.execute(
      `INSERT INTO ${table} (${cols.join(',')}) VALUES ${tuples.join(',')} ON CONFLICT(${conflict}) DO UPDATE SET ${update}`,
      values
    )
  }
}

async function getHighWater(phoneNumberId: string, resource: string): Promise<string | null> {
  const rows = await getDB().select<{ high_water: string | null }[]>(
    'SELECT high_water FROM kirimdev_sync_state WHERE phone_number_id=$1 AND resource=$2', [phoneNumberId, resource]
  )
  return rows[0]?.high_water ?? null
}

async function setSyncState(phoneNumberId: string, resource: string, highWater: string | null, error: string | null) {
  await getDB().execute(
    `INSERT INTO kirimdev_sync_state (phone_number_id, resource, high_water, last_run_at, last_error) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT(phone_number_id, resource) DO UPDATE SET
       high_water=COALESCE(excluded.high_water, kirimdev_sync_state.high_water),
       last_run_at=excluded.last_run_at, last_error=excluded.last_error`,
    [phoneNumberId, resource, highWater, nowIso(), error]
  )
}

async function loadCustomerByPhone(): Promise<Map<string, number>> {
  const rows = await getDB().select<{ id: number, customer_phone: string }[]>('SELECT id, customer_phone FROM customers WHERE customer_phone IS NOT NULL')
  return new Map(rows.map(r => [normalizePhone(r.customer_phone), r.id]))
}

async function syncAccounts(brand: Brand, accounts: KdAccount[]) {
  const syncedAt = nowIso()
  const rows = accounts.filter(a => a.phone_number_id).map(a => [
    a.phone_number_id, brand, a.phone_number, a.name, csNameFromAccount(a.name), a.status, syncedAt,
  ])
  // cs_name is only parsed the first time so a later manual correction survives the next sync.
  await upsertChunked('kirimdev_accounts',
    ['phone_number_id', 'brand', 'phone_number', 'account_name', 'cs_name', 'status', 'synced_at'],
    'phone_number_id',
    'brand=excluded.brand, phone_number=excluded.phone_number, account_name=excluded.account_name, status=excluded.status, synced_at=excluded.synced_at',
    rows)
}

async function syncTemplates(brand: Brand, apiKey: string, pnid: string): Promise<number> {
  const all: KdTemplate[] = []
  for await (const page of listTemplates(apiKey, pnid)) all.push(...page)
  const d = getDB()
  const before = await d.select<{ name: string, language: string, match_key: string | null }[]>(
    'SELECT name, language, match_key FROM kirimdev_templates WHERE phone_number_id=$1', [pnid])
  const oldKeys = new Map(before.map(t => [`${t.name}|${t.language}`, t.match_key]))
  const rows = all.map(t => [pnid, t.name, t.language, brand, t.status, t.category, t.content, templateMatchKey(t.content), t.created_at])
  await upsertChunked('kirimdev_templates',
    ['phone_number_id', 'name', 'language', 'brand', 'status', 'category', 'content', 'match_key', 'created_at'],
    'phone_number_id, name, language',
    'brand=excluded.brand, status=excluded.status, category=excluded.category, content=excluded.content, match_key=excluded.match_key, created_at=excluded.created_at',
    rows)
  // A new or edited template may match messages already looked at, so those get checked again.
  const changed = all.some(t => oldKeys.get(`${t.name}|${t.language}`) !== templateMatchKey(t.content))
  if (changed) await d.execute('UPDATE kirimdev_messages SET template_checked=0 WHERE phone_number_id=$1 AND template_name IS NULL', [pnid])
  return all.length
}

/** Tags outbound messages that carry a template body; returns how many were newly tagged. */
async function matchTemplates(pnid: string): Promise<number> {
  const d = getDB()
  const templates = (await d.select<{ name: string, content: string }[]>(
    'SELECT name, content FROM kirimdev_templates WHERE phone_number_id=$1 AND match_key IS NOT NULL', [pnid]
  )).map(t => ({ name: t.name, shingles: templateShingles(t.content) }))
  const pending = await d.select<{ id: string, content: string | null }[]>(
    `SELECT id, content FROM kirimdev_messages
     WHERE phone_number_id=$1 AND direction='outbound' AND COALESCE(template_checked,0)=0`, [pnid])
  let tagged = 0
  for (let start = 0; start < pending.length; start += CHUNK) {
    const chunk = pending.slice(start, start + CHUNK)
    const values: unknown[] = []
    const tuples = chunk.map(m => {
      const name = templates.length > 0 ? matchTemplate(m.content, templates) : null
      if (name) tagged++
      values.push(m.id, name)
      return `($${values.length - 1},$${values.length})`
    })
    await d.execute(
      `UPDATE kirimdev_messages SET template_name=COALESCE(v.column2, kirimdev_messages.template_name), template_checked=1
       FROM (VALUES ${tuples.join(',')}) AS v WHERE kirimdev_messages.id = v.column1`,
      values
    )
  }
  return tagged
}

async function syncConversations(brand: Brand, apiKey: string, pnid: string, customers: Map<string, number>): Promise<number> {
  const since = await getHighWater(pnid, 'conversations')
  const syncedAt = nowIso()
  let count = 0
  let high = since
  for await (const page of listConversations(apiKey, pnid, since ?? undefined)) {
    const rows = page.map((c: KdConversation) => {
      if (!high || c.updated_at > high) high = c.updated_at
      const phone = c.contact.phone_number ? normalizePhone(c.contact.phone_number) : null
      return [c.id, pnid, brand, c.contact.id, phone, c.contact.name, phone ? customers.get(phone) ?? null : null,
        c.status, c.last_message_at, c.last_inbound_at, c.updated_at, syncedAt]
    })
    await upsertChunked('kirimdev_conversations',
      ['id', 'phone_number_id', 'brand', 'contact_id', 'contact_phone', 'contact_name', 'customer_id', 'status', 'last_message_at', 'last_inbound_at', 'updated_at', 'synced_at'],
      'id',
      'contact_phone=excluded.contact_phone, contact_name=excluded.contact_name, customer_id=COALESCE(excluded.customer_id, kirimdev_conversations.customer_id), status=excluded.status, last_message_at=excluded.last_message_at, last_inbound_at=excluded.last_inbound_at, updated_at=excluded.updated_at, synced_at=excluded.synced_at',
      rows)
    count += rows.length
  }
  await setSyncState(pnid, 'conversations', high, null)
  return count
}

async function syncMessages(brand: Brand, apiKey: string, pnid: string, customers: Map<string, number>): Promise<number> {
  const high = await getHighWater(pnid, 'messages')
  const since = high ? new Date(new Date(high).getTime() - STATUS_REFRESH_DAYS * 86_400_000).toISOString() : undefined
  const syncedAt = nowIso()
  let count = 0
  let newHigh = high
  for await (const page of listMessages(apiKey, pnid, since)) {
    const rows = page.map((m: KdMessage) => {
      if (!newHigh || m.created_at > newHigh) newHigh = m.created_at
      const to = m.to ? normalizePhone(m.to) : null
      return [m.id, pnid, brand, m.conversation_id, m.direction, m.type, m.content, m.status, m.error?.code ?? null,
        m.created_at, to, to ? customers.get(to) ?? null : null, syncedAt]
    })
    await upsertChunked('kirimdev_messages',
      ['id', 'phone_number_id', 'brand', 'conversation_id', 'direction', 'type', 'content', 'status', 'error_code', 'created_at', 'to_number', 'customer_id', 'synced_at'],
      'id',
      'status=excluded.status, error_code=excluded.error_code, content=excluded.content, customer_id=COALESCE(excluded.customer_id, kirimdev_messages.customer_id), synced_at=excluded.synced_at',
      rows)
    count += rows.length
  }
  await setSyncState(pnid, 'messages', newHigh, null)
  return count
}

/** True when a broadcast's recipient rows may have changed since they were last pulled. */
function recipientsStale(b: KdBroadcast, stored: { updated_at: string | null, recipients_synced_at: string | null } | undefined): boolean {
  if (b.status === 'draft') return false
  if (!stored?.recipients_synced_at || stored.updated_at !== b.updated_at) return true
  if (b.status === 'running' || b.status === 'scheduled') return true
  // Delivered and read receipts keep arriving for days after the campaign itself is completed.
  return Date.now() - new Date(b.created_at).getTime() < STATUS_REFRESH_DAYS * 86_400_000
}

/**
 * Pulls broadcast campaigns and their recipients. The list covers every number in the
 * organisation, so this runs once per brand, not per account.
 */
async function syncBroadcasts(brand: Brand, apiKey: string, customers: Map<string, number>): Promise<{ broadcasts: number, recipients: number }> {
  const d = getDB()
  const all: KdBroadcast[] = []
  for await (const page of listBroadcasts(apiKey)) all.push(...page)
  const stored = new Map((await d.select<{ id: string, updated_at: string | null, recipients_synced_at: string | null }[]>(
    'SELECT id, updated_at, recipients_synced_at FROM kirimdev_broadcasts WHERE brand=$1', [brand])).map(r => [r.id, r]))
  const syncedAt = nowIso()
  await upsertChunked('kirimdev_broadcasts',
    ['id', 'brand', 'name', 'status', 'phone_number_id', 'phone_number', 'template_name', 'template_language', 'failure_reason',
      'total_count', 'sent_count', 'failed_count', 'scheduled_at', 'created_at', 'updated_at', 'synced_at'],
    'id',
    'name=excluded.name, status=excluded.status, phone_number_id=COALESCE(excluded.phone_number_id, kirimdev_broadcasts.phone_number_id), phone_number=COALESCE(excluded.phone_number, kirimdev_broadcasts.phone_number), template_name=COALESCE(excluded.template_name, kirimdev_broadcasts.template_name), template_language=COALESCE(excluded.template_language, kirimdev_broadcasts.template_language), failure_reason=excluded.failure_reason, total_count=excluded.total_count, sent_count=excluded.sent_count, failed_count=excluded.failed_count, scheduled_at=excluded.scheduled_at, updated_at=excluded.updated_at, synced_at=excluded.synced_at',
    all.map(b => [b.id, brand, b.name, b.status, b.whatsapp_account?.phone_number_id ?? null,
      b.whatsapp_account?.phone_number ? normalizePhone(b.whatsapp_account.phone_number) : null,
      b.template?.name ?? null, b.template?.language ?? null, b.failure_reason,
      b.total_count, b.sent_count, b.failed_count, b.scheduled_at, b.created_at, b.updated_at, syncedAt]))

  let recipients = 0
  for (const b of all) {
    if (!recipientsStale(b, stored.get(b.id))) continue
    for await (const page of listBroadcastRecipients(apiKey, b.id)) {
      const rows = page.map(r => {
        const phone = r.phone_number ? normalizePhone(r.phone_number) : null
        return [`${b.id}:${r.contact_id}`, b.id, r.contact_id, r.contact_name, phone, r.bsuid, r.status, r.wamid,
          r.error?.code ?? null, r.error?.message ?? null, r.error?.provider_code ?? null,
          r.sent_at, r.delivered_at, r.read_at, r.failed_at, r.created_at, phone ? customers.get(phone) ?? null : null, syncedAt]
      })
      await upsertChunked('kirimdev_broadcast_recipients',
        ['id', 'broadcast_id', 'contact_id', 'contact_name', 'phone_number', 'bsuid', 'status', 'wamid',
          'error_code', 'error_message', 'provider_code', 'sent_at', 'delivered_at', 'read_at', 'failed_at', 'created_at', 'customer_id', 'synced_at'],
        'id',
        'contact_name=excluded.contact_name, phone_number=excluded.phone_number, status=excluded.status, wamid=excluded.wamid, error_code=excluded.error_code, error_message=excluded.error_message, provider_code=excluded.provider_code, sent_at=excluded.sent_at, delivered_at=excluded.delivered_at, read_at=excluded.read_at, failed_at=excluded.failed_at, customer_id=COALESCE(excluded.customer_id, kirimdev_broadcast_recipients.customer_id), synced_at=excluded.synced_at',
        rows)
      recipients += rows.length
    }
    await d.execute('UPDATE kirimdev_broadcasts SET recipients_synced_at=$1 WHERE id=$2', [syncedAt, b.id])
  }
  return { broadcasts: all.length, recipients }
}

async function syncBrand(brand: Brand, apiKey: string): Promise<KirimdevBrandResult> {
  let accounts: KdAccount[]
  try {
    accounts = await listAccounts(apiKey)
    await syncAccounts(brand, accounts)
  } catch (e) {
    return { brand, accounts: [], broadcasts: 0, broadcastRecipients: 0, error: e instanceof Error ? e.message : String(e), broadcastError: null }
  }
  const customers = await loadCustomerByPhone()
  const results: KirimdevAccountResult[] = []
  for (const a of accounts) {
    if (!a.phone_number_id) continue
    const pnid = a.phone_number_id
    const r: KirimdevAccountResult = { phoneNumberId: pnid, csName: csNameFromAccount(a.name), messages: 0, conversations: 0, templates: 0, blastsTagged: 0, error: null }
    try {
      r.templates = await syncTemplates(brand, apiKey, pnid)
      r.conversations = await syncConversations(brand, apiKey, pnid, customers)
      r.messages = await syncMessages(brand, apiKey, pnid, customers)
      r.blastsTagged = await matchTemplates(pnid)
    } catch (e) {
      r.error = e instanceof Error ? e.message : String(e)
      await setSyncState(pnid, 'messages', null, r.error)
    }
    results.push(r)
  }
  let broadcasts = 0, broadcastRecipients = 0, broadcastError: string | null = null
  try {
    ({ broadcasts, recipients: broadcastRecipients } = await syncBroadcasts(brand, apiKey, customers))
  } catch (e) {
    broadcastError = e instanceof Error ? e.message : String(e)
  }
  // Inbound messages often carry only a bsuid, so the customer comes from the conversation instead.
  await getDB().execute(
    `UPDATE kirimdev_messages SET customer_id = (SELECT c.customer_id FROM kirimdev_conversations c WHERE c.id = kirimdev_messages.conversation_id)
     WHERE customer_id IS NULL AND brand=$1 AND conversation_id IN (SELECT id FROM kirimdev_conversations WHERE customer_id IS NOT NULL)`,
    [brand]
  )
  return { brand, accounts: results, broadcasts, broadcastRecipients, error: null, broadcastError }
}

/** Syncs every brand that has a key. Concurrent callers share the run already in progress. */
export function syncKirimdev(): Promise<KirimdevBrandResult[]> {
  if (inFlight) return inFlight
  inFlight = (async () => {
    setStatus({ running: true })
    try {
      const keys = await loadKirimdevKeys()
      const results: KirimdevBrandResult[] = []
      for (const brand of ['amura', 'reglow'] as const) {
        const key = keys[brand]
        if (key) results.push(await syncBrand(brand, key))
      }
      setStatus({ lastResults: results, lastFinishedAt: nowIso() })
      return results
    } finally {
      setStatus({ running: false })
      inFlight = null
    }
  })()
  return inFlight
}

/** Syncs now, then every 15 minutes while the app is open. Returns the stop function. */
export function startKirimdevAutoSync(): () => void {
  const run = () => { syncKirimdev().catch(() => {}) }
  run()
  const timer = setInterval(run, AUTO_SYNC_MS)
  return () => clearInterval(timer)
}
