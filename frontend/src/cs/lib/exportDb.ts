// Dari exportDb.ts FT CS hanya slugify yang dibawa (dipakai segmentTemplates.ts). Export DB desktop
// tidak ada di web.
export function slugify(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '')
}
