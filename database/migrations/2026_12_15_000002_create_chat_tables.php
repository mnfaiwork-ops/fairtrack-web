<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Satu perangkat customer: token acak di cookie, di sini hanya hash-nya.
        Schema::create('chat_visitors', function (Blueprint $t) {
            $t->id();
            $t->string('brand', 20);
            $t->string('phone', 20);
            $t->char('token_hash', 64)->unique();
            $t->timestampTz('last_seen_at');
        });

        Schema::create('chat_conversations', function (Blueprint $t) {
            $t->id();
            $t->foreignId('visitor_id')->constrained('chat_visitors')->cascadeOnDelete();
            $t->string('brand', 20);
            $t->string('phone', 20);
            $t->string('customer_name', 80);
            $t->foreignId('customer_id')->nullable()->constrained('customers')->nullOnDelete();
            $t->foreignId('assigned_cs_id')->nullable()->constrained('users')->nullOnDelete();
            $t->string('status', 12);
            $t->string('route_reason', 12);
            $t->timestampTz('escalate_at')->nullable();
            $t->timestampTz('last_message_at');
            $t->timestampTz('ended_at')->nullable();
            $t->timestampTz('purge_at')->nullable()->index();
            $t->timestampTz('created_at');
            $t->index(['assigned_cs_id', 'status']);
            $t->index(['status', 'escalate_at']);
            $t->index(['visitor_id', 'id']);
        });

        Schema::create('chat_messages', function (Blueprint $t) {
            $t->id();
            $t->foreignId('conversation_id')->constrained('chat_conversations')->cascadeOnDelete();
            $t->string('sender', 10);
            $t->foreignId('user_id')->nullable()->constrained('users')->nullOnDelete();
            $t->text('body');
            $t->timestampTz('created_at');
            $t->index(['conversation_id', 'id']);
        });

        Schema::create('chat_cs_presence', function (Blueprint $t) {
            $t->foreignId('user_id')->primary()->constrained('users')->cascadeOnDelete();
            $t->timestampTz('seen_at');
        });
    }

    public function down(): void
    {
        foreach (['chat_cs_presence', 'chat_messages', 'chat_conversations', 'chat_visitors'] as $table) {
            Schema::dropIfExists($table);
        }
    }
};
