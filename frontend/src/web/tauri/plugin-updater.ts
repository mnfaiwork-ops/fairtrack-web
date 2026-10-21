// Padanan @tauri-apps/plugin-updater. Web selalu versi terbaru setelah deploy, jadi tidak pernah
// ada update yang perlu dipasang (UpdateBanner tidak muncul).
export interface Update {
  version: string
  body?: string
  downloadAndInstall(onEvent?: (event: unknown) => void): Promise<void>
}

export async function check(): Promise<Update | null> {
  return null
}
