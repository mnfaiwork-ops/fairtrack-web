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

#[Name('get_return_alerts')]
#[Description('Daftar dan ringkasan Return Alert per brand (termasuk nomor HP customer utuh tanpa masking). Mendukung filter status (unhandled/handled/all) dan pagination sampai 500 baris per panggilan.')]
#[IsReadOnly]
class GetReturnAlertsTool extends Tool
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

            $status = mb_strtolower(trim((string) ($request->get('status') ?: 'unhandled')));
            if (! in_array($status, ['unhandled', 'handled', 'all'], true)) {
                return Response::error("Parameter status harus 'unhandled', 'handled', atau 'all'.");
            }

            $limit = max(1, min(self::MAX_LIMIT, (int) ($request->get('limit') ?? 50)));
            $offset = max(0, (int) ($request->get('offset') ?? 0));

            $where = ['1=1'];
            $params = [];
            if ($brand !== 'all') {
                $where[] = 'o.brand = ?';
                $params[] = $brand;
            }
            if ($status === 'unhandled') {
                $where[] = 'NOT ra.is_handled';
            } elseif ($status === 'handled') {
                $where[] = 'ra.is_handled';
            }
            $whereSql = implode(' AND ', $where);

            $summary = ReadOnlyDb::selectOne(
                "SELECT COUNT(*)::int AS total_alerts,
                        COALESCE(SUM(o.total), 0)::float AS total_at_risk_value
                   FROM return_alerts ra
                   JOIN orders o ON o.id = ra.order_id
                  WHERE {$whereSql}",
                $params
            );

            $rows = ReadOnlyDb::select(
                "SELECT ra.id,
                        o.brand,
                        o.order_id,
                        o.awb,
                        o.courier,
                        o.order_at,
                        o.cs_retention_name,
                        o.customer_name,
                        o.customer_phone,
                        o.total::float AS order_total,
                        ra.category,
                        ra.reason_return,
                        ra.is_handled,
                        ra.resolution,
                        ra.handling_note,
                        ra.handled_by,
                        ra.detected_at,
                        ra.handled_at
                   FROM return_alerts ra
                   JOIN orders o ON o.id = ra.order_id
                  WHERE {$whereSql}
                  ORDER BY ra.detected_at DESC NULLS LAST, ra.id DESC
                  LIMIT ? OFFSET ?",
                [...$params, $limit, $offset]
            );

            McpAudit::record('get_return_alerts', $args, $started, count($rows));

            return Response::json([
                'brand' => $brand,
                'status' => $status,
                'total_alerts' => (int) ($summary['total_alerts'] ?? 0),
                'total_at_risk_value' => round((float) ($summary['total_at_risk_value'] ?? 0), 2),
                'limit' => $limit,
                'offset' => $offset,
                'returned_rows' => count($rows),
                'rows' => $rows,
            ]);
        } catch (\Throwable $e) {
            McpAudit::record('get_return_alerts', $args, $started, null, $e->getMessage());

            return Response::error('Gagal mengambil Return Alerts: '.($e instanceof \PDOException ? ReadOnlyDb::pgMessage($e) : $e->getMessage()));
        }
    }

    /** @return array<string, Type> */
    public function schema(JsonSchema $schema): array
    {
        return [
            'brand' => $schema->string()->enum(['amura', 'reglow', 'all'])->description('Filter brand: amura, reglow, atau all (default: all).'),
            'status' => $schema->string()->enum(['unhandled', 'handled', 'all'])->description('Status alert: unhandled, handled, atau all (default: unhandled).'),
            'limit' => $schema->integer()->description('Jumlah baris per halaman, 1–500 (default: 50).'),
            'offset' => $schema->integer()->description('Offset pagination (default: 0).'),
        ];
    }
}
