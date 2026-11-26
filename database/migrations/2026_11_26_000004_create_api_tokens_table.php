<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('api_tokens', function (Blueprint $table) {
            $table->bigIncrements('id');
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->string('name', 120);
            $table->string('token_hash', 64)->unique();
            $table->jsonb('scopes');
            $table->string('brand_scope', 20)->nullable();
            $table->integer('rate_limit')->default(120);
            $table->jsonb('allowed_ips')->nullable();
            $table->timestampTz('last_used_at')->nullable();
            $table->timestampTz('expires_at')->nullable();
            $table->timestampTz('revoked_at')->nullable();
            $table->timestampTz('created_at')->useCurrent();

            $table->index(['user_id', 'revoked_at']);
        });

        Artisan::call('fairtrack:grant-lead-readonly');
    }

    public function down(): void
    {
        Schema::dropIfExists('api_tokens');
    }
};
