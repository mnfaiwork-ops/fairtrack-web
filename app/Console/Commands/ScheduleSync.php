<?php

namespace App\Console\Commands;

use App\Cs\ScheduleGenerator;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Tanpa opsi: selaraskan CP4/CP5 dengan broadcast CP3 (dijadwalkan). --backfill=<tanggal>: buat jadwal
 * order sejak tanggal itu yang belum punya jadwal, sekali jalan untuk order yang masuk sebelum
 * OrderSync membuat jadwal. --dry-run hanya menghitung.
 */
class ScheduleSync extends Command
{
    protected $signature = 'fairtrack:schedule-sync {--backfill= : Tanggal YYYY-MM-DD} {--dry-run}';

    protected $description = 'Buat jadwal order yang belum punya, dan selaraskan CP4/CP5 dengan broadcast CP3';

    public function handle(ScheduleGenerator $generator): int
    {
        if ($since = $this->option('backfill')) {
            $ids = DB::table('orders as o')->where('o.order_at', '>=', $since)
                ->whereNotExists(fn ($q) => $q->from('onboarding as x')->whereColumn('x.order_id', 'o.id'))
                ->whereNotExists(fn ($q) => $q->from('follow_ups as y')->whereColumn('y.order_id', 'o.id'))
                ->orderBy('o.order_at')->pluck('o.id');
            $this->info("Order tanpa jadwal sejak {$since}: {$ids->count()}");
            if ($this->option('dry-run')) {
                return self::SUCCESS;
            }
            foreach ($ids->chunk(500) as $chunk) {
                DB::transaction(function () use ($chunk, $generator) {
                    foreach ($chunk as $id) {
                        $generator->forOrder($id);
                    }
                });
            }
        }
        if ($this->option('dry-run')) {
            return self::SUCCESS;
        }
        $r = $generator->syncBroadcastCheckpoints();
        $this->info("CP4/CP5 dibuat {$r['created']}, dipindah {$r['moved']}, dilewati {$r['skipped']}, CP4 ditutup {$r['closed']}");

        return self::SUCCESS;
    }
}
