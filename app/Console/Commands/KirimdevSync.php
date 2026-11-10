<?php

namespace App\Console\Commands;

use App\Kirimdev\KirimdevSync as Sync;
use Illuminate\Console\Command;

class KirimdevSync extends Command
{
    protected $signature = 'fairtrack:kirimdev-sync {--brand= : amura atau reglow; kosong = keduanya} {--since= : YYYY-MM-DD, lewati broadcast yang lebih tua}';

    protected $description = 'Tarik nomor, broadcast, dan penerima broadcast Kirimdev ke DB server';

    public function handle(Sync $sync): int
    {
        $brand = $this->option('brand');
        $since = $this->option('since');
        if ($brand !== null && ! in_array($brand, Sync::BRANDS, true)) {
            $this->error('Brand harus amura atau reglow.');

            return self::INVALID;
        }
        if ($since !== null && ! preg_match('/^\d{4}-\d{2}-\d{2}$/', $since)) {
            $this->error('Format --since: YYYY-MM-DD.');

            return self::INVALID;
        }

        $failed = false;
        foreach ($brand ? [$brand] : Sync::BRANDS as $b) {
            $r = $sync->syncBrand($b, $since);
            if ($r['skipped']) {
                $this->warn("{$b}: dilewati, KIRIMDEV_KEY_".strtoupper($b).' belum diisi.');

                continue;
            }
            if ($r['error'] !== null) {
                $failed = true;
                $this->error("{$b}: gagal ({$r['error']}). Nomor {$r['accounts']}, broadcast {$r['broadcasts']}, penerima {$r['recipients']}.");

                continue;
            }
            $this->info("{$b}: nomor {$r['accounts']}, broadcast {$r['broadcasts']}, penerima ditarik {$r['recipients']}.");
        }

        return $failed ? self::FAILURE : self::SUCCESS;
    }
}
