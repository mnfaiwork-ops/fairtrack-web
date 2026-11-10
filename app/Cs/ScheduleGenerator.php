<?php

namespace App\Cs;

use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Pembuatan jadwal CP1-CP5, padanan schedule.ts + broadcastCheckpoints.ts FT CS. Desktop membuat
 * jadwal per CS saat import file; di web dibuat untuk semua order, lalu dibatasi saat dibaca.
 * Data warisan punya baris kembar per (order_id, stage), jadi pencocokan selalu per pasangan itu.
 */
class ScheduleGenerator
{
    public const TABLES = ['onboarding', 'follow_ups'];

    public const CP3_STAGE = 30;

    /** stage => hari setelah broadcast CP3 */
    public const BROADCAST_STAGES = [35 => 5, 39 => 9];

    private const CANCELLED = ['cancelled', 'request_cancel', 'request_return'];

    /** Hanya broadcast sebaru ini yang membuat CP4/CP5, supaya riwayat tidak ikut terisi. */
    private const BACKFILL_DAYS = 16;

    /** Batas akhir jendela broadcast CP3 setelah tanggal Day 30. */
    private const CP3_WINDOW_AFTER = 14;

    public function tableFor(?string $leads, ?string $brand): string
    {
        $value = strtoupper(trim((string) $leads));
        $repeat = $brand === 'reglow' ? $value === 'RO' : $value === 'REPEAT';

        return $repeat ? 'follow_ups' : 'onboarding';
    }

    /** Buat atau sesuaikan jadwal satu order, dan lewati jadwal yang tidak lagi relevan. */
    public function forOrder(int $orderId): void
    {
        $order = DB::table('orders')->where('id', $orderId)
            ->first(['id', 'customer_id', 'leads', 'brand', 'awb_date', 'complete_date', 'status_fulfillment']);
        if (! $order) {
            return;
        }
        $cancelled = in_array($order->status_fulfillment, self::CANCELLED, true);
        if ($cancelled) {
            $this->skipOrder($orderId);
        }

        $table = $this->tableFor($order->leads, $order->brand);
        if ($order->awb_date) {
            $this->ensureStage($table, $order, 0, $this->wib($order->awb_date)->format('Y-m-d H:i:s'));
        }
        if ($order->complete_date && $order->awb_date && ! $cancelled) {
            $complete = $this->wib($order->complete_date);
            $this->ensureStage($table, $order, 15, $complete->copy()->addDays(15)->toDateString());
            $this->ensureStage($table, $order, 30, $complete->copy()->addDays(30)->toDateString());
        }
    }

    /** Selaraskan CP4/CP5 dengan broadcast CP3 terbaru. @return array{created:int, moved:int, skipped:int, closed:int} */
    public function syncBroadcastCheckpoints(?string $today = null): array
    {
        $today ??= now('Asia/Jakarta')->toDateString();
        $result = ['created' => 0, 'moved' => 0, 'skipped' => 0, 'closed' => 0];
        foreach (self::TABLES as $table) {
            // Sebelum aturan skip, seperti di desktop. Diulang tiap sync karena gabung status desktop
            // (F4) bisa membawa CP5 selesai dengan CP4 masih menunggu setelah migrasi sekali jalan.
            $result['closed'] += $this->closeCp4WhenCp5Done($table);
            foreach (self::BROADCAST_STAGES as $stage => $days) {
                $result['created'] += $this->createFromBroadcast($table, $stage, $days, $today);
                $result['moved'] += $this->moveToBroadcast($table, $stage, $days);
                $result['skipped'] += $this->skipReordered($table, $stage, $days);
            }
            $result['skipped'] += $this->skipCp5AfterCp4Closing($table);
        }

        return $result;
    }

