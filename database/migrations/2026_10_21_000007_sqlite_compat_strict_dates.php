<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * _wall(text) seketat SQLite. Postgres menerima '2026-09-01 8:00:26' (jam satu digit), SQLite
 * mengembalikan NULL. Di everpro_blasts ada 2.694 baris seperti itu yang tidak pernah dihitung
 * desktop di ROAS; kalau web lebih longgar, angka web dan desktop berbeda untuk SQL yang sama.
 * Format yang diterima mengikuti https://sqlite.org/lang_datefunc.html (bagian Time Values).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
CREATE OR REPLACE FUNCTION sqlite_compat._wall(v text) RETURNS timestamp LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  IF lower(trim(v)) = 'now' THEN RETURN (now() AT TIME ZONE 'UTC'); END IF;
  -- Spasi di depan ditolak SQLite, spasi di belakang diterima.
  v := rtrim(v);
  BEGIN
    IF v ~ '^\d{4}-\d{2}-\d{2}$' THEN
      RETURN v::timestamp;
    ELSIF v ~ '^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$' THEN
      RETURN v::timestamp;
    ELSIF v ~ '^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?\s*(Z|[+-]\d{2}:\d{2})$' THEN
      RETURN v::timestamptz AT TIME ZONE 'UTC';
    ELSIF v ~ '^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$' THEN
      RETURN ('2000-01-01 ' || v)::timestamp;
    ELSIF v ~ '^\d+(\.\d+)?$' THEN
      RETURN to_timestamp((v::double precision - 2440587.5) * 86400) AT TIME ZONE 'UTC';
    END IF;
  EXCEPTION WHEN others THEN
    RETURN NULL;
  END;
  RETURN NULL;
END $$;
SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
CREATE OR REPLACE FUNCTION sqlite_compat._wall(v text) RETURNS timestamp LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  IF lower(trim(v)) = 'now' THEN RETURN (now() AT TIME ZONE 'UTC'); END IF;
  BEGIN
    RETURN trim(v)::timestamp;
  EXCEPTION WHEN others THEN
    RETURN NULL;
  END;
END $$;
SQL);
    }
};
