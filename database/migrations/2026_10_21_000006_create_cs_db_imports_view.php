<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;

/**
 * Di desktop, cs_db_imports mencatat kapan file database CS terakhir digabung ke Lead (kolom
 * "Update Report" di Aktivitas CS). Di web tidak ada file yang digabung: CS menulis langsung.
 * Padanannya = waktu terakhir CS menulis tracker atau todo. View ini hanya terlihat lewat gateway
 * baca (search_path sqlite_compat), supaya SQL Lead tetap apa adanya.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
CREATE OR REPLACE VIEW sqlite_compat.cs_db_imports AS
SELECT (row_number() OVER (ORDER BY cs_name))::int AS id,
       cs_name,
       NULL::text AS filename,
       max(at) AS imported_at,
       1 AS is_valid,
       0 AS rows_merged
FROM (
  SELECT cs_name, created_at AS at FROM public.daily_tracker
  UNION ALL
  SELECT cs_name, coalesce(updated_at, created_at) FROM public.todos
) aktivitas
WHERE cs_name IS NOT NULL AND at IS NOT NULL
GROUP BY cs_name;
SQL);
        Artisan::call('fairtrack:grant-lead-readonly');
    }

    public function down(): void
    {
        DB::unprepared('DROP VIEW IF EXISTS sqlite_compat.cs_db_imports');
    }
};
