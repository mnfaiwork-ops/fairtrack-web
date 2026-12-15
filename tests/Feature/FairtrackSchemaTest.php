<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class FairtrackSchemaTest extends TestCase
{
    use RefreshDatabase;
    /** Seluruh tabel gabungan Lead + CS ada setelah migrate (Task 0.1). */
    public function test_all_tables_exist(): void
    {
        $expected = [
            'app_config', 'users', 'user_preferences',
            'customers', 'orders', 'onboarding', 'follow_ups', 'daily_tracker',
            'return_alerts', 'return_handling_events', 'dead_customers',
            'everpro_blasts', 'everpro_broadcast_categories', 'cs_alias',
            'kirimdev_accounts', 'kirimdev_templates', 'kirimdev_conversations',
            'kirimdev_messages', 'kirimdev_sync_state',
            'todos', 'todo_customers', 'winback_contacts', 'cltv_contacts',
            'saved_segments', 'duplicate_detections', 'cs_new_mappings', 'cs_new_list',
            'gmv_targets', 'cs_targets',
            'customer_cltv', 'btyd_models', 'customer_btyd',
            'sku_prices', 'products', 'bundles', 'bundle_items',
            'stock_imports', 'stock_snapshots',
            'import_batches', 'export_log', 'blast_list_exports', 'sync_runs',
            'broadcast_lists', 'broadcast_list_members',
            'message_templates', 'image_pdf_presets',
        ];
        foreach ($expected as $table) {
            $this->assertTrue(Schema::hasTable($table), "tabel hilang: {$table}");
        }
    }

    /** Tabel yang mati karena merge (kirim file) tidak boleh dibuat. */
    public function test_dead_tables_absent(): void
    {
        $this->assertFalse(Schema::hasTable('cs_db_imports'));
        $this->assertFalse(Schema::hasTable('lead_db_imports'));
    }

    /** Kunci idempotensi pull Soscom: (order_id, reference_no) unik → upsert ON CONFLICT aman. */
    public function test_orders_dedup_unique(): void
    {
        DB::table('orders')->insert(['order_id' => 'SC-1', 'reference_no' => 'REF-1', 'brand' => 'amura']);
        DB::table('orders')->insertOrIgnore(['order_id' => 'SC-1', 'reference_no' => 'REF-1', 'brand' => 'reglow']);
        $this->assertSame(1, DB::table('orders')->where('order_id', 'SC-1')->count());
    }

    /** source_key unik tapi NULL boleh banyak (perilaku sama seperti SQLite). */
    public function test_todos_source_key_nullable_unique(): void
    {
        DB::table('todos')->insert([['title' => 'a'], ['title' => 'b']]);
        $this->assertSame(2, DB::table('todos')->count());
    }

    /** FK benar-benar terbentuk (->references() di kolom biasa diam-diam tidak membuat FK). */
    public function test_foreign_keys_exist(): void
    {
        $fks = collect(DB::select(
            "SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent
             FROM pg_constraint WHERE contype = 'f'"
        ))->map(fn ($r) => "{$r->child}->{$r->parent}")->sort()->values()->all();

        $this->assertSame([
            'api_tokens->users',
            'broadcast_list_members->broadcast_lists',
            'chat_conversations->chat_visitors',
            'chat_conversations->customers',
            'chat_conversations->users',
            'chat_cs_presence->users',
            'chat_messages->chat_conversations',
            'chat_messages->users',
            'cltv_contacts->users',
            'cltv_contacts->users',
            'cp_scripts->users',
            'cs_saved_segments->users',
            'customers->users',
            'customers->users',
            'daily_tracker->users',
            'daily_tracker->users',
            'dead_customers->users',
            'follow_ups->users',
            'follow_ups->users',
            'image_pdf_presets->users',
            'issue_reports->customers',
            'issue_reports->users',
            'issue_reports->users',
            'issue_reports->users',
            'mcp_tokens->users',
            'message_templates->users',
            'onboarding->users',
            'onboarding->users',
            'pengajuans->customers',
            'pengajuans->users',
            'pengajuans->users',
            'pengajuans->users',
            'push_deliveries->users',
            'push_subscriptions->users',
            'return_alerts->users',
            'return_handling_events->users',
            'stock_snapshots->stock_imports',
            'todo_customer_events->todo_customers',
            'todo_customer_events->users',
            'todo_customers->users',
            'todo_customers->users',
            'todo_program_scripts->todo_programs',
            'todo_program_statuses->todo_programs',
            'todo_program_steps->todo_programs',
            'todo_programs->users',
            'todo_programs->users',
            'todos->todo_programs',
            'todos->users',
            'todos->users',
            'user_preferences->users',
            'winback_contacts->users',
            'winback_contacts->users',
        ], $fks);
    }

    /** Flag boolean (bukan 0/1): default false. */
    public function test_boolean_defaults(): void
    {
        $id = DB::table('return_alerts')->insertGetId(['category' => 'problem']);
        $this->assertFalse((bool) DB::table('return_alerts')->find($id)->is_handled);
    }
}
