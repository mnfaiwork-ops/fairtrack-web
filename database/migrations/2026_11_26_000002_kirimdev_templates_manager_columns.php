<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Lead 1.23.0 (Kirimdev Template Manager): kolom tambahan kirimdev_templates, sama dengan
 * KIRIMDEV_TEMPLATE_EXTRA_COLUMNS di kirimdevTemplateForm.ts. variables dan submitted_from_ft milik FT
 * (isi form saat diajukan); sinkron dari Kirimdev tidak pernah menimpanya.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement('ALTER TABLE kirimdev_templates
            ADD COLUMN IF NOT EXISTS id text,
            ADD COLUMN IF NOT EXISTS updated_at text,
            ADD COLUMN IF NOT EXISTS variables text,
            ADD COLUMN IF NOT EXISTS submitted_from_ft integer,
            ADD COLUMN IF NOT EXISTS components text');
    }

    public function down(): void
    {
        DB::statement('ALTER TABLE kirimdev_templates
            DROP COLUMN IF EXISTS id, DROP COLUMN IF EXISTS updated_at, DROP COLUMN IF EXISTS variables,
            DROP COLUMN IF EXISTS submitted_from_ft, DROP COLUMN IF EXISTS components');
    }
};
