<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Log per langkah dan kejadian (kirim pesan, hasil chat, catatan, eskalasi) di todo_customers (T14 Fase 1).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('todo_customer_events', function (Blueprint $table) {
            $table->id();
            $table->foreignId('todo_customer_id')->constrained('todo_customers')->cascadeOnDelete();
            $table->unsignedSmallInteger('step_no')->nullable();
            $table->string('kind', 30); // sent | outcome | note | escalate
            $table->string('flow_status', 40)->nullable();
            $table->string('channel', 40)->nullable();
            $table->text('body')->nullable();
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestampTz('created_at')->useCurrent();

            $table->index(['todo_customer_id', 'created_at']);
            $table->index(['kind', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('todo_customer_events');
    }
};
