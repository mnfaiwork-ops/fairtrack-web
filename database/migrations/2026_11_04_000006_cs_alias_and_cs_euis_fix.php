<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * - Nama retensi lain milik CS yang sama: customer Mia dipegang Putri sejak 13 Okt 2026 (Kalender
 *   Broadcast), Gita nama panggilan Agita.
 * - Order "CS Euis" sejak 31 Okt tercatat sebagai retention karena satu order 2023 menaruh nama itu
 *   di roster. Lead 1.20.0 sudah membetulkan aturannya; baris yang terlanjur masuk dipindah ke CS New.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::table('cs_alias')->insertOrIgnore([
            ['cs_name' => 'Putri Fauziah', 'alias' => 'Mia'],
            ['cs_name' => 'Agita', 'alias' => 'Gita'],
        ]);
        DB::statement(
            "UPDATE orders SET cs_new_name = cs_raw, cs_retention_name = NULL
              WHERE brand = 'amura' AND cs_retention_name = 'CS Euis' AND order_at >= '2026-10-31' AND upper(trim(coalesce(leads, ''))) <> 'REPEAT'"
        );
    }

    public function down(): void
    {
        DB::table('cs_alias')->whereIn('alias', ['Mia', 'Gita'])->delete();
        DB::statement(
            "UPDATE orders SET cs_retention_name = cs_raw, cs_new_name = NULL
              WHERE brand = 'amura' AND cs_new_name = 'CS Euis' AND order_at >= '2026-10-31'"
        );
    }
};
