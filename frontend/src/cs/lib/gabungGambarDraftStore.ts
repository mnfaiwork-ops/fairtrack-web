import { createModuleStore } from './moduleStore'
import { DEFAULT_SETTINGS, type ImgItem, type Rotation, type Settings } from './gabungGambarPure'

let seq = 0
/** Stable ids for catalog images. Module-level so ids never collide across remounts. */
export function newItem(file: File): ImgItem {
  seq += 1
  return { id: `img-${seq}`, name: file.name, file, rotation: 0 }
}

/** Baris dari preset: namanya ada, gambarnya menunggu dipilih ulang. */
export function newPresetItem(name: string, rotation: Rotation): ImgItem {
  seq += 1
  return { id: `img-${seq}`, name, file: null, rotation }
}

export type GambarMeta = Record<string, { width: number; height: number } | undefined>

/**
 * Work-in-progress drafts for Gabung Gambar. The page is a route component, so its local state
 * was destroyed when the CS switched away and back — the carefully assembled image list and the
 * quality settings evaporated. Holding the draft here keeps it alive for the session.
 *
 * The preview (rendered PNG/pages/zoom/rendering flag) is NOT stored: it is transient view state
 * regenerated from `items` + `settings`, and holding a stale preview would be misleading.
 */
export interface GabungGambarDraftState {
  items: ImgItem[]
  settings: Settings
  meta: GambarMeta
  /** Pesan gagal per id baris. */
  badItems: Record<string, string>
  dragId: string | null
}

export const INITIAL_GABUNG_GAMBAR_DRAFT: GabungGambarDraftState = {
  items: [],
  settings: DEFAULT_SETTINGS,
  meta: {},
  badItems: {},
  dragId: null,
}

export const gabungGambarDraftStore = createModuleStore<GabungGambarDraftState>(INITIAL_GABUNG_GAMBAR_DRAFT)
