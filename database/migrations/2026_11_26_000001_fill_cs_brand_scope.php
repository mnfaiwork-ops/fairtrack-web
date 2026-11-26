<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Satu CS memegang satu brand penuh (keputusan Fai 26 Nov 2026). Akun CS lama belum punya brand_scope,
 * jadi diisi dari brand terbanyak order retensinya (nama dicocokkan tanpa peduli huruf besar dan spasi,
 * sama dengan CsScope). Akun tanpa order dibiarkan kosong: CS itu memilih workspace sekali saat login.
 * Dicek 26 Nov 2026 di DB utama: 13 CS, masing-masing hanya punya order di satu brand.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement(<<<'SQL'
            UPDATE users u SET brand_scope = pick.brand
              FROM (
                SELECT DISTINCT ON (u2.id) u2.id, o.brand
                  FROM users u2
                  JOIN orders o ON lower(trim(o.cs_retention_name)) = lower(trim(u2.display_name))
                 WHERE u2.role = 'cs' AND u2.brand_scope IS NULL AND o.brand IN ('amura', 'reglow')
                 GROUP BY u2.id, o.brand
                 ORDER BY u2.id, count(*) DESC
              ) pick
             WHERE u.id = pick.id
        SQL);
    }

    public function down(): void
    {
        // Tidak dikembalikan: brand_scope sebelumnya kosong dan tidak dipakai.
    }
};
