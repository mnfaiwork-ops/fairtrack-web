// Padanan pesanGabungQueries.ts FT CS. Template milik akun yang login.
import { api } from '../../web/api'

export type TemplateKind = 'bubble' | 'set'

export interface MessageTemplate {
  id: number
  name: string
  kind: TemplateKind
  content: string
  brand: string | null
  created_at: string
  updated_at: string | null
}

export const getTemplates = () => api.get<{ rows: MessageTemplate[] }>('/message-templates').then(r => r.rows)

export const saveTemplate = (name: string, kind: TemplateKind, content: string, brand: string | null) =>
  api.post('/message-templates', { name, kind, content, brand })

export const renameTemplate = (id: number, name: string) => api.put(`/message-templates/${id}`, { name })

export const deleteTemplate = (id: number) => api.delete(`/message-templates/${id}`)
