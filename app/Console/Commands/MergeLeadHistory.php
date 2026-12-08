<?php

namespace App\Console\Commands;

use App\Etl\LeadHistory\CoreMerger;
use App\Etl\LeadHistory\MergeContext;
use App\Etl\LeadHistory\MessagingMerger;
use App\Etl\LeadHistory\OrderChildMerger;
use App\Support\LeadValueCaster;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * Menggabungkan histori DB SQLite FairTrack Lead ke DB PostgreSQL FairTrack Web
 * yang sudah berisi data produksi (web menang: baris web yang sudah ada tidak diubah,
 * semua insert histori mendapat id baru dari sequence kecuali tabel Kirimdev ber-PK alami).
 */
class MergeLeadHistory extends Command
{
    protected $signature = 'fairtrack:merge-lead-history
        {path : File fairtrack-lead.db (SQLite)}
        {--dry-run : Jalankan lalu rollback, hanya laporan}
        {--only= : Daftar langkah dipisah koma (customers,import_batches,orders,schedules,returns,everpro,todos,broadcasts,kirimdev,config,stats), default semua}
        {--report= : Path file JSON laporan agregat, opsional}';

    protected $description = 'Gabungkan histori DB FairTrack Lead (SQLite) ke server FairTrack Web tanpa menimpa data web';

    private const ALL_STEPS = [
        'customers',
        'import_batches',
        'orders',
        'schedules',
        'returns',
        'everpro',
        'todos',
        'broadcasts',
        'kirimdev',
        'config',
        'stats',
    ];

    public function handle(): int
    {
        $path = (string) $this->argument('path');
        if (! is_file($path)) {
            $this->error("File tidak ditemukan: {$path}");

            return self::FAILURE;
        }

        $onlyOpt = (string) ($this->option('only') ?? '');
        $steps = $onlyOpt !== ''
            ? array_values(array_filter(array_map('trim', explode(',', $onlyOpt))))
            : self::ALL_STEPS;
        $invalidSteps = array_diff($steps, self::ALL_STEPS);
        if ($invalidSteps) {
            $this->error('Langkah --only tidak dikenal: '.implode(', ', $invalidSteps));

            return self::FAILURE;
        }

        config(['database.connections.lead_history' => [
            'driver' => 'sqlite',
            'database' => realpath($path),
            'prefix' => '',
            'foreign_key_constraints' => false,
        ]]);
        DB::purge('lead_history');
        $source = DB::connection('lead_history');
        $target = DB::connection();
        $caster = new LeadValueCaster;
        $ctx = new MergeContext($source, $target, $caster);

        if (! $ctx->hasSourceTable('orders') || ! $ctx->hasSourceTable('customers')) {
            $this->error('File SQLite tidak valid: tabel orders dan/atau customers tidak ditemukan.');

            return self::FAILURE;
        }

        $core = new CoreMerger;
        $children = new OrderChildMerger;
        $messaging = new MessagingMerger;
        $dryRun = (bool) $this->option('dry-run');
        $startedAt = microtime(true);

        $target->beginTransaction();
        try {
            $core->loadInitialMaps($ctx);

            if (in_array('customers', $steps, true)) {
                $core->mergeCustomers($ctx);
            }
            if (in_array('import_batches', $steps, true)) {
                $core->mergeImportBatches($ctx);
            }
            if (in_array('orders', $steps, true)) {
                $core->mergeOrders($ctx);
            }
            if (in_array('schedules', $steps, true)) {
                $children->mergeSchedules($ctx);
            }
            if (in_array('returns', $steps, true)) {
                $children->mergeReturnAlerts($ctx);
                $children->mergeReturnHandlingEvents($ctx);
            }
            if (in_array('everpro', $steps, true)) {
                $messaging->mergeEverproBlasts($ctx);
            }
            if (in_array('todos', $steps, true)) {
                $messaging->mergeTodos($ctx);
            }
            if (in_array('broadcasts', $steps, true)) {
                $messaging->mergeBroadcastLists($ctx);
            }
            if (in_array('kirimdev', $steps, true)) {
                $messaging->mergeKirimdevChat($ctx);
            }
            if (in_array('config', $steps, true)) {
                $messaging->mergeConfigAndLogs($ctx);
            }
            if (in_array('stats', $steps, true)) {
                $core->refreshCustomerStats($ctx);
            }

            if ($dryRun) {
                $target->rollBack();
            } else {
                $target->commit();
                // A3.14: setelah commit (bukan saat dry-run), setval semua sequence tabel yang menerima insert.
                $caster->resetSequences($target, array_keys($ctx->insertedTables));
            }
        } catch (Throwable $e) {
            $target->rollBack();
            $this->error('Merge dibatalkan, tidak ada data yang tersimpan: '.$e->getMessage());

            return self::FAILURE;
        }

        $durationSec = round(microtime(true) - $startedAt, 2);
        $this->renderReport($ctx, $dryRun, $durationSec);

        $reportPath = $this->option('report');
        if (is_string($reportPath) && trim($reportPath) !== '') {
            $this->writeJsonReport($reportPath, $ctx, $dryRun, $durationSec);
        }

        return self::SUCCESS;
    }

