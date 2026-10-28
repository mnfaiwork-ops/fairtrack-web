<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * char(X1, ..., XN) SQLite: teks dari kode Unicode tiap argumen. Di Postgres `char(9)` dibaca sebagai
 * tipe data (syntax error); SqliteSql menulis ulang panggilannya menjadi sqlite_compat.char_codes(...).
 * Dipakai Lead di trim(content, ' '||char(9)||char(10)||char(13)) pada riwayat chat Kirimdev pelanggan.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
CREATE OR REPLACE FUNCTION sqlite_compat.char_codes(VARIADIC codes bigint[]) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT COALESCE(string_agg(chr(c::int), '' ORDER BY i), '') FROM unnest(codes) WITH ORDINALITY AS u(c, i) WHERE c IS NOT NULL
$$;
SQL);
    }

    public function down(): void
    {
        DB::unprepared('DROP FUNCTION IF EXISTS sqlite_compat.char_codes(VARIADIC bigint[])');
    }
};
