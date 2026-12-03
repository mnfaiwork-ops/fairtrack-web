// Klien API Laravel: sesi cookie satu domain, CSRF lewat header X-XSRF-TOKEN dari cookie
// XSRF-TOKEN (routes/api.php memakai middleware "web").

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: unknown = null) {
    super(message)
    this.name = 'ApiError'
  }
}

function xsrfToken(): string | null {
  const match = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/)
  return match ? decodeURIComponent(match[1]) : null
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const token = xsrfToken()
  if (token) headers['X-XSRF-TOKEN'] = token

  const res = await fetch(`/api${path}`, {
    method,
    headers,
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = res.status === 204 ? null : await res.json().catch(() => null)
  if (!res.ok) {
    const message = (data && (data.error || data.message)) || `HTTP ${res.status}`
    throw new ApiError(res.status, message, data)
  }
  return data as T
}

async function requestForm<T>(path: string, form: FormData): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  const token = xsrfToken()
  if (token) headers['X-XSRF-TOKEN'] = token

  const res = await fetch(`/api${path}`, {
    method: 'POST',
    headers,
    credentials: 'same-origin',
    body: form,
  })
  const data = res.status === 204 ? null : await res.json().catch(() => null)
  if (!res.ok) {
    const message = (data && (data.error || data.message)) || `HTTP ${res.status}`
    throw new ApiError(res.status, message, data)
  }
  return data as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  postForm: <T>(path: string, form: FormData) => requestForm<T>(path, form),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {}),
  delete: <T>(path: string) => request<T>('DELETE', path),
}

/** Membuat query string, melewati nilai kosong. */
export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
  return entries.length ? '?' + new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString() : ''
}
