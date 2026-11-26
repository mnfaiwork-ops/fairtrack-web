<?php

namespace App\Http\Middleware;

use Illuminate\Http\Middleware\TrustProxies as Middleware;

/**
 * Daftar proxy tepercaya dibaca dari config saat request (TRUSTED_PROXIES), bukan saat bootstrap,
 * karena .env belum dimuat ketika bootstrap/app.php mendaftarkan middleware.
 * Tanpa ini, di belakang Caddy/tunnel semua pemanggil terlihat sebagai 127.0.0.1, sehingga
 * throttle login, lockout Everpro, dan IP allowlist token berlaku bersama untuk semua orang.
 */
class TrustProxies extends Middleware
{
    protected function proxies()
    {
        $value = static::$alwaysTrustProxies ?: config('app.trusted_proxies');
        if (! is_string($value)) {
            return $value;
        }
        $value = trim($value);
        if ($value === '*') {
            return '*';
        }

        return array_values(array_filter(array_map('trim', explode(',', $value))));
    }
}
