<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Lanjutan sqlite_compat dari paritas Dashboard:
 * - max/min/ifnull skalar menerima tipe campuran (SQLite: MAX(0, total - fee * 0.1) = integer vs
 *   double). anyelement menuntut tipe sama persis; anycompatible menyatukannya.
 * - substr() atas timestamptz/date memotong teks tanggal yang dilihat desktop ('YYYY-MM-DD HH:MI:SS' WIB).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
DROP FUNCTION IF EXISTS sqlite_compat.max(anyelement, anyelement);
DROP FUNCTION IF EXISTS sqlite_compat.min(anyelement, anyelement);
DROP FUNCTION IF EXISTS sqlite_compat.ifnull(anyelement, anyelement);
CREATE OR REPLACE FUNCTION sqlite_compat.max(a anycompatible, b anycompatible) RETURNS anycompatible LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN a IS NULL OR b IS NULL THEN NULL ELSE greatest(a, b) END $$;
CREATE OR REPLACE FUNCTION sqlite_compat.min(a anycompatible, b anycompatible) RETURNS anycompatible LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN a IS NULL OR b IS NULL THEN NULL ELSE least(a, b) END $$;
CREATE OR REPLACE FUNCTION sqlite_compat.ifnull(a anycompatible, b anycompatible) RETURNS anycompatible LANGUAGE sql IMMUTABLE AS $$ SELECT coalesce(a, b) $$;

CREATE OR REPLACE FUNCTION sqlite_compat.substr(v timestamptz, s int, n int) RETURNS text LANGUAGE sql STABLE AS $$ SELECT substr(to_char(v AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS'), s, n) $$;
CREATE OR REPLACE FUNCTION sqlite_compat.substr(v timestamptz, s int) RETURNS text LANGUAGE sql STABLE AS $$ SELECT substr(to_char(v AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS'), s) $$;
CREATE OR REPLACE FUNCTION sqlite_compat.substr(v date, s int, n int) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT substr(to_char(v, 'YYYY-MM-DD'), s, n) $$;
CREATE OR REPLACE FUNCTION sqlite_compat.substr(v date, s int) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT substr(to_char(v, 'YYYY-MM-DD'), s) $$;
SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
DROP FUNCTION IF EXISTS sqlite_compat.substr(timestamptz, int, int);
DROP FUNCTION IF EXISTS sqlite_compat.substr(timestamptz, int);
DROP FUNCTION IF EXISTS sqlite_compat.substr(date, int, int);
DROP FUNCTION IF EXISTS sqlite_compat.substr(date, int);
DROP FUNCTION IF EXISTS sqlite_compat.max(anycompatible, anycompatible);
DROP FUNCTION IF EXISTS sqlite_compat.min(anycompatible, anycompatible);
DROP FUNCTION IF EXISTS sqlite_compat.ifnull(anycompatible, anycompatible);
CREATE FUNCTION sqlite_compat.max(a anyelement, b anyelement) RETURNS anyelement LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN a IS NULL OR b IS NULL THEN NULL ELSE greatest(a, b) END $$;
CREATE FUNCTION sqlite_compat.min(a anyelement, b anyelement) RETURNS anyelement LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN a IS NULL OR b IS NULL THEN NULL ELSE least(a, b) END $$;
CREATE FUNCTION sqlite_compat.ifnull(a anyelement, b anyelement) RETURNS anyelement LANGUAGE sql IMMUTABLE AS $$ SELECT coalesce(a, b) $$;
SQL);
    }
};