    private function renderReport(MergeContext $ctx, bool $dryRun, float $durationSec): void
    {
        $this->info(($dryRun ? 'DRY RUN — semua perubahan di-rollback.' : 'Merge histori Lead selesai.')." ({$durationSec} detik)");
        $this->table(
            ['Tabel', 'Sumber', 'Dipetakan', 'Baru', 'Dilewati', 'Alasan / catatan', 'Kolom tidak dibawa'],
            array_map(fn (array $r) => [
                $r['table'],
                $r['source'],
                $r['mapped'],
                $r['inserted'],
                $r['skipped'],
                $r['reason'],
                $r['dropped'] ?: '-',
            ], $ctx->tableReports),
        );

        if ($ctx->todosWithoutUser) {
            $parts = [];
            foreach ($ctx->todosWithoutUser as $cs => $cnt) {
                $parts[] = "{$cs}: {$cnt}";
            }
            $this->warn('Todo tanpa akun CS (user_id NULL): '.implode(', ', $parts));
        }

        if ($ctx->configDiffs) {
            $diffParts = [];
            foreach ($ctx->configDiffs as $tbl => $d) {
                $diffParts[] = "{$tbl} (web={$d['web']}, lead={$d['lead']})";
            }
            $this->line('Tabel konfigurasi tidak dibawa (selisih baris): '.implode(', ', $diffParts));
        }

        foreach ($ctx->caster->badDates() as $where => $n) {
            $this->warn("Tanggal tak terbaca di {$where}: {$n} nilai → NULL/default");
        }

        foreach ($ctx->warnings as $w) {
            $this->warn($w);
        }
    }

    private function writeJsonReport(string $path, MergeContext $ctx, bool $dryRun, float $durationSec): void
    {
        $payload = [
            'dry_run' => $dryRun,
            'duration_seconds' => $durationSec,
            'tables' => $ctx->tableReports,
            'new_orders_by_month_brand' => $ctx->newOrdersByMonthBrand,
            'web_orders_oct_plus_before' => $ctx->webOrdersByMonthBrand,
            'todos_without_user' => $ctx->todosWithoutUser,
            'everpro_by_month' => $ctx->everproByMonth,
            'everpro_skipped_duplicate' => $ctx->everproSkippedDup,
            'everpro_bad_date' => $ctx->everproBadDate,
            'config_diffs' => $ctx->configDiffs,
            'bad_dates' => $ctx->caster->badDates(),
            'warnings' => $ctx->warnings,
        ];
        $dir = dirname($path);
        if (! is_dir($dir)) {
            mkdir($dir, 0700, true);
        }
        file_put_contents($path, json_encode($payload, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE)."\n");
        @chmod($path, 0600);
    }
}
