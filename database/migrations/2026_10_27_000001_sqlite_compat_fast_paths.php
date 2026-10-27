<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Percepat sqlite_compat tanpa mengubah hasil (Task 2.2). Ekspresi hari kerja Monitor CS/KPI Watch,
 * date(order_at, CASE WHEN CAST(strftime('%H', order_at) AS INTEGER) >= 14 THEN '+1 day' ...), dihitung
 * per baris atas 360 rb order: 8,2 detik, sebagian besar di loop plpgsql _apply dan _strftime.
 * - _apply: modifier '±N unit' (bentuk yang dipakai SQL Lead) langsung ts + m::interval.
 * - _strftime: format yang dipakai SQL Lead langsung to_char, tanpa loop per karakter. strftime(fmt, timestamptz)
 *   untuk '%H', '%w', '%Y-%m' jadi ekspresi murni yang di-inline planner (argumennya hampir selalu kolom).
 *   _apply sengaja tetap plpgsql: versi SQL ter-inline menyalin argumen mods 4 kali dan malah lebih lambat.
 * - _wall(text): validasi pakai pg_input_is_valid, bukan blok EXCEPTION (satu subtransaksi per panggilan).
 *   Batas angka julian = batas to_timestamp, supaya nilai yang dulu jatuh ke EXCEPTION tetap NULL.
 * - Semua fungsi PARALLEL SAFE; sum(boolean) dibuat ulang dengan COMBINEFUNC. Satu fungsi PARALLEL UNSAFE
 *   saja sudah membuat seluruh query tidak boleh paralel.
 * Dicek beda lama vs baru: 246.983 nilai _wall (semua kolom teks bertanggal + kasus tepi), 80 kombinasi
 * _apply, 891.982 kombinasi _strftime; semuanya sama.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
CREATE OR REPLACE FUNCTION sqlite_compat._wall(v text) RETURNS timestamp LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  -- Spasi di depan ditolak SQLite, spasi di belakang diterima.
  v := rtrim(v);
  IF v ~ '^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?$' THEN
    IF pg_input_is_valid(v, 'timestamp') THEN RETURN v::timestamp; END IF;
  ELSIF v ~ '^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?\s*(Z|[+-]\d{2}:\d{2})$' THEN
    IF pg_input_is_valid(v, 'timestamptz') THEN RETURN v::timestamptz AT TIME ZONE 'UTC'; END IF;
  ELSIF v ~ '^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$' THEN
    IF pg_input_is_valid('2000-01-01 ' || v, 'timestamp') THEN RETURN ('2000-01-01 ' || v)::timestamp; END IF;
  ELSIF v ~ '^\d+(\.\d+)?$' THEN
    -- 9224318016000 = epoch 294277-01-01, batas atas to_timestamp.
    IF (v::double precision - 2440587.5) * 86400 < 9224318016000 THEN
      RETURN to_timestamp((v::double precision - 2440587.5) * 86400) AT TIME ZONE 'UTC';
    END IF;
  ELSIF lower(trim(v)) = 'now' THEN
    RETURN (now() AT TIME ZONE 'UTC');
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION sqlite_compat._apply(ts timestamp, mods text[]) RETURNS timestamp LANGUAGE plpgsql STABLE AS $$
DECLARE
  m text;
  parts text[];
