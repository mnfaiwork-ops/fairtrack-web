<?php

namespace App\Console\Commands;

use App\Support\CustomerStats;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Data Lead punya resi kembar: baris placeholder (order_id "0", dari batch impor awal) plus baris
 * asli untuk resi yang sama, sehingga order dan statistik customer terhitung dobel (13 resi pada
 * data 21 Okt 2026). Keputusan Fai 21 Okt: placeholder dihapus, riwayat kerja CS dipindah.
 *
 * Per tabel jadwal (onboarding, follow_ups), per tahap:
 * - jadwal placeholder yang sudah dikerjakan (bukan 'belum') pindah ke order asli, dan jadwal
 *   'belum' order asli di tahap itu dihapus supaya tahap yang sudah dikerjakan tidak muncul lagi;
 * - jadwal placeholder 'belum' dihapus bila order asli punya tahap itu, kalau tidak dipindah.
 *
 * Jalankan setelah fairtrack:import-lead. Aman diulang.
 */
class MergePlaceholderOrders extends Command
{
    protected $signature = 'fairtrack:merge-placeholder-orders {--dry-run : Tampilkan hasil lalu rollback}';

    protected $description = 'Gabungkan baris order placeholder (order_id 0) ke baris asli dengan resi yang sama';

    private const SCHEDULES = ['onboarding', 'follow_ups'];

    /** Tabel lain yang menunjuk orders.id; dipindah ke baris asli. */
    private const OTHER_REFS = ['return_alerts' => 'order_id', 'return_handling_events' => 'order_id', 'winback_contacts' => 'last_order_id'];

    public function handle(): int
    {
        $dryRun = (bool) $this->option('dry-run');
        if ($dryRun) {
            $this->warn('DRY RUN — semua perubahan di-rollback.');
        }

        $stats = ['moved' => 0, 'deleted' => 0];
        DB::beginTransaction();
        try {
            $pairs = DB::select(
                "SELECT DISTINCT ON (p.id) p.id AS placeholder, r.id AS real, p.customer_id, r.customer_id AS real_customer
                 FROM orders p
                 JOIN orders r ON r.reference_no = p.reference_no AND r.id <> p.id
                              AND coalesce(r.order_id, '') NOT IN ('', '0')
                 WHERE coalesce(p.order_id, '') IN ('', '0') AND p.reference_no IS NOT NULL
                 ORDER BY p.id, r.id"
            );

            $customers = [];
            foreach ($pairs as $pair) {
                foreach (self::SCHEDULES as $table) {
                    $this->mergeSchedules($table, $pair->placeholder, $pair->real, $stats);
                }
                foreach (self::OTHER_REFS as $table => $col) {
                    DB::table($table)->where($col, $pair->placeholder)->update([$col => $pair->real]);
                }
                DB::table('orders')->where('id', $pair->placeholder)->delete();
                array_push($customers, ...array_filter([$pair->customer_id, $pair->real_customer]));
            }
            CustomerStats::refresh(array_values(array_unique($customers)));

            $dryRun ? DB::rollBack() : DB::commit();
        } catch (\Throwable $e) {
            DB::rollBack();
            throw $e;
        }

        $this->info('Placeholder dihapus: '.count($pairs));
        $this->info("Jadwal dipindah ke order asli: {$stats['moved']} · jadwal dobel dihapus: {$stats['deleted']}");

        return self::SUCCESS;
    }

    /** @param  array{moved:int, deleted:int}  $stats */
    private function mergeSchedules(string $table, int $placeholder, int $real, array &$stats): void
    {
        foreach (DB::table($table)->where('order_id', $placeholder)->orderBy('id')->get() as $row) {
            $realStage = DB::table($table)->where('order_id', $real)->where('stage', $row->stage);

            if ($row->status !== 'belum') {
                $stats['deleted'] += (clone $realStage)->where('status', 'belum')->delete();
                DB::table($table)->where('id', $row->id)->update(['order_id' => $real]);
                $stats['moved']++;
            } elseif ($realStage->exists()) {
                DB::table($table)->where('id', $row->id)->delete();
                $stats['deleted']++;
            } else {
                DB::table($table)->where('id', $row->id)->update(['order_id' => $real]);
                $stats['moved']++;
            }
        }
    }
}
