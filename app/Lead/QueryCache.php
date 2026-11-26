<?php

namespace App\Lead;

use Illuminate\Contracts\Cache\LockTimeoutException;
use Illuminate\Contracts\Cache\Repository;
use Illuminate\Support\Facades\Cache;

/**
 * Cache hasil gateway SQL Lead (25 Nov 2026). Dashboard memicu sekitar 40 detik kerja DB per buka;
 * dengan 15 orang membuka bersamaan, query yang sama dihitung ulang 15 kali. Hasil disimpan 5 menit
 * di store cache default (CACHE_STORE=database: dipakai bersama semua worker PHP, cron, dan queue,
 * tanpa urusan izin file), kuncinya SQL + parameter + nomor versi data.
 *
 * Nomor versi naik setiap ada tulisan: request API non-GET yang berhasil (InvalidateLeadQueryCache),
 * job queue selesai, dan command artisan selesai (AppServiceProvider). Jadi data baru langsung terlihat;
 * TTL hanya pengaman kalau ada jalur tulis yang terlewat.
 *
 * Request bersamaan untuk kunci yang sama menunggu satu lock, jadi hanya satu yang menjalankan query.
 */
final class QueryCache
{
    public const TTL = 300;

    /** Hasil di atas batas ini tidak disimpan (export besar, jarang diulang). */
    private const MAX_ROWS = 20000;

    private const VERSION_KEY = 'lead-query:version';

    public static function store(): Repository
    {
        return Cache::store();
    }

    public static function key(string $sql, array $params): string
    {
        $version = (int) self::store()->get(self::VERSION_KEY, 0);

        return 'lead-query:'.$version.':'.hash('sha256', $sql."\0".json_encode($params));
    }

    /**
     * @param  callable(): list<array<string, mixed>>  $run
     * @return array{0: list<array<string, mixed>>, 1: bool} baris + apakah dari cache
     */
    public static function remember(string $sql, array $params, callable $run): array
    {
        $key = self::key($sql, $params);
        $store = self::store();
        if (is_array($hit = $store->get($key))) {
            return [$hit, true];
        }

        // Satu query jalan, yang lain menunggu hasilnya. Batas tunggu > statement_timeout 20 detik.
        try {
            return $store->lock($key.':lock', 30)->block(25, function () use ($store, $key, $run) {
                if (is_array($hit = $store->get($key))) {
                    return [$hit, true];
                }
                $rows = $run();
                if (count($rows) <= self::MAX_ROWS) {
                    $store->put($key, $rows, self::TTL);
                }

                return [$rows, false];
            });
        } catch (LockTimeoutException) {
            return [$run(), false];
        }
    }

    /** Seperti invalidate(), tetapi paling sering sekali per $seconds detik (untuk tulisan akun CS). */
    public static function invalidateThrottled(int $seconds = 60): void
    {
        if (self::store()->add('lead-query:throttle', 1, $seconds)) {
            self::invalidate();
        }
    }

    /** Semua hasil lama jadi tidak terpakai (kunci lama kedaluwarsa sendiri lewat TTL). */
    public static function invalidate(): void
    {
        $store = self::store();
        if (! $store->has(self::VERSION_KEY)) {
            $store->forever(self::VERSION_KEY, 0);
        }
        $store->increment(self::VERSION_KEY);
    }
}
