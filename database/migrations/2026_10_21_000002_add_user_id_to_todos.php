<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** todos.cs_name → user_id (Spec bagian 5), sama seperti daily_tracker. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('todos', function (Blueprint $t) {
            $t->foreignId('user_id')->nullable()->after('cs_name')->constrained('users');
        });
    }

    public function down(): void
    {
        Schema::table('todos', function (Blueprint $t) {
            $t->dropConstrainedForeignId('user_id');
        });
    }
};
