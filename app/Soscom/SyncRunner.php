<?php

namespace App\Soscom;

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
 */
class SyncRunner
{
    public const LAYERS = ['hourly', 'daily', 'weekly'];

    public function __construct(private SoscomClient $client, private OrderSync $sync)
    {
    }

    /** @return array{0:string, 1:string} tanggal awal & akhir (WIB), inklusif */
    public function range(string $layer): array
    {
        $today = now('Asia/Jakarta')->startOfDay();
        [$from, $to] = match ($layer) {
            'hourly' => [3, 0],
            'daily' => [30, 0],
            'weekly' => [61, 31],
            default => throw new \InvalidArgumentException("Lapis tidak dikenal: {$layer}"),
        };

        return [$today->copy()->subDays($from)->toDateString(), $today->copy()->subDays($to)->toDateString()];
    }

    /**
     * Run gagal tidak dilempar ulang: dicatat sebagai failed supaya brand dan run berikutnya tetap jalan.
     *
     * @return array{status:string, fetched:int, upserted:int, error:?string}
     */
    public function run(string $brand, string $layer): array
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
            Log::error('Soscom sync gagal', ['brand' => $brand, 'layer' => $layer, 'error' => $e->getMessage()]);
            $result = ['status' => 'failed', 'fetched' => 0, 'upserted' => 0, 'error' => $e->getMessage()];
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
