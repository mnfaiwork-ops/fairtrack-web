<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('mcp_tokens', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->string('name', 100);
            $table->string('token_hash', 64)->unique();
            $table->jsonb('abilities');
            $table->timestampTz('last_used_at')->nullable();
            $table->timestampTz('expires_at')->nullable();
            $table->timestampTz('revoked_at')->nullable();
            $table->timestampTz('created_at')->useCurrent();

            $table->index(['user_id', 'revoked_at']);
        });

        // Pastikan role fairtrack_lead_ro tidak mendapat hak SELECT ke mcp_tokens.
        Artisan::call('fairtrack:grant-lead-readonly');
    }

    public function down(): void
    {
        Schema::dropIfExists('mcp_tokens');
    }
};
