<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Corong Drop-off (khusus web): satu baris per brand × gerbang × customer, diisi ulang tiap malam
 * oleh App\Lead\FunnelRefresh. Endpoint hanya menjumlahkan tabel ini.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('funnel_gate_rows', function (Blueprint $t) {
            $t->text('brand');
            $t->smallInteger('gate');
            $t->bigInteger('customer_id');
            $t->date('first_order_date');
            $t->bigInteger('entry_order_id');
            $t->date('entry_date');
            $t->text('cs');
            $t->text('status');
            $t->date('target_date')->nullable();
            $t->double('target_value')->nullable();
            $t->text('onboarding_state')->nullable();
            $t->boolean('has_followup')->default(false);
            $t->date('as_of');
            $t->timestampTz('computed_at');
            $t->primary(['brand', 'gate', 'customer_id']);
            $t->index(['brand', 'gate', 'first_order_date']);
            $t->index(['brand', 'gate', 'entry_date']);
        });
        DB::statement("ALTER TABLE funnel_gate_rows ADD COLUMN entry_skus text[] NOT NULL DEFAULT '{}'");
        DB::statement("ALTER TABLE funnel_gate_rows ADD CONSTRAINT funnel_gate_rows_status_check CHECK (status IN ('naik', 'drop', 'jalan'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('funnel_gate_rows');
    }
};
