// Padanan @tauri-apps/api/core. Perintah Rust (splashscreen, dll.) tidak ada di web.
export async function invoke<T>(_cmd: string, _args?: Record<string, unknown>): Promise<T> {
  return undefined as T
}
