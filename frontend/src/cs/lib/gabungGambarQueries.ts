// Padanan gabungGambarQueries.ts FT CS. Preset milik akun yang login.
// Isinya nama file, rotasi, dan setting; gambarnya sendiri tidak pernah keluar dari laptop CS.
import { api } from '../../web/api'

export interface GambarPreset {
  id: number
  name: string
  brand: string | null
  content: string
  created_at: string
  updated_at: string | null
}

export const getPresets = () => api.get<{ rows: GambarPreset[] }>('/image-presets').then(r => r.rows)

export const savePreset = (name: string, content: string, brand: string | null) =>
  api.post('/image-presets', { name, content, brand })

export const deletePreset = (id: number) => api.delete(`/image-presets/${id}`)
