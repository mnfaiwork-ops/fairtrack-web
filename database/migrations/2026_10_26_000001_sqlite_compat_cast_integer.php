<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * CAST(x AS INTEGER) cara SQLite; SqliteSql menulis ulang CAST itu menjadi cast_integer(x).
 * SQLite memotong pecahan ke arah nol (1.7 jadi 1, -1.7 jadi -1), Postgres membulatkan (1.7 jadi 2):
 * umur hari di KPI Watch (julianday selisih) jadi bergeser satu hari. Teks dibaca angka bulat di
 * awalnya ('3.9' jadi 3, ' 12x' jadi 12, 'abc' jadi 0), bukan ditolak.
 * Argumen integer jatuh ke versi double precision (tipe pilihan kategori numerik), tetap persis.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
CREATE OR REPLACE FUNCTION sqlite_compat.cast_integer(a double precision) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$ SELECT trunc(a)::bigint $$;
CREATE OR REPLACE FUNCTION sqlite_compat.cast_integer(a numeric) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$ SELECT trunc(a)::bigint $$;
CREATE OR REPLACE FUNCTION sqlite_compat.cast_integer(a bigint) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$ SELECT a $$;
CREATE OR REPLACE FUNCTION sqlite_compat.cast_integer(a boolean) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$ SELECT a::int::bigint $$;
CREATE OR REPLACE FUNCTION sqlite_compat.cast_integer(a text) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN a IS NULL THEN NULL ELSE COALESCE(substring(ltrim(a) from '^[+-]?[0-9]+')::bigint, 0) END
$$;
SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
DROP FUNCTION IF EXISTS sqlite_compat.cast_integer(double precision);
DROP FUNCTION IF EXISTS sqlite_compat.cast_integer(numeric);
DROP FUNCTION IF EXISTS sqlite_compat.cast_integer(bigint);
DROP FUNCTION IF EXISTS sqlite_compat.cast_integer(boolean);
DROP FUNCTION IF EXISTS sqlite_compat.cast_integer(text);
SQL);
    }
};
