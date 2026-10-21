<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Lead "Cek Broadcast" (list broadcast internal yang di-upload CS), menyusul skema 20 Okt.
 * Dipakai filter segmen "pernah/belum masuk broadcast" di segmentEngine Lead.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('broadcast_lists', function (Blueprint $t) {
            $t->bigIncrements('id');
            $t->text('brand');
            $t->text('name');
            $t->text('cs_name')->nullable();
            $t->date('broadcast_date');
            $t->text('channel')->nullable(); // everpro | kirimdev
            $t->text('source')->nullable();  // upload
            $t->text('filename')->nullable();
            $t->integer('phone_count')->default(0);
            $t->timestampTz('created_at')->useCurrent();
            $t->unique(['brand', 'name', 'broadcast_date']); // idx_broadcast_lists_key
        });

        Schema::create('broadcast_list_members', function (Blueprint $t) {
            $t->foreignId('list_id')->constrained('broadcast_lists')->cascadeOnDelete();
            $t->text('phone');
            $t->text('name')->nullable();
            $t->primary(['list_id', 'phone']);
            $t->index('phone');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('broadcast_list_members');
        Schema::dropIfExists('broadcast_lists');
    }
};
