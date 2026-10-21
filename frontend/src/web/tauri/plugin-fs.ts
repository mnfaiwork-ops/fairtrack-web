// Padanan @tauri-apps/plugin-fs. Tulis = unduhan browser, baca = file yang dipilih lewat
// open(). Operasi file lokal lain (backup/restore DB desktop) tidak ada di web.
import { download, pickedFile } from './files'

export async function writeFile(path: string, data: Uint8Array): Promise<void> {
  download(path, data as BlobPart)
}

export async function writeTextFile(path: string, data: string, _options?: { mode?: number }): Promise<void> {
  download(path, data, 'text/plain;charset=utf-8')
}

export async function readFile(path: string): Promise<Uint8Array> {
  return new Uint8Array(await pickedFile(path).arrayBuffer())
}

export async function readTextFile(path: string): Promise<string> {
  return pickedFile(path).text()
}

export async function readTextFileLines(path: string): Promise<AsyncIterableIterator<string>> {
  const lines = (await pickedFile(path).text()).split(/\r?\n/)
  return (async function* () { yield* lines })()
}

export async function exists(_path: string): Promise<boolean> {
  return false
}

export async function stat(path: string): Promise<{ size: number }> {
  return { size: pickedFile(path).size }
}

function desktopOnly(name: string): never {
  throw new Error(`${name} hanya ada di app desktop`)
}

export async function copyFile(_from: string, _to: string): Promise<void> {
  desktopOnly('Salin file lokal')
}

export async function remove(_path: string): Promise<void> {
  desktopOnly('Hapus file lokal')
}
