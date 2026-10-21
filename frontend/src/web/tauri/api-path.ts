// Padanan @tauri-apps/api/path: folder virtual, hanya dipakai untuk menyusun nama file.
export async function appConfigDir(): Promise<string> {
  return '/app-config'
}

export async function appLocalDataDir(): Promise<string> {
  return '/app-data'
}

export async function join(...parts: string[]): Promise<string> {
  return parts.join('/').replace(/\/+/g, '/')
}
