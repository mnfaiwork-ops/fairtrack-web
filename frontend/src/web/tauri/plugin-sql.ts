// Padanan @tauri-apps/plugin-sql. select() dikirim ke gateway SQL baca di server
// (POST /api/lead/query, owner/admin) dan dijalankan apa adanya di Postgres. execute() (tulis)
// belum lewat sini: tiap penulisan dipindah jadi endpoint sendiri, sampai itu terjadi halaman
// berhenti dengan pesan yang jelas, bukan diam-diam tidak tersimpan.
import { api } from '../api'

export interface QueryResult {
  rowsAffected: number
  lastInsertId?: number
}

export class NotPortedError extends Error {
  constructor(sql: string) {
    super(`Belum dipindah ke FairTrack Web: ${sql.replace(/\s+/g, ' ').trim().slice(0, 120)}`)
    this.name = 'NotPortedError'
  }
}

export type SqlTransport = (sql: string, params: unknown[]) => Promise<unknown[]>

let transport: SqlTransport = async (sql, params) =>
  (await api.post<{ rows: unknown[] }>('/lead/query', { sql, params })).rows

/** Untuk skrip verifikasi paritas (menjalankan query yang sama ke SQLite dan ke gateway). */
export function setSqlTransport(t: SqlTransport): void {
  transport = t
}

let executeTransport: ((sql: string, params: unknown[]) => Promise<QueryResult>) | null = null

/** Hanya untuk scripts/derived/refresh.ts di server. Di browser execute() tetap ditolak. */
export function setExecuteTransport(t: (sql: string, params: unknown[]) => Promise<QueryResult>): void {
  executeTransport = t
}

export default class Database {
  constructor(public path: string) {}

  static async load(path: string): Promise<Database> {
    return new Database(path)
  }

  async select<T>(sql: string, params?: unknown[]): Promise<T> {
    return (await transport(sql, params ?? [])) as T
  }

  async execute(sql: string, params?: unknown[]): Promise<QueryResult> {
    if (executeTransport) return executeTransport(sql, params ?? [])
    throw new NotPortedError(sql)
  }

  async close(_db?: string): Promise<boolean> {
    return true
  }
}
