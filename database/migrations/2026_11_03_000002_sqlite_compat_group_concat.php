<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * group_concat(X) / group_concat(X, SEP) SQLite sebagai aggregate di sqlite_compat. Nilai NULL
 * dilewati, hasil NULL kalau tidak ada nilai, pemisah bawaan ','. Urutan ikut urutan baris masuk,
 * sama seperti SQLite (Lead menyusunnya lewat subquery ber-ORDER BY).
 * Dipakai Segmentasi Lead: kolom cs_retention_all (segmentasiQueries.ts).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
CREATE OR REPLACE FUNCTION sqlite_compat._group_concat_step(acc text, v text, sep text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN v IS NULL THEN acc WHEN acc IS NULL THEN v ELSE acc || COALESCE(sep, '') || v END
$$;
CREATE OR REPLACE FUNCTION sqlite_compat._group_concat_step(acc text, v text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT sqlite_compat._group_concat_step(acc, v, ',')
$$;
CREATE OR REPLACE AGGREGATE sqlite_compat.group_concat(text, text) (
  SFUNC = sqlite_compat._group_concat_step, STYPE = text
);
CREATE OR REPLACE AGGREGATE sqlite_compat.group_concat(text) (
  SFUNC = sqlite_compat._group_concat_step, STYPE = text
);
SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
DROP AGGREGATE IF EXISTS sqlite_compat.group_concat(text);
DROP AGGREGATE IF EXISTS sqlite_compat.group_concat(text, text);
DROP FUNCTION IF EXISTS sqlite_compat._group_concat_step(text, text);
DROP FUNCTION IF EXISTS sqlite_compat._group_concat_step(text, text, text);
SQL);
    }
};
