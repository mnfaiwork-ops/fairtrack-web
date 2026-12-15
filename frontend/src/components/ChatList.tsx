import { useEffect, useState } from 'react'
import { api } from '../web/api'
import { openChat, refreshChats, useChat, needsReply, type Conversation } from '../lib/chat'
import './chat.css'

const BRAND: Record<string, string> = { amura: 'Amura', reglow: 'Reglow' }
interface Agent { id: number, name: string, online: boolean }

function Assign({ conversation }: { conversation: Conversation }) {
  const [agents, setAgents] = useState<Agent[] | null>(null)
  const [csId, setCsId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.get<{ agents: Agent[] }>(`/chat/agents?brand=${conversation.brand}`)
      .then(r => setAgents(r.agents)).catch(e => setError(e.message))
  }, [conversation.brand])

  async function assign() {
    if (busy || !csId) return
    setBusy(true); setError(null)
    try {
      await api.post(`/chat/conversations/${conversation.id}/assign`, { cs_id: Number(csId) })
      setCsId('')
      await refreshChats('lead')
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    setBusy(false)
  }

  return (
    <div className="chat-row__assign">
      <select value={csId} disabled={busy} onChange={e => setCsId(e.target.value)} aria-label={`Tunjuk CS untuk ${conversation.customer_name}`}>
        <option value="">{agents === null ? 'Memuat daftar CS...' : agents.length ? 'Tunjuk CS' : 'Belum ada akun CS'}</option>
        {agents?.map(a => <option key={a.id} value={a.id}>{a.name} ({a.online ? 'online' : 'offline'})</option>)}
      </select>
      <button type="button" className="chat-btn" disabled={!csId || busy} onClick={assign}>{busy ? 'Menunjuk…' : 'Tunjuk'}</button>
      {error && <span className="chat-error" role="alert">{error}</span>}
    </div>
  )
}

function stateLabel(c: Conversation) {
  if (c.status === 'waiting_lead') return c.route_reason === 'lead_pool' ? 'Belum punya CS' : 'CS belum membalas, menunggu Lead'
  return needsReply(c) ? 'Menunggu balasan' : 'Sudah dibalas'
}

/** Halaman "Chat Prioritas" (CS) dan "Lead Chat" (admin dan owner). */
export default function ChatList({ scope }: { scope: 'cs' | 'lead' }) {
  const { conversations, error, loaded } = useChat()
  const [waitingOnly, setWaitingOnly] = useState(scope === 'lead')
  const rows = waitingOnly ? conversations.filter(c => c.status === 'waiting_lead') : conversations

  return (
    <div className="chat-page">
      {scope === 'lead' && (
        <div className="chat-filter">
          <button type="button" aria-pressed={waitingOnly} onClick={() => setWaitingOnly(true)}>
            Menunggu Lead ({conversations.filter(c => c.status === 'waiting_lead').length})
          </button>
          <button type="button" aria-pressed={!waitingOnly} onClick={() => setWaitingOnly(false)}>Semua chat terbuka ({conversations.length})</button>
        </div>
      )}
      {error && (
        <div className="chat-error" role="alert">
          <span>Daftar chat gagal dimuat: {error}</span>
          <button type="button" className="chat-error__retry" onClick={() => void refreshChats(scope)}>Coba lagi</button>
        </div>
      )}
      {!loaded && !error && <p>Memuat daftar chat...</p>}
      {loaded && !rows.length && (
        <p>{scope === 'cs' ? 'Belum ada chat untukmu. Biarkan halaman FT terbuka supaya kamu tercatat online.' : 'Tidak ada chat di daftar ini.'}</p>
      )}
      {rows.map(c => (
        <div key={c.id} className="chat-row">
          <button type="button" className="chat-row__open" onClick={() => openChat(c.id)}>
            <strong>{c.customer_name}</strong>
            <span>{BRAND[c.brand]} · {c.phone.replace(/^62/, '0')} · {c.customer_id ? 'Pelanggan' : 'Nomor belum ada di data'}{scope === 'lead' && c.cs_name ? ` · CS: ${c.cs_name}` : ''}</span>
            <span>{stateLabel(c)}{c.last_body ? `: ${c.last_body.slice(0, 90)}` : ''}</span>
          </button>
          {scope === 'lead' && c.status === 'waiting_lead' && <Assign conversation={c} />}
        </div>
      ))}
    </div>
  )
}
