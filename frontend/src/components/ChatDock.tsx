import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ImagePlus, Send, Smile, X } from 'lucide-react'
import { EMOJI } from '../lib/emoji'
import { api } from '../web/api'
import { useNarrow } from '../lib/useNarrow'
import { closeChat, compressImage, openChat, refreshChats, resetChats, useChat, needsReply, type ChatMessage, type Conversation } from '../lib/chat'
import './chat.css'

const BRAND: Record<string, string> = { amura: 'Amura', reglow: 'Reglow' }
const localPhone = (p: string) => p.replace(/^62/, '0')

/** Foto dibuka di dalam halaman. Back di HP dan Escape menutupnya. */
function PhotoViewer({ src, onClose }: { src: string, onClose: () => void }) {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null
    history.pushState({ viewer: true }, '')
    const back = () => close.current()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current() }
    window.addEventListener('popstate', back)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('popstate', back)
      window.removeEventListener('keydown', key)
      if (history.state?.viewer) history.back()
      prev?.focus()
    }
  }, [])
  return (
    <div className="chat-viewer" role="dialog" aria-modal="true" aria-label="Foto" onClick={onClose}>
      <button type="button" autoFocus onClick={onClose}>Tutup</button>
      <img src={src} alt="Foto dalam chat" onClick={e => e.stopPropagation()} />
    </div>
  )
}

interface Outgoing { key: number, label: string, status: 'sending' | 'failed', error?: string, action: () => Promise<unknown> }

const clock = (iso: string) => iso.slice(11, 16).replace(':', '.')

