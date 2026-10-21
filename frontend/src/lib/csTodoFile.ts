import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import type { CsTodoExportPayload } from './csTodoExport'

// Asks where to save, then writes the To Do file FairTrack CS imports. Returns false when the user
// closes the save dialog, so the caller can keep its dialog open.
export async function saveCsTodoFile(payload: CsTodoExportPayload, filename: string): Promise<boolean> {
  const dest = await save({ defaultPath: filename, filters: [{ name: 'JSON', extensions: ['json'] }] })
  if (!dest) return false
  await writeFile(dest, new TextEncoder().encode(JSON.stringify(payload, null, 2)))
  return true
}
