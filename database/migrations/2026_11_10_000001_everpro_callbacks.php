<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Callback Everpro Chat. Payload disimpan mentah (masih terenkripsi) lalu diproses job.
 * everpro_blasts mendapat kunci pesan dari callback: satu pesan menerima beberapa status.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('everpro_callbacks', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('callback_id')->unique();
            $t->text('brand');
            $t->text('event');
            $t->text('encrypted_payload')->nullable();
            $t->timestampTz('received_at')->useCurrent();
            $t->timestampTz('processed_at')->nullable();
            $t->text('error')->nullable(); // jenis error saja, tanpa isi payload
            $t->index(['processed_at', 'id']);
        });

        Schema::table('everpro_blasts', function (Blueprint $t) {
            // Baris dari import CSV tidak punya ketiganya; brand-nya tetap lewat customer.
            $t->text('brand')->nullable();
            $t->text('message_status_id')->nullable();
            $t->timestampTz('message_status_at')->nullable();
        });
        DB::statement('CREATE UNIQUE INDEX everpro_blasts_brand_message_status_id ON everpro_blasts (brand, message_status_id) WHERE message_status_id IS NOT NULL');
    }

    public function down(): void
    {
        DB::statement('DROP INDEX IF EXISTS everpro_blasts_brand_message_status_id');
        Schema::table('everpro_blasts', function (Blueprint $t) {
            $t->dropColumn(['brand', 'message_status_id', 'message_status_at']);
        });
        Schema::dropIfExists('everpro_callbacks');
    }
};
