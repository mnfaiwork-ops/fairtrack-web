<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Tautkan todos ke todo_programs dan tambah kolom alur program di todo_customers (T14 Fase 1).
 * Kolom note lama di todo_customers dibiarkan utuh untuk To Do desktop/MCP.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('todos', function (Blueprint $table) {
            $table->foreignId('program_id')->nullable()->constrained('todo_programs')->cascadeOnDelete();
            $table->index(['program_id', 'user_id']);
        });

        Schema::table('todo_customers', function (Blueprint $table) {
            $table->unsignedInteger('sort_order')->nullable();
            $table->jsonb('context')->nullable();
            $table->string('script_code', 50)->nullable();
            $table->string('flow_status', 40)->nullable();
            $table->unsignedSmallInteger('next_step_no')->nullable();
            $table->date('next_due_on')->nullable();
            $table->text('customer_reply')->nullable();
            $table->text('cs_note')->nullable();
            $table->foreignId('updated_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestampTz('updated_at')->nullable();

            $table->index(['todo_id', 'flow_status', 'sort_order'], 'todo_customers_queue_idx');
            $table->index(['todo_id', 'next_due_on'], 'todo_customers_due_idx');
        });
    }

    public function down(): void
    {
        Schema::table('todo_customers', function (Blueprint $table) {
            $table->dropIndex('todo_customers_queue_idx');
            $table->dropIndex('todo_customers_due_idx');
            $table->dropConstrainedForeignId('updated_by');
            $table->dropColumn([
                'sort_order', 'context', 'script_code', 'flow_status',
                'next_step_no', 'next_due_on', 'customer_reply', 'cs_note', 'updated_at',
            ]);
        });

        Schema::table('todos', function (Blueprint $table) {
            $table->dropIndex(['program_id', 'user_id']);
            $table->dropConstrainedForeignId('program_id');
        });
    }
};
