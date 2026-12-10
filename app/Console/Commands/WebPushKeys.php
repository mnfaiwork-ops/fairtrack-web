<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Minishlink\WebPush\VAPID;

/**
 * Buat kunci VAPID untuk notifikasi browser dan tulis langsung ke .env.
 * Kunci privat tidak dicetak. Kalau kunci sudah ada, command berhenti kecuali --force
 * (mengganti kunci membuat semua langganan lama tidak berlaku).
 */
class WebPushKeys extends Command
{
    protected $signature = 'fairtrack:webpush-keys {--force : Ganti kunci yang sudah ada}';

    protected $description = 'Buat kunci VAPID Web Push dan simpan ke .env (kunci privat tidak dicetak)';

    public function handle(): int
    {
        $path = base_path('.env');
        if (! is_file($path) || ! is_writable($path)) {
            $this->error('.env tidak ditemukan atau tidak bisa ditulis.');

            return self::FAILURE;
        }
        $env = (string) file_get_contents($path);
        $hasKeys = preg_match('/^WEBPUSH_PRIVATE_KEY=.+$/m', $env) === 1;
        if ($hasKeys && ! $this->option('force')) {
            $this->info('Kunci Web Push sudah ada di .env. Tidak ada yang diubah.');

            return self::SUCCESS;
        }

        $keys = VAPID::createVapidKeys();
        foreach (['WEBPUSH_PUBLIC_KEY' => $keys['publicKey'], 'WEBPUSH_PRIVATE_KEY' => $keys['privateKey']] as $name => $value) {
            $line = "{$name}={$value}";
            $env = preg_match("/^{$name}=.*$/m", $env) === 1
                ? preg_replace("/^{$name}=.*$/m", $line, $env)
                : rtrim($env, "\n")."\n{$line}\n";
        }
        file_put_contents($path, $env);

        $this->info('Kunci Web Push disimpan ke .env (WEBPUSH_PUBLIC_KEY, WEBPUSH_PRIVATE_KEY).');
        $this->line('Jalankan php artisan config:cache supaya kunci terbaca.');
        if ($hasKeys) {
            $this->warn('Kunci diganti: semua perangkat perlu menyalakan notifikasi lagi.');
        }

        return self::SUCCESS;
    }
}
