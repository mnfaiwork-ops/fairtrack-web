// File yang dipilih lewat open() disimpan di memori dengan path virtual, karena kode Lead
// memakai path string lalu membacanya dengan readFile().
const picked = new Map<string, File>()
let seq = 0

export function registerPickedFile(file: File): string {
  const path = `/picked/${++seq}/${file.name}`
  picked.set(path, file)
  return path
}

export function pickedFile(path: string): File {
  const file = picked.get(path)
  if (!file) throw new Error(`File tidak ditemukan: ${path}`)
  return file
}

export function download(path: string, data: BlobPart, type = 'application/octet-stream'): void {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = path.split(/[/\\]/).pop() || 'export'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
