import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { useNarrow } from '../../lib/useNarrow'
import './mobile.css'

// Di layar sempit, tabel di dalamnya tampil sebagai kartu: satu baris jadi satu kartu, label tiap sel
// diambil dari judul kolom. Kolom pertama (selain checkbox) jadi judul kartu, sel berisi tombol tanpa
// judul kolom jadi baris aksi. Di layar lebar tidak ada yang berubah.

function label(table: HTMLTableElement) {
  const headRows = table.tHead?.rows
  const head = headRows && headRows.length > 0 ? headRows[headRows.length - 1] : null
  const names: string[] = []
  if (head) {
    for (const th of Array.from(head.cells)) {
      const text = (th.textContent ?? '').trim()
      for (let i = 0; i < (th.colSpan || 1); i++) names.push(text)
    }
  }
  for (const body of Array.from(table.tBodies)) {
    for (const tr of Array.from(body.rows)) {
      let col = 0
      let titled = false
      for (const td of Array.from(tr.cells)) {
        const name = names[col] ?? ''
        col += td.colSpan || 1
        td.setAttribute('data-label', name)
        td.removeAttribute('data-mtitle')
        td.removeAttribute('data-mcheck')
        td.removeAttribute('data-maction')
        const text = (td.textContent ?? '').trim()
        const onlyCheckbox = !!td.querySelector('input[type="checkbox"]') && text === ''
        if (onlyCheckbox) { td.setAttribute('data-mcheck', ''); continue }
        if (tr.cells.length === 1) continue
        if (!titled) { td.setAttribute('data-mtitle', ''); titled = true; continue }
        if (name === '' && td.querySelector('button, a')) td.setAttribute('data-maction', '')
      }
    }
  }
}

export default function CardTable({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const narrow = useNarrow()

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !narrow) return
    let frame = 0
    const run = () => { el.querySelectorAll('table').forEach(t => label(t)) }
    run()
    const obs = new MutationObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(run)
    })
    obs.observe(el, { childList: true, subtree: true, characterData: true })
    return () => { obs.disconnect(); cancelAnimationFrame(frame) }
  }, [narrow])

  return <div ref={ref} className={narrow ? 'm-cards' : undefined} style={{ minWidth: 0 }}>{children}</div>
}
