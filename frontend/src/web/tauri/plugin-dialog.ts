// Padanan @tauri-apps/plugin-dialog. save() mengembalikan nama file "virtual"; writeFile() di
// plugin-fs mengubahnya jadi unduhan browser. open() membuka pemilih file browser dan
// mengembalikan path virtual yang bisa dibaca readFile().
import { registerPickedFile } from './files'

interface DialogFilter { name: string, extensions: string[] }

export async function save(options?: { defaultPath?: string, filters?: DialogFilter[], title?: string }): Promise<string | null> {
  const name = options?.defaultPath?.split(/[/\\]/).pop()
  const ext = options?.filters?.[0]?.extensions?.[0]
  return name ?? (ext ? `export.${ext}` : 'export')
}

export async function open(options?: { multiple?: boolean, filters?: DialogFilter[], directory?: boolean, title?: string }): Promise<string | string[] | null> {
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = Boolean(options?.multiple)
  const exts = options?.filters?.flatMap(f => f.extensions).filter(e => e !== '*')
  if (exts?.length) input.accept = exts.map(e => `.${e}`).join(',')

  const files = await new Promise<File[]>(resolve => {
    input.addEventListener('change', () => resolve(Array.from(input.files ?? [])), { once: true })
    input.addEventListener('cancel', () => resolve([]), { once: true })
    input.click()
  })
  if (files.length === 0) return null
  const paths = files.map(registerPickedFile)
  return options?.multiple ? paths : paths[0]
}

export async function confirm(message: string, _options?: unknown): Promise<boolean> {
  return window.confirm(message)
}

export async function ask(message: string, _options?: unknown): Promise<boolean> {
  return window.confirm(message)
}

export async function message(text: string, _options?: unknown): Promise<void> {
  window.alert(text)
}
