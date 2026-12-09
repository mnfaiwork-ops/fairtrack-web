# FTWeb: antrian kerja sampai cut-over

Diperbarui 10 Nov 2026. Basis: master `4b3e705` (WIP). Sumber: checklist vault `2026-11-03 FairTrack Web - Sisa langkah sampai cut-over`, ledger bagian 5 Nov, daily 6, 9, 10 Nov.

Keputusan Fai 10 Nov: **T07 sampai T12 dikerjakan semua** (tidak tertahan lagi). Tugas Fai dikerjakan berurutan mulai F1. Fai bersedia membuat API key kalau agent butuh.

## Cara memanggil agent (salin salah satu)

Mulai kartu berikutnya:

```
Baca CLAUDE.md dan docs/tasks/README.md. Ambil kartu teratas yang statusnya siap dan semua Butuh-nya selesai, lalu kerjakan sesuai aturan di README.
```

Kartu tertentu:

```
Kerjakan T07 dari docs/tasks. Baca CLAUDE.md, README, dan kartunya dulu.
```

Lanjut kartu yang berhenti di tengah:

```
Lanjutkan T07. Lihat baris terakhir T07 di docs/tasks/PROGRESS.md dan bagian "Log" di kartunya.
```

Cek posisi:

```
Ringkas status docs/tasks: kartu selesai, sedang jalan, tertahan, dan tugas Fai yang menunggu.
```

## Aturan untuk agent

1. Satu kartu per sesi. Pilih kartu teratas berstatus `siap` yang semua `Butuh`-nya `selesai`.
2. Baca `CLAUDE.md` root, README ini, dan kartu itu. Buka file lain hanya kalau kartu menyebutnya atau ada error yang menunjuk ke sana. Ledger vault dibaca per bagian bertanggal saja.
3. Di awal: ubah status kartu di tabel jadi `jalan`. Buat branch `kartu/Txx-nama-pendek` dari master (atau lanjutkan branch yang tertulis di PROGRESS).
4. Kerjakan sampai semua poin "Selesai kalau" terpenuhi. Hal di luar kartu dicatat di bagian "Temuan" kartu, tidak dikerjakan.
5. Berhenti dan tanya Fai kalau kartu menyebut "Tanya Fai", kalau butuh key yang belum ada, atau kalau langkah menyentuh DB utama `fairtrack_web`.
6. Kartu yang menyentuh UI, tampilan HP, atau komentar kode: tanya Fai di awal sesi kapan antislop dipakai, selama kerja atau setelah selesai (aturan `~/.claude/CLAUDE.md`). Teks untuk tim atau customer memakai skill `humanizer`.
7. Di akhir sesi, wajib semua:
   - Tambah satu baris di `PROGRESS.md`.
   - Tambah catatan singkat di bagian "Log" kartu (apa yang sudah, file yang diubah, perintah uji dan hasilnya, lanjut dari mana).
   - Ubah status di tabel: `selesai`, `sebagian`, atau `berhenti`.
   - Tambah satu bagian bertanggal pendek di ledger vault.
   - Catat bullet di daily note vault (skill `obsidian-progress`).
   - Commit hanya kalau Fai minta. Jangan push tanpa diminta.

Status: `siap` · `jalan` · `sebagian` · `berhenti` (tunggu Fai) · `selesai` · `tunggu` (menunggu kartu/tugas lain).

## Kode, dikerjakan agent

| ID | Kartu | Butuh | Status |
|---|---|---|---|
| T01 | [Selesaikan WIP Dashboard CS, Achievement, Tampilan Tabel](T01-wip-dashboard-cs.md) | | selesai |
| T02 | [Verifikasi Dashboard CS di verify + angka vs desktop](T02-verifikasi-dashboard-cs.md) | T01 | selesai |
| T03 | [Sinkron FT Lead 1.20.0 ke 1.22.0](T03-sinkron-lead-1-22.md) | | selesai |
| T04 | [Sinkron FT CS 1.0.45 ke 1.0.47](T04-sinkron-cs-1-0-47.md) | T01 | selesai |
| T05 | [Selidiki 12.031 `everpro_blasts` tanpa `broadcast_name`](T05-everpro-tanpa-nama.md) | | selesai |
| T06 | [Uji browser yang tertunda (langkah 10, 13)](T06-uji-browser-tertunda.md) | | selesai |
| T07 | [Penerima callback Everpro Chat](T07-everpro-callback.md) | T05 dibaca dulu (soal `broadcast_name`). Uji asli: F1 bagian B + F7 | sebagian (kode selesai, uji asli tunggu F7 + F1 B) |
| T08 | [Sinkron Kirimdev lewat API di server](T08-kirimdev-sync.md) | Bangun: tidak ada. Uji asli: F1 bagian A | sebagian (kode selesai, uji asli tunggu F1 A) |
| T09 | [Antislop UI CS baru](T09-antislop-ui-cs.md) | T01, T04 | selesai (temuan 1-7; branch desktop tunggu push Fai) |
| T10 | [Halaman CS yang belum ada di web](T10-halaman-cs-sisa.md) | T01, T04 | selesai (T10a usang; b, c, d selesai) |
| T11 | [Percepat drilldown segmen besar](T11-drilldown-segmen.md) | | selesai |
| T12 | [`PRODUCT.md` + `AGENTS.md` repo](T12-product-agents-md.md) | Draft: kapan saja. Final: setelah cut-over | sebagian (draft selesai, final setelah cut-over) |
| T13 | [Sinkron FT CS 1.0.47 ke 1.0.50](T13-sinkron-cs-1-0-50.md) | T04 | selesai |
| T14 | [To Do Program (CS) & To Do Control Room (Lead)](T14-todo-program.md) | | selesai |
| T15 | [To Do multi-program — ganti program + riwayat](T15-todo-multi-program.md) | T14 | selesai |

