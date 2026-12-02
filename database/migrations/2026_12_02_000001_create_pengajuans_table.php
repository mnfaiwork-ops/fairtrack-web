<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('pengajuans', function (Blueprint $table) {
            $table->id();
            $table->string('brand', 20)->index();
            $table->foreignId('cs_user_id')->constrained('users')->cascadeOnDelete();
            $table->string('cs_name', 120);
            $table->foreignId('customer_id')->constrained('customers')->cascadeOnDelete();
            $table->string('customer_name', 200);
            $table->string('customer_phone', 50)->nullable();
            $table->unsignedBigInteger('order_id')->nullable()->index();
            $table->string('order_no', 100)->nullable();
            $table->date('purchase_date');
            $table->string('category', 32); // diskon_ongkir | diskon_produk | gratis_ongkir | gratis_produk
            $table->unsignedBigInteger('amount')->default(0);
            $table->string('product_detail', 255)->nullable();
            $table->text('reason');
            $table->string('status', 20)->default('pending'); // pending | approved | rejected
            $table->foreignId('reviewed_by')->nullable()->constrained('users')->nullOnDelete();
            $table->string('reviewed_by_name', 120)->nullable();
            $table->timestampTz('reviewed_at')->nullable();
            $table->text('review_note')->nullable();
            $table->foreignId('updated_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestampsTz();

            $table->index(['brand', 'purchase_date']);
            $table->index(['brand', 'status']);
            $table->index(['cs_user_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('pengajuans');
    }
};
