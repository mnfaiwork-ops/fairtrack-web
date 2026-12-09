<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Indeks nomor HP di customers (desktop: idx_customers_phone) tertinggal saat skema dibawa ke web.
 * Tanpa indeks ini, daftar Cek Broadcast memindai seluruh customers untuk setiap list dan
 * melewati batas 20 detik gateway begitu jumlah list bertambah.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('customers', function (Blueprint $table) {
            $table->index(['customer_phone', 'brand']);
        });
    }

    public function down(): void
    {
        Schema::table('customers', function (Blueprint $table) {
            $table->dropIndex(['customer_phone', 'brand']);
        });
    }
};
