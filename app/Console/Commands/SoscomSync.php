<?php

namespace App\Console\Commands;

use App\Soscom\SyncRunner;
use Illuminate\Console\Command;

/** Satu lapis pull Soscom untuk semua brand; dipanggil scheduler (routes/console.php). */
class SoscomSync extends Command
{
    protected $signature = 'fairtrack:soscom-sync
        {layer : realtime | hourly | daily | weekly}
        {--brand=* : Batasi ke brand tertentu (default amura dan reglow)}';

    protected $description = 'Tarik order Soscom per lapis jadwal dan catat ke sync_runs';

    public function handle(SyncRunner $runner): int
    {
        $layer = (string) $this->argument('layer');
        if (! in_array($layer, SyncRunner::LAYERS, true)) {
            $this->error('Lapis harus salah satu dari: '.implode(', ', SyncRunner::LAYERS));

            return self::FAILURE;
        }

        $ok = true;
        foreach ($this->option('brand') ?: ['amura', 'reglow'] as $brand) {
            $r = $runner->run($brand, $layer);
            if ($r['status'] === 'success') {
                $this->info("{$brand} {$layer}: diambil {$r['fetched']}, baru/berubah {$r['upserted']}");
            } elseif ($r['status'] === 'busy') {
                // Bukan kegagalan: run yang sedang jalan sudah menarik rentang yang sama atau lebih luas.
                $this->warn("{$brand} {$layer} dilewati: {$r['error']}");
            } else {
                $this->error("{$brand} {$layer} gagal: {$r['error']}");
                $ok = false;
            }
        }

        return $ok ? self::SUCCESS : self::FAILURE;
    }
}
