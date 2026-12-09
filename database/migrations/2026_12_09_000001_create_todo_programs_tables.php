<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Induk program To Do lintas CS beserta langkah, naskah, dan status alur (T14 Fase 1).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('todo_programs', function (Blueprint $table) {
            $table->id();
            $table->string('brand', 20);
            $table->string('name', 255);
            $table->text('description')->nullable();
            $table->text('sop')->nullable();
            $table->string('source', 255)->nullable();
            $table->date('starts_on');
            $table->date('deadline')->nullable();
            $table->string('status', 20)->default('aktif'); // aktif | selesai
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->foreignId('updated_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestampsTz();

            $table->index(['brand', 'status']);
        });

        Schema::create('todo_program_steps', function (Blueprint $table) {
            $table->id();
            $table->foreignId('program_id')->constrained('todo_programs')->cascadeOnDelete();
            $table->unsignedSmallInteger('step_no');
            $table->string('label', 100);
            $table->unsignedSmallInteger('offset_days')->default(0);
            $table->timestampsTz();

            $table->unique(['program_id', 'step_no']);
        });

        Schema::create('todo_program_scripts', function (Blueprint $table) {
            $table->id();
            $table->foreignId('program_id')->constrained('todo_programs')->cascadeOnDelete();
            $table->string('code', 50);
            $table->string('angle', 255)->nullable();
            $table->unsignedSmallInteger('step_no');
            $table->text('body');
            $table->timestampsTz();

            $table->unique(['program_id', 'code', 'step_no']);
        });

        Schema::create('todo_program_statuses', function (Blueprint $table) {
            $table->id();
            $table->foreignId('program_id')->constrained('todo_programs')->cascadeOnDelete();
            $table->string('key', 40);
            $table->string('label', 100);
            $table->unsignedSmallInteger('sort')->default(0);
            $table->boolean('is_terminal')->default(false);

            $table->unique(['program_id', 'key']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('todo_program_statuses');
        Schema::dropIfExists('todo_program_scripts');
        Schema::dropIfExists('todo_program_steps');
        Schema::dropIfExists('todo_programs');
    }
};
