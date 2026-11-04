// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/cs/lib/gabungGambarPure.test.mjs
// Angka kolase dan halaman sama dengan test Rust di image_pdf.rs FT CS.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  collageCap, collageLayout, fitWithin, moveItem, parsePreset, pickColumns, resolveQuality, serializePreset, writePdf,
  DEFAULT_SETTINGS,
} from './gabungGambarPure.ts'

test('mode presets match desktop', () => {
  assert.deepEqual(resolveQuality({ mode: 'hemat', maxEdge: 0, quality: 0 }), { maxEdge: 1200, quality: 70 })
  assert.deepEqual(resolveQuality({ mode: 'seimbang', maxEdge: 0, quality: 0 }), { maxEdge: 1600, quality: 80 })
  assert.deepEqual(resolveQuality({ mode: 'tajam', maxEdge: 0, quality: 0 }), { maxEdge: 2200, quality: 88 })
  assert.deepEqual(resolveQuality({ mode: 'manual', maxEdge: 900, quality: 60 }), { maxEdge: 900, quality: 60 })
})

test('pages shrink to maxEdge and never grow', () => {
  assert.deepEqual(fitWithin(200, 400, 200), { width: 100, height: 200 })
  assert.deepEqual(fitWithin(100, 300, 200), { width: 67, height: 200 })
  assert.deepEqual(fitWithin(50, 40, 200), { width: 50, height: 40 })
})

test('collage layout grids and centres the last row', () => {
  const { width, height, boxes } = collageLayout([[800, 1000], [800, 600], [400, 400]], 2, 800, 4096)
  const gap = Math.floor(800 / 60)
  assert.equal(width, 2 * 800 + 3 * gap)
  assert.deepEqual(boxes[0], { x: gap, y: gap, w: 800, h: 1000 })
  assert.deepEqual(boxes[1], { x: 2 * gap + 800, y: gap, w: 800, h: 600 })
  assert.deepEqual(boxes[2], { x: Math.floor((width - (800 + 2 * gap)) / 2) + gap, y: 2 * gap + 1000, w: 800, h: 800 })
  assert.equal(height, 3 * gap + 1000 + 800)
})

test('collage layout respects the cap', () => {
  const dims = Array(10).fill([1600, 2000])
  const { width, height, boxes } = collageLayout(dims, 1, 1600, 3200)
  assert.ok(Math.max(width, height) <= 3200)
  assert.ok(boxes.every(b => b.x + b.w <= width && b.y + b.h <= height))
  assert.equal(collageCap(1200), 2400)
  assert.equal(collageCap(2200), 4096)
  assert.equal(collageCap(700), 1600)
})

test('auto columns pick the widest cell', () => {
  const tall = Array(6).fill([1080, 1920])
  assert.equal(pickColumns(tall, 0, 1600, 3200), 3)
  const wide = Array(2).fill([1600, 900])
  assert.equal(pickColumns(wide, 0, 1600, 3200), 1)
  assert.equal(pickColumns(tall, 2, 1600, 3200), 2)
  assert.equal(pickColumns(wide, 3, 1600, 3200), 2)
})

test('pdf has one page per image and a valid xref', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0x01, 0xff, 0xd9])
  const pdf = writePdf([{ jpeg, width: 100, height: 200 }, { jpeg, width: 67, height: 200 }])
  const text = Buffer.from(pdf).toString('latin1')
  assert.ok(text.startsWith('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'))
  assert.ok(text.includes('/Count 2'))
  assert.ok(text.includes('/MediaBox [0 0 100 200]'))
  assert.ok(text.includes('/MediaBox [0 0 67 200]'))
  assert.ok(text.trimEnd().endsWith('%%EOF'))
  const xref = Number(/startxref\n(\d+)/.exec(text)[1])
  assert.equal(text.slice(xref, xref + 4), 'xref')
  const entries = text.slice(xref).split('\n').slice(3).filter(l => l.endsWith(' n '))
  assert.equal(entries.length, 8)
  entries.forEach((line, i) => assert.equal(text.slice(Number(line.slice(0, 10))).startsWith(`${i + 1} 0 obj`), true))
})

test('preset keeps names and rotation, never file contents', () => {
  const items = [{ id: 'a', name: 'a.jpg', file: null, rotation: 90 }]
  const parsed = parsePreset(serializePreset(items, DEFAULT_SETTINGS))
  assert.deepEqual(parsed.items, [{ name: 'a.jpg', rotation: 90 }])
  assert.equal(parsePreset('bukan json'), null)
  assert.equal(parsePreset('{"items":[]}'), null)
})

test('moveItem places the item in the target slot', () => {
  assert.deepEqual(moveItem([1, 2, 3], 0, 1), [2, 1, 3])
  assert.deepEqual(moveItem([1, 2, 3], 2, 0), [3, 1, 2])
})
