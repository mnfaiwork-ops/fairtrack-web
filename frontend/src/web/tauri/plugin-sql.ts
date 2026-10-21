// Padanan @tauri-apps/plugin-sql. Di web tidak ada database lokal: halaman yang belum dipindah
// ke API akan berhenti di sini dengan pesan yang jelas, bukan diam-diam salah angka.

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

export default class Database {
  constructor(public path: string) {}

  static async load(path: string): Promise<Database> {
    return new Database(path)
  }

  async select<T>(sql: string, _params?: unknown[]): Promise<T> {
    throw new NotPortedError(sql)
  }

  async execute(sql: string, _params?: unknown[]): Promise<QueryResult> {
    throw new NotPortedError(sql)
  }

  async close(_db?: string): Promise<boolean> {
    return true
  }
}
