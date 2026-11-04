import { posDraftStore } from './posDraftStore'
import { pesanGabungDraftStore } from './pesanGabungDraftStore'
import { gabungGambarDraftStore } from './gabungGambarDraftStore'

/** Draft hidup di memori tab. Dibersihkan saat shell ditutup supaya tidak terbawa ke akun atau brand berikutnya. */
export function resetAllDrafts(): void {
  posDraftStore.reset()
  pesanGabungDraftStore.reset()
  gabungGambarDraftStore.reset()
}
