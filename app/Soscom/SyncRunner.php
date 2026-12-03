<?php

namespace App\Soscom;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Satu run pull Soscom per brand per lapis, dicatat di sync_runs (Spec 4.1, jadwal disetujui Fai
 * 21 Okt). Rentang antar-lapis tumpang tindih, jadi run yang gagal atau terlewat (server mati)
 * tertutup oleh run berikutnya.
 *
 *   hourly  tiap 30 menit   hari ini − 3 hari    order baru + status terkini
 *   daily   08.00           31 hari terakhir     retur/perubahan terlambat
 *   weekly  Senin 08.15     hari ke-32 s.d. 62   kasus sangat terlambat; > 62 hari dianggap final
 *   manual  tombol "Tarik sekarang" (admin+), rentang sama dengan hourly
 *
 * Satu brand hanya boleh punya satu run berjalan: dua run bersamaan bisa meng-insert order yang
 * sama dua kali (orders tidak punya unique di reference_no saja).
 */
class SyncRunner
{
    public const LAYERS = ['realtime', 'hourly', 'daily', 'weekly'];

    /** Batas lock; run terlama (daily/weekly per brand) selesai < 30 detik pada data Okt 2026. */
    private const LOCK_SECONDS = 600;

    public function __construct(private SoscomClient $client, private OrderSync $sync)
    {
    }

    /** @return array{0:string, 1:string} tanggal awal & akhir (WIB), inklusif */
    public function range(string $layer): array
    {
        $today = now('Asia/Jakarta')->startOfDay();
        [$from, $to] = match ($layer) {
            'realtime' => [14, 0],
            'hourly', 'manual' => [3, 0],
            'daily' => [30, 0],
            'weekly' => [61, 31],
            default => throw new \InvalidArgumentException("Lapis tidak dikenal: {$layer}"),
        };

        return [$today->copy()->subDays($from)->toDateString(), $today->copy()->subDays($to)->toDateString()];
    }

    public static function lockKey(string $brand): string
    {
        return "soscom-sync:{$brand}";
    }

    /**
     * Run gagal tidak dilempar ulang: dicatat sebagai failed supaya brand dan run berikutnya tetap jalan.
     * Status busy = run lain untuk brand ini sedang berjalan; tidak dicatat di sync_runs.
     *
     * @return array{status:string, fetched:int, upserted:int, error:?string}
     */
    public function run(string $brand, string $layer): array
    {
        $lock = Cache::lock(self::lockKey($brand), self::LOCK_SECONDS);
        if (! $lock->get()) {
            return ['status' => 'busy', 'fetched' => 0, 'upserted' => 0, 'error' => 'Sync lain untuk brand ini sedang berjalan'];
        }

        try {
            return $this->runLocked($brand, $layer);
        } finally {
            $lock->release();
        }
    }

    /** @return array{status:string, fetched:int, upserted:int, error:?string} */
    private function runLocked(string $brand, string $layer): array
    {
        [$from, $to] = $this->range($layer);
        $runId = DB::table('sync_runs')->insertGetId([
            'brand' => $brand, 'layer' => $layer, 'start_date' => $from, 'end_date' => $to, 'status' => 'running',
        ]);

        try {
            $rows = $this->client->exportOrders($brand, $from, $to);
            $r = $this->sync->sync($brand, $rows);
            $result = ['status' => 'success', 'fetched' => $r['fetched'], 'upserted' => $r['inserted'] + $r['updated'], 'error' => null];
        } catch (\Throwable $e) {
            Log::error('Soscom sync gagal', [
                'brand' => $brand,
                'layer' => $layer,
                'exception' => class_basename($e),
                'error' => $e instanceof \PDOException ? 'Database query error' : $e->getMessage(),
            ]);
            $safeMessage = $e instanceof \PDOException
                ? 'Kesalahan database saat menyimpan data sinkronisasi'
                : $e->getMessage();
            $result = ['status' => 'failed', 'fetched' => 0, 'upserted' => 0, 'error' => $safeMessage];
        }

        DB::table('sync_runs')->where('id', $runId)->update([
            'status' => $result['status'],
            'rows_fetched' => $result['fetched'],
            'rows_upserted' => $result['upserted'],
            'error' => $result['error'],
            'finished_at' => now(),
        ]);

        return $result;
    }
}
