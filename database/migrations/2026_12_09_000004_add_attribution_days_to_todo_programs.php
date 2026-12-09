<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Jendela atribusi order (hari setelah event sent pertama, default 14) per program (T14 Fase 3).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('todo_programs', function (Blueprint $table) {
            $table->unsignedSmallInteger('attribution_days')->default(14);
        });
    }

    public function down(): void
    {
        Schema::table('todo_programs', function (Blueprint $table) {
            $table->dropColumn('attribution_days');
        });
    }
};