function ChatBox({ conversation, scope, narrow }: { conversation: Conversation, scope: 'cs' | 'lead', narrow: boolean }) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loaded, setLoaded] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [emoji, setEmoji] = useState(false)
  const [viewing, setViewing] = useState<string | null>(null)
  const [outbox, setOutbox] = useState<Outgoing[]>([])
  const [readUpto, setReadUpto] = useState(0)
  const [viewportStyle, setViewportStyle] = useState<{ height?: number, top?: number }>({})
  const [warnOpen, setWarnOpen] = useState(() => !narrow || window.innerHeight > 500)
  const seq = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const after = useRef(0)
  const loading = useRef(false)
  const thread = useRef<HTMLDivElement>(null)
  const { id } = conversation

  // Di HP layar penuh, tombol Back menutup kotak chat (setelah viewer foto tertutup lebih dulu).
  useEffect(() => {
    if (!narrow) return
    history.pushState({ chatBox: id }, '')
    const back = () => {
      if (history.state?.chatBox === id || history.state?.viewer) return
      closeChat(id)
    }
    window.addEventListener('popstate', back)
    return () => {
      window.removeEventListener('popstate', back)
      if (history.state?.chatBox === id) history.back()
    }
  }, [narrow, id])

  // Keyboard virtual iOS tidak mengecilkan 100dvh; sinkronkan tinggi kotak dengan visualViewport.
  useEffect(() => {
    if (!narrow) { setViewportStyle({}); return }
    const vv = window.visualViewport
    if (!vv) return
    const sync = () => {
      setViewportStyle({ height: Math.round(vv.height), top: Math.round(vv.offsetTop) })
      requestAnimationFrame(() => thread.current?.scrollTo(0, thread.current.scrollHeight))
    }
    sync()
    vv.addEventListener('resize', sync)
    vv.addEventListener('scroll', sync)
    return () => {
      vv.removeEventListener('resize', sync)
      vv.removeEventListener('scroll', sync)
    }
  }, [narrow])

  const load = useCallback(async () => {
    if (loading.current) return
    loading.current = true
    try {
      // read=1 menandai pesan customer terbaca, hanya saat tab terlihat.
      const data = await api.get<{ messages: ChatMessage[], read_upto: number }>(
        `/chat/conversations/${id}/messages?after=${after.current}${document.hidden ? '' : '&read=1'}`)
      setReadUpto(data.read_upto)
      setLoaded(true)
      setError(null)
      const fresh = data.messages.filter(m => m.id > after.current)
      if (!fresh.length) return
      after.current = fresh[fresh.length - 1].id
      // Dua pemuatan bisa bertumpuk, jadi pesan yang sudah ada dilewati.
      setMessages(list => {
        const have = new Set(list.map(m => m.id))
        return [...list, ...fresh.filter(m => !have.has(m.id))]
      })
    } finally {
      loading.current = false
    }
  }, [id])

  // Pesan baru mengubah last_message_at, tetapi status "Dibaca" tidak, jadi kotak yang terbuka memuat ulang tiap 5 detik.
  useEffect(() => { load().catch(e => setError(e instanceof Error ? e.message : String(e))) }, [load, conversation.last_message_at])
  useEffect(() => {
    const tick = () => { load().catch(console.error) }
    const timer = window.setInterval(tick, 5000)
    document.addEventListener('visibilitychange', tick)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick) }
  }, [load])
  useEffect(() => { thread.current?.scrollTo(0, thread.current.scrollHeight) }, [messages, outbox])

  async function run(action: () => Promise<unknown>) {
    setBusy(true); setError(null)
    try { await action(); await refreshChats(scope) } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    setBusy(false)
  }
  // Pesan keluar tampil dulu sebagai "Mengirim…", lalu pindah ke daftar pesan, atau berhenti di "Gagal terkirim".
  async function attempt(key: number, action: () => Promise<unknown>) {
    setOutbox(list => list.map(o => o.key === key ? { ...o, status: 'sending', error: undefined } : o))
    try {
      await action()
      await load()
      setOutbox(list => list.filter(o => o.key !== key))
      void refreshChats(scope)
    } catch (e) {
      const error = e instanceof TypeError ? 'Koneksi terputus. Coba kirim ulang.' : e instanceof Error ? e.message : String(e)
      setOutbox(list => list.map(o => o.key === key ? { ...o, status: 'failed', error } : o))
    }
  }
  function deliver(label: string, action: () => Promise<unknown>) {
    const key = ++seq.current
    setOutbox(list => [...list, { key, label, status: 'sending', action }])
    void attempt(key, action)
  }
  function reply(e: FormEvent) {
    e.preventDefault()
    const body = draft.trim()
    if (!body) return
    setDraft('')
    setEmoji(false)
    deliver(body, () => api.post(`/chat/conversations/${id}/reply`, { body }))
  }
  function addEmoji(char: string) {
    const el = input.current
    const at = el?.selectionStart ?? draft.length
    const to = el?.selectionEnd ?? at
    setDraft(d => (d.slice(0, at) + char + d.slice(to)).slice(0, 2000))
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + char.length, at + char.length) })
  }
  function sendPhoto(file: File | undefined) {
    if (!file) return
    setEmoji(false)
    deliver('Foto', async () => {
      const form = new FormData()
      form.append('image', await compressImage(file))
      return api.postForm(`/chat/conversations/${id}/image`, form)
    })
  }
  function end() {
    if (!window.confirm(`Selesaikan chat dengan ${conversation.customer_name}? Customer tidak bisa membalas lagi.`)) return
    void run(async () => { await api.post(`/chat/conversations/${id}/end`); closeChat(id) })
  }

  return (
    <section
      className="chat-box"
      style={narrow && viewportStyle.height ? { height: viewportStyle.height, top: viewportStyle.top } : undefined}
      aria-label={`Chat ${conversation.customer_name}`}
      onKeyDown={e => { if (e.key === 'Escape') setEmoji(false) }}
    >
      <header>
        <div>
          <strong>{conversation.customer_name}</strong>
          <span>{BRAND[conversation.brand]} · {localPhone(conversation.phone)}</span>
        </div>
        <button type="button" onClick={end} disabled={busy}>Selesai</button>
        <button type="button" onClick={() => closeChat(id)} aria-label="Tutup kotak chat"><X size={18} /></button>
      </header>
      <details className="chat-warn" open={warnOpen} onToggle={e => setWarnOpen(e.currentTarget.open)}>
        <summary><b>Nomor belum diverifikasi.</b></summary>
        <span>Jangan sebut alamat atau data order sebelum customer menjawab pertanyaan verifikasi.</span>
      </details>
      <div className="chat-thread" ref={thread} aria-live="polite">
        {!loaded && !error && <p className="chat-empty">Memuat pesan…</p>}
        {loaded && !messages.length && !outbox.length && <p className="chat-empty">Belum ada pesan di obrolan ini.</p>}
        {messages.map(m => (
          <div key={m.id} className={m.sender === 'customer' ? 'chat-msg' : 'chat-msg chat-msg--mine'}>
            {m.image && (
              <button type="button" className="chat-photo" aria-label="Perbesar foto" onClick={() => setViewing(`/api/chat/images/${m.id}`)}>
                <img src={`/api/chat/images/${m.id}`} alt="Foto dalam chat" loading="lazy" />
              </button>
            )}
            {m.body}
            <time>
              {clock(m.created_at)}
              {m.sender !== 'customer' && <span className="chat-state">{m.id <= readUpto ? '✓✓ Dibaca' : '✓ Terkirim'}</span>}
            </time>
          </div>
        ))}
        {outbox.map(o => (
          <div key={o.key} className={`chat-msg chat-msg--mine ${o.status === 'failed' ? 'chat-msg--failed' : 'chat-msg--pending'}`}>
            {o.label}
            <time><span className="chat-state">{o.status === 'failed' ? 'Gagal terkirim' : 'Mengirim…'}</span></time>
            {o.status === 'failed' && (
              <>
                {o.error && <small className="chat-msg__why">{o.error}</small>}
                <div className="chat-retry">
                  <button type="button" onClick={() => void attempt(o.key, o.action)}>Kirim ulang</button>
                  <button type="button" onClick={() => setOutbox(list => list.filter(x => x.key !== o.key))}>Hapus</button>
                </div>
              </>
            )}
          </div>
        ))}
      </div>
      {error && (
        <div className="chat-error" role="alert">
          <span>{error}</span>
          <button type="button" className="chat-error__retry" onClick={() => void load().catch(e => setError(e instanceof Error ? e.message : String(e)))}>Coba lagi</button>
        </div>
      )}
      {viewing && <PhotoViewer src={viewing} onClose={() => setViewing(null)} />}
      <div className="chat-composer">
        {emoji && (
          <div className="chat-emoji" role="group" aria-label="Pilih emoji">
            {EMOJI.map(char => <button type="button" key={char} onClick={() => addEmoji(char)}>{char}</button>)}
          </div>
        )}
        <form onSubmit={reply}>
          <button type="button" className="chat-tool" aria-label="Pilih emoji" aria-expanded={emoji}
            onClick={() => setEmoji(v => !v)}><Smile size={18} /></button>
          <button type="button" className="chat-tool" aria-label="Kirim foto"
            onClick={() => picker.current?.click()}><ImagePlus size={18} /></button>
          <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp" hidden
            onChange={e => { sendPhoto(e.target.files?.[0]); e.target.value = '' }} />
          <input ref={input} value={draft} onChange={e => setDraft(e.target.value)} maxLength={2000}
            aria-label={`Balas ${conversation.customer_name}`} placeholder="Tulis balasan" />
          <button type="submit" disabled={!draft.trim()}><Send size={14} /> Kirim</button>
        </form>
      </div>
    </section>
  )
}

