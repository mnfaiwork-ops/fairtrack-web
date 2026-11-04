/**
 * Logika murni halaman Gabung Gambar.
 *
 * Meta menagih WhatsApp API per pesan (bubble) sejak 1 Okt 2026. Mengirim banyak gambar katalog
 * satu per satu mahal; halaman ini menggabungkannya jadi satu PDF atau satu gambar kolase.
 * Modul ini murni (tanpa DOM dan React) supaya bisa dites headless; aturan halaman, kolase, dan
 * PDF-nya sama dengan src-tauri/src/image_pdf.rs di FT CS desktop.
 */

export type Rotation = 0 | 90 | 180 | 270
/** `file` null = baris dari preset yang gambarnya belum dipilih ulang di laptop ini. */
export interface ImgItem { id: string; name: string; file: File | null; rotation: Rotation }
export type QualityMode = 'hemat' | 'seimbang' | 'tajam' | 'manual'
/** `pdf` = satu halaman per gambar; `gambar` = satu JPEG kolase, untuk customer yang bingung membuka PDF. */
export type OutputKind = 'pdf' | 'gambar'
/** Kolom kolase. 0 = otomatis (dipilih 1-3 yang memberi tiap gambar lebar terbesar). */
export type Columns = 0 | 1 | 2 | 3
export interface Settings { mode: QualityMode; maxEdge: number; quality: number; output: OutputKind; columns: Columns }

export const MODE_PRESETS: Record<Exclude<QualityMode, 'manual'>, { maxEdge: number; quality: number }> = {
  hemat: { maxEdge: 1200, quality: 70 },
  seimbang: { maxEdge: 1600, quality: 80 },
  tajam: { maxEdge: 2200, quality: 88 },
}

export const DEFAULT_SETTINGS: Settings = { mode: 'seimbang', maxEdge: 1600, quality: 80, output: 'pdf', columns: 0 }
/** WhatsApp memperkecil foto biasa ke sekitar sisi 1600px; lebih dari ini perlu dikirim HD. */
export const WA_PHOTO_EDGE = 1600
export const MAX_IMAGES = 30
export const SIZE_WARN_BYTES = 2 * 1024 * 1024

/** Bawa nilai apa pun ke salah satu dari 0/90/180/270. */
export function normalizeRotation(n: number): Rotation {
  const r = ((Math.round(n) % 360) + 360) % 360
  if (r === 90 || r === 180 || r === 270) return r
  return 0
}

/** Preset mode -> angka nyata. Mode manual memakai field apa adanya. */
export function modeSettings(s: Pick<Settings, 'mode' | 'maxEdge' | 'quality'>): { maxEdge: number; quality: number } {
  if (s.mode === 'manual') return { maxEdge: s.maxEdge || 1600, quality: s.quality || 80 }
  return MODE_PRESETS[s.mode]
}

/**
 * Pindahkan item dari slot `from` ke slot `to` (semantik "lepas di baris tujuan":
 * item hasil pindah MENEMPATI slot `to`, item lain bergeser). Mengembalikan array BARU;
 * input tidak pernah dimutasi. `from`/`to` di luar rentang (atau sama) -> salinan utuh.
 *
 * Catatan: `from`/`to` dihitung pemanggil pada array SEBELUM pindah. Karena hapus+sisip
 * saling meniadakan pergeseran indeks, indeks `to` polos sudah tepat — koreksi `to - 1`
 * justru membuat drag turun ke baris tetangga jadi no-op. Ada test murni di
 * scripts/verify-gabung-gambar.ts (lihat blok "moveItem").
 */
export function moveItem<T>(arr: T[], from: number, to: number): T[] {
  const next = [...arr]
  if (from < 0 || from >= next.length || to < 0 || to >= next.length || from === to) return next
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}

/**
 * Estimasi ukuran PDF: jumlahkan piksel efektif (setelah downscale) × rasio byte/piksel.
 * Rasio disetel kasar terhadap quality; cukup agar slider terasa responsif, bukan untuk presisi.
 */
