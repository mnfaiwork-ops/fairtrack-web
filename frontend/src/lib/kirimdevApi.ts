import { fetch } from '@tauri-apps/plugin-http'

const BASE_URL = 'https://api.kirimdev.com/v1'

export interface KdMe {
  organization: { id: string, name: string }
  api_key: { id: string, label: string | null, last4: string }
  rate_limits: { tier: string, read_per_minute: number }
}

export interface KdAccount {
  phone_number_id: string | null
  phone_number: string | null
  name: string | null
  status: string
}

export interface KdTemplate {
  id: string
  name: string
  language: string
  status: string
  category: string | null
  content: string
  created_at: string
}

export interface KdConversation {
  id: string
  status: string
  contact: { id: string, phone_number: string | null, name: string | null }
  last_message_at: string | null
  last_inbound_at: string | null
  updated_at: string
}

export interface KdMessage {
  id: string
  conversation_id: string
  to: string | null
  direction: 'inbound' | 'outbound'
  type: string
  content: string | null
  status: string
  created_at: string
  error?: { code: string } | null
}

interface Page<T> {
  data: T[]
  has_more: boolean
  next_cursor: string | null
}

export class KirimdevError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message)
  }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

async function get<T>(apiKey: string, path: string, params: Record<string, string | undefined> = {}): Promise<T> {
  const qs = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined)).toString()
  const url = `${BASE_URL}${path}${qs ? `?${qs}` : ''}`
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` } })
    if (res.status === 429 && attempt < 3) {
      const reset = Number(res.headers.get('x-ratelimit-reset'))
      await sleep(reset ? Math.max(1000, reset * 1000 - Date.now()) : 5000)
      continue
    }
    if (!res.ok) {
      const body = await res.json().catch(() => null) as { error?: { code?: string, message?: string } } | null
      throw new KirimdevError(body?.error?.message ?? `Kirimdev HTTP ${res.status}`, res.status, body?.error?.code)
    }
    return await res.json() as T
  }
}

/** Walks every page; Kirimdev requires the other filters to stay identical across cursors. */
async function* paginate<T>(apiKey: string, path: string, params: Record<string, string | undefined>): AsyncGenerator<T[]> {
  let cursor: string | undefined
  do {
    const page = await get<Page<T>>(apiKey, path, { ...params, limit: '100', cursor })
    yield page.data
    cursor = page.has_more && page.next_cursor ? page.next_cursor : undefined
  } while (cursor)
}

export async function getMe(apiKey: string): Promise<KdMe> {
  return (await get<{ data: KdMe }>(apiKey, '/me')).data
}

export async function listAccounts(apiKey: string): Promise<KdAccount[]> {
  return (await get<{ data: KdAccount[] }>(apiKey, '/accounts', { status: 'all' })).data
}

export function listTemplates(apiKey: string, phoneNumberId: string) {
  return paginate<KdTemplate>(apiKey, `/${phoneNumberId}/templates`, { status: 'all' })
}

export function listConversations(apiKey: string, phoneNumberId: string, updatedSince?: string) {
  return paginate<KdConversation>(apiKey, `/${phoneNumberId}/conversations`, { updated_since: updatedSince })
}

export function listMessages(apiKey: string, phoneNumberId: string, createdAfter?: string) {
  return paginate<KdMessage>(apiKey, `/${phoneNumberId}/messages`, { created_after: createdAfter })
}
