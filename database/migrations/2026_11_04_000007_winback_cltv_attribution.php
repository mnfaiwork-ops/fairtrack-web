<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Winback dan daftar CLTV sisi CS (Fase 4 langkah 8): siapa yang mengerjakan, untuk feed Daily Tracker. */
return new class extends Migration
{
    public function up(): void
    {
        foreach (['winback_contacts', 'cltv_contacts'] as $table) {
            Schema::table($table, function (Blueprint $t) {
                $t->foreignId('completed_by')->nullable()->constrained('users');
                $t->foreignId('updated_by')->nullable()->constrained('users');
                $t->index('completed_by');
            });
        }
    }

    public function down(): void
    {
        foreach (['winback_contacts', 'cltv_contacts'] as $table) {
            Schema::table($table, function (Blueprint $t) {
                $t->dropIndex(['completed_by']);
                $t->dropConstrainedForeignId('completed_by');
                $t->dropConstrainedForeignId('updated_by');
            });
        }
    }
};
