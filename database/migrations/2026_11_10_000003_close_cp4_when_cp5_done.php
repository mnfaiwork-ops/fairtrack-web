<?php

use App\Cs\ScheduleGenerator;
use Illuminate\Database\Migrations\Migration;

/**
 * Sekali jalan, padanan repairCp4Cp5MarksOnce FT CS 1.0.46: CP4 yang masih menunggu ditutup kalau CP5
 * order yang sama sudah ditandai. Bagian "CP5 yang dibuka lagi oleh 1.0.45" tidak dibawa: perbaikan
 * 1.0.45 itu tidak pernah jalan di web.
 */
return new class extends Migration
{
    public function up(): void
    {
        $generator = app(ScheduleGenerator::class);
        foreach (['onboarding', 'follow_ups'] as $table) {
            $generator->closeCp4WhenCp5Done($table);
        }
    }

    public function down(): void
    {
        // Data, bukan skema: tidak dibatalkan.
    }
};
