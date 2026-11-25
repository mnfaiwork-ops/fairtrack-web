import { saveSegment, type SavedSegment } from './segmentasiQueries'
import type { SegmentCondition } from './segmentEngine'
import { save, open } from '@tauri-apps/plugin-dialog'
import { readTextFile, writeFile } from '@tauri-apps/plugin-fs'
import { slugify } from './exportDb'

export const TEMPLATE_FILE_TYPE = 'fairtrack-segment-template' as const
export const TEMPLATE_FILE_VERSION = 1 as const

export interface SegmentTemplateFile {
  type: typeof TEMPLATE_FILE_TYPE
  version: typeof TEMPLATE_FILE_VERSION
  name: string
  description: string | null
  brand: string | null
  logic: 'AND' | 'OR'
  conditions: SegmentCondition[]
}

export function buildTemplateFile(seg: SavedSegment): SegmentTemplateFile {
  const parsed = JSON.parse(seg.conditions_json) as { logic: 'AND' | 'OR', conditions: SegmentCondition[] }
  return {
    type: TEMPLATE_FILE_TYPE,
    version: TEMPLATE_FILE_VERSION,
    name: seg.name,
    description: seg.description,
    brand: seg.brand,
    logic: parsed.logic,
    conditions: parsed.conditions,
  }
}

export function parseTemplateFile(raw: string): SegmentTemplateFile {
  let data: any
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Error('File template bukan JSON yang valid')
  }
  if (!data || typeof data !== 'object') {
    throw new Error('File template tidak valid')
  }
  if (data.type !== TEMPLATE_FILE_TYPE) {
    throw new Error('File ini bukan template segmentasi Fairtrack')
  }
  if (typeof data.name !== 'string' || !data.name.trim()) {
    throw new Error('File template tidak punya nama segmen')
  }
  if (data.logic !== 'AND' && data.logic !== 'OR') {
    throw new Error('File template tidak valid: logic harus AND/OR')
  }
  if (!Array.isArray(data.conditions)) {
    throw new Error('File template tidak valid: conditions harus berupa array')
  }
  return {
    type: TEMPLATE_FILE_TYPE,
    version: TEMPLATE_FILE_VERSION,
    name: data.name,
    description: typeof data.description === 'string' ? data.description : null,
    brand: typeof data.brand === 'string' ? data.brand : null,
    logic: data.logic,
    conditions: data.conditions,
  }
}

export function resolveTemplateName(desiredName: string, existingNames: string[]): string {
  if (!existingNames.includes(desiredName)) return desiredName
  let i = 2
  while (existingNames.includes(`${desiredName} (${i})`)) {
    i++
  }
  return `${desiredName} (${i})`
}

export async function exportSegmentTemplate(seg: SavedSegment): Promise<void> {
  const file = buildTemplateFile(seg)
  const dest = await save({
    defaultPath: `template_${slugify(seg.name)}.json`,
    filters: [{ name: 'Template', extensions: ['json'] }],
  })
  if (!dest) return
  const bytes = new TextEncoder().encode(JSON.stringify(file, null, 2))
  await writeFile(dest, bytes)
}

export async function pickAndImportSegmentTemplate(existingNames: string[]): Promise<string | null> {
  const selected = await open({ multiple: false, filters: [{ name: 'Template', extensions: ['json'] }] })
  if (!selected || Array.isArray(selected)) return null

  const raw = await readTextFile(selected)
  const file = parseTemplateFile(raw)
  const finalName = resolveTemplateName(file.name, existingNames)
  await saveSegment(finalName, file.description ?? '', JSON.stringify({ logic: file.logic, conditions: file.conditions }), file.brand)
  return finalName
}
