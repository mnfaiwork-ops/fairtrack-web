<?php

namespace App\Console\Commands;

use App\Lead\QueryCache;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;

/**
 * Menjalankan hitung ulang yang diminta dari halaman web. Permintaan disimpan di cache dan diambil cron
 * tiap menit, supaya proses Node yang berjalan beberapa menit tidak menahan request web.
 */
class DerivedRunRequested extends Command
{
    public const PARTS = ['rfm', 'cltv', 'btyd', 'duplicates'];

    private const STATUS_KEY = 'derived-run:status';

    protected $signature = 'fairtrack:derived-run-requested';

    protected $description = 'Jalankan hitung ulang data turunan yang diminta dari web';

    /** Permintaan yang masuk saat sedang berjalan digabung dan dikerjakan pada putaran berikutnya. */
    public static function request(array $parts): void
    {
        $status = self::status();
        self::save([...$status, 'pending' => array_values(array_unique([...$status['pending'], ...$parts]))]);
    }

    /** @return array{pending: list<string>, running: list<string>, finished: ?string, error: ?string} */
    public static function status(): array
    {
        return Cache::get(self::STATUS_KEY, ['pending' => [], 'running' => [], 'finished' => null, 'error' => null]);
    }

    private static function save(array $status): void
    {
        Cache::forever(self::STATUS_KEY, $status);
    }

    public function handle(): int
    {
        $parts = self::status()['pending'];
        if (! $parts) {
            return self::SUCCESS;
        }
        self::save(['pending' => [], 'running' => $parts, 'finished' => null, 'error' => null]);

        $code = Artisan::call('fairtrack:derived-refresh', ['--only' => implode(',', $parts)]);
        $output = trim(Artisan::output());
        $this->line($output);
        QueryCache::invalidate();

        $status = self::status();
        self::save([
            ...$status,
            'running' => [],
            'finished' => now()->toIso8601String(),
            'error' => $code === 0 ? null : (mb_substr($output, -500) ?: 'Hitung ulang gagal'),
        ]);

        return $code;
    }
}
