<?php

namespace App\Console\Commands;

use App\Soscom\OrderSync;
use App\Soscom\SoscomClient;
use App\Soscom\SoscomException;
use App\Soscom\SyncRunner;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * Tarik order satu brand dari Soscom /orders/export lalu upsert ke orders (Task 1.1).
 * Penjadwalan 3 lapis + pencatatan sync_runs menyusul di Task 1.2.
 */
class SoscomPull extends Command
{
    protected $signature = 'fairtrack:soscom-pull
        {brand : amura | reglow}
        {--from= : Tanggal awal YYYY-MM-DD (default hari ini)}
        {--to= : Tanggal akhir YYYY-MM-DD (default sama dengan --from), maks 31 hari}
        {--dry-run : Tarik dan proses, lalu rollback}';

    protected $description = 'Tarik order dari Soscom Open API (date_type=order_at) dan upsert ke orders';

    public function handle(SoscomClient $client, OrderSync $sync): int
    {
        $brand = strtolower((string) $this->argument('brand'));
        if (! in_array($brand, ['amura', 'reglow'], true)) {
            $this->error('Brand harus amura atau reglow.');

            return self::FAILURE;
        }
        $from = $this->option('from') ?: now('Asia/Jakarta')->toDateString();
        $to = $this->option('to') ?: $from;
        $dryRun = (bool) $this->option('dry-run');
        if ($dryRun) {
            $this->warn('DRY RUN — semua perubahan di-rollback.');
        }

        try {
            $rows = $client->exportOrders($brand, $from, $to);
        } catch (SoscomException $e) {
            $this->error($e->getMessage());

            return self::FAILURE;
        }

        // Lock yang sama dengan scheduler: dua upsert bersamaan bisa meng-insert order yang sama dua kali.
        $lock = Cache::lock(SyncRunner::lockKey($brand), 600);
        if (! $lock->get()) {
            $this->error('Sync lain untuk brand ini sedang berjalan, coba lagi sebentar.');

            return self::FAILURE;
        }
        DB::beginTransaction();
        try {
            $r = $sync->sync($brand, $rows);
            $dryRun ? DB::rollBack() : DB::commit();
        } catch (\Throwable $e) {
            DB::rollBack();
            throw $e;
        } finally {
            $lock->release();
        }

        $this->info("{$brand} {$from} s.d. {$to}");
        $this->info("Diambil: {$r['fetched']} · baru: {$r['inserted']} · berubah: {$r['updated']} · tetap: {$r['unchanged']} · alert retur baru: {$r['new_return_alerts']}");

        return self::SUCCESS;
    }
}
