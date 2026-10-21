<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Skema sqlite_compat: fungsi dan operator SQLite yang dipakai SQL halaman Lead, supaya SQL itu
 * jalan apa adanya di Postgres lewat gateway baca (keputusan Fai 21 Okt: hybrid, UI & logika sama).
 * Hanya dipakai koneksi pgsql_lead_ro dengan search_path sqlite_compat, pg_catalog, public (pg_catalog
 * harus disebut SETELAH sqlite_compat; kalau tidak, date(timestamptz) bawaan Postgres yang menang).
 *
 * Konvensi tanggal = desktop: nilai kolom dibaca sebagai jam dinding WIB, 'now' = UTC kecuali
 * diberi modifier 'localtime' (sama dengan SQLite). Hasil date()/datetime() berupa teks.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
CREATE SCHEMA IF NOT EXISTS sqlite_compat;

-- Jam dinding (timestamp tanpa zona) dari nilai SQLite-style. NULL bila tak terbaca, seperti SQLite.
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

CREATE OR REPLACE FUNCTION sqlite_compat._wall(v timestamptz) RETURNS timestamp LANGUAGE sql STABLE AS $$
  SELECT v AT TIME ZONE 'Asia/Jakarta'
$$;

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

-- date() / datetime() / julianday() / strftime() untuk argumen teks, timestamptz, dan date.
DO $do$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['text', 'timestamptz'] LOOP
    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION sqlite_compat.date(v %1$s, VARIADIC mods text[]) RETURNS text
      LANGUAGE sql STABLE AS $b$ SELECT to_char(sqlite_compat._apply(sqlite_compat._wall(v), mods), 'YYYY-MM-DD') $b$;
      CREATE OR REPLACE FUNCTION sqlite_compat.datetime(v %1$s, VARIADIC mods text[]) RETURNS text
      LANGUAGE sql STABLE AS $b$ SELECT to_char(sqlite_compat._apply(sqlite_compat._wall(v), mods), 'YYYY-MM-DD HH24:MI:SS') $b$;
      CREATE OR REPLACE FUNCTION sqlite_compat.julianday(v %1$s, VARIADIC mods text[]) RETURNS double precision
      LANGUAGE sql STABLE AS $b$ SELECT extract(epoch FROM sqlite_compat._apply(sqlite_compat._wall(v), mods))::double precision / 86400.0 + 2440587.5 $b$;
      CREATE OR REPLACE FUNCTION sqlite_compat.strftime(fmt text, v %1$s, VARIADIC mods text[]) RETURNS text
      LANGUAGE sql STABLE AS $b$ SELECT sqlite_compat._strftime(fmt, sqlite_compat._apply(sqlite_compat._wall(v), mods)) $b$;
      -- Tanpa modifier: overload terpisah (VARIADIC tidak boleh kosong tanpa DEFAULT, dan DEFAULT
      -- membuat panggilan satu argumen ambigu).
      CREATE OR REPLACE FUNCTION sqlite_compat.date(v %1$s) RETURNS text
      LANGUAGE sql STABLE AS $b$ SELECT to_char(sqlite_compat._wall(v), 'YYYY-MM-DD') $b$;
      CREATE OR REPLACE FUNCTION sqlite_compat.datetime(v %1$s) RETURNS text
      LANGUAGE sql STABLE AS $b$ SELECT to_char(sqlite_compat._wall(v), 'YYYY-MM-DD HH24:MI:SS') $b$;
      CREATE OR REPLACE FUNCTION sqlite_compat.julianday(v %1$s) RETURNS double precision
      LANGUAGE sql STABLE AS $b$ SELECT extract(epoch FROM sqlite_compat._wall(v))::double precision / 86400.0 + 2440587.5 $b$;
      CREATE OR REPLACE FUNCTION sqlite_compat.strftime(fmt text, v %1$s) RETURNS text
      LANGUAGE sql STABLE AS $b$ SELECT sqlite_compat._strftime(fmt, sqlite_compat._wall(v)) $b$;
    $f$, t);
  END LOOP;
END $do$;

CREATE OR REPLACE FUNCTION sqlite_compat.date() RETURNS text LANGUAGE sql STABLE AS $$ SELECT sqlite_compat.date('now') $$;

CREATE OR REPLACE FUNCTION sqlite_compat.datetime() RETURNS text LANGUAGE sql STABLE AS $$ SELECT sqlite_compat.datetime('now') $$;

