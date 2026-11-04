<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Follow Up + Onboarding sisi CS (Fase 3 langkah 4).
 * - Penulis per baris jadwal: completed_by (masuk feed Daily Tracker) dan updated_by.
 * - cs_new_list dipakai bersama, jadi tiap baris menyebut CS retensi pemiliknya. Di desktop tabel ini
 *   satu per install. Isi awal dari file DB CS + cs_new_mappings + rotasi 4 Okt dan November 2026.
 * - Fungsi Postgres untuk tanggal EverPro (teks dua format) dan broadcast CP3.
 */
return new class extends Migration
{
    /** [nama CS New, CS retensi, brand, berlaku dari, berlaku sampai] */
    private const CS_NEW = [
        ['Nabila Priscilia Suhendar & Jahrotunnisa', 'Siti Asiah', 'amura', null, null],
        ['Herni Dwi Yanti & Siti Nur Fadillah', 'Siti Asiah', 'amura', null, null],
        ['Nabila Priscilia Suhendar', 'Siti Asiah', 'amura', null, null],
        ['Herni Dwi Yanti', 'Siti Asiah', 'amura', null, null],
        ['Siti Asiah', 'Siti Asiah', 'amura', null, null],
        ['CS Nabila', 'Siti Asiah', 'amura', null, null],
        ['CS Dilla', 'Siti Asiah', 'amura', null, null],
        ['Euis Malihatusolihah & Devina Anggraini Putri', 'Dwi Lestari', 'amura', null, null],
        ['Euis Malihatusolihah', 'Dwi Lestari', 'amura', null, null],
        ['CS Euis', 'Dwi Lestari', 'amura', null, null],
        ['Agnes', 'Fetiya Rahmawati', 'amura', null, '2026-10-03'],
        ['Siti Ulfa Fatimah', 'Fetiya Rahmawati', 'amura', '2026-10-04', null],
        ['CS Rossita', 'Fetiya Rahmawati', 'amura', null, null],
        ['Siti Ulfa Fatimah', 'Maudy Fitri Fazriani', 'amura', null, '2026-10-03'],
        ['Agnes', 'Maudy Fitri Fazriani', 'amura', '2026-10-04', null],
        ['CS Agnes', 'Maudy Fitri Fazriani', 'amura', null, null],
        ['Futri Luluil Maknun', 'Melisa', 'amura', null, null],
        ['CS Salwa', 'Melisa', 'amura', null, null],
        ['Eliyana & Rossita Septiyani', 'Nurul Khadijah', 'amura', null, null],
        ['Eliyana', 'Nurul Khadijah', 'amura', null, null],
        ['Nur Aeni', 'Nurul Khadijah', 'amura', null, null],
        ['CS Eli', 'Nurul Khadijah', 'amura', null, null],
        ['CS Eni', 'Nurul Khadijah', 'amura', null, null],
        ['Femi Nurliana & Manasalwa', 'Putri Fauziah', 'amura', null, null],
        ['CS Femi', 'Putri Fauziah', 'amura', null, null],
        ['Riana Desvira', 'Agita', 'reglow', null, null],
        ['Siti Salamah', 'CS Dilla', 'reglow', null, null],
        ['Arliane Gentari', 'CS Indah', 'both', null, null],
        ['Susi Rahmawati', 'CS Regina', 'both', null, null],
        ['CS Adha', 'CS Regina', 'both', null, null],
        ['Tri Rahayu Widayanti', 'CS Rizka', 'reglow', null, null],
        ['Windi Nur Auwaliah', 'CS Sefti', 'reglow', null, null],
    ];

    public function up(): void
    {
        foreach (['onboarding', 'follow_ups'] as $table) {
            Schema::table($table, function (Blueprint $t) {
                $t->foreignId('completed_by')->nullable()->constrained('users');
                $t->foreignId('updated_by')->nullable()->constrained('users');
                $t->index(['order_id', 'stage']);
                $t->index('completed_by');
            });
        }
        Schema::table('follow_ups', fn (Blueprint $t) => $t->index('customer_id'));
        Schema::table('orders', function (Blueprint $t) {
            $t->index('cs_retention_name');
        });
        DB::statement('CREATE INDEX orders_cs_new_name_norm_index ON orders (lower(trim(cs_new_name)))');

        Schema::table('cs_new_list', function (Blueprint $t) {
            $t->text('cs_retention_name')->nullable();
            $t->index('cs_retention_name');
        });
        DB::table('cs_new_list')->insert(array_map(fn (array $r) => [
            'cs_new_name' => $r[0], 'cs_retention_name' => $r[1], 'brand' => $r[2], 'valid_from' => $r[3], 'valid_until' => $r[4],
        ], self::CS_NEW));

        DB::unprepared(<<<'SQL'
CREATE OR REPLACE FUNCTION everpro_wib(raw text) RETURNS timestamp LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN raw ~ '^\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}:\d{2}$' THEN raw::timestamp
    WHEN raw ~ '^\d{2}-\d{2}-\d{4} \d{1,2}:\d{2}:\d{2}$'
      THEN (substr(raw,7,4)||'-'||substr(raw,4,2)||'-'||substr(raw,1,2)||' '||substr(raw,12))::timestamp
  END
$$;

CREATE OR REPLACE FUNCTION cp3_broadcast(p_customer bigint, p_scheduled text)
RETURNS TABLE (at timestamp, source text) LANGUAGE sql STABLE AS $$
  SELECT x.at, x.source FROM (
    SELECT everpro_wib(eb.created_at_wib) AS at, 'everpro'::text AS source, 1 AS pref
      FROM everpro_blasts eb
     WHERE eb.customer_id = p_customer AND eb.blast_status IN ('success','delivered','read')
    UNION ALL
    SELECT (kb.created_at::timestamptz AT TIME ZONE 'Asia/Jakarta'), 'kirimdev', 2
      FROM sqlite_compat.kirimdev_blasts kb
     WHERE kb.customer_id = p_customer AND kb.status IN ('sent','delivered','read')
  ) x
  WHERE x.at >= substr(p_scheduled,1,10)::date - 3
    AND x.at < substr(p_scheduled,1,10)::date + 15
  ORDER BY x.at DESC, x.pref
  LIMIT 1
$$;
SQL);
    }

    public function down(): void
    {
        DB::unprepared('DROP FUNCTION IF EXISTS cp3_broadcast(bigint, text); DROP FUNCTION IF EXISTS everpro_wib(text);');
        DB::table('cs_new_list')->whereNotNull('cs_retention_name')->delete();
        Schema::table('cs_new_list', function (Blueprint $t) {
            $t->dropIndex(['cs_retention_name']);
            $t->dropColumn('cs_retention_name');
        });
        DB::statement('DROP INDEX IF EXISTS orders_cs_new_name_norm_index');
        Schema::table('orders', fn (Blueprint $t) => $t->dropIndex(['cs_retention_name']));
        Schema::table('follow_ups', fn (Blueprint $t) => $t->dropIndex(['customer_id']));
        foreach (['onboarding', 'follow_ups'] as $table) {
            Schema::table($table, function (Blueprint $t) {
                $t->dropIndex(['order_id', 'stage']);
                $t->dropIndex(['completed_by']);
                $t->dropConstrainedForeignId('completed_by');
                $t->dropConstrainedForeignId('updated_by');
            });
        }
    }
};
