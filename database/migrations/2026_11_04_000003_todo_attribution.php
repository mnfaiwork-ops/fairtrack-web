<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** To Do sisi CS (Fase 3 langkah 5): siapa yang menghubungi customer dan mengubah To Do. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('todo_customers', function (Blueprint $t) {
            $t->foreignId('contacted_by')->nullable()->constrained('users');
            $t->index('todo_id');
            $t->index('contacted_by');
        });
        Schema::table('todos', function (Blueprint $t) {
            $t->foreignId('updated_by')->nullable()->constrained('users');
            $t->index(['user_id', 'import_uid']);
        });
    }

    public function down(): void
    {
        Schema::table('todos', function (Blueprint $t) {
            $t->dropIndex(['user_id', 'import_uid']);
            $t->dropConstrainedForeignId('updated_by');
        });
        Schema::table('todo_customers', function (Blueprint $t) {
            $t->dropIndex(['todo_id']);
            $t->dropIndex(['contacted_by']);
            $t->dropConstrainedForeignId('contacted_by');
        });
    }
};
