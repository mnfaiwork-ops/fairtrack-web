<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Naskah WA CS untuk CP1 (stage 0) dan CP2 (stage 15) di Onboarding dan Follow Up (T16, khusus web).
 * Kolom script_code di onboarding/follow_ups mencatat naskah yang terakhir disalin CS saat Tandai selesai.
 * Isi awal adalah contoh dari desain (Fai, 2026-12-14); Lead mengubahnya di halaman Naskah CP.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('cp_scripts', function (Blueprint $table) {
            $table->id();
            $table->string('brand', 20);
            $table->string('jalur', 20);
            $table->smallInteger('stage');
            $table->string('code', 20);
            $table->string('angle', 255)->nullable();
            $table->text('body');
            $table->boolean('active')->default(true);
            $table->smallInteger('sort')->default(0);
            $table->foreignId('updated_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestampsTz();
            $table->unique(['brand', 'jalur', 'stage', 'code']);
        });

        foreach (['onboarding', 'follow_ups'] as $t) {
            Schema::table($t, function (Blueprint $table) {
                $table->string('script_code', 20)->nullable();
            });
        }

        $this->seed();
    }

    /** Contoh naskah awal. Public supaya test bisa mengisi ulang setelah tabel dikosongkan test lain. */
    public function seed(): void
    {
        $now = now();
        $rows = [];
        foreach (self::SEED as [$brand, $jalur, $stage, $code, $angle, $body, $active]) {
            $rows[] = [
                'brand' => $brand, 'jalur' => $jalur, 'stage' => $stage, 'code' => $code, 'angle' => $angle,
                'body' => $body, 'active' => $active, 'sort' => count($rows), 'created_at' => $now, 'updated_at' => $now,
            ];
        }
        DB::table('cp_scripts')->insertOrIgnore($rows);
    }

    public function down(): void
    {
        foreach (['onboarding', 'follow_ups'] as $t) {
            Schema::table($t, function (Blueprint $table) {
                $table->dropColumn('script_code');
            });
        }
        Schema::dropIfExists('cp_scripts');
    }

    private const SEED = [
        ['amura', 'onboarding', 0, 'CP1-A', 'Kabar resi', 'Halo Kak [nama], aku [cs] dari Amura. Pesanan [produk] Kakak sudah dikirim, nomor resinya [resi]. Kalau paketnya sudah sampai, kabari aku ya. Nanti aku bantu jelasin cara pakainya.', true],
        ['amura', 'onboarding', 0, 'CP1-B', 'Kenalan dulu', 'Halo Kak [nama], salam kenal. Aku [cs], yang bakal bantu Kakak selama pakai Amura. Makasih sudah order [produk]. Paketnya sudah jalan dengan resi [resi]. Kalau ada yang mau ditanya, langsung chat ke nomor ini aja ya Kak.', true],
        ['amura', 'onboarding', 15, 'CP2-A', 'Tanya hasil', 'Halo Kak [nama], [cs] dari Amura. [produk] sudah dipakai sekitar dua minggu ya Kak. Gimana di kulit, ada perubahan yang Kakak rasain?', true],
        ['amura', 'onboarding', 15, 'CP2-B', 'Cek cara pakai', 'Kak [nama], aku mau cek sebentar soal [produk]. Dipakainya pagi, malam, atau dua-duanya? Biar aku bisa kasih saran urutan pakai yang pas buat kulit Kakak.', true],
        ['amura', 'follow_ups', 0, 'CP1-A', 'Kabar resi repeat', 'Halo Kak [nama], [cs] dari Amura. Pesanan [produk] Kakak sudah dikirim lagi, resinya [resi]. Makasih sudah order lagi ya Kak.', true],
        ['amura', 'follow_ups', 15, 'CP2-A', 'Cek stok', 'Kak [nama], [produk] yang kemarin masih aman stoknya? Kalau sudah mau habis, kabari aku aja, biar pakainya nggak putus.', true],
        ['reglow', 'onboarding', 0, 'CP1-A', 'Kabar resi', 'Halo Kak [nama], aku [cs] dari Reglow. Pesanan [produk] Kakak sudah dikirim dengan resi [resi]. Nanti kalau sudah sampai dan mau tanya cara pakai, chat aku di sini ya.', true],
        ['reglow', 'follow_ups', 15, 'CP2-A', 'Cek stok di rumah', 'Halo Kak [nama], aku [cs] dari Reglow. [produk] yang kemarin masih ada atau sudah mau habis, Kak? Kalau sudah tipis, bilang aja, nanti aku bantu siapkan pesanannya.', true],
        ['reglow', 'follow_ups', 15, 'CP2-B', 'Tanya hasil', 'Halo Kak [nama], [cs] dari Reglow. Gimana [produk]-nya sejauh ini, cocok di kulit Kakak?', false],
    ];
};