## Tugas Fai (agent tidak bisa), urut dari F1

| ID | Tugas | Panduan | Kapan | Status |
|---|---|---|---|---|
| F1 | Isi 10 nilai key di `.env` server: 2 Kirimdev (bagian A, sekarang) + 8 Everpro (bagian B, setelah F7) | [F1-isi-key.md](F1-isi-key.md) | A sekarang, B setelah F7 | A selesai 25 Nov (script `scripts/f1-kirimdev-env.sh`, kedua brand HTTP 200). Soscom sudah terisi, sama dengan Loyalty. B: client key/secret bisa diisi sekarang (menu API sudah terbuka), callback key/encryption key tunggu URL HTTPS |
| F2 | Putuskan tanggal uji paralel | [F-tugas-fai.md](F-tugas-fai.md#f2) | sekarang | selesai 25 Nov: Sabtu 12 sampai Selasa 22 Des 2026 |
| F3 | DB utama: migrate + build | [F-tugas-fai.md](F-tugas-fai.md#f3) | setelah T01, T02 (lagi setelah tiap kartu yang punya migrasi) | migrasi selesai 25 Nov (sampai `2026_11_25_000002`); build `public/app` 25 Nov 10.14 sudah memuat T10. Belum ada server yang melayani tim: uji dulu lewat jaringan kantor (F3.6) |
| F4 | DB utama: gabung status CS dari DB Lead desktop | [F-tugas-fai.md](F-tugas-fai.md#f4) | tepat sebelum CS pindah ke web | belum |
| F5 | Unggah katalog POS sekali per brand | [F-tugas-fai.md](F-tugas-fai.md#f5) | sebelum uji paralel | selesai 25 Nov: diimpor ke DB utama atas izin Fai (48 produk, 15 bundle, 65 isi bundle, 0 dilewati) |
| F6 | Analisis Duplikasi pertama di DB utama (sekitar 80 rb order per 25 Nov) | [F-tugas-fai.md](F-tugas-fai.md#f6) | kapan saja | belum |
| F7 | Email Everpro ke Zaim + URL HTTPS publik | [F-tugas-fai.md](F-tugas-fai.md#f7) | sebelum uji asli T07 | F7a selesai 25 Nov (Zaim sudah punya email akun Amura dan Reglow, menu API terbuka). F7b URL HTTPS publik belum |

## Cut-over (urut)

- [ ] 14. Uji paralel Sabtu 12 sampai Selasa 22 Des 2026, tim pakai web, desktop cadangan. Butuh T01-T04, F1 bagian A, F2-F5.
- [ ] 15. Cabut aturan transisi: tidak ada import file warehouse di desktop.
- [ ] 16. Desktop freeze fitur, mode backup offline.
- [ ] 17. Pensiunkan updater desktop, archive repo Tauri.
- [ ] 18. T12 final.

## Urutan yang disarankan

1. T01 (membuka T02, T04, T09, T10).
2. T03 dan T08 (file berbeda dari T01, bisa sesi terpisah kapan saja).
3. T02, lalu T04.
4. T05, lalu T07.
5. T06, T11.
6. T09, lalu T10 (T10 memakai pola UI yang sudah dirapikan di T09).
7. T12 draft.
8. Paralel di sisi Fai: F1 A dan F2 sekarang, F7 secepatnya (Everpro tidak punya backfill, tiap hari sebelum callback aktif hilang), F3 setelah T02, F5, F4 tepat sebelum uji paralel.