    private function createFromBroadcast(string $table, int $stage, int $days, string $today): int
    {
        // Tanggal Day 30 tertua yang broadcast-nya masih bisa masuk batas backfill.
        $oldest = Carbon::parse($today)->subDays(self::BACKFILL_DAYS + self::CP3_WINDOW_AFTER)->toDateString();

        return DB::affectingStatement(
            "WITH cp3 AS (
               SELECT DISTINCT ON (c3.order_id) c3.order_id, c3.customer_id, b.at
                 FROM {$table} c3
                 CROSS JOIN LATERAL cp3_broadcast(c3.customer_id, c3.scheduled_date) b
                WHERE c3.stage = ? AND c3.status <> 'skip' AND c3.customer_id IS NOT NULL
                  AND substr(c3.scheduled_date, 1, 10) >= ?
                ORDER BY c3.order_id, b.at DESC
             )
             INSERT INTO {$table} (order_id, customer_id, stage, scheduled_date)
             SELECT order_id, customer_id, ?, to_char(at::date + ?::int, 'YYYY-MM-DD') FROM cp3
              WHERE at::date >= ?::date - ?::int
                AND NOT EXISTS (SELECT 1 FROM {$table} x WHERE x.order_id = cp3.order_id AND x.stage = ?)
                AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = cp3.customer_id
                                 AND (o.order_at AT TIME ZONE 'Asia/Jakarta') > cp3.at)",
            [self::CP3_STAGE, $oldest, $stage, $days, $today, self::BACKFILL_DAYS, $stage]
        );
    }

    private function moveToBroadcast(string $table, int $stage, int $days): int
    {
        return DB::affectingStatement(
            "UPDATE {$table} t SET scheduled_date = a.anchored, updated_at = now()
               FROM {$table} w
               CROSS JOIN LATERAL (
                 SELECT to_char(max(b.at)::date + ?::int, 'YYYY-MM-DD') AS anchored
                   FROM {$table} c3 CROSS JOIN LATERAL cp3_broadcast(c3.customer_id, c3.scheduled_date) b
                  WHERE c3.order_id = w.order_id AND c3.stage = ?
               ) a
              WHERE w.id = t.id AND t.stage = ? AND t.status = 'belum'
                AND a.anchored IS NOT NULL AND t.scheduled_date <> a.anchored",
            [$days, self::CP3_STAGE, $stage]
        );
    }

    private function skipReordered(string $table, int $stage, int $days): int
    {
        return DB::affectingStatement(
            "UPDATE {$table} t SET status = 'skip', skip_reason = 'Customer sudah repeat order', updated_at = now()
              WHERE t.stage = ? AND t.status = 'belum' AND EXISTS (
                SELECT 1 FROM orders o
                 WHERE o.customer_id = t.customer_id
                   AND (o.order_at AT TIME ZONE 'Asia/Jakarta') > COALESCE(
                     (SELECT max(b.at) FROM {$table} c3
                       CROSS JOIN LATERAL cp3_broadcast(c3.customer_id, c3.scheduled_date) b
                       WHERE c3.order_id = t.order_id AND c3.stage = ?),
                     substr(t.scheduled_date, 1, 10)::date - ?::int))",
            [$stage, self::CP3_STAGE, $days]
        );
    }

    /**
     * CP4 yang masih menunggu padahal CP5-nya sudah ditandai: customer sudah dihubungi sekali, jadi CP4
     * ditutup tanpa channel, status kontak, atau waktu selesai supaya tidak terhitung kontak kedua di
     * Daily Tracker dan Achievement (closeCp4WhenCp5DoneSql FT CS 1.0.46).
     */
    public function closeCp4WhenCp5Done(string $table): int
    {
        return DB::affectingStatement(
            "UPDATE {$table} t SET status = 'sudah', channel = NULL, contact_status = NULL, completed_at = NULL,
                    skip_reason = 'Sudah dihubungi saat CP5', updated_at = now()
              WHERE t.stage = 35 AND t.status = 'belum' AND EXISTS (
                SELECT 1 FROM {$table} c5 WHERE c5.order_id = t.order_id AND c5.stage = 39 AND c5.status = 'sudah')"
        );
    }

    /** Customer yang closing di CP4 tidak perlu CP5. */
    public function skipCp5AfterCp4Closing(string $table): int
    {
        return DB::affectingStatement(
            "UPDATE {$table} t SET status = 'skip', skip_reason = 'Closing di CP4', updated_at = now()
              WHERE t.stage = 39 AND t.status = 'belum' AND EXISTS (
                SELECT 1 FROM {$table} c4 WHERE c4.order_id = t.order_id AND c4.stage = 35
                  AND c4.status = 'sudah' AND c4.contact_status = 'closing')"
        );
    }

    private function ensureStage(string $table, object $order, int $stage, string $scheduled): void
    {
        $rows = DB::table($table)->where('order_id', $order->id)->where('stage', $stage)->get(['id', 'status', 'scheduled_date']);
        if ($rows->isNotEmpty()) {
            $stale = $rows->filter(fn ($r) => $r->status === 'belum' && $r->scheduled_date !== $scheduled)->pluck('id');
            if ($stale->isNotEmpty()) {
                DB::table($table)->whereIn('id', $stale)->update(['scheduled_date' => $scheduled, 'updated_at' => now()]);
            }

            return;
        }
        // Order yang sama bisa sudah punya jadwal di tabel lain (Leads berubah): tidak dibuat dobel.
        $other = $table === 'onboarding' ? 'follow_ups' : 'onboarding';
        if (DB::table($other)->where('order_id', $order->id)->where('stage', $stage)->exists()) {
            return;
        }
        DB::table($table)->insert([
            'order_id' => $order->id, 'customer_id' => $order->customer_id, 'stage' => $stage, 'scheduled_date' => $scheduled,
        ]);
        if ($stage === 0 && $order->customer_id) {
            $this->skipStale($order->customer_id, $order->id);
        }
    }

    /** Customer sudah beli lagi: pengingat order lamanya tidak relevan. Order lama yang baru masuk tidak menghapus pengingat order yang lebih baru (FT CS 1.0.45). */
    private function skipStale(int $customerId, int $newOrderId): void
    {
        foreach (self::TABLES as $table) {
            DB::table($table)->where('customer_id', $customerId)->whereIn('stage', [15, 30, 35, 39])
                ->where('status', 'belum')->where('order_id', '<>', $newOrderId)
                ->whereRaw("(SELECT o.order_at FROM orders o WHERE o.id = {$table}.order_id) <= (SELECT n.order_at FROM orders n WHERE n.id = ?)", [$newOrderId])
                ->update(['status' => 'skip', 'skip_reason' => 'Customer sudah repeat order', 'updated_at' => now()]);
        }
    }

    private function skipOrder(int $orderId): void
    {
        foreach (self::TABLES as $table) {
            DB::table($table)->where('order_id', $orderId)->where('status', 'belum')
                ->update(['status' => 'skip', 'skip_reason' => 'Order dibatalkan/retur', 'updated_at' => now()]);
        }
    }

    private function wib(mixed $value): Carbon
    {
        return Carbon::parse($value)->setTimezone('Asia/Jakarta');
    }
}
