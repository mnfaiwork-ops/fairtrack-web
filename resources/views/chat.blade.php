@php($reglow = $brand === 'reglow')
@php($label = $reglow ? 'Reglow' : 'Amura')
<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>Chat Prioritas {{ $label }}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Instrument+Serif&family=Manrope:wght@500;700;800&family=Plus+Jakarta+Sans:wght@400;600;700&display=swap">
<style>
:root{--bg:#f4f0e6;--ink:#14261b;--muted:#505a52;--line:#ddd8cb;--soft:#ebe5d6;--field:#b9b3a3;--accent:#9c4924;--on-accent:#fff;--head:400 1.5rem/1.15 'Instrument Serif',serif;--body:400 14px/1.5 'Plus Jakarta Sans',system-ui,sans-serif}
[data-brand=reglow]{--bg:#fffaf0;--ink:#432a1d;--muted:#6b5143;--line:#f1e2b6;--soft:#fdf0cf;--field:#d99a12;--accent:#f6bf2a;--on-accent:#432a1d;--head:800 1.25rem/1.2 Manrope,sans-serif;--body:500 14px/1.5 Manrope,system-ui,sans-serif}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--soft);color:var(--ink);font:var(--body)}
.app{max-width:480px;margin:0 auto;height:100vh;height:100dvh;display:flex;flex-direction:column;background:var(--bg)}
header{display:flex;align-items:center;gap:10px;min-height:64px;padding:0 16px;border-bottom:1px solid var(--line)}
header h1{margin:0;font:var(--head);flex:1}
header p{margin:0;font-size:12px;color:var(--muted)}
header .leave{min-height:44px;padding:0 12px;background:transparent;color:var(--ink);font-weight:600;border:1px solid var(--field);font-size:13px}
input,button{font:inherit;color:var(--ink)}
input{width:100%;height:48px;padding:0 16px;border:1px solid var(--field);border-radius:8px;background:#fff}
button{min-height:48px;border:0;border-radius:8px;background:var(--accent);color:var(--on-accent);font-weight:700;padding:0 20px;cursor:pointer}
button:disabled{opacity:.6;cursor:default}
:focus-visible{outline:3px solid var(--ink);outline-offset:2px}
.intro{flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:18px;padding:28px 20px 20px}
.intro h2{margin:0;font:var(--head);font-size:1.9rem}
.intro p{margin:0;color:var(--muted)}
.intro label{display:flex;flex-direction:column;gap:6px;font-weight:700}
.intro small{font-weight:400;color:var(--muted);font-size:12px}
.hp{position:absolute;left:-9999px}
.error{color:#9b1c1c;font-weight:700}
.note{margin-top:auto;font-size:12px}
.chat{flex:1;min-height:0;display:flex;flex-direction:column}
.thread{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:10px}
.card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:12px 14px;color:var(--muted)}
.msg{max-width:78%;padding:10px 14px;border-radius:16px;white-space:pre-wrap;overflow-wrap:anywhere}
.msg time,.msg b{display:block;font-size:11px}
.msg time{opacity:.75;text-align:right}
.mine{align-self:flex-end;background:var(--ink);color:var(--bg);border-bottom-right-radius:4px}
.theirs{align-self:flex-start;background:#fff;border:1px solid var(--line);border-bottom-left-radius:4px}
.composer{border-top:1px solid var(--line);padding:10px 12px calc(12px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:8px}
.composer form{display:flex;gap:8px}
.composer input{border-radius:999px;min-width:0}
.composer button{border-radius:999px}
.composer{position:relative}
.composer .tool{flex:none;width:44px;min-height:44px;height:44px;padding:0;background:transparent;border:1px solid var(--field);color:var(--ink);display:flex;align-items:center;justify-content:center}
.composer .tool[aria-expanded=true]{background:var(--soft)}
.composer .tool svg{width:20px;height:20px}
.emoji{position:absolute;left:12px;right:12px;bottom:calc(100% - 4px);z-index:2;display:grid;grid-template-columns:repeat(8,1fr);gap:2px;padding:6px;background:#fff;border:1px solid var(--line);border-radius:12px;box-shadow:0 8px 24px rgba(20,38,27,.16)}
.emoji button{min-height:40px;padding:0;background:transparent;border-radius:8px;font-size:21px;line-height:1}
.emoji button:hover{background:var(--soft)}
.msg a{display:block;margin-bottom:4px}
.viewer{position:fixed;inset:0;z-index:20;background:rgba(10,16,12,.94);display:flex;align-items:center;justify-content:center;padding:56px 12px calc(16px + env(safe-area-inset-bottom))}
.viewer img{max-width:100%;max-height:100%;object-fit:contain;border-radius:6px}
.viewer button{position:absolute;top:calc(8px + env(safe-area-inset-top));right:12px;background:#fff;color:#14261b}
.msg img{display:block;max-width:100%;max-height:240px;border-radius:10px}
.msg .state{margin-left:6px}
.msg.pending{opacity:.7}
.msg.failed{background:#fff;color:var(--ink);border:1px solid #9b1c1c}
.msg.failed .state{color:#9b1c1c;font-weight:700}
.msg .retry{display:flex;gap:8px;justify-content:flex-end;margin-top:8px}
.msg .retry button{min-height:40px;padding:0 14px;font-size:13px}
.msg .retry .ghost{background:transparent;color:var(--ink);border:1px solid var(--field)}
</style>
</head>
<body data-brand="{{ $brand }}">
<main class="app">
  <header>
    <button type="button" class="leave" id="leave" hidden>Kembali ke toko</button>
    <h1>Chat Prioritas</h1>
    <p id="status">CS {{ $label }}</p>
  </header>

  <form class="intro" id="intro" hidden>
    <h2>Ngobrol langsung dengan CS {{ $label }}</h2>
    <p>Isi nama dan nomor WhatsApp yang kamu pakai saat belanja. Pesanmu kami teruskan ke tim CS.</p>
    <label>Nama<input name="name" autocomplete="name" maxlength="80" required></label>
    <label>Nomor WhatsApp<input name="phone" type="tel" inputmode="tel" autocomplete="tel" maxlength="20" required>
      <small>Obrolan baru selalu mulai dari kosong.</small></label>
    <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
    <p class="error" role="alert" hidden></p>
    <button type="submit">Mulai chat</button>
    <p class="note">Pesan disimpan sampai 45 hari setelah chat selesai.</p>
  </form>

  <section class="chat" id="chat" hidden>
    <div class="thread" id="thread" aria-live="polite">
      <p class="card">Tulis pesanmu di bawah. Balasan CS muncul di sini, jadi biarkan halaman ini terbuka.</p>
    </div>
    <div class="composer">
      <p class="error" id="sendError" role="alert" hidden></p>
      <div class="emoji" id="emoji" role="group" aria-label="Pilih emoji" hidden></div>
      <form id="send">
        <button type="button" class="tool" id="emojiBtn" aria-label="Pilih emoji" aria-expanded="false">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01M15 9h.01"/></svg>
        </button>
        <button type="button" class="tool" id="photoBtn" aria-label="Kirim foto">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/></svg>
        </button>
        <input type="file" id="photo" accept="image/jpeg,image/png,image/webp" hidden>
        <input name="body" aria-label="Tulis pesan" placeholder="Tulis pesan" maxlength="2000" autocomplete="off" required>
        <button type="submit">Kirim</button>
      </form>
      <button type="button" id="restart" hidden>Mulai chat baru</button>
    </div>
  </section>
</main>
<div class="viewer" id="viewer" role="dialog" aria-modal="true" aria-label="Foto" hidden>
  <button type="button" id="viewerClose">Tutup</button>
  <img id="viewerImg" alt="Foto dalam chat">
</div>
<script>
(() => {
  const $ = id => document.getElementById(id)
  const intro = $('intro'), chat = $('chat'), thread = $('thread'), send = $('send'), sendError = $('sendError')
  const welcome = thread.firstElementChild
  const title = document.title
  let after = 0, readUpto = 0, timer = null, busy = false, firstLoad = true, audio = null, blink = null

  const api = (path, body) => fetch('/chat-api/' + path, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) }
    : { headers: { Accept: 'application/json' } })

  async function errorText(res) {
    if (res.status === 429) return 'Terlalu banyak percobaan. Tunggu sebentar, lalu coba lagi.'
    const data = await res.json().catch(() => ({}))
    return data.error || 'Belum berhasil terkirim. Coba lagi.'
  }
  function show(el, message) { el.textContent = message || ''; el.hidden = !message }

  function showForm() {
    stop(); chat.hidden = true; intro.hidden = false
    $('status').textContent = @json('CS '.$label)
  }
  function showChat() { intro.hidden = true; chat.hidden = false; reset(); poll() }
  function reset() { after = 0; readUpto = 0; firstLoad = true; thread.replaceChildren(welcome); send.hidden = false; $('restart').hidden = true; show(sendError) }
  function stop() { clearTimeout(timer); timer = null }

  const STATE = { sending: 'Mengirim…', sent: '✓ Terkirim', read: '✓✓ Dibaca', failed: 'Gagal terkirim' }
  function setState(el, kind) {
    const time = el.querySelector('time')
    let tag = time.querySelector('.state')
    if (!tag) { tag = document.createElement('span'); tag.className = 'state'; time.append(tag) }
    tag.textContent = STATE[kind]
  }
  function refreshStates() {
    thread.querySelectorAll('.mine[data-id]').forEach(el => setState(el, Number(el.dataset.id) <= readUpto ? 'read' : 'sent'))
  }
  const clock = () => new Date().toTimeString().slice(0, 5).replace(':', '.')

  function bubble(m) {
    if (thread.querySelector('[data-id="' + m.id + '"]')) return
    const el = document.createElement('div')
    el.className = 'msg ' + (m.from === 'customer' ? 'mine' : 'theirs')
    el.dataset.id = m.id
    if (m.name) { const who = document.createElement('b'); who.textContent = m.name; el.append(who) }
    if (m.image) {
      const link = document.createElement('a'), img = document.createElement('img')
      link.href = img.src = '/chat-api/image/' + m.id
      link.addEventListener('click', e => { e.preventDefault(); openViewer(img.src) })
      img.alt = 'Foto dalam chat'; img.loading = 'lazy'
      link.append(img); el.append(link)
    }
    if (m.body) el.append(document.createTextNode(m.body))
    const time = document.createElement('time'); time.textContent = String(m.at).slice(11, 16).replace(':', '.'); el.append(time)
    if (m.from === 'customer') setState(el, m.id <= readUpto ? 'read' : 'sent')
    thread.append(el)
  }

  // Pesan keluar tampil dulu sebagai "Mengirim…", lalu "Terkirim", "Dibaca", atau "Gagal" dengan tombol kirim ulang.
  function outgoing(label, action) {
    const el = document.createElement('div'); el.className = 'msg mine'
    el.append(document.createTextNode(label))
    const time = document.createElement('time'); time.textContent = clock(); el.append(time)
    thread.append(el); thread.scrollTop = thread.scrollHeight
    transmit(el, action)
  }
  async function transmit(el, action) {
    el.className = 'msg mine pending'; el.querySelector('.retry')?.remove(); setState(el, 'sending'); show(sendError)
    try {
      const res = await action()
      if (!res.ok) throw new Error(await errorText(res))
      const sent = await res.json()
      el.classList.remove('pending')
      if (thread.querySelector('[data-id="' + sent.id + '"]')) el.remove()
      else {
        el.dataset.id = sent.id
        el.querySelector('time').firstChild.textContent = String(sent.at).slice(11, 16).replace(':', '.')
        setState(el, sent.id <= readUpto ? 'read' : 'sent')
      }
      poll()
    } catch (err) {
      const reason = err instanceof TypeError ? 'Koneksi terputus. Pesanmu belum terkirim.' : err.message
      el.className = 'msg mine failed'; setState(el, 'failed'); show(sendError, reason)
      const row = document.createElement('div'); row.className = 'retry'
      const again = document.createElement('button'); again.type = 'button'; again.textContent = 'Kirim ulang'
      again.addEventListener('click', () => transmit(el, action))
      const drop = document.createElement('button'); drop.type = 'button'; drop.className = 'ghost'; drop.textContent = 'Hapus'
      drop.addEventListener('click', () => { el.remove(); show(sendError) })
      row.append(again, drop); el.append(row)
    }
  }

  // Foto dibuka di lapisan dalam halaman, bukan tab baru. Tombol Back HP menutupnya dan kembali ke chat.
  let lastFocus = null
  function openViewer(src) {
    lastFocus = document.activeElement
    $('viewerImg').src = src; $('viewer').hidden = false
    history.pushState({ viewer: true }, ''); $('viewerClose').focus()
  }
  function closeViewer(fromPop) {
    if ($('viewer').hidden) return
    $('viewer').hidden = true; $('viewerImg').removeAttribute('src')
    if (!fromPop) history.back()
    lastFocus?.focus()
  }
  $('viewerClose').addEventListener('click', () => closeViewer(false))
  $('viewer').addEventListener('click', e => { if (e.target === $('viewer')) closeViewer(false) })
  window.addEventListener('popstate', () => closeViewer(true))
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeViewer(false) })

  function alertNew() {
    if (audio) {
      const osc = audio.createOscillator(), gain = audio.createGain()
      osc.frequency.value = 880; gain.gain.value = 0.08
      osc.connect(gain).connect(audio.destination); osc.start(); osc.stop(audio.currentTime + 0.18)
    }
    if (document.hidden && !blink) {
      let on = false
      blink = setInterval(() => { on = !on; document.title = on ? 'Ada balasan CS' : title }, 1000)
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { clearInterval(blink); blink = null; document.title = title; if (!chat.hidden) poll() }
  })
  const unlockAudio = () => { audio ||= new (window.AudioContext || window.webkitAudioContext)(); audio.resume() }

  async function poll() {
    stop()
    if (busy) return
    busy = true
    let delay = 4000, ended = false
    try {
      const res = await api('messages?after=' + after + (document.hidden ? '' : '&read=1'))
      if (res.status === 401 || res.status === 404) { showForm(); return }
      if (res.ok) {
        const data = await res.json()
        readUpto = data.read_upto || 0
        const fresh = data.messages.filter(m => m.id > after)
        fresh.forEach(m => { bubble(m); after = m.id })
        const staff = [...fresh].reverse().find(m => m.name)
        if (staff) $('status').textContent = 'Dibalas ' + staff.name
        if (!firstLoad && fresh.some(m => m.from === 'staff')) alertNew()
        if (fresh.length) thread.scrollTop = thread.scrollHeight
        refreshStates()
        firstLoad = false
        ended = data.ended
        if (ended) {
          const card = document.createElement('p'); card.className = 'card'; card.textContent = 'Chat ini sudah selesai.'
          thread.append(card); thread.scrollTop = thread.scrollHeight
          send.hidden = true; $('restart').hidden = false
        }
      } else delay = 15000
    } catch { delay = 10000 } finally { busy = false }
    if (!ended && !chat.hidden) timer = setTimeout(poll, delay)
  }

  intro.addEventListener('submit', async e => {
    e.preventDefault(); unlockAudio()
    const button = intro.querySelector('button'), error = intro.querySelector('.error')
    const data = Object.fromEntries(new FormData(intro))
    if (!data.website) delete data.website
    button.disabled = true; show(error)
    try {
      const res = await api('start', data)
      if (res.ok) showChat()
      else show(error, await errorText(res))
    } catch { show(error, 'Koneksi terputus. Coba lagi.') }
    button.disabled = false
  })

  send.addEventListener('submit', e => {
    e.preventDefault(); unlockAudio()
    const input = send.elements.body
    const body = input.value.trim()
    if (!body) return
    input.value = ''; input.focus()
    outgoing(body, () => api('message', { body }))
  })

  const EMOJI = ['😊','😄','😁','🙂','😅','😂','🥰','😍','😘','🤗','🥹','😢','😭','😔','🙏','🤝','👍','👌','🙌','👏','💪','✌️','👋','🤞','❤️','💖','💕','💗','🌸','🌷','🌿','✨','⭐','🔥','🎉','🎁','🛍️','📦','🚚','💳','✅','☑️','❗','❓','⏰','📸','💬','🧴']
  const panel = $('emoji'), emojiBtn = $('emojiBtn'), field = send.elements.body
  EMOJI.forEach(char => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = char
    b.addEventListener('click', () => {
      const at = field.selectionStart ?? field.value.length, to = field.selectionEnd ?? at
      field.value = (field.value.slice(0, at) + char + field.value.slice(to)).slice(0, 2000)
      field.focus(); field.setSelectionRange(at + char.length, at + char.length)
    })
    panel.append(b)
  })
  function togglePanel(open) { panel.hidden = !open; emojiBtn.setAttribute('aria-expanded', String(open)) }
  emojiBtn.addEventListener('click', () => togglePanel(panel.hidden))
  chat.addEventListener('keydown', e => { if (e.key === 'Escape') togglePanel(false) })

  // Foto HP dikecilkan dulu; server menolak di atas 1 MB.
  async function shrink(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Pilih foto JPG, PNG, atau WebP.')
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close()
    for (const q of [0.82, 0.7, 0.55, 0.4]) {
      const blob = await new Promise(done => canvas.toBlob(done, 'image/jpeg', q))
      if (blob && blob.size <= 900 * 1024) return blob
    }
    throw new Error('Foto terlalu besar. Pilih foto lain.')
  }
  $('photoBtn').addEventListener('click', () => { unlockAudio(); $('photo').click() })
  $('photo').addEventListener('change', e => {
    const file = e.target.files[0]; e.target.value = ''
    if (!file) return
    togglePanel(false)
    outgoing('Foto', async () => {
      const form = new FormData(); form.append('image', await shrink(file), 'foto.jpg')
      return fetch('/chat-api/image', { method: 'POST', headers: { Accept: 'application/json' }, body: form })
    })
  })

  $('restart').addEventListener('click', showForm)

  // Keluar dari chat: kembali ke halaman toko asal. Tanpa riwayat dan tanpa referrer, tombol tidak ditampilkan.
  const leave = $('leave')
  if (history.length > 1 || document.referrer) {
    leave.hidden = false
    leave.addEventListener('click', () => {
      if (history.length > 1) history.back(); else location.href = document.referrer
    })
  }
  // Bunyi notifikasi baru boleh diputar setelah pengunjung menyentuh halaman sekali, walau belum mengetik.
  document.addEventListener('pointerdown', unlockAudio, { once: true })

  api('messages').then(res => res.ok ? showChat() : showForm()).catch(showForm)
})()
</script>
</body>
</html>
