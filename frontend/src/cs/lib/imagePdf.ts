// Render Gabung Gambar di browser (pengganti image_pdf.rs): gambar tidak pernah diunggah ke server.
// Aturannya sama: orientasi EXIF, transparansi diratakan ke putih, rotasi searah jarum jam.
import {
  collageCap, collageLayout, fitWithin, pickColumns, resolveQuality, writePdf,
  type Dim, type ImgItem, type Settings,
} from './gabungGambarPure'

const dimsCache = new WeakMap<File, Promise<{ width: number, height: number }>>()

/** Ukuran setelah orientasi EXIF. Ditolak kalau file bukan gambar yang bisa dibuka browser. */
export function inspectImage(file: File): Promise<{ width: number, height: number }> {
  let cached = dimsCache.get(file)
  if (!cached) {
    cached = createImageBitmap(file).then(bmp => {
      const dims = { width: bmp.width, height: bmp.height }
      bmp.close()
      return dims
    })
    dimsCache.set(file, cached)
  }
  return cached
}

const rotated = (d: { width: number, height: number }, rotation: number): Dim =>
  rotation % 180 === 90 ? [d.height, d.width] : [d.width, d.height]

/** Baris yang bisa dipakai beserta ukurannya setelah dirotasi. Gambar rusak dilewati, sama seperti desktop. */
async function usable(items: ImgItem[]): Promise<{ item: ImgItem, file: File, dim: Dim }[]> {
  const rows = await Promise.all(items.map(async item => {
    if (!item.file) return null
    try {
      return { item, file: item.file, dim: rotated(await inspectImage(item.file), item.rotation) }
    } catch {
      return null
    }
  }))
  return rows.filter(r => r !== null)
}

/** Gambarkan satu file ke kotak (x, y, w, h) di kanvas. */
async function paint(ctx: CanvasRenderingContext2D, file: File, rotation: number, x: number, y: number, w: number, h: number): Promise<void> {
  const bmp = await createImageBitmap(file)
  ctx.save()
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.translate(x + w / 2, y + h / 2)
  ctx.rotate((rotation * Math.PI) / 180)
  const [dw, dh] = rotation % 180 === 90 ? [h, w] : [w, h]
  ctx.drawImage(bmp, -dw / 2, -dh / 2, dw, dh)
  ctx.restore()
  bmp.close()
}

function whiteCanvas(width: number, height: number): { canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Browser tidak bisa membuat kanvas gambar')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  return { canvas, ctx }
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Encode JPEG gagal'))), 'image/jpeg', quality / 100)
  })
}

async function renderPage(row: { item: ImgItem, file: File, dim: Dim }, maxEdge: number, quality: number) {
  const { width, height } = fitWithin(row.dim[0], row.dim[1], maxEdge)
  const { canvas, ctx } = whiteCanvas(width, height)
  await paint(ctx, row.file, row.item.rotation, 0, 0, width, height)
  return { blob: await toJpeg(canvas, quality), width, height }
}

export interface PdfPreview { jpeg: Blob | null, pages: number, dims: Dim[] }

/** Render satu halaman saja, byte yang sama dengan yang masuk ke PDF. */
export async function pdfPreview(items: ImgItem[], settings: Settings, page: number): Promise<PdfPreview> {
  const rows = await usable(items)
  if (rows.length === 0) return { jpeg: null, pages: 0, dims: [] }
  const { maxEdge, quality } = resolveQuality(settings)
  const idx = Math.min(Math.max(1, page), rows.length) - 1
  const { blob } = await renderPage(rows[idx], maxEdge, quality)
  return { jpeg: blob, pages: rows.length, dims: rows.map(r => r.dim) }
}

/** null = tidak ada gambar yang bisa dibuka, jadi tidak ada file yang dibuat. */
export async function buildPdf(items: ImgItem[], settings: Settings): Promise<{ blob: Blob, pages: number } | null> {
  const rows = await usable(items)
  if (rows.length === 0) return null
  const { maxEdge, quality } = resolveQuality(settings)
  const pages = []
  for (const row of rows) {
    const { blob, width, height } = await renderPage(row, maxEdge, quality)
    pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width, height })
  }
  return { blob: new Blob([writePdf(pages) as BlobPart], { type: 'application/pdf' }), pages: pages.length }
}

export interface Collage { blob: Blob, images: number, columns: number, width: number, height: number }

/** Satu gambar di memori sekaligus: decode, perkecil ke ukuran sel, tempel, buang. */
export async function buildCollage(items: ImgItem[], settings: Settings): Promise<Collage | null> {
  const rows = await usable(items)
  if (rows.length === 0) return null
  const { maxEdge, quality } = resolveQuality(settings)
  const dims = rows.map(r => r.dim)
  const cap = collageCap(maxEdge)
  const columns = pickColumns(dims, settings.columns, maxEdge, cap)
  const { width, height, boxes } = collageLayout(dims, columns, maxEdge, cap)
  const { canvas, ctx } = whiteCanvas(width, height)
  for (let i = 0; i < rows.length; i++) {
    const b = boxes[i]
    await paint(ctx, rows[i].file, rows[i].item.rotation, b.x, b.y, b.w, b.h)
  }
  return { blob: await toJpeg(canvas, quality), images: rows.length, columns, width, height }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
