<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Laporan issue produk dan pengiriman dari CS ke Lead/Owner (permintaan Fai 7 Des 2026).
 * Data order (nomor, kurir, resi, isi paket) disalin saat laporan dibuat supaya laporan tetap utuh
 * kalau order di Soscom berubah. Batch produksi wajib, kecuali CS menandai customer belum tahu.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('issue_reports', function (Blueprint $table) {
            $table->id();
            $table->string('brand', 20);
            $table->foreignId('cs_user_id')->constrained('users')->cascadeOnDelete();
            $table->string('cs_name', 120);
            $table->foreignId('customer_id')->nullable()->constrained('customers')->nullOnDelete();
            $table->string('customer_name', 200);
            $table->string('customer_phone', 50)->nullable();
            $table->unsignedBigInteger('order_id')->nullable()->index();
            $table->string('order_no', 100);
            $table->date('order_date')->nullable();
            $table->string('courier', 100)->nullable();
            $table->string('awb', 100)->nullable();
            $table->text('product_summary')->nullable();
            $table->string('issue_type', 20); // produk | pengiriman
            $table->string('category', 32);
            $table->string('sku', 100)->nullable();
            $table->string('batch_code', 100)->nullable();
            $table->boolean('batch_unknown')->default(false);
            $table->text('detail');
            $table->string('evidence_url', 500);
            $table->string('status', 20)->default('baru'); // baru | ditinjau | selesai
            $table->text('lead_note')->nullable();
            $table->foreignId('handled_by')->nullable()->constrained('users')->nullOnDelete();
            $table->string('handled_by_name', 120)->nullable();
            $table->timestampTz('handled_at')->nullable();
            $table->foreignId('updated_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestampsTz();

            $table->index(['brand', 'created_at']);
            $table->index(['brand', 'status']);
            $table->index(['brand', 'sku', 'batch_code']);
            $table->index(['cs_user_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('issue_reports');
    }
};