BEGIN
  IF ts IS NULL THEN RETURN NULL; END IF;
  FOREACH m IN ARRAY coalesce(mods, '{}') LOOP
    IF m IS NULL THEN RETURN NULL; END IF;
    IF m ~ '^[+-]?[0-9]+ (second|minute|hour|day|month|year)s?$' THEN
      ts := ts + m::interval;
      CONTINUE;
    END IF;
    m := lower(trim(m));
    IF m = 'localtime' THEN
      ts := (ts AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Jakarta';
    ELSIF m = 'utc' THEN
      ts := (ts AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'UTC';
    ELSIF m = 'start of month' THEN
      ts := date_trunc('month', ts);
    ELSIF m = 'start of day' THEN
      ts := date_trunc('day', ts);
    ELSIF m = 'start of year' THEN
      ts := date_trunc('year', ts);
    ELSE
      parts := regexp_match(m, '^([+-]?[0-9]+(?:\.[0-9]+)?)\s*(second|minute|hour|day|month|year)s?$');
      IF parts IS NULL THEN RETURN NULL; END IF;
      ts := ts + (parts[1] || ' ' || parts[2])::interval;
    END IF;
  END LOOP;
  RETURN ts;
END $$;

CREATE OR REPLACE FUNCTION sqlite_compat._strftime(fmt text, ts timestamp) RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE
  out text := '';
  i int := 1;
  c text;
BEGIN
  IF ts IS NULL OR fmt IS NULL THEN RETURN NULL; END IF;
  IF fmt = '%H' THEN RETURN to_char(ts, 'HH24');
  ELSIF fmt = '%w' THEN RETURN extract(dow FROM ts)::int::text;
  ELSIF fmt = '%Y-%m' THEN RETURN to_char(ts, 'YYYY-MM');
  ELSIF fmt = '%Y-%m-%d' THEN RETURN to_char(ts, 'YYYY-MM-DD');
  ELSIF fmt = '%d' THEN RETURN to_char(ts, 'DD');
  ELSIF fmt = '%d/%m/%Y' THEN RETURN to_char(ts, 'DD/MM/YYYY');
  END IF;
  WHILE i <= length(fmt) LOOP
    c := substr(fmt, i, 1);
    IF c = '%' AND i < length(fmt) THEN
      i := i + 1;
      c := substr(fmt, i, 1);
      out := out || CASE c
        WHEN 'Y' THEN to_char(ts, 'YYYY')
        WHEN 'm' THEN to_char(ts, 'MM')
        WHEN 'd' THEN to_char(ts, 'DD')
        WHEN 'H' THEN to_char(ts, 'HH24')
        WHEN 'M' THEN to_char(ts, 'MI')
        WHEN 'S' THEN to_char(ts, 'SS')
        WHEN 'j' THEN to_char(ts, 'DDD')
        WHEN 'w' THEN extract(dow FROM ts)::int::text
        WHEN 'W' THEN lpad(((extract(doy FROM ts)::int + 6 - ((extract(dow FROM ts)::int + 6) % 7)) / 7)::text, 2, '0')
        WHEN 's' THEN floor(extract(epoch FROM ts))::bigint::text
        WHEN '%' THEN '%'
        ELSE '%' || c END;
    ELSE
      out := out || c;
    END IF;
    i := i + 1;
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION sqlite_compat.strftime(fmt text, v timestamptz) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE fmt
    WHEN '%H' THEN to_char(v AT TIME ZONE 'Asia/Jakarta', 'HH24')
    WHEN '%w' THEN extract(dow FROM v AT TIME ZONE 'Asia/Jakarta')::int::text
    WHEN '%Y-%m' THEN to_char(v AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM')
    ELSE sqlite_compat._strftime(fmt, sqlite_compat._wall(v)) END
$$;

DO $do$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid FROM pg_proc p WHERE p.pronamespace = 'sqlite_compat'::regnamespace AND p.prokind = 'f' LOOP
    EXECUTE format('ALTER FUNCTION %s PARALLEL SAFE', f);
  END LOOP;
END $do$;

DROP AGGREGATE IF EXISTS sqlite_compat.sum(boolean);
CREATE AGGREGATE sqlite_compat.sum(boolean) (SFUNC = sqlite_compat._bool_add, STYPE = bigint, INITCOND = '0', COMBINEFUNC = int8pl, PARALLEL = SAFE);
SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
DROP AGGREGATE IF EXISTS sqlite_compat.sum(boolean);
CREATE AGGREGATE sqlite_compat.sum(boolean) (SFUNC = sqlite_compat._bool_add, STYPE = bigint, INITCOND = '0');

DO $do$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid FROM pg_proc p WHERE p.pronamespace = 'sqlite_compat'::regnamespace AND p.prokind = 'f' LOOP
    EXECUTE format('ALTER FUNCTION %s PARALLEL UNSAFE', f);
  END LOOP;
END $do$;

CREATE OR REPLACE FUNCTION sqlite_compat.strftime(fmt text, v timestamptz) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT sqlite_compat._strftime(fmt, sqlite_compat._wall(v))
$$;

CREATE OR REPLACE FUNCTION sqlite_compat._wall(v text) RETURNS timestamp LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  IF lower(trim(v)) = 'now' THEN RETURN (now() AT TIME ZONE 'UTC'); END IF;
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

CREATE OR REPLACE FUNCTION sqlite_compat._apply(ts timestamp, mods text[]) RETURNS timestamp LANGUAGE plpgsql STABLE AS $$
DECLARE
  m text;
  parts text[];
BEGIN
  IF ts IS NULL THEN RETURN NULL; END IF;
  FOREACH m IN ARRAY coalesce(mods, '{}') LOOP
    IF m IS NULL THEN RETURN NULL; END IF;
    m := lower(trim(m));
    IF m = 'localtime' THEN
      ts := (ts AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Jakarta';
    ELSIF m = 'utc' THEN
      ts := (ts AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'UTC';
    ELSIF m = 'start of month' THEN
      ts := date_trunc('month', ts);
    ELSIF m = 'start of day' THEN
      ts := date_trunc('day', ts);
    ELSIF m = 'start of year' THEN
      ts := date_trunc('year', ts);
    ELSE
      parts := regexp_match(m, '^([+-]?[0-9]+(?:\.[0-9]+)?)\s*(second|minute|hour|day|month|year)s?$');
      IF parts IS NULL THEN RETURN NULL; END IF;
      ts := ts + (parts[1] || ' ' || parts[2])::interval;
    END IF;
  END LOOP;
  RETURN ts;
END $$;

CREATE OR REPLACE FUNCTION sqlite_compat._strftime(fmt text, ts timestamp) RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE
  out text := '';
  i int := 1;
  c text;
BEGIN
  IF ts IS NULL OR fmt IS NULL THEN RETURN NULL; END IF;
  WHILE i <= length(fmt) LOOP
    c := substr(fmt, i, 1);
    IF c = '%' AND i < length(fmt) THEN
      i := i + 1;
      c := substr(fmt, i, 1);
      out := out || CASE c
        WHEN 'Y' THEN to_char(ts, 'YYYY')
        WHEN 'm' THEN to_char(ts, 'MM')
        WHEN 'd' THEN to_char(ts, 'DD')
        WHEN 'H' THEN to_char(ts, 'HH24')
        WHEN 'M' THEN to_char(ts, 'MI')
        WHEN 'S' THEN to_char(ts, 'SS')
        WHEN 'j' THEN to_char(ts, 'DDD')
        WHEN 'w' THEN extract(dow FROM ts)::int::text
        WHEN 'W' THEN lpad(((extract(doy FROM ts)::int + 6 - ((extract(dow FROM ts)::int + 6) % 7)) / 7)::text, 2, '0')
        WHEN 's' THEN floor(extract(epoch FROM ts))::bigint::text
        WHEN '%' THEN '%'
        ELSE '%' || c END;
    ELSE
      out := out || c;
    END IF;
    i := i + 1;
  END LOOP;
  RETURN out;
END $$;
SQL);
    }
};
