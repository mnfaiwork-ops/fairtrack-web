<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Segmen tersimpan halaman Segmentasi FT CS. Di desktop tabelnya saved_segments di DB tiap CS; di web
 * saved_segments sudah dipakai Lead, jadi segmen CS punya tabel sendiri per akun.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('cs_saved_segments', function (Blueprint $t) {
            $t->id();
            $t->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $t->text('name');
            $t->text('description')->nullable();
            $t->text('conditions_json');
            $t->text('brand')->nullable();
            $t->timestampTz('created_at', 0)->useCurrent();
            $t->timestampTz('updated_at', 0)->nullable();
            $t->index('user_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('cs_saved_segments');
    }
};
