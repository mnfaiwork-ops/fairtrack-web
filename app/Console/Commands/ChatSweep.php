<?php

namespace App\Console\Commands;

use App\Chat\ChatImage;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

class ChatSweep extends Command
{
    protected $signature = 'chat:sweep';

    protected $description = 'Chat Prioritas: naikkan yang tak dibalas ke Lead, tutup yang diam, hapus yang lewat masa simpan';

    public function handle(): int
    {
        $escalated = DB::table('chat_conversations')->whereIn('status', ['waiting_cs', 'active'])
            ->where('escalate_at', '<=', now())->update(['status' => 'waiting_lead', 'escalate_at' => null]);

        // Hanya yang sudah dibalas dan tidak sedang menunggu balasan. Antrean Lead tidak pernah ditutup otomatis.
        $ended = DB::table('chat_conversations')->where('status', 'active')->whereNull('escalate_at')
            ->where('last_message_at', '<', now()->subHours(config('chat.idle_hours')))
            ->update(['status' => 'ended', 'ended_at' => now(), 'purge_at' => now()->addDays(config('chat.keep_days'))]);

        $due = DB::table('chat_conversations')->where('purge_at', '<=', now())->pluck('id');
        $due->each(fn ($id) => ChatImage::purge($id));
        $purged = DB::table('chat_conversations')->whereIn('id', $due)->delete();
        DB::table('chat_visitors')->where('last_seen_at', '<', now()->subDays(config('chat.keep_days')))
            ->whereNotExists(fn ($q) => $q->from('chat_conversations')->whereColumn('visitor_id', 'chat_visitors.id'))->delete();

        $this->info("naik ke Lead {$escalated}, ditutup {$ended}, dihapus {$purged}");

        return self::SUCCESS;
    }
}
