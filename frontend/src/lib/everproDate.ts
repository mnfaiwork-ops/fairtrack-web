// everpro_blasts.created_at_wib punya dua format: `DD-MM-YYYY HH:MM:SS` dan `YYYY-MM-DD HH:MM:SS`, jam
// kadang satu digit. Kode desktop hanya membaca format pertama, jadi baris format kedua hilang dari
// filter, urutan, dan hitungan. Web membaca keduanya lewat fungsi Postgres everpro_wib.

/** Teks 'YYYY-MM-DD HH:MM:SS' untuk banding, urut, dan MAX. NULL kalau tanggalnya kosong. */
export function everproWibSql(col: string): string {
  return `to_char(everpro_wib(${col}), 'YYYY-MM-DD HH24:MI:SS')`
}

/** Teks 'DD-MM-YYYY HH:MM:SS' untuk ditampilkan: satu format untuk semua baris. */
export function everproDisplaySql(col: string): string {
  return `COALESCE(to_char(everpro_wib(${col}), 'DD-MM-YYYY HH24:MI:SS'), ${col})`
}