export function estimateBytes(
  items: ImgItem[],
  meta: Record<string, { width: number; height: number } | undefined>,
  s: Pick<Settings, 'mode' | 'maxEdge' | 'quality'>,
): number {
  const { maxEdge, quality } = modeSettings(s)
  let totalPx = 0
  let known = 0
  for (const it of items) {
    const m = meta[it.id]
    if (!m) continue
    known++
    const longest = Math.max(m.width, m.height) || 1
    const scale = Math.min(1, maxEdge / longest)
    totalPx += m.width * scale * m.height * scale
  }
  const bpp = 0.05 + (quality - 60) * 0.0017
  const perUnknown = 800 * 1000 // asumsi 800x1000 px untuk gambar yang metanya belum ada
  totalPx += (items.length - known) * perUnknown
  return Math.round(totalPx * bpp) + 4096 * items.length
}

/** Preset menyimpan nama file, bukan gambarnya: browser tidak boleh membaca file laptop tanpa dipilih CS. */
export function serializePreset(items: ImgItem[], settings: Settings): string {
  return JSON.stringify({ v: 2, items: items.map(i => ({ name: i.name, rotation: i.rotation })), settings })
}

export function parsePreset(json: string): { items: { name: string; rotation: Rotation }[]; settings: Settings } | null {
  try {
    const raw = JSON.parse(json) as unknown
    if (typeof raw !== 'object' || raw === null) return null
    const obj = raw as Record<string, unknown>
    if (!Array.isArray(obj.items)) return null
    const items: { name: string; rotation: Rotation }[] = []
    for (const entry of obj.items) {
      if (typeof entry !== 'object' || entry === null) continue
      const r = entry as Record<string, unknown>
      if (typeof r.name !== 'string' || !r.name) continue
      items.push({ name: r.name, rotation: normalizeRotation(Number(r.rotation) || 0) })
    }
    if (items.length === 0) return null
    return { items, settings: normalizeSettings(obj.settings) }
  } catch {
    return null
  }
}

/** Setting dari preset atau localStorage. Nilai yang hilang diisi default. */
export function normalizeSettings(raw: unknown): Settings {
  const rs = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const mode = (['hemat', 'seimbang', 'tajam', 'manual'].includes(String(rs.mode)) ? rs.mode : 'seimbang') as QualityMode
  return {
    mode,
    maxEdge: typeof rs.maxEdge === 'number' ? rs.maxEdge : DEFAULT_SETTINGS.maxEdge,
    quality: typeof rs.quality === 'number' ? rs.quality : DEFAULT_SETTINGS.quality,
    output: rs.output === 'gambar' ? 'gambar' : 'pdf',
    columns: ([0, 1, 2, 3] as const).find(c => c === rs.columns) ?? 0,
  }
}

