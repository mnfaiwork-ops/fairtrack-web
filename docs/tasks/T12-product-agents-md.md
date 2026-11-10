# T12: `PRODUCT.md` + `AGENTS.md` repo (langkah 18)

Status: draft boleh kapan saja, final setelah cut-over (langkah 14-17).

## Tujuan

- `PRODUCT.md`: apa FTWeb, untuk siapa (owner, admin, CS per brand), halaman dan fitur utama, sumber data (Soscom, Everpro, Kirimdev), aturan bisnis penting (scope CS, CP1-CP5, target Finance, achievement), keputusan Fai yang mengikat. Dibaca orang baru dan agent.
- `AGENTS.md`: versi netral dari `CLAUDE.md` untuk agent lain (Codex, Cursor). Isinya sama soal perintah, aturan DB, arsitektur. Hindari dua sumber kebenaran: `AGENTS.md` jadi isi utama, `CLAUDE.md` merujuk ke sana dan hanya menyimpan hal khusus Claude.

## Sumber

- `CLAUDE.md` root, `docs/tasks/README.md`.
- Vault `14 Sinergi/FairTrack Web/`: PRD (`2026-10-20 FairTrack Web - PRD.md`), Spec desain, Index. Baca PRD dan Spec utuh; ledger hanya per bagian.

## Langkah

1. Draft `PRODUCT.md` dari PRD + kondisi kode sekarang (yang di PRD tapi belum dibangun ditandai).
2. Pindahkan isi umum `CLAUDE.md` ke `AGENTS.md`, sisakan rujukan di `CLAUDE.md`.
3. Bahasa Indonesia, kalimat biasa. Teks untuk tim dirapikan dengan skill `humanizer`.
4. Setelah cut-over: perbarui bagian "Repo desktop" (desktop dipensiunkan), hapus aturan transisi, final.

## Selesai kalau

- Draft: dua file ada, Fai sudah membaca.
- Final: tidak ada lagi rujukan ke desktop sebagai sumber aktif, langkah 18 dicentang.

## Temuan

- `CLAUDE.md` memuat `AGENTS.md` lewat baris `@AGENTS.md` (impor Claude Code). Agent lain membaca `AGENTS.md` langsung.
- Aturan "commit hanya kalau diminta" tetap tertulis di `AGENTS.md`. Izin commit otomatis per kartu (Fai, 10 Nov) hanya berlaku untuk antrian `docs/tasks`.
- Pertanyaan terbuka PRD yang belum dijawab dan tidak ditulis di `PRODUCT.md`: apakah CS boleh melihat halaman Lead versi baca saja.

## Log

### 2026-11-10 (draft)

- `PRODUCT.md` (baru): apa FTWeb, role, daftar halaman Lead dan CS, yang belum ada di web, sumber data, aturan bisnis (scope CS, hari bisnis, GMV Finance, target, CP1 sampai CP5, achievement), keputusan Fai, langkah cut-over. Sumber: PRD dan Spec vault, kode per 10 Nov.
- `AGENTS.md` (baru): isi umum `CLAUDE.md` (perintah, aturan DB, arsitektur, repo desktop, paritas, commit) ditambah cara menjalankan test, proses latar, dan kepemilikan file.
- `CLAUDE.md`: tinggal rujukan ke `AGENTS.md`, alur kerja kartu, dan catatan vault.
- Teks dirapikan mengikuti `humanizer`.
- Belum: Fai membaca draft. Final setelah cut-over.
