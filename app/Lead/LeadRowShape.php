<?php

namespace App\Lead;

use Illuminate\Support\Carbon;
use PDO;
use PDOStatement;

/**
 * Bentuk hasil seperti tauri-plugin-sql di desktop: flag 0/1, angka sebagai number, tanggal
 * 'YYYY-MM-DD HH:MM:SS' WIB, supaya kode TypeScript Lead tidak berubah.
 */
final class LeadRowShape
{
    /** @return list<array<string, mixed>> */
    public static function all(PDOStatement $stmt): array
    {
        $types = [];
        for ($c = 0; $c < $stmt->columnCount(); $c++) {
            $meta = $stmt->getColumnMeta($c);
            $types[$meta['name']] = $meta['native_type'] ?? null;
        }

        return array_map(fn (array $row) => self::row($row, $types), $stmt->fetchAll(PDO::FETCH_ASSOC));
    }

    /** @param  array<string, ?string>  $types */
    private static function row(array $row, array $types): array
    {
        foreach ($row as $col => $value) {
            if ($value === null) {
                continue;
            }
            $row[$col] = match ($types[$col] ?? null) {
                'bool' => $value ? 1 : 0,
                'int2', 'int4', 'int8' => (int) $value,
                'float4', 'float8', 'numeric' => self::number($value),
                'timestamptz', 'timestamp' => self::wib($value),
                'date' => substr((string) $value, 0, 10),
                default => $value,
            };
        }

        return $row;
    }

    /**
     * Koneksi pgsql memakai TimeZone Asia/Jakarta (config/database.php), jadi timestamptz datang
     * sudah WIB ('2026-07-04 13:34:21+07', kadang dengan pecahan detik) dan timestamp tanpa zona
     * dibaca sebagai WIB juga. Cukup dipotong ke 19 karakter. Carbon hanya untuk bentuk lain:
     * sekitar 6 µs per nilai, 2,6 detik untuk drilldown segmen 134 rb baris (T11).
     */
    private static function wib(string $value): string
    {
        if (preg_match('/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?(\+07)?$/', $value)) {
            return substr($value, 0, 19);
        }

        return Carbon::parse($value)->setTimezone('Asia/Jakarta')->format('Y-m-d H:i:s');
    }

    /** Angka bulat tetap bulat di JSON (155000, bukan 155000.0), seperti REAL SQLite di JS. */
    private static function number(mixed $value): int|float
    {
        $f = (float) $value;

        return floor($f) === $f && abs($f) < PHP_INT_MAX ? (int) $f : $f;
    }
}
