<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * FT CS 1.0.50 mencocokkan nama CS retensi tanpa peduli huruf besar dan spasi (CsScope::retentionPredicate).
 * Indeks ini menggantikan peran orders_cs_retention_name_index untuk predikat lower(trim(...)).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement('CREATE INDEX IF NOT EXISTS orders_cs_retention_name_norm_index ON orders (lower(trim(cs_retention_name)))');
    }

    public function down(): void
    {
        DB::statement('DROP INDEX IF EXISTS orders_cs_retention_name_norm_index');
    }
};
