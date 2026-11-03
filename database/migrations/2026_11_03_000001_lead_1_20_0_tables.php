<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Tabel baru FT Lead 1.18.0-1.20.0 (frontend disinkron dari Lead 017ae43):
 * - kirimdev_broadcasts + kirimdev_broadcast_recipients: data GET /v1/broadcasts (Lead 1.18.0).
 * - view kirimdev_blasts: semua blast Kirimdev dalam satu bentuk (kirimdevBlastsView.ts).
 * - cs_achievements + cs_achievement_targets: badge harian CS dari file DB FT CS (Lead 1.19.0).
 * - mapping CS New November 2026 (seedCsNewNov2026Mappings di db.ts Lead 1.20.0).
 *
 * Waktu dari API Kirimdev disimpan teks UTC ISO, sama seperti kirimdev_messages, supaya
 * datetime(created_at, '+7 hours') di SQL Lead tetap berjalan lewat sqlite_compat.
 */
return new class extends Migration
{
    /** Pasangan CS New -> retention Amura sejak 31 Okt 2026 (Lead db.ts CS_NEW_NOV_2026). */
    private const CS_NEW_NOV_2026 = [
        ['CS Nabila', 'Siti Asiah'],
        ['CS Dilla', 'Siti Asiah'],
        ['CS Euis', 'Dwi Lestari'],
        ['CS Agnes', 'Maudy Fitri Fazriani'],
        ['CS Salwa', 'Melisa'],
        ['CS Eli', 'Nurul Khadijah'],
        ['CS Eni', 'Nurul Khadijah'],
        ['CS Femi', 'Putri Fauziah'],
        ['CS Rossita', 'Fetiya Rahmawati'],
    ];

    public function up(): void
    {
        Schema::create('kirimdev_broadcasts', function (Blueprint $t) {
            $t->text('id')->primary();
            $t->text('brand');
            $t->text('name')->nullable();
            $t->text('status')->nullable();
            $t->text('phone_number_id')->nullable();
            $t->text('phone_number')->nullable();
            $t->text('template_name')->nullable();
            $t->text('template_language')->nullable();
            $t->text('failure_reason')->nullable();
            $t->integer('total_count')->nullable();
            $t->integer('sent_count')->nullable();
            $t->integer('failed_count')->nullable();
            $t->text('scheduled_at')->nullable();
            $t->text('created_at')->nullable();
            $t->text('updated_at')->nullable();
            $t->text('synced_at')->nullable();
            $t->text('recipients_synced_at')->nullable();
            $t->index('brand'); // idx_kd_bc_brand
        });

        // id = broadcast_id:contact_id; phone_number dinormalisasi (62...).
        Schema::create('kirimdev_broadcast_recipients', function (Blueprint $t) {
            $t->text('id')->primary();
            $t->text('broadcast_id');
            $t->text('contact_id')->nullable();
            $t->text('contact_name')->nullable();
            $t->text('phone_number')->nullable();
            $t->text('bsuid')->nullable();
            $t->text('status')->nullable();
            $t->text('wamid')->nullable();
            $t->text('error_code')->nullable();
            $t->text('error_message')->nullable();
            $t->integer('provider_code')->nullable();
            $t->text('sent_at')->nullable();
            $t->text('delivered_at')->nullable();
            $t->text('read_at')->nullable();
            $t->text('failed_at')->nullable();
            $t->text('created_at')->nullable();
            $t->bigInteger('customer_id')->nullable();
            $t->text('synced_at')->nullable();
            $t->index('customer_id');  // idx_kd_bc_recipient_customer
            $t->index('broadcast_id'); // idx_kd_bc_recipient_broadcast
        });

        // Padanan KIRIMDEV_BLASTS_VIEW. Fungsi tanggal pakai sqlite_compat supaya teks kampanye
        // ("<CS> - <template> DD/MM/YYYY") dan kunci kampanye sama persis dengan desktop.
        // Di schema sqlite_compat seperti cs_db_imports: hanya dibaca lewat gateway, dan ikut
        // GRANT SELECT ON ALL TABLES IN SCHEMA sqlite_compat untuk role baca Lead.
        DB::unprepared(<<<'SQL'
CREATE VIEW sqlite_compat.kirimdev_blasts AS
SELECT r.id, 'broadcast'::text AS source, b.phone_number_id, b.brand, r.broadcast_id AS campaign_key,
  b.name AS campaign, b.template_name, r.status, r.error_code, r.error_message,
  COALESCE(r.sent_at, r.failed_at, r.created_at) AS created_at, r.phone_number AS to_number, r.customer_id
FROM public.kirimdev_broadcast_recipients r JOIN public.kirimdev_broadcasts b ON b.id = r.broadcast_id
UNION ALL
SELECT m.id, 'template', m.phone_number_id, m.brand,
  m.phone_number_id || '|' || m.template_name || '|' || sqlite_compat.date(m.created_at, '+7 hours'),
  COALESCE(a.cs_name, '') || ' - ' || m.template_name || ' '
    || sqlite_compat.strftime('%d/%m/%Y', sqlite_compat.datetime(m.created_at, '+7 hours')),
  m.template_name, m.status, m.error_code, NULL, m.created_at, m.to_number, m.customer_id
FROM public.kirimdev_messages m LEFT JOIN public.kirimdev_accounts a ON a.phone_number_id = m.phone_number_id
WHERE m.direction = 'outbound' AND m.template_name IS NOT NULL
SQL);

        Schema::create('cs_achievements', function (Blueprint $t) {
            $t->text('cs_name');
            $t->text('day'); // YYYY-MM-DD, dibandingkan sebagai teks seperti di SQLite
            $t->text('code');
            $t->integer('count');
            $t->text('reached_at')->nullable();
            $t->primary(['cs_name', 'day', 'code']);
        });

        Schema::create('cs_achievement_targets', function (Blueprint $t) {
            $t->text('cs_name');
            $t->text('day');
            $t->text('targets'); // JSON
            $t->text('basis')->nullable();
            $t->double('median')->nullable();
            $t->integer('record')->nullable();
            $t->primary(['cs_name', 'day']);
        });

        // Sekali jalan; nama yang sudah dipetakan (huruf besar/kecil apa pun) dibiarkan.
        foreach (self::CS_NEW_NOV_2026 as [$csNew, $retention]) {
            DB::insert(
                "INSERT INTO cs_new_mappings (cs_new_name, cs_retention_name, brand, is_active)
                 SELECT ?, ?, 'amura', true
                 WHERE NOT EXISTS (SELECT 1 FROM cs_new_mappings
                   WHERE brand = 'amura' AND LOWER(TRIM(cs_new_name)) = LOWER(?))",
                [$csNew, $retention, $csNew],
            );
        }

        Artisan::call('fairtrack:grant-lead-readonly');
    }

    public function down(): void
    {
        DB::unprepared('DROP VIEW IF EXISTS sqlite_compat.kirimdev_blasts');
        Schema::dropIfExists('cs_achievement_targets');
        Schema::dropIfExists('cs_achievements');
        Schema::dropIfExists('kirimdev_broadcast_recipients');
        Schema::dropIfExists('kirimdev_broadcasts');
        // Mapping CS New tidak dihapus: bisa sudah diubah lewat Pengaturan.
    }
};
