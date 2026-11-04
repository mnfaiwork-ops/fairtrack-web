<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Template Gabung Pesan dan preset Gabung Gambar milik pribadi tiap CS. Di desktop kepemilikan itu
 * datang dari DB per laptop; di web satu tabel dipakai bersama, jadi perlu kolom pemilik.
 */
return new class extends Migration
{
    public function up(): void
    {
        foreach (['message_templates', 'image_pdf_presets'] as $table) {
            Schema::table($table, function (Blueprint $t) {
                $t->foreignId('user_id')->nullable()->constrained('users')->cascadeOnDelete();
                $t->index('user_id');
            });
        }
    }

    public function down(): void
    {
        foreach (['message_templates', 'image_pdf_presets'] as $table) {
            Schema::table($table, function (Blueprint $t) {
                $t->dropConstrainedForeignId('user_id');
            });
        }
    }
};
