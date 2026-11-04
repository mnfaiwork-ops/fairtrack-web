import { createModuleStore } from './moduleStore'
import type { MessageBox, SeparatorPresetId } from './pesanGabungPure'

let boxSeq = 0
/** Stable ids for message boxes. Module-level so ids never collide across remounts. */
export function newBox(text = ''): MessageBox {
  boxSeq += 1
  return { id: `box-${boxSeq}`, text }
}

/**
 * Work-in-progress drafts for Gabung Pesan. The page is a route component, so its local state is
 * destroyed when the CS switches to another sidebar page and back — their half-typed message
 * boxes disappeared. Holding the draft here keeps it alive for the session.
 *
 * The saved-templates list is NOT stored (re-read from the database on mount); only the draft.
 */
export interface PesanGabungDraftState {
  boxes: MessageBox[]
  separatorId: SeparatorPresetId
  customSeparator: string
  copied: boolean
}

export const INITIAL_PESAN_DRAFT: PesanGabungDraftState = {
  boxes: [newBox(), newBox()],
  separatorId: 'dash',
  customSeparator: '',
  copied: false,
}

export const pesanGabungDraftStore = createModuleStore<PesanGabungDraftState>(INITIAL_PESAN_DRAFT)
