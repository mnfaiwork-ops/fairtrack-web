/**
 * A small, hand-picked emoji set for the "Gabung Pesan" editor.
 *
 * Deliberately NOT a dependency and not the full Unicode table: the CS team sends Indonesian
 * skincare/retention messages, so the useful set is a few hundred — greetings, thanks, hearts,
 * sparkles, delivery/payment, and the emotion faces that actually show up in their chats. A search
 * box over this list is faster than scrolling a full picker and keeps the desktop bundle small.
 *
 * `keywords` are Indonesian (plus a few English) so a CS typing "terima kasih" or "kirim" finds
 * the right glyph without knowing its official name.
 */
export interface EmojiEntry {
  char: string
  keywords: string[]
}

export interface EmojiGroup {
  label: string
  emojis: EmojiEntry[]
}

export const EMOJI_GROUPS: EmojiGroup[] = [
  {
    label: 'Sapaan',
    emojis: [
      { char: '👋', keywords: ['hai', 'halo', 'wave', 'sapaan'] },
      { char: '🙏', keywords: ['terima kasih', 'makasih', 'thanks', 'tolong', 'maaf', 'pray'] },
      { char: '😊', keywords: ['senyum', 'smile', 'ramah', 'tersenyum'] },
      { char: '😄', keywords: ['senang', 'happy', 'gembira'] },
      { char: '☺️', keywords: ['senyum', 'smile', 'ramah'] },
      { char: '🤗', keywords: ['peluk', 'hug', 'hangat'] },
      { char: '🙌', keywords: ['hore', 'yay', 'angkat tangan', 'praise'] },
      { char: '👏', keywords: ['tepuk tangan', 'clap', 'bagus'] },
      { char: '🤝', keywords: ['sepakat', 'deal', 'handshake', 'kerja sama'] },
      { char: '✌️', keywords: ['damai', 'peace', 'dua'] },
      { char: '🫶', keywords: ['cinta', 'love', 'hati tangan'] },
      { char: '😉', keywords: ['kedip', 'wink', 'bercanda'] },
    ],
  },
  {
    label: 'Emosi',
    emojis: [
      { char: '😍', keywords: ['suka', 'love', 'cinta', 'mata hati'] },
      { char: '🥰', keywords: ['sayang', 'love', 'cinta'] },
      { char: '😘', keywords: ['cium', 'kiss', 'sayang'] },
      { char: '😁', keywords: ['senyum lebar', 'grin', 'gigi'] },
      { char: '🤩', keywords: ['wow', 'star', 'kagum', 'bintang'] },
      { char: '😎', keywords: ['keren', 'cool', 'santai'] },
      { char: '🥳', keywords: ['pesta', 'party', 'selamat'] },
      { char: '😢', keywords: ['sedih', 'cry', 'menangis'] },
      { char: '😭', keywords: ['menangis', 'cry', 'sedih'] },
      { char: '😅', keywords: ['gugup', 'nervous', 'keringat', 'sweat'] },
      { char: '🙈', keywords: ['malu', 'shy', 'tutup mata'] },
      { char: '🤔', keywords: ['berpikir', 'think', 'pikir'] },
      { char: '😴', keywords: ['tidur', 'sleep', 'ngantuk'] },
      { char: '🥺', keywords: ['memohon', 'please', 'mohon'] },
      { char: '😇', keywords: ['malaikat', 'angel', 'baik'] },
      { char: '🤭', keywords: ['tertawa', 'giggle', 'malu'] },
    ],
  },
  {
    label: 'Hati & Kilau',
    emojis: [
      { char: '❤️', keywords: ['hati', 'heart', 'cinta', 'love'] },
      { char: '💕', keywords: ['hati', 'love', 'cinta'] },
      { char: '💖', keywords: ['hati berkilau', 'love', 'sparkle'] },
      { char: '💗', keywords: ['hati', 'love', 'pink'] },
      { char: '💚', keywords: ['hati hijau', 'love'] },
      { char: '💛', keywords: ['hati kuning', 'love'] },
      { char: '🩷', keywords: ['hati pink', 'love'] },
      { char: '✨', keywords: ['kilau', 'sparkle', 'bersinar', 'glow'] },
      { char: '⭐', keywords: ['bintang', 'star', 'favorit'] },
      { char: '🌟', keywords: ['bintang', 'star', 'bersinar'] },
      { char: '💫', keywords: ['kilau', 'dizzy', 'bintang'] },
      { char: '🔥', keywords: ['api', 'fire', 'hot', 'laku', 'best seller'] },
      { char: '💯', keywords: ['seratus', 'sempurna', 'perfect', '100'] },
      { char: '🌈', keywords: ['pelangi', 'rainbow', 'warna'] },
      { char: '🎉', keywords: ['selamat', 'party', 'perayaan', 'confetti'] },
      { char: '🎊', keywords: ['selamat', 'party', 'confetti'] },
    ],
  },
  {
    label: 'Produk & Belanja',
    emojis: [
      { char: '🛍️', keywords: ['belanja', 'shopping', 'tas'] },
      { char: '🛒', keywords: ['keranjang', 'cart', 'belanja', 'order'] },
      { char: '💳', keywords: ['kartu', 'card', 'bayar', 'payment'] },
      { char: '💸', keywords: ['uang', 'money', 'bayar', 'diskon'] },
      { char: '💰', keywords: ['uang', 'money', 'harga', 'price'] },
      { char: '🏷️', keywords: ['label', 'tag', 'harga', 'diskon'] },
      { char: '🎁', keywords: ['hadiah', 'gift', 'bonus'] },
      { char: '🧴', keywords: ['botol', 'lotion', 'skincare', 'produk', 'sabun'] },
      { char: '🧼', keywords: ['sabun', 'soap', 'cuci'] },
      { char: '💄', keywords: ['lipstik', 'makeup', 'kecantikan'] },
      { char: '🌸', keywords: ['bunga', 'flower', 'sakura', 'cantik'] },
      { char: '🌺', keywords: ['bunga', 'flower', 'cantik'] },
      { char: '🌹', keywords: ['mawar', 'rose', 'cinta'] },
      { char: '🍃', keywords: ['daun', 'leaf', 'alami', 'natural'] },
      { char: '🌿', keywords: ['daun', 'herbal', 'alami', 'natural'] },
      { char: '💎', keywords: ['berlian', 'diamond', 'premium', 'mahal'] },
    ],
  },
  {
    label: 'Pengiriman',
    emojis: [
      { char: '🚚', keywords: ['truk', 'truck', 'kirim', 'delivery'] },
      { char: '📦', keywords: ['paket', 'package', 'box', 'kirim'] },
      { char: '✈️', keywords: ['pesawat', 'plane', 'kirim', 'fast'] },
      { char: '🛵', keywords: ['motor', 'kurir', 'kirim', 'ojek'] },
      { char: '🏠', keywords: ['rumah', 'home', 'alamat', 'sampai'] },
      { char: '📍', keywords: ['lokasi', 'pin', 'alamat', 'maps'] },
      { char: '🗺️', keywords: ['peta', 'map', 'alamat'] },
      { char: '⏰', keywords: ['jam', 'alarm', 'waktu', 'reminder'] },
      { char: '📅', keywords: ['kalender', 'calendar', 'tanggal', 'jadwal'] },
      { char: '✅', keywords: ['cek', 'check', 'ok', 'selesai', 'beres'] },
      { char: '📌', keywords: ['pin', 'penting', 'catatan'] },
      { char: '🔔', keywords: ['lonceng', 'bell', 'notifikasi', 'ingat'] },
    ],
  },
  {
    label: 'Bantuan & Info',
    emojis: [
      { char: '📢', keywords: ['pengumuman', 'announce', 'info', 'promo'] },
      { char: '📣', keywords: ['promo', 'megaphone', 'info'] },
      { char: '💡', keywords: ['ide', 'idea', 'tips', 'lampu'] },
      { char: 'ℹ️', keywords: ['info', 'informasi', 'keterangan'] },
      { char: '❓', keywords: ['tanya', 'question', 'help'] },
      { char: '❗', keywords: ['penting', 'exclaim', 'perhatian'] },
      { char: '⚠️', keywords: ['peringatan', 'warning', 'awas', 'hati-hati'] },
      { char: '🔗', keywords: ['link', 'tautan', 'url'] },
      { char: '📱', keywords: ['hp', 'phone', 'whatsapp', 'handphone'] },
      { char: '💬', keywords: ['chat', 'pesan', 'message', 'bicara'] },
      { char: '📝', keywords: ['catatan', 'note', 'tulis'] },
      { char: '🕐', keywords: ['jam', 'time', 'waktu', 'sebentar'] },
      { char: '🙋', keywords: ['tanya', 'angkat tangan', 'siap'] },
      { char: '👍', keywords: ['jempol', 'ok', 'bagus', 'setuju', 'thumb'] },
      { char: '🙏', keywords: ['tolong', 'mohon', 'terima kasih', 'pray'] },
      { char: '💪', keywords: ['semangat', 'kuat', 'strong', 'fight'] },
    ],
  },
]

/** Flattened list, used for the search box. */
export const ALL_EMOJIS: EmojiEntry[] = EMOJI_GROUPS.flatMap(g => g.emojis)

/**
 * Filter emojis by a free-text query. Matches the emoji itself or any keyword (case-insensitive).
 * An empty query returns everything, so the caller can render groups unchanged.
 */
export function searchEmojis(query: string): EmojiEntry[] {
  const q = query.trim().toLowerCase()
  if (!q) return ALL_EMOJIS
  return ALL_EMOJIS.filter(e =>
    e.char.includes(q) || e.keywords.some(k => k.includes(q))
  )
}
