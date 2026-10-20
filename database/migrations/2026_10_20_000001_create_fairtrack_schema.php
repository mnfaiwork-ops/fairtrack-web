<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Skema gabungan FairTrack Lead + FairTrack CS (PostgreSQL).
 *
 * Sumber: fairtrack-lead/src/lib/db.ts (+ cltvSql.ts, btyd/btydSql.ts, gmvValue.ts) dan
 * fairtrack-cs/src/lib/db.ts (+ winbackSql.ts, cltvListsSql.ts). Translasi dialek:
 * TEXT datetime → timestamp with time zone (now()), REAL → double precision,
 * flag 0/1 → boolean, INSERT OR IGNORE/REPLACE → ON CONFLICT (unique constraint eksplisit),
 * INTEGER PRIMARY KEY AUTOINCREMENT → bigserial.
 *
 * Tabel yang sengaja TIDAK dibawa (mati karena merge): cs_db_imports, lead_db_imports.
 * Kolom merge-support (source_key, import_uid) dipertahankan untuk kompatibilitas data historis.
 *
 * Spec: Obsidian "14 Sinergi/FairTrack Web/2026-10-20 FairTrack Web - Spec desain".
 */
return new class extends Migration
{
    public function up(): void
    {
        // ---------------------------------------------------------------- config & users
        Schema::create('app_config', function (Blueprint $t) {
            $t->text('key')->primary();
            $t->text('value')->nullable();
        });

        // Akun web: owner/admin/cs (Spec bagian 5). Menggantikan lead_users + accounts (CS).
        Schema::create('users', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('username')->unique();
            $t->text('password_hash');
            $t->text('display_name')->nullable();
            $t->text('role'); // owner | admin | cs
            $t->text('brand_scope')->nullable(); // NULL = agnostic (keputusan #5)
            $t->boolean('is_active')->default(true);
            // Password sementara dari admin wajib diganti saat login berikutnya (keputusan #16).
            $t->boolean('must_change_password')->default(false);
            $t->rememberToken(); // "ingat saya" 7 hari (keputusan #14)
            $t->timestampTz('last_login_at')->nullable();
            $t->timestampTz('created_at')->useCurrent();
        });

        // Preferensi per user (menggantikan app_config untuk hal per-user, mis. brand gate).
        Schema::create('user_preferences', function (Blueprint $t) {
            $t->bigInteger('user_id')->references('id')->on('users')->onDelete('cascade');
            $t->text('key');
            $t->text('value')->nullable();
            $t->primary(['user_id', 'key']);
        });

        // ---------------------------------------------------------------- inti bersama
        Schema::create('customers', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('customer_name')->nullable();
            $t->text('customer_phone')->nullable();
            $t->text('customer_address')->nullable();
            $t->text('customer_district')->nullable();
            $t->text('brand')->nullable();
            $t->timestampTz('first_order_at')->nullable();
            $t->timestampTz('last_order_at')->nullable();
            $t->integer('total_orders')->default(0);
            $t->double('total_spend')->default(0);
            $t->integer('rfm_r')->nullable();
            $t->integer('rfm_f')->nullable();
            $t->integer('rfm_m')->nullable();
            $t->text('rfm_segment')->nullable();
            $t->timestampTz('rfm_updated_at')->nullable();
            $t->timestampTz('last_followup_at')->nullable();
            $t->text('last_followup_channel')->nullable();
            $t->timestampTz('last_closing_at')->nullable();
        });

        Schema::create('orders', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('order_id')->nullable();
            $t->text('reference_no')->nullable();
            $t->timestampTz('order_at')->nullable();
            $t->timestampTz('created_at_wh')->nullable();
            $t->text('leads')->nullable();
            $t->text('cs_raw')->nullable();
            $t->text('cs_new_name')->nullable();
            $t->text('cs_retention_name')->nullable();
            $t->bigInteger('customer_id')->nullable();
            $t->text('customer_name')->nullable();
            $t->text('customer_phone')->nullable();
            $t->text('customer_address')->nullable();
            $t->text('customer_district')->nullable();
            $t->text('product_summary')->nullable();
            $t->integer('qty')->nullable();
            $t->double('product_price')->nullable();
            $t->double('shipping_fee')->nullable();
            $t->double('cod_fee')->nullable();
            $t->double('discount')->nullable();
            $t->double('discount_shipping_fee')->nullable();
            $t->double('discount_promotion')->nullable();
            $t->text('promotion')->nullable();
            $t->double('other_fee')->nullable();
            $t->double('total')->nullable();
            $t->text('payment_method')->nullable();
            $t->text('courier_type')->nullable();
            $t->text('courier')->nullable();
            $t->text('courier_services')->nullable();
            $t->text('warehouse')->nullable();
            $t->text('awb')->nullable();
            $t->text('status_order')->nullable();
            $t->text('status_fulfillment')->nullable();
            $t->text('note')->nullable();
            $t->text('reason_return')->nullable();
            $t->text('brand')->nullable();
            $t->timestampTz('awb_date')->nullable();
            $t->timestampTz('complete_date')->nullable();
            $t->bigInteger('import_batch_id')->nullable();
            // Lead-only: deteksi duplikasi on-demand (bukan inline saat import).
            $t->boolean('dup_checked')->default(false);
            // Lead-only: nilai keuangan hasil resolusi sku_prices (cltvSql).
            $t->double('finance_value')->nullable();
            $t->text('finance_source')->nullable();
            $t->unique(['order_id', 'reference_no']); // idx_orders_dedup — idempotensi pull API
            $t->index('customer_id');
            $t->index('customer_phone');
            $t->index('reference_no');
            $t->index(['customer_id', 'order_at']);
        });

        Schema::create('onboarding', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->bigInteger('order_id')->nullable();
            $t->bigInteger('customer_id')->nullable();
            $t->integer('stage')->nullable();
            $t->text('scheduled_date')->nullable();
            $t->text('status')->default('belum');
            $t->text('channel')->nullable();
            $t->text('everpro_info')->nullable();
            $t->text('note')->nullable();
            $t->text('skip_reason')->nullable();
            $t->timestampTz('completed_at')->nullable();
            $t->text('contact_status')->nullable();
            $t->timestampTz('updated_at')->useCurrent();
            $t->index(['stage', 'status', 'scheduled_date']);
            $t->index('order_id');
            $t->index('customer_id');
        });

        Schema::create('follow_ups', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->bigInteger('order_id')->nullable();
            $t->bigInteger('customer_id')->nullable();
            $t->integer('stage')->nullable();
            $t->text('scheduled_date')->nullable();
            $t->text('status')->default('belum');
            $t->text('channel')->nullable();
            $t->text('everpro_info')->nullable();
            $t->text('last_organic_contact')->nullable();
            $t->text('note')->nullable();
            $t->text('skip_reason')->nullable();
            $t->timestampTz('completed_at')->nullable();
            $t->text('contact_status')->nullable();
            $t->timestampTz('updated_at')->useCurrent();
            $t->index(['stage', 'status', 'scheduled_date']);
            $t->index('order_id');
        });

        // CS-only di desktop (Lead membaca salinannya via merge); di web jadi satu tabel hidup.
        // cs_name → user_id mengikuti Spec bagian 5; cs_name dipertahankan sementara untuk data
        // historis sampai mapping satu kali selesai (pertanyaan terbuka PRD #2).
        Schema::create('daily_tracker', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('track_date');
            $t->bigInteger('customer_id')->nullable();
            $t->text('customer_name');
            $t->text('customer_phone')->nullable();
            $t->text('channel')->nullable();
            $t->text('status');
            $t->text('note')->nullable();
            $t->text('cs_name')->nullable(); // historis; pengganti: user_id
            $t->bigInteger('user_id')->nullable()->references('id')->on('users');
            $t->timestampTz('created_at')->useCurrent();
            $t->index('track_date');
            $t->index('cs_name');
        });

        Schema::create('return_alerts', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->bigInteger('order_id')->nullable();
            $t->bigInteger('customer_id')->nullable();
            $t->text('category')->nullable();
            $t->text('reason_return')->nullable();
            $t->text('note')->nullable();
            $t->timestampTz('detected_at')->useCurrent();
            $t->boolean('is_handled')->default(false);
            $t->text('handling_note')->nullable();
            $t->timestampTz('handled_at')->nullable();
            $t->text('resolution')->nullable();
            // CS-only: batch import/sync yang memunculkan alert ini (notifikasi "retur baru").
            $t->bigInteger('import_batch_id')->nullable();
            $t->index('customer_id');
        });

        Schema::create('return_handling_events', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->bigInteger('alert_id')->nullable(); // nullable di Lead, NOT NULL di CS — ambil longgar
            $t->bigInteger('order_id')->nullable();
            $t->bigInteger('customer_id')->nullable();
            $t->text('resolution');
            $t->text('note')->nullable();
            $t->timestampTz('handled_at');
            $t->unique(['order_id', 'handled_at', 'resolution']); // idx_return_events_dedup
            $t->index('order_id');
        });

        Schema::create('dead_customers', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->bigInteger('customer_id')->unique();
            $t->text('category');
            $t->text('custom_reason')->nullable();
            $t->text('note')->nullable();
            $t->text('status')->default('belum_ditindak');
            $t->text('flagged_by')->nullable();
            $t->timestampTz('flagged_at')->useCurrent();
            $t->timestampTz('updated_at')->useCurrent();
            $t->timestampTz('resolved_at')->nullable();
            $t->index('status');
        });

        // ---------------------------------------------------------------- blast & pesan
        Schema::create('everpro_blasts', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->bigInteger('import_batch_id')->nullable();
            $t->text('broadcast_name')->nullable();
            $t->text('from_number')->nullable();
            $t->text('to_number')->nullable();
            $t->text('blast_status')->nullable();
            $t->text('reason')->nullable();
            $t->text('created_at_wib')->nullable();
            $t->bigInteger('customer_id')->nullable();
            // CS-only: status follow-up pasca-blast.
            $t->text('channel')->nullable();
            $t->text('contact_status')->nullable();
            $t->text('note')->nullable();
            $t->timestampTz('completed_at')->nullable();
            $t->index('to_number');
            $t->index('customer_id');
            $t->unique(['to_number', 'broadcast_name', 'created_at_wib']); // idx_everpro_dedup
            $t->index('contact_status');
        });

        // Lead-only: kategori WABA per broadcast (marketing/utility/otp) untuk biaya blast.
        Schema::create('everpro_broadcast_categories', function (Blueprint $t) {
            $t->text('broadcast_name')->primary();
            $t->text('category'); // marketing | utility | otp
            $t->timestampTz('updated_at')->useCurrent();
        });

        // CS-only: alias nama CS di EverPro (cs_name → alias), unik case-insensitive.
        Schema::create('cs_alias', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('cs_name');
            $t->text('alias');
            $t->timestampTz('created_at')->useCurrent();
            $t->unique(['cs_name', 'alias']); // ditegakkan case-insensitive di layer app
        });

        Schema::create('kirimdev_accounts', function (Blueprint $t) {
            $t->text('phone_number_id')->primary();
            $t->text('brand');
            $t->text('phone_number')->nullable();
            $t->text('account_name')->nullable();
            $t->text('cs_name')->nullable();
            $t->text('status')->nullable();
            $t->timestampTz('synced_at')->nullable();
        });

        Schema::create('kirimdev_templates', function (Blueprint $t) {
            $t->text('phone_number_id');
            $t->text('name');
            $t->text('language');
            $t->text('brand')->nullable();
            $t->text('status')->nullable();
            $t->text('category')->nullable();
            $t->text('content')->nullable();
            $t->text('match_key')->nullable();
            $t->text('created_at')->nullable(); // tanggal dari API, dibiarkan teks
            $t->primary(['phone_number_id', 'name', 'language']);
        });

        Schema::create('kirimdev_conversations', function (Blueprint $t) {
            $t->text('id')->primary();
            $t->text('phone_number_id')->nullable();
            $t->text('brand')->nullable();
            $t->text('contact_id')->nullable();
            $t->text('contact_phone')->nullable();
            $t->text('contact_name')->nullable();
            $t->bigInteger('customer_id')->nullable();
            $t->text('status')->nullable();
            $t->timestampTz('last_message_at')->nullable();
            $t->timestampTz('last_inbound_at')->nullable();
            $t->timestampTz('updated_at')->nullable();
            $t->timestampTz('synced_at')->nullable();
            $t->index('customer_id');
            $t->index('contact_phone');
        });

        Schema::create('kirimdev_messages', function (Blueprint $t) {
            $t->text('id')->primary();
            $t->text('phone_number_id')->nullable();
            $t->text('brand')->nullable();
            $t->text('conversation_id')->nullable();
            $t->text('direction')->nullable();
            $t->text('type')->nullable();
            $t->text('content')->nullable();
            $t->text('status')->nullable();
            $t->text('error_code')->nullable();
            $t->text('created_at')->nullable(); // UTC ISO dari API
            $t->text('to_number')->nullable();
            $t->bigInteger('customer_id')->nullable();
            $t->text('template_name')->nullable();
            $t->timestampTz('synced_at')->nullable();
            $t->boolean('template_checked')->default(false);
            $t->index('customer_id');
            $t->index(['phone_number_id', 'created_at']);
            $t->index('conversation_id');
            $t->index('template_name');
        });

        Schema::create('kirimdev_sync_state', function (Blueprint $t) {
            $t->text('phone_number_id');
            $t->text('resource');
            $t->text('high_water')->nullable();
            $t->timestampTz('last_run_at')->nullable();
            $t->text('last_error')->nullable();
            $t->primary(['phone_number_id', 'resource']);
        });

        // ---------------------------------------------------------------- kerja CS
        Schema::create('todos', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('title');
            $t->text('description')->nullable();
            $t->text('source_segment')->nullable();
            $t->text('deadline')->nullable();
            $t->text('priority')->default('sedang');
            $t->text('status')->default('belum');
            $t->text('brand')->nullable();
            $t->text('cs_name')->nullable(); // Lead-side; historis
            $t->text('source_key')->nullable(); // merge key Lead, berhenti tumbuh
            $t->text('import_uid')->nullable(); // CS-side import dedup
            $t->timestampTz('created_at')->useCurrent();
            $t->timestampTz('updated_at')->nullable();
            $t->unique('source_key'); // NULL tidak saling bentrok (Postgres sama seperti SQLite)
        });

        Schema::create('todo_customers', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->bigInteger('todo_id')->nullable();
            $t->bigInteger('customer_id')->nullable();
            $t->text('note')->nullable();
            $t->timestampTz('contacted_at')->nullable();
            $t->text('status')->nullable();
            $t->text('channel')->nullable();
            $t->text('cs_name')->nullable();
            $t->text('source_key')->nullable();
            $t->unique('source_key');
            $t->index('contacted_at');
        });

        Schema::create('winback_contacts', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->bigInteger('customer_id');
            $t->bigInteger('last_order_id');
            $t->text('status');
            $t->text('channel')->nullable();
            $t->text('contact_status')->nullable();
            $t->text('note')->nullable();
            $t->text('skip_reason')->nullable();
            $t->timestampTz('completed_at')->nullable();
            $t->timestampTz('updated_at')->nullable();
            $t->unique(['customer_id', 'last_order_id']);
        });

        Schema::create('cltv_contacts', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->bigInteger('customer_id');
            $t->text('brand');
            $t->text('list_kind');
            $t->timestampTz('anchor_at');
            $t->text('status');
            $t->text('channel')->nullable();
            $t->text('contact_status')->nullable();
            $t->text('note')->nullable();
            $t->text('skip_reason')->nullable();
            $t->timestampTz('completed_at')->nullable();
            $t->timestampTz('updated_at')->nullable();
            $t->unique(['customer_id', 'brand', 'list_kind', 'anchor_at']);
        });

        // ---------------------------------------------------------------- segmentasi & target
        Schema::create('saved_segments', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('name');
            $t->text('description')->nullable();
            $t->text('conditions_json');
            $t->text('brand')->nullable();
            $t->timestampTz('created_at')->useCurrent();
            $t->timestampTz('updated_at')->nullable();
        });

        Schema::create('duplicate_detections', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->timestampTz('detected_at')->useCurrent();
            $t->bigInteger('new_order_id')->nullable();
            $t->bigInteger('matched_customer_id')->nullable();
            $t->text('match_criteria')->nullable();
            $t->double('match_score')->nullable();
            $t->text('cs_new_name')->nullable();
            $t->text('cs_retention_name')->nullable();
            $t->text('brand')->nullable();
            $t->boolean('is_dismissed')->default(false);
            $t->text('dismiss_reason')->nullable();
            $t->timestampTz('dismissed_at')->nullable();
        });

        Schema::create('cs_new_mappings', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('cs_new_name');
            $t->text('cs_retention_name');
            $t->text('brand')->nullable();
            $t->boolean('is_active')->default(true);
        });

        // CS-only: daftar CS New + rentang validitas feeding ke retention (valid_from/until).
        Schema::create('cs_new_list', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('cs_new_name');
            $t->text('brand')->nullable();
            $t->boolean('is_active')->default(true);
            $t->text('valid_from')->nullable(); // 'YYYY-MM-DD'
            $t->text('valid_until')->nullable();
            $t->timestampTz('created_at')->useCurrent();
        });

        // Lead-only: akun CS lokal — digantikan users.role='cs', tapi kolom role lead/retention
        // dan brand dipertahankan sampai migrasi akun selesai. TIDAK dibuat; users menampung.

        Schema::create('gmv_targets', function (Blueprint $t) {
            $t->text('brand');
            $t->text('month'); // 'YYYY-MM'
            $t->double('amount');
            $t->timestampTz('updated_at')->useCurrent();
            $t->primary(['brand', 'month']);
        });

        Schema::create('cs_targets', function (Blueprint $t) {
            $t->text('brand');
            $t->text('month');
            $t->text('cs_name');
            $t->double('amount');
            $t->timestampTz('updated_at')->useCurrent();
            $t->primary(['brand', 'month', 'cs_name']);
        });

        // ---------------------------------------------------------------- analitik turunan
        // Dibangun ulang oleh engine (swap table _next → live), jadi tidak ada FK.
        Schema::create('customer_cltv', function (Blueprint $t) {
            $t->bigInteger('customer_id');
            $t->text('brand');
            $t->timestampTz('first_order_at')->nullable();
            $t->timestampTz('last_order_at')->nullable();
            $t->boolean('is_pre_data')->default(false);
            $t->text('first_lead_source')->nullable();
            $t->integer('order_count')->nullable();
            $t->integer('purchase_count')->nullable();
            $t->integer('purchases_3m')->nullable();
            $t->integer('purchases_6m')->nullable();
            $t->integer('purchases_12m')->nullable();
            $t->double('cltv_3m')->nullable();
            $t->double('cltv_6m')->nullable();
            $t->double('cltv_12m')->nullable();
            $t->double('cltv_to_date')->nullable();
            $t->double('aov')->nullable();
            $t->double('median_gap_days')->nullable();
            $t->double('expected_gap_days')->nullable();
            $t->integer('lifespan_days')->nullable();
            $t->integer('days_since_last')->nullable();
            $t->text('status')->nullable();
            $t->integer('fallback_order_count')->nullable();
            $t->text('as_of')->nullable();
            $t->bigInteger('first_order_id')->nullable();
            $t->double('first_order_value')->nullable();
            $t->text('first_product')->nullable();
            $t->text('first_order_discount')->nullable();
            $t->boolean('first_order_returned')->default(false);
            $t->text('first_payment')->nullable();
            $t->text('first_province')->nullable();
            $t->text('first_city')->nullable();
            $t->text('cs_new_name')->nullable();
            $t->text('cs_retention_name')->nullable();
            $t->double('value_rank_pct')->nullable();
            $t->double('peer_median_cltv_12m')->nullable();
            $t->double('peer_gap')->nullable();
            $t->double('peer_gap_pct')->nullable();
            $t->primary(['customer_id', 'brand']);
            $t->index(['brand', 'first_order_at']);
            $t->index(['brand', 'status']);
        });

        Schema::create('btyd_models', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('brand');
            $t->timestampTz('trained_at');
            $t->text('reference_date');
            $t->text('value_basis');
            $t->integer('n_customers');
            $t->integer('n_repeaters');
            $t->text('params_json')->nullable();
            $t->text('backtest_json')->nullable();
            $t->text('status');
            $t->text('ranking_mode');
            $t->text('message')->nullable();
            $t->index(['brand', 'id']);
        });

        Schema::create('customer_btyd', function (Blueprint $t) {
            $t->bigInteger('customer_id');
            $t->text('brand');
            $t->bigInteger('model_id');
            $t->integer('frequency')->nullable();
            $t->double('recency')->nullable();
            $t->double('t')->nullable();
            $t->double('monetary')->nullable();
            $t->double('monetary_total')->nullable();
            $t->double('p_alive')->nullable();
            $t->double('pred_order_90d')->nullable();
            $t->double('pred_aov')->nullable();
            $t->double('pred_gmv_90d')->nullable();
            $t->integer('rank');
            $t->double('percentile');
            $t->text('label');
            $t->primary(['customer_id', 'brand']);
            $t->index(['brand', 'rank']);
        });

        // ---------------------------------------------------------------- harga & stok
        Schema::create('sku_prices', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('brand');
            $t->text('sku'); // pencocokan case-insensitive di layer app (COLLATE NOCASE tidak ada di Postgres)
            $t->text('product_name')->nullable();
            $t->double('end_user_price')->default(0);
            $t->boolean('is_gift')->default(false);
            $t->text('valid_from')->default('2000-01-01');
            $t->timestampTz('updated_at')->useCurrent();
            $t->unique(['brand', 'sku', 'valid_from']);
            $t->index(['brand', 'sku', 'valid_from'], 'idx_sku_prices_lookup');
        });

        Schema::create('products', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('brand');
            $t->text('name');
            $t->double('display_price')->nullable();
            $t->double('end_user_price')->nullable();
            $t->double('level_1')->nullable();
            $t->double('level_2')->nullable();
            $t->double('level_3')->nullable();
            $t->double('level_4')->nullable();
            $t->double('level_5')->nullable();
            $t->boolean('is_active')->default(true);
            $t->timestampTz('created_at')->useCurrent();
            $t->index(['brand', 'is_active']);
        });

        Schema::create('bundles', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('brand');
            $t->text('name');
            $t->double('total_price');
            $t->boolean('is_active')->default(true);
            $t->timestampTz('created_at')->useCurrent();
            $t->index(['brand', 'is_active']);
        });

        Schema::create('bundle_items', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->bigInteger('bundle_id');
            $t->bigInteger('product_id');
            $t->integer('qty')->default(1);
            $t->index('bundle_id');
        });

        Schema::create('stock_imports', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('brand');
            $t->text('filename');
            $t->timestampTz('imported_at')->useCurrent();
            $t->text('snapshot_date');
            $t->integer('sku_count')->nullable();
            $t->integer('ignored_count')->nullable();
        });

        Schema::create('stock_snapshots', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->bigInteger('snapshot_id')->references('id')->on('stock_imports')->onDelete('cascade');
            $t->text('brand');
            $t->text('sku');
            $t->text('product_name');
            $t->text('variation_label')->nullable();
            $t->text('variation_value')->nullable();
            $t->text('warehouse');
            $t->integer('available')->default(0);
            $t->integer('on_order')->default(0);
            $t->integer('reserved')->default(0);
            $t->integer('total')->default(0);
            $t->index('snapshot_id');
            $t->index(['brand', 'sku']);
        });

        // ---------------------------------------------------------------- log & sync
        Schema::create('import_batches', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('import_type')->nullable();
            $t->text('filename')->nullable();
            $t->timestampTz('imported_at')->useCurrent();
            $t->integer('total_rows')->default(0);
            $t->integer('success_rows')->default(0);
            $t->integer('skipped_rows')->default(0);
            $t->integer('error_rows')->default(0);
            $t->text('status')->default('running');
            $t->text('brand')->nullable();
        });

        Schema::create('export_log', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('export_type')->nullable();
            $t->text('filename')->nullable();
            $t->text('file_hash')->nullable();
            $t->bigInteger('file_size')->nullable();
            $t->timestampTz('exported_at')->useCurrent();
        });

        Schema::create('blast_list_exports', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('filename')->nullable();
            $t->text('segment_name')->nullable();
            $t->text('brand')->nullable();
            $t->integer('customer_count')->default(0);
            $t->timestampTz('exported_at')->useCurrent();
        });

        // Baru (Spec bagian 4): log tiap run pull Soscom.
        Schema::create('sync_runs', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('brand');
            $t->text('layer'); // hourly | daily | weekly | manual
            $t->text('start_date');
            $t->text('end_date');
            $t->text('status'); // running | success | failed
            $t->integer('rows_fetched')->default(0);
            $t->integer('rows_upserted')->default(0);
            $t->text('error')->nullable();
            $t->timestampTz('started_at')->useCurrent();
            $t->timestampTz('finished_at')->nullable();
            $t->index(['brand', 'layer', 'started_at']);
        });

        // ---------------------------------------------------------------- template CS
        Schema::create('message_templates', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('name');
            $t->text('kind')->default('bubble'); // bubble | set
            $t->text('content');
            $t->text('brand')->nullable();
            $t->timestampTz('created_at')->useCurrent();
            $t->timestampTz('updated_at')->nullable();
        });

        Schema::create('image_pdf_presets', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('name');
            $t->text('brand')->nullable();
            $t->text('content'); // JSON preset (path gambar + rotasi + kompresi)
            $t->timestampTz('created_at')->useCurrent();
            $t->timestampTz('updated_at')->nullable();
        });
    }

    public function down(): void
    {
        foreach ([
            'image_pdf_presets', 'message_templates', 'sync_runs', 'blast_list_exports',
            'export_log', 'import_batches', 'stock_snapshots', 'stock_imports', 'bundle_items',
            'bundles', 'products', 'sku_prices', 'customer_btyd', 'btyd_models', 'customer_cltv',
            'cs_targets', 'gmv_targets', 'cs_new_list', 'cs_new_mappings', 'duplicate_detections',
            'saved_segments', 'cltv_contacts', 'winback_contacts', 'todo_customers', 'todos',
            'kirimdev_sync_state', 'kirimdev_messages', 'kirimdev_conversations',
            'kirimdev_templates', 'kirimdev_accounts', 'cs_alias', 'everpro_broadcast_categories',
            'everpro_blasts', 'dead_customers', 'return_handling_events', 'return_alerts',
            'daily_tracker', 'follow_ups', 'onboarding', 'orders', 'customers',
            'user_preferences', 'users', 'app_config',
        ] as $table) {
            Schema::dropIfExists($table);
        }
    }
};