export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${n} B`
}

/** Angka nyata yang dipakai render. Mode preset memakai angkanya; manual memakai field apa adanya. */
export function resolveQuality(s: Pick<Settings, 'mode' | 'maxEdge' | 'quality'>): { maxEdge: number; quality: number } {
  const { maxEdge, quality } = modeSettings(s)
  return { maxEdge: Math.max(1, maxEdge), quality: Math.min(100, Math.max(1, quality)) }
}

/** Ukuran halaman: sisi terpanjang dibatasi `maxEdge`, gambar kecil tidak diperbesar. */
export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (longest <= maxEdge) return { width, height }
  const scale = maxEdge / longest
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** Sisi terpanjang kolase: dua kali `maxEdge`, dijepit 1600..4096 supaya Hemat tetap kecil dan Tajam tidak melebihi foto HD WhatsApp. */
export function collageCap(maxEdge: number): number {
  return Math.min(4096, Math.max(1600, maxEdge * 2))
}

export type Dim = readonly [width: number, height: number]
/** Kotak satu gambar di kanvas kolase. */
export interface Cell { x: number; y: number; w: number; h: number }

/** Semua sel selebar sama, baris setinggi gambar tertingginya, baris terakhir yang tidak penuh di tengah. */
export function collageLayout(dims: Dim[], columns: number, maxCell: number, cap: number): { width: number; height: number; boxes: Cell[] } {
  const cols = Math.min(Math.min(3, Math.max(1, columns)), Math.max(1, dims.length))
  const widest = Math.max(1, ...dims.map(d => d[0]))
  const lay = (cell: number, gap: number) => {
    const heights = dims.map(([w, h]) => Math.max(1, Math.floor((h * cell) / Math.max(1, w))))
    const rowWidth = (k: number) => k * cell + (k + 1) * gap
    const width = rowWidth(cols)
    const boxes: Cell[] = []
    let y = gap
    for (let i = 0; i < heights.length; i += cols) {
      const row = heights.slice(i, i + cols)
      const x0 = Math.floor((width - rowWidth(row.length)) / 2)
      row.forEach((h, c) => boxes.push({ x: x0 + gap + c * (cell + gap), y, w: cell, h }))
      y += Math.max(...row) + gap
    }
    return { width, height: y, boxes }
  }
  const cell0 = Math.max(1, Math.min(widest, maxCell))
  const gap0 = Math.max(4, Math.floor(cell0 / 60))
  const first = lay(cell0, gap0)
  const longest = Math.max(first.width, first.height)
  if (longest <= cap) return first
  const scale = cap / longest
  return lay(Math.max(1, Math.floor(cell0 * scale)), Math.max(1, Math.floor(gap0 * scale)))
}

/** `columns` 0 = otomatis: jumlah kolom 1-3 yang memberi tiap gambar lebar terbesar, karena itu yang menentukan tulisan masih terbaca. */
export function pickColumns(dims: Dim[], columns: number, maxCell: number, cap: number): number {
  const limit = Math.max(1, dims.length)
  if (columns > 0) return Math.min(Math.min(3, Math.max(1, columns)), limit)
  const cellWidth = (c: number) => collageLayout(dims, c, maxCell, cap).boxes[0]?.w ?? 0
  let best = 1
  for (let c = 1; c <= Math.min(3, limit); c++) if (cellWidth(c) > cellWidth(best)) best = c
  return best
}

/** PDF minimal: tiap halaman satu XObject JPEG (DCTDecode) seukuran halaman, 1 px = 1 pt. */
export function writePdf(pages: { jpeg: Uint8Array; width: number; height: number }[]): Uint8Array {
  const chunks: Uint8Array[] = []
  const encoder = new TextEncoder()
  let length = 0
  const push = (bytes: Uint8Array) => { chunks.push(bytes); length += bytes.length }
  const text = (t: string) => push(encoder.encode(t))

  push(new Uint8Array([...encoder.encode('%PDF-1.4\n%'), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))
  // Objek: 1 Catalog, 2 Pages, lalu per halaman 3 objek (Page, Contents, Image).
  const offsets = new Array<number>(3 + 3 * pages.length).fill(0)
  const pageId = (i: number) => 3 + 3 * i

  offsets[1] = length
  text('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')
  offsets[2] = length
  text(`2 0 obj\n<< /Type /Pages /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`)

  pages.forEach(({ jpeg, width: w, height: h }, i) => {
    const p = pageId(i), c = p + 1, im = p + 2
    offsets[p] = length
    text(`${p} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${c} 0 R >>\nendobj\n`)
    const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`
    offsets[c] = length
    text(`${c} 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`)
    offsets[im] = length
    text(`${im} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`)
    push(jpeg)
    text('\nendstream\nendobj\n')
  })

  const xref = length
  text(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`)
  for (const off of offsets.slice(1)) text(`${String(off).padStart(10, '0')} 00000 n \n`)
  text(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)

  const out = new Uint8Array(length)
  let at = 0
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length }
  return out
}
