<?php

namespace App\Mcp\Tools\Read;

use App\Mcp\Support\McpAudit;
use App\Mcp\Support\ReadOnlyDb;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\JsonSchema\Types\Type;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tool;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('get_unassigned_orders')]
#[Description('Ringkasan dan daftar order yang belum memiliki cs_retention_name (Belum Ter-assign), lengkap dengan nomor HP customer utuh tanpa masking. Mendukung filter brand, rentang hari bisnis, dan pagination sampai 500 baris.')]
#[IsReadOnly]
class GetUnassignedOrdersTool extends Tool
{
    public const MAX_LIMIT = 500;

    public function handle(Request $request): Response
    {
        $started = microtime(true);
        $args = $request->all();

        try {
            $brand = mb_strtolower(trim((string) ($request->get('brand') ?: 'all')));
            if (! in_array($brand, ['amura', 'reglow', 'all'], true)) {
                return Response::error("Parameter brand harus 'amura', 'reglow', atau 'all'.");
            }

            $from = $request->get('from');
            $to = $request->get('to');
            if ($from !== null && $from !== '' && ! preg_match('/^\d{4}-\d{2}-\d{2}$/', (string) $from)) {
                return Response::error('Parameter from harus berformat YYYY-MM-DD.');
            }
            if ($to !== null && $to !== '' && ! preg_match('/^\d{4}-\d{2}-\d{2}$/', (string) $to)) {
                return Response::error('Parameter to harus berformat YYYY-MM-DD.');
            }

            $limit = max(1, min(self::MAX_LIMIT, (int) ($request->get('limit') ?? 50)));
            $offset = max(0, (int) ($request->get('offset') ?? 0));

            $day = ReadOnlyDb::businessDaySql('o');
            $gmv = ReadOnlyDb::gmvFinanceSql('o');

            $where = ["(o.cs_retention_name IS NULL OR trim(o.cs_retention_name) = '')"];
            $params = [];
            if ($brand !== 'all') {
                $where[] = 'o.brand = ?';
                $params[] = $brand;
            }
            if ($from !== null && $from !== '') {
                $where[] = "{$day} >= ?";
                $params[] = (string) $from;
            }
            if ($to !== null && $to !== '') {
                $where[] = "{$day} <= ?";
                $params[] = (string) $to;
            }
            $whereSql = implode(' AND ', $where);

            $summary = ReadOnlyDb::selectOne(
                "SELECT COUNT(*)::int AS total_unassigned,
                        COALESCE(SUM({$gmv}), 0)::float AS total_gmv_finance
                   FROM orders o
                  WHERE {$whereSql}",
                $params
            );

            $rows = ReadOnlyDb::select(
                "SELECT o.id,
                        o.brand,
                        o.order_id,
                        o.order_at,
                        {$day} AS business_day,
                        o.cs_new_name,
                        o.cs_raw,
                        o.customer_name,
                        o.customer_phone,
                        o.product_summary,
                        o.status_order,
                        o.status_fulfillment,
                        {$gmv}::float AS gmv_finance
                   FROM orders o
                  WHERE {$whereSql}
                  ORDER BY o.order_at DESC NULLS LAST, o.id DESC
                  LIMIT ? OFFSET ?",
                [...$params, $limit, $offset]
            );

            McpAudit::record('get_unassigned_orders', $args, $started, count($rows));

            return Response::json([
                'brand' => $brand,
                'from' => $from ?: null,
                'to' => $to ?: null,
                'total_unassigned' => (int) ($summary['total_unassigned'] ?? 0),
                'total_gmv_finance' => round((float) ($summary['total_gmv_finance'] ?? 0), 2),
                'limit' => $limit,
                'offset' => $offset,
                'returned_rows' => count($rows),
                'rows' => $rows,
            ]);
        } catch (\Throwable $e) {
            McpAudit::record('get_unassigned_orders', $args, $started, null, $e->getMessage());

            return Response::error('Gagal mengambil Unassigned Orders: '.($e instanceof \PDOException ? ReadOnlyDb::pgMessage($e) : $e->getMessage()));
        }
    }

    /** @return array<string, Type> */
    public function schema(JsonSchema $schema): array
    {
        return [
            'brand' => $schema->string()->enum(['amura', 'reglow', 'all'])->description('Filter brand: amura, reglow, atau all (default: all).'),
            'from' => $schema->string()->description('Filter opsional tanggal mulai hari bisnis YYYY-MM-DD.'),
            'to' => $schema->string()->description('Filter opsional tanggal akhir hari bisnis YYYY-MM-DD.'),
            'limit' => $schema->integer()->description('Jumlah baris per halaman, 1–500 (default: 50).'),
            'offset' => $schema->integer()->description('Offset pagination (default: 0).'),
        ];
    }
}
