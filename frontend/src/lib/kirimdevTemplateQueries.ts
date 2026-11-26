// Web: padanan kirimdevTemplateQueries.ts Lead 1.23.0. Baca lewat gateway SQL seperti desktop; pengajuan template
// lewat server (POST /api/lead/kirimdev/templates), karena key Kirimdev hanya ada di .env server.
import { getDB } from './db'
import { api, ApiError, qs } from '../web/api'
import type { Brand } from './brandStore'
import { templateMatchKey } from './kirimdevMatch'
import {
  buildTemplatePayload, snapshotForStorage,
  type CsAccount, type StoredTemplate, type TemplateFormState, type BatchItem,
} from './kirimdevTemplateForm'

/** Every template held for the brand's numbers. Joined on the account so rows synced before `brand` existed still show. */
export async function loadBrandTemplates(brand: Brand): Promise<StoredTemplate[]> {
  return getDB().select<StoredTemplate[]>(
    `SELECT t.phone_number_id, t.name, t.language, t.status, t.category, t.content, t.created_at, t.components, t.variables, t.submitted_from_ft
     FROM kirimdev_templates t JOIN kirimdev_accounts a ON a.phone_number_id = t.phone_number_id
     WHERE a.brand = $1`, [brand])
}

export async function loadBrandCs(brand: Brand): Promise<CsAccount[]> {
  const rows = await getDB().select<{ phone_number_id: string, cs_name: string | null }[]>(
    'SELECT phone_number_id, cs_name FROM kirimdev_accounts WHERE brand=$1 ORDER BY cs_name', [brand])
  return rows.map(r => ({ phoneNumberId: r.phone_number_id, csName: r.cs_name || r.phone_number_id }))
}

export async function countPendingTemplates(brand: Brand): Promise<number> {
  const [row] = await getDB().select<{ n: number }[]>(
    `SELECT COUNT(*) AS n FROM kirimdev_templates t JOIN kirimdev_accounts a ON a.phone_number_id = t.phone_number_id
     WHERE a.brand = $1 AND lower(COALESCE(t.status,'')) IN ('pending','in_appeal','submitted','')`, [brand])
  return row?.n ?? 0
}

/**
 * Web: boleh mengajukan kalau server punya key brand ini. `key` hanya penanda "boleh" untuk form
 * (nilainya tidak pernah dikirim ke Kirimdev dari browser).
 */
export async function getTemplateWriteAccess(brand: Brand): Promise<{ allowed: boolean, key: string | null, reason: string | null }> {
  const res = await api.get<{ allowed: boolean, reason: string | null }>(`/lead/kirimdev/templates/access${qs({ brand })}`)
  return { allowed: res.allowed, key: res.allowed ? 'server' : null, reason: res.reason }
}

/**
 * POSTs one CS's template lewat server; server juga langsung menyimpannya sebagai pending. Error membawa
 * status HTTP asli dari Kirimdev supaya mapKirimdevError memberi pesan yang sama dengan desktop.
 */
export async function submitTemplate(_key: string, form: TemplateFormState, item: BatchItem, idempotencyKey: string) {
  const payload = buildTemplatePayload(form, item.csName)
  const body = payload.components.find(c => c.type === 'BODY')?.text ?? ''
  try {
    return await api.post<{ id: string | null, name: string, status: string }>('/lead/kirimdev/templates', {
      phone_number_id: item.phoneNumberId, idempotency_key: idempotencyKey,
      payload: { name: payload.name, category: payload.category, components: payload.components },
      variables: snapshotForStorage(form), match_key: templateMatchKey(body),
    })
  } catch (e) {
    if (e instanceof ApiError) {
      const b = (e.body ?? {}) as { kirimdev_status?: number, code?: string | null }
      throw { status: typeof b.kirimdev_status === 'number' ? b.kirimdev_status : e.status, message: e.message, code: b.code ?? undefined }
    }
    throw { status: 0, message: e instanceof Error ? e.message : String(e) }
  }
}

/** Web: server sudah menyimpan baris pending saat submitTemplate berhasil, jadi tidak ada yang ditulis di sini. */
export async function storeSubmittedTemplate(_brand: Brand, _form: TemplateFormState, _item: BatchItem): Promise<void> {}