/** Dipasang sekali di shell: detak online CS, poller daftar chat, dan kotak chat pojok kanan bawah. */
export default function ChatDock({ scope }: { scope: 'cs' | 'lead' }) {
  const { conversations, open } = useChat()
  const narrow = useNarrow()

  useEffect(() => {
    const poll = () => { void refreshChats(scope) }
    const beat = () => { if (scope === 'cs') api.post('/chat/heartbeat').catch(console.error) }
    beat(); poll()
    const polling = window.setInterval(poll, 5000)
    const heartbeat = window.setInterval(beat, 30000)
    return () => { window.clearInterval(polling); window.clearInterval(heartbeat); resetChats() }
  }, [scope])

  const boxes = open.map(id => conversations.find(c => c.id === id)).filter((c): c is Conversation => !!c)
  // Di HP hanya satu kotak, selebar layar.
  const shown = narrow ? boxes.slice(-1) : boxes
  // CS melihat tab kecil untuk chat yang menunggu dan belum dibuka.
  const tabs = scope === 'cs' ? conversations.filter(c => needsReply(c) && !open.includes(c.id)).slice(0, 4) : []

  if (!shown.length && !tabs.length) return null
  return (
    <div className={shown.length ? 'chat-dock chat-dock--open' : 'chat-dock'}>
      {shown.map(c => <ChatBox key={c.id} conversation={c} scope={scope} narrow={narrow} />)}
      {!(narrow && shown.length) && tabs.map(c => (
        <button type="button" key={c.id} className="chat-tab" onClick={() => openChat(c.id)}>
          {BRAND[c.brand]} · {c.customer_name}
        </button>
      ))}
    </div>
  )
}
