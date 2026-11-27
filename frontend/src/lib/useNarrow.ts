import { useSyncExternalStore } from 'react'

// Layar sempit (HP, atau jendela yang dikecilkan sampai di bawah 768 px). Halaman memakai ini untuk
// mengganti tabel lebar dengan daftar kartu; FairTrack Web memakai batas yang sama untuk shell HP.
const NARROW_QUERY = '(max-width: 767px)'

function subscribe(cb: () => void) {
  const m = window.matchMedia(NARROW_QUERY)
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}

export function useNarrow(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(NARROW_QUERY).matches)
}
