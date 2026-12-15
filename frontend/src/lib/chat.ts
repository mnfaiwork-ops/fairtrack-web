// Chat Prioritas sisi staf: satu poller untuk dock, badge menu, dan halaman daftar.
import { useSyncExternalStore } from 'react'
import { api } from '../web/api'
import { playNotificationSound } from './notificationSound'

export interface Conversation {
  id: number
  brand: 'amura' | 'reglow'
  phone: string
  customer_name: string
  customer_id: number | null
  assigned_cs_id: number | null
  cs_name: string | null
  status: 'waiting_cs' | 'waiting_lead' | 'active' | 'ended'
  route_reason: 'last_cs' | 'lead_pool'
  last_message_at: string
  last_body: string | null
  last_sender: 'customer' | 'cs' | 'lead' | null
}
export interface ChatMessage { id: number, sender: 'customer' | 'cs' | 'lead', user_id: number | null, body: string, image: boolean, created_at: string }

export const MAX_BOXES = 3
export const needsReply = (c: Conversation) => c.status !== 'ended' && c.last_sender === 'customer'

interface State { conversations: Conversation[], open: number[], error: string | null, loaded: boolean }
let state: State = { conversations: [], open: [], error: null, loaded: false }
const listeners = new Set<() => void>()
function set(next: Partial<State>) {
  state = { ...state, ...next }
  listeners.forEach(fn => fn())
}
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export const useChat = () => useSyncExternalStore(subscribe, () => state)

export function openChat(id: number) {
  set({ open: [...state.open.filter(x => x !== id), id].slice(-MAX_BOXES) })
}
export function closeChat(id: number) {
  set({ open: state.open.filter(x => x !== id) })
}

let seen = new Map<number, string>()
let refreshing = false
export async function refreshChats(scope: 'cs' | 'lead') {
  if (refreshing) return
  refreshing = true
  try {
    const { conversations } = await api.get<{ conversations: Conversation[] }>('/chat/conversations')
    const fresh = conversations.filter(c => needsReply(c) && seen.get(c.id) !== c.last_message_at)
    // Lead tidak dibunyikan untuk chat yang sedang dipegang CS.
    const alert = fresh.some(c => scope === 'cs' || c.status === 'waiting_lead')
    if (state.loaded && alert) playNotificationSound('urgent')
    seen = new Map(conversations.map(c => [c.id, c.last_message_at]))
    set({ conversations, error: null, loaded: true })
  } catch (e) {
    set({ error: e instanceof Error ? e.message : String(e) })
  } finally {
    refreshing = false
  }
}

export function resetChats() {
  seen = new Map()
  set({ conversations: [], open: [], error: null, loaded: false })
}

const IMAGE_LIMIT = 900 * 1024
const IMAGE_SIDE = 1600

/** Kecilkan foto HP sebelum diunggah. Server menolak di atas 1 MB. */
export async function compressImage(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Pilih foto JPG, PNG, atau WebP.')
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const scale = Math.min(1, IMAGE_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  for (const quality of [0.82, 0.7, 0.55, 0.4]) {
    const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', quality))
    if (blob && blob.size <= IMAGE_LIMIT) return new File([blob], 'foto.jpg', { type: 'image/jpeg' })
  }
  throw new Error('Foto terlalu besar. Pilih foto lain.')
}
