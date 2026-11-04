<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Return Alert sisi CS (Fase 3 langkah 6): siapa yang menangani. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('return_alerts', function (Blueprint $t) {
            $t->foreignId('handled_by')->nullable()->constrained('users');
            $t->index('order_id');
            $t->index('handled_by');
        });
        Schema::table('return_handling_events', function (Blueprint $t) {
            $t->foreignId('handled_by')->nullable()->constrained('users');
        });
    }

    public function down(): void
    {
        Schema::table('return_handling_events', fn (Blueprint $t) => $t->dropConstrainedForeignId('handled_by'));
        Schema::table('return_alerts', function (Blueprint $t) {
            $t->dropIndex(['order_id']);
            $t->dropIndex(['handled_by']);
            $t->dropConstrainedForeignId('handled_by');
        });
    }
};
