<?php

namespace App\Mcp\Support;

use App\Lead\LeadRowShape;
use Illuminate\Support\Facades\DB;
use PDO;

/**
 * Eksekutor query baca-saja khusus MCP Fase 1.
 * Semua query berjalan lewat koneksi pgsql_lead_ro (role fairtrack_lead_ro) di dalam
 * transaksi SET TRANSACTION READ ONLY dengan timeout 20 detik.
 */
final class ReadOnlyDb
{
    public const TIMEOUT = '20s';

    /** Order sah: bukan batal dan bukan retur. */
    public static function validOrderSql(string $o = 'o'): string
    {
        return "COALESCE({$o}.status_order, '') NOT IN ('cancelled','returned')
            AND COALESCE({$o}.status_fulfillment, '') NOT IN ('cancelled','request_cancel','request_return')";
    }

    /** Order batal (untuk hitungan batal & GMV = 0). */
    public static function cancelledOrderSql(string $o = 'o'): string
    {
        return "COALESCE({$o}.status_order, '') = 'cancelled'
            OR COALESCE({$o}.status_fulfillment, '') IN ('cancelled','request_cancel')";
    }

    /** Order retur. */
    public static function returnedOrderSql(string $o = 'o'): string
    {
        return "COALESCE({$o}.status_order, '') = 'returned'
            OR COALESCE({$o}.status_fulfillment, '') = 'request_return'";
    }

    /** GMV Finance: batal bernilai 0, retur tetap dihitung (konsisten dengan CsDashboardController). */
    public static function gmvFinanceSql(string $o = 'o'): string
    {
        $cancelled = self::cancelledOrderSql($o);

        return "(CASE WHEN {$cancelled} THEN 0
            ELSE COALESCE({$o}.finance_value, GREATEST(0, COALESCE({$o}.total, 0) - COALESCE({$o}.shipping_fee, 0) - COALESCE({$o}.cod_fee, 0))) END)";
    }

    /** Hari bisnis order 'YYYY-MM-DD': cut-off 14.00 WIB, Minggu pindah ke Senin. */
    public static function businessDaySql(string $o = 'o'): string
    {
        $shifted = "(({$o}.order_at AT TIME ZONE 'Asia/Jakarta') + interval '10 hours')::date";

        return "to_char({$shifted} + CASE WHEN extract(dow FROM {$shifted}) = 0 THEN 1 ELSE 0 END, 'YYYY-MM-DD')";
    }

    /** @return list<array<string, mixed>> */
    public static function select(string $sql, array $params = []): array
    {
        $pdo = DB::connection('pgsql_lead_ro')->getPdo();
        try {
            $pdo->beginTransaction();
            $pdo->exec('SET TRANSACTION READ ONLY');
            $pdo->exec("SET LOCAL statement_timeout = '".self::TIMEOUT."'");
            $stmt = $pdo->prepare($sql);
            foreach (array_values($params) as $i => $value) {
                $stmt->bindValue($i + 1, $value, match (true) {
                    is_bool($value) => PDO::PARAM_BOOL,
                    is_int($value) => PDO::PARAM_INT,
                    $value === null => PDO::PARAM_NULL,
                    default => PDO::PARAM_STR,
                });
            }
            $stmt->execute();
            $rows = LeadRowShape::all($stmt);
            $pdo->commit();

            return $rows;
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    /** @return array<string, mixed>|null */
    public static function selectOne(string $sql, array $params = []): ?array
    {
        $rows = self::select($sql, $params);

        return $rows[0] ?? null;
    }

    public static function pgMessage(\PDOException $e): string
    {
        $msg = $e->errorInfo[2] ?? $e->getMessage();

        return trim((string) preg_replace('/^ERROR:\s*/', '', (string) strtok((string) $msg, "\n")));
    }
}