-- Skalar SQLite lain.
CREATE OR REPLACE FUNCTION sqlite_compat.ifnull(a anyelement, b anyelement) RETURNS anyelement LANGUAGE sql IMMUTABLE AS $$ SELECT coalesce(a, b) $$;
CREATE OR REPLACE FUNCTION sqlite_compat.instr(a text, b text) RETURNS int LANGUAGE sql IMMUTABLE AS $$ SELECT strpos(a, b) $$;
CREATE OR REPLACE FUNCTION sqlite_compat.max(a anyelement, b anyelement) RETURNS anyelement LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN a IS NULL OR b IS NULL THEN NULL ELSE greatest(a, b) END $$;
CREATE OR REPLACE FUNCTION sqlite_compat.min(a anyelement, b anyelement) RETURNS anyelement LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN a IS NULL OR b IS NULL THEN NULL ELSE least(a, b) END $$;

-- Tanggal SQLite = teks: pembanding timestamptz/date ↔ teks (teks dibaca sebagai WIB).
DO $do$
DECLARE
  op text;
  fn text;
  t text;
BEGIN
  FOR op, fn IN SELECT * FROM (VALUES ('=', 'eq'), ('<>', 'ne'), ('<', 'lt'), ('<=', 'le'), ('>', 'gt'), ('>=', 'ge')) v(op, fn) LOOP
    FOREACH t IN ARRAY ARRAY['timestamptz', 'date'] LOOP
      EXECUTE format('CREATE OR REPLACE FUNCTION sqlite_compat._%1$s_%2$s_text(a %2$s, b text) RETURNS boolean LANGUAGE sql STABLE AS $b$ SELECT a %3$s b::%2$s $b$', fn, t, op);
      EXECUTE format('CREATE OR REPLACE FUNCTION sqlite_compat._%1$s_text_%2$s(a text, b %2$s) RETURNS boolean LANGUAGE sql STABLE AS $b$ SELECT a::%2$s %3$s b $b$', fn, t, op);
      IF NOT EXISTS (SELECT 1 FROM pg_operator o JOIN pg_namespace n ON n.oid = o.oprnamespace
                     WHERE n.nspname = 'sqlite_compat' AND o.oprname = op AND o.oprleft = t::regtype AND o.oprright = 'text'::regtype) THEN
        EXECUTE format('CREATE OPERATOR sqlite_compat.%1$s (LEFTARG = %2$s, RIGHTARG = text, FUNCTION = sqlite_compat._%3$s_%2$s_text)', op, t, fn);
        EXECUTE format('CREATE OPERATOR sqlite_compat.%1$s (LEFTARG = text, RIGHTARG = %2$s, FUNCTION = sqlite_compat._%3$s_text_%2$s)', op, t, fn);
      END IF;
    END LOOP;
  END LOOP;

  -- Flag desktop 0/1 vs kolom boolean di Postgres.
  FOR op, fn IN SELECT * FROM (VALUES ('=', 'eq'), ('<>', 'ne')) v(op, fn) LOOP
    EXECUTE format('CREATE OR REPLACE FUNCTION sqlite_compat._%1$s_bool_int(a boolean, b int) RETURNS boolean LANGUAGE sql IMMUTABLE AS $b$ SELECT a %2$s (b <> 0) $b$', fn, op);
    EXECUTE format('CREATE OR REPLACE FUNCTION sqlite_compat._%1$s_int_bool(a int, b boolean) RETURNS boolean LANGUAGE sql IMMUTABLE AS $b$ SELECT (a <> 0) %2$s b $b$', fn, op);
    IF NOT EXISTS (SELECT 1 FROM pg_operator o JOIN pg_namespace n ON n.oid = o.oprnamespace
                   WHERE n.nspname = 'sqlite_compat' AND o.oprname = op AND o.oprleft = 'boolean'::regtype AND o.oprright = 'int'::regtype) THEN
      EXECUTE format('CREATE OPERATOR sqlite_compat.%1$s (LEFTARG = boolean, RIGHTARG = int, FUNCTION = sqlite_compat._%2$s_bool_int)', op, fn);
      EXECUTE format('CREATE OPERATOR sqlite_compat.%1$s (LEFTARG = int, RIGHTARG = boolean, FUNCTION = sqlite_compat._%2$s_int_bool)', op, fn);
    END IF;
  END LOOP;
END $do$;

-- SUM()/AVG() atas flag boolean (SQLite menjumlahkan 0/1).
CREATE OR REPLACE FUNCTION sqlite_compat._bool_add(acc bigint, v boolean) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$ SELECT acc + CASE WHEN v THEN 1 ELSE 0 END $$;
DO $do$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'sqlite_compat' AND p.proname = 'sum' AND p.prokind = 'a') THEN
    CREATE AGGREGATE sqlite_compat.sum(boolean) (SFUNC = sqlite_compat._bool_add, STYPE = bigint, INITCOND = '0');
  END IF;
END $do$;
SQL);
    }

    public function down(): void
    {
        DB::unprepared('DROP SCHEMA IF EXISTS sqlite_compat CASCADE');
    }
};
