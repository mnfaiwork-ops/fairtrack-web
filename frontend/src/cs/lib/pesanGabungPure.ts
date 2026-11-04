/**
 * Pure logic for the "Gabung Pesan" page.
 *
 * Meta charges the WhatsApp API per message (per "bubble") from 1 Oct. The CS team currently
 * sends one bubble per line, so the bill scales with the number of lines. This module folds
 * several messages into a single bubble while keeping them separable: a separator line (dash,
 * underscore, or a custom token the CS types) is placed between messages so the customer and
 * the CS can still tell where one message ends and the next begins.
 *
 * No database, no Tauri, no React — everything here is a pure function so it can be verified
 * headlessly in scripts/verify-pesan-gabung.ts.
 */

/** WhatsApp's own text-formatting markers. Selection gets wrapped in these pairs. */
export type WaFormat = 'bold' | 'italic' | 'strike' | 'code' | 'codeblock'

const FORMAT_MARKER: Record<WaFormat, string> = {
  bold: '*',
  italic: '_',
  strike: '~',
  code: '`',
  codeblock: '```',
}

/** Separator value for the Enter preset: messages are split by one empty line, no symbol. */
export const ENTER_SEPARATOR = '\n'

/**
 * Pemisah yang ditawarkan di UI. `value` = yang benar-benar mendarat di antara pesan.
 *
 * Panjang 1 (`-`, `_`) dan panjang 3 (`---`, `___`) ditawarkan: WhatsApp menggambar run 3+
 * sebagai garis horizontal, dan justru garis itu yang CS pakai untuk menandai ganti topik
 * dalam satu bubble. `enter` memisah dengan satu baris kosong tanpa simbol. `custom` menyerahkan
 * ke apa pun yang CS ketik.
 */
export const SEPARATOR_PRESETS = [
  { id: 'dash', label: 'Strip (-)', value: '-' },
  { id: 'dash3', label: 'Strip tiga (---)', value: '---' },
  { id: 'underscore', label: 'Garis bawah (_)', value: '_' },
  { id: 'underscore3', label: 'Garis bawah tiga (___)', value: '___' },
  { id: 'enter', label: 'Enter (baris kosong)', value: ENTER_SEPARATOR },
] as const

export type SeparatorPresetId = (typeof SEPARATOR_PRESETS)[number]['id'] | 'custom'

export const MIN_BOXES = 2
export const MAX_BOXES = 10

/**
 * One message box. Width is not fixed to a single value because WhatsApp wraps at the recipient's
 * screen, not ours — `minWidth` only guards against over-aggressive collapsing of blank lines.
 */
export interface MessageBox {
  id: string
  text: string
}

/**
 * Trim each box and drop boxes that are empty after trimming, so trailing blank boxes created by
 * pressing "+" and never typing do not add a stray separator to the output.
 */
export function cleanMessages(messages: string[]): string[] {
  return messages.map(m => m.trim()).filter(m => m.length > 0)
}

/**
 * Gabungkan beberapa pesan jadi satu bubble.
 *
 * Pemisah ditaruh di barisnya sendiri di antara pesan. Panjang karakter dibiarkan apa adanya:
 * CS bisa memilih 1 (`-`) atau 3 (`---`), dan run 3+ memang dirender WhatsApp sebagai garis
 * horizontal — itu fitur yang dipakai untuk menandai ganti topik, bukan efek samping.
 * Baris kosong berturut-turut diciutkan karena WhatsApp membuangnya saat render.
 *
 * @returns the single bubble body. Empty when no message has content.
 */
export function joinMessages(messages: string[], separator: string): string {
  const cleaned = cleanMessages(messages).map(collapseBlankLines)
  if (cleaned.length === 0) return ''
  if (cleaned.length === 1) return cleaned[0]

  if (separator === ENTER_SEPARATOR) return cleaned.join('\n\n')

  const sepLine = separator.trim()
  // An empty separator means the CS wants the messages run together with just a newline; that is a
  // legitimate choice (some messages are continuations), so honour it rather than substituting '-'.
  const joiner = sepLine.length > 0 ? `\n${sepLine}\n` : '\n'
  return cleaned.join(joiner)
}

/** Collapse 3+ consecutive newlines to 2 (one blank line). WhatsApp never shows more. */
export function collapseBlankLines(text: string): string {
  return text.replace(/\n{3,}/g, '\n\n')
}

