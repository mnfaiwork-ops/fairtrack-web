<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Data Pelanggan sisi CS (Fase 3 langkah 7). Pelanggan yang ditambahkan manual belum punya order,
 * jadi hanya kolom ini yang membuatnya masuk daftar CS pembuatnya.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('customers', function (Blueprint $t) {
            $t->foreignId('created_by')->nullable()->constrained('users');
            $t->foreignId('updated_by')->nullable()->constrained('users');
            $t->index('created_by');
        });
        Schema::table('dead_customers', function (Blueprint $t) {
            $t->foreignId('updated_by')->nullable()->constrained('users');
        });
    }

    public function down(): void
    {
        Schema::table('dead_customers', fn (Blueprint $t) => $t->dropConstrainedForeignId('updated_by'));
        Schema::table('customers', function (Blueprint $t) {
            $t->dropIndex(['created_by']);
            $t->dropConstrainedForeignId('created_by');
            $t->dropConstrainedForeignId('updated_by');
        });
    }
};
