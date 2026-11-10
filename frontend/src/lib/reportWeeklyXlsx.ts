// Fills the bundled A1 template by editing its sheet XML directly. The `xlsx` package would drop
// the charts and most formatting on a round trip; here those parts are never touched.
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate'
import { REPORT_WEEKLY_TEMPLATE_BASE64 } from './reportWeeklyTemplateData'
import { buildReportCells, chartSeriesNames, type Cell, type ReportModel } from './reportWeekly'

const SHEET_PATH = 'xl/worksheets/sheet1.xml'

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function cellXml(ref: string, style: string, cell: Cell): string {
  const s = style ? ` s="${style}"` : ''
  if (cell.f != null) return `<c r="${ref}"${s}><f>${escapeXml(cell.f)}</f><v>${cell.v}</v></c>`
  if (typeof cell.v === 'string') {
    return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell.v)}</t></is></c>`
  }
  return `<c r="${ref}"${s}><v>${cell.v}</v></c>`
}

/** Replaces each listed cell, keeping its style. A cell missing from the sheet is a hard error. */
export function patchSheetXml(xml: string, cells: Map<string, Cell>): string {
  const seen = new Set<string>()
  const out = xml.replace(/<c r="([A-Z]+\d+)"((?:\s[a-z]+="[^"]*")*)\s*(?:\/>|>[\s\S]*?<\/c>)/g, (whole, ref: string, attrs: string) => {
    const cell = cells.get(ref)
    if (!cell) return whole
    seen.add(ref)
    return cellXml(ref, attrs.match(/s="(\d+)"/)?.[1] ?? '', cell)
  })
  const missing = [...cells.keys()].filter(r => !seen.has(r))
  if (missing.length) throw new Error(`Template tidak punya sel ${missing.join(', ')}`)
  return out
}

function patchChartNames(xml: string, names: [string, string]): string {
  let i = 0
  return xml.replace(/<c:tx><c:v>[^<]*<\/c:v><\/c:tx>/g, () => `<c:tx><c:v>${escapeXml(names[i++] ?? '')}</c:v></c:tx>`)
}

function decodeTemplate(): Uint8Array {
  const raw = atob(REPORT_WEEKLY_TEMPLATE_BASE64)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

export function buildReportWorkbook(model: ReportModel): Uint8Array {
  const files = unzipSync(decodeTemplate())
  files[SHEET_PATH] = strToU8(patchSheetXml(strFromU8(files[SHEET_PATH]), buildReportCells(model)))
  for (const [path, names] of Object.entries(chartSeriesNames(model))) {
    files[path] = strToU8(patchChartNames(strFromU8(files[path]), names))
  }
  return zipSync(files, { level: 6 })
}