/**
 * Wrap a selection in a WhatsApp formatting marker.
 *
 * Two behaviours, matching every chat editor:
 *   - Non-empty selection -> the selection is wrapped: "*pagi*".
 *   - Empty selection     -> an empty marker pair is inserted at the caret so the next thing typed
 *                            lands inside it, i.e. "*|*"; the returned selection sits between the
 *                            markers so a follow-up toggle or typing behaves as expected.
 *
 * Returning the new caret positions (rather than mutating a textarea) keeps this testable and lets
 * the component re-apply focus/selection after React re-renders.
 */
export function wrapSelection(
  text: string,
  selStart: number,
  selEnd: number,
  format: WaFormat,
): { text: string; selStart: number; selEnd: number } {
  const marker = FORMAT_MARKER[format]
  const lo = Math.max(0, Math.min(selStart, selEnd))
  const hi = Math.min(text.length, Math.max(selStart, selEnd))
  const start = Math.min(lo, text.length)
  const end = Math.max(start, hi)
  const selected = text.slice(start, end)

  const before = text.slice(0, start)
  const after = text.slice(end)

  // Already wrapped exactly? Unwrap, so the button toggles instead of nesting forever.
  const alreadyWrapped =
    selected.length > 0 &&
    before.endsWith(marker) &&
    after.startsWith(marker) &&
    before.length >= marker.length
  if (alreadyWrapped) {
    return {
      text: before.slice(0, before.length - marker.length) + selected + after.slice(marker.length),
      selStart: start - marker.length,
      selEnd: end - marker.length,
    }
  }

  const wrapped = marker + selected + marker
  const newText = before + wrapped + after
  // With no selection, collapse the caret between the markers so typing fills the pair.
  // With a selection, keep the selection on the original text (now shifted right by the marker).
  if (selected.length === 0) {
    const caret = start + marker.length
    return { text: newText, selStart: caret, selEnd: caret }
  }
  return { text: newText, selStart: start + marker.length, selEnd: end + marker.length }
}

/**
 * Insert an emoji at the caret, replacing the selection if there is one.
 * Same shape as wrapSelection so the component treats both the same way.
 */
export function insertAtCaret(
  text: string,
  selStart: number,
  selEnd: number,
  insert: string,
): { text: string; selStart: number; selEnd: number } {
  const lo = Math.max(0, Math.min(selStart, selEnd))
  const hi = Math.min(text.length, Math.max(selStart, selEnd))
  const start = Math.min(lo, text.length)
  const end = Math.max(start, hi)
  const newText = text.slice(0, start) + insert + text.slice(end)
  const caret = start + insert.length
  return { text: newText, selStart: caret, selEnd: caret }
}

/**
 * Serialise a box set + separator into the string stored in a `message_templates` row of kind
 * 'set'. JSON, not a delimiter string, because a message may itself contain any delimiter —
 * including the separator — and a CS pasting a wall of text should never corrupt a saved template.
 */
export function serializeBoxSet(messages: string[], separator: string, separatorId: string): string {
  return JSON.stringify({ v: 1, separatorId, separator, messages })
}

export interface ParsedBoxSet {
  messages: string[]
  separator: string
  separatorId: string
}

/**
 * Read a box-set template back. Anything malformed returns null so the caller falls back to a
 * plain-text template rather than filling the editor with garbage.
 */
export function parseBoxSet(json: string): ParsedBoxSet | null {
  try {
    const raw = JSON.parse(json) as unknown
    if (typeof raw !== 'object' || raw === null) return null
    const obj = raw as Record<string, unknown>
    if (!Array.isArray(obj.messages)) return null
    const messages = obj.messages.filter((m): m is string => typeof m === 'string')
    if (messages.length === 0) return null
    return {
      messages,
      separator: typeof obj.separator === 'string' ? obj.separator : '-',
      separatorId: typeof obj.separatorId === 'string' ? obj.separatorId : 'dash',
    }
  } catch {
    return null
  }
}

/** Resolve the actual separator string from the chosen preset plus the custom input. */
export function resolveSeparator(separatorId: SeparatorPresetId, custom: string): string {
  if (separatorId === 'custom') return custom
  const preset = SEPARATOR_PRESETS.find(p => p.id === separatorId)
  return preset ? preset.value : '-'
}
