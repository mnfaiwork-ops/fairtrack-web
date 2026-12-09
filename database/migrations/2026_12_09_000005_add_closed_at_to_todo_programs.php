<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Tambah kolom closed_at pada todo_programs untuk urutan riwayat CS dan Control Room (T15).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('todo_programs', function (Blueprint $table) {
            $table->timestampTz('closed_at')->nullable();
            $table->index(['status', 'closed_at']);
        });

        DB::statement("UPDATE todo_programs SET closed_at = updated_at WHERE status = 'selesai' AND closed_at IS NULL");
    }

    public function down(): void
    {
        Schema::table('todo_programs', function (Blueprint $table) {
            $table->dropIndex(['status', 'closed_at']);
            $table->dropColumn('closed_at');
        });
    }
};
