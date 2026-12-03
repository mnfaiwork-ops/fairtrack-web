<?php

namespace App\Everpro;

use App\Mcp\Support\ReadOnlyDb;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Query & export data everpro_blasts dalam format CSV persis milik Everpro
 * ("broadcast","from","to","status","reason","msg","created_at_wib" + DD-MM-YYYY HH:MM:SS),
 * serta JSON untuk sinkronisasi ke FairTrack Lead Offline.
 */
final class EverproCsvExporter
{
    public const MAX_ROWS = 100000;

    /**
     * @param  array{brand:string, start_date?:?string, end_date?:?string, broadcast_name?:?string, status?:?string, limit?:int, offset?:int}  $filters
     * @return list<object>
     */
    public static function fetchRows(array $filters, bool $useReadOnly = true): array
    {
        $where = ["lower(COALESCE(NULLIF(trim(b.brand), ''), c.brand, '')) = ?"];
        $params = [strtolower($filters['brand'])];

        if (! empty($filters['start_date'])) {
            $where[] = 'everpro_wib(b.created_at_wib)::date >= ?::date';
            $params[] = $filters['start_date'];
        }
        if (! empty($filters['end_date'])) {
            $where[] = 'everpro_wib(b.created_at_wib)::date <= ?::date';
            $params[] = $filters['end_date'];
        }
        if (! empty($filters['broadcast_name'])) {
            $where[] = 'b.broadcast_name ILIKE ?';
            $params[] = '%'.$filters['broadcast_name'].'%';
        }
        if (! empty($filters['status'])) {
            $where[] = 'lower(b.blast_status) = ?';
            $params[] = strtolower($filters['status']);
        }

        $limit = min(self::MAX_ROWS, max(1, (int) ($filters['limit'] ?? self::MAX_ROWS)));
        $offset = max(0, (int) ($filters['offset'] ?? 0));

        $sql = "SELECT b.id, COALESCE(NULLIF(trim(b.brand), ''), c.brand) AS brand,
                       b.broadcast_name, b.from_number, b.to_number, b.blast_status, b.reason, b.created_at_wib
                FROM everpro_blasts b
                LEFT JOIN customers c ON c.id = b.customer_id
                WHERE ".implode(' AND ', $where).'
                ORDER BY everpro_wib(b.created_at_wib) ASC NULLS LAST, b.id ASC
                LIMIT ? OFFSET ?';

        $bindings = [...$params, $limit, $offset];

        $rows = $useReadOnly
            ? ReadOnlyDb::select($sql, $bindings)
            : \Illuminate\Support\Facades\DB::select($sql, $bindings);

        return array_map(fn ($r) => (array) $r, $rows);
    }

    /**
     * Format ulang created_at_wib ke "DD-MM-YYYY HH:MM:SS" agar 100% cocok dengan file Everpro asli.
     */
    public static function formatCreatedAtWib(?string $raw): string
    {
        if ($raw === null || trim($raw) === '') {
            return '';
        }
        $s = trim($raw);
        if (preg_match('/^(\d{2})-(\d{2})-(\d{4})(\s+\d{2}:\d{2}:\d{2})?/', $s)) {
            return $s;
        }
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}:\d{2}:\d{2}))?/', $s, $m)) {
            $time = $m[4] ?? '00:00:00';

            return "{$m[3]}-{$m[2]}-{$m[1]} {$time}";
        }

        return $s;
    }

    /**
     * @param  list<object>  $rows
     */
    public static function streamCsv(array $rows, string $brand, ?string $startDate, ?string $endDate): StreamedResponse
    {
        $suffix = ($startDate && $endDate)
            ? "{$startDate}_{$endDate}"
            : ($startDate ?: ($endDate ?: now('Asia/Jakarta')->toDateString()));
        $filename = "everpro_{$brand}_{$suffix}.csv";

        return response()->streamDownload(function () use ($rows) {
            $out = fopen('php://output', 'w');
            fwrite($out, "\"broadcast\",\"from\",\"to\",\"status\",\"reason\",\"msg\",\"created_at_wib\"\n");
            foreach ($rows as $r) {
                $reason = ($r['reason'] === null || trim((string) $r['reason']) === '') ? 'NULL' : (string) $r['reason'];
                $cells = [
                    (string) ($r['broadcast_name'] ?? ''),
                    (string) ($r['from_number'] ?? ''),
                    (string) ($r['to_number'] ?? ''),
                    (string) ($r['blast_status'] ?? ''),
                    $reason,
                    '',
                    self::formatCreatedAtWib($r['created_at_wib'] ?? null),
                ];
                $line = implode(',', array_map(fn (string $v) => '"'.str_replace('"', '""', $v).'"', $cells));
                fwrite($out, $line."\n");
            }
            fclose($out);
        }, $filename, [
            'Content-Type' => 'text/csv; charset=UTF-8',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }
}
