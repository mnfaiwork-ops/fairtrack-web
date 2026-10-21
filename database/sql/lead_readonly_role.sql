-- Role baca-saja untuk gateway SQL halaman Lead (POST /api/lead/query).
-- Jalankan SEKALI per server sebagai superuser, sebelum `php artisan migrate`:
--   sudo -u postgres psql -v pw="'<password acak>'" < database/sql/lead_readonly_role.sql
-- lalu isi LEAD_RO_DB_USERNAME=fairtrack_lead_ro dan LEAD_RO_DB_PASSWORD di .env.
-- Hak SELECT per tabel diberikan migrasi (tabel akun/sesi/cache tidak pernah).

CREATE ROLE fairtrack_lead_ro LOGIN NOINHERIT PASSWORD :pw;
ALTER ROLE fairtrack_lead_ro SET default_transaction_read_only = on;
ALTER ROLE fairtrack_lead_ro SET statement_timeout = '30s';
ALTER ROLE fairtrack_lead_ro SET search_path = sqlite_compat, pg_catalog, public;
ALTER ROLE fairtrack_lead_ro SET timezone = 'Asia/Jakarta';
GRANT fairtrack_lead_ro TO fairtrack;  -- supaya migrasi (sebagai fairtrack) boleh memberi GRANT
