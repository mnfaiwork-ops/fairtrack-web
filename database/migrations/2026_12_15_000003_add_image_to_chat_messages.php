<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Path file di disk privat. Pesan foto tanpa teks memakai body kosong.
        Schema::table('chat_messages', function (Blueprint $t) {
            $t->string('image_path', 120)->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('chat_messages', function (Blueprint $t) {
            $t->dropColumn('image_path');
        });
    }
};
