<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Last-write-wins + jejak penulis (Plan Fase 3); indeks untuk daftar harian per akun CS. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('daily_tracker', function (Blueprint $t) {
            $t->foreignId('updated_by')->nullable()->constrained('users');
            $t->timestampTz('updated_at')->nullable();
            $t->index(['user_id', 'track_date']);
        });
    }

    public function down(): void
    {
        Schema::table('daily_tracker', function (Blueprint $t) {
            $t->dropIndex(['user_id', 'track_date']);
            $t->dropColumn('updated_at');
            $t->dropConstrainedForeignId('updated_by');
        });
    }
};
