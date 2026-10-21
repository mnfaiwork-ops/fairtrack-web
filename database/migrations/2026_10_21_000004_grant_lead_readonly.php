<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\Artisan;

/** Hak baca role gateway Lead (lihat fairtrack:grant-lead-readonly). */
return new class extends Migration
{
    public function up(): void
    {
        Artisan::call('fairtrack:grant-lead-readonly');
    }

    public function down(): void
    {
    }
};
