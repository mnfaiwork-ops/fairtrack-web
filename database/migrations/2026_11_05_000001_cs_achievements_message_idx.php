<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Pesan perayaan yang sudah dipakai, supaya pilihan berikutnya tidak mengulangnya (achievementSql.ts FT CS). */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('cs_achievements', function (Blueprint $t) {
            $t->integer('message_idx')->default(0);
        });
    }

    public function down(): void
    {
        Schema::table('cs_achievements', function (Blueprint $t) {
            $t->dropColumn('message_idx');
        });
    }
};
