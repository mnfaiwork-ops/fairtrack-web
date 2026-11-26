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

#[Name('get_stock_snapshot')]
#[Description('Ambil snapshot stok terbaru per SKU dan gudang untuk brand tertentu. Mendukung filter SKU, gudang, dan batas stok rendah (low_stock_max).')]
#[IsReadOnly]
class GetStockSnapshotTool extends Tool
{
    public function handle(Request $request): Response
    {
        $started = microtime(true);
        $args = $request->all();

        try {
            $brand = mb_strtolower(trim((string) $request->get('brand')));
            if (! in_array($brand, ['amura', 'reglow'], true)) {
                return Response::error("Parameter brand wajib 'amura' atau 'reglow'.");
            }

            $latest = ReadOnlyDb::selectOne(
                'SELECT id, filename, snapshot_date, imported_at
                   FROM stock_imports
                  WHERE brand = ?
                  ORDER BY id DESC
                  LIMIT 1',
                [$brand]
            );

            $snapshotId = $latest['id'] ?? null;
            if (! $snapshotId) {
                $fallback = ReadOnlyDb::selectOne(
                    'SELECT snapshot_id FROM stock_snapshots WHERE brand = ? ORDER BY id DESC LIMIT 1',
                    [$brand]
                );
                $snapshotId = $fallback['snapshot_id'] ?? null;
            }

            if (! $snapshotId) {
                McpAudit::record('get_stock_snapshot', $args, $started, 0);

                return Response::json([
                    'brand' => $brand,
                    'snapshot' => null,
                    'rows' => [],
                ]);
            }

            $where = ['brand = ?', 'snapshot_id = ?'];
            $params = [$brand, $snapshotId];

            if (($sku = trim((string) ($request->get('sku') ?? ''))) !== '') {
                $where[] = 'lower(sku) LIKE ?';
                $params[] = '%'.mb_strtolower($sku).'%';
            }
            if (($wh = trim((string) ($request->get('warehouse') ?? ''))) !== '') {
                $where[] = 'lower(warehouse) LIKE ?';
                $params[] = '%'.mb_strtolower($wh).'%';
            }
            if ($request->get('low_stock_max') !== null && $request->get('low_stock_max') !== '') {
                $where[] = 'available <= ?';
                $params[] = (int) $request->get('low_stock_max');
            }

            $rows = ReadOnlyDb::select(
                'SELECT sku, product_name, variation_label, variation_value, warehouse,
                        available::int AS available, on_order::int AS on_order,
                        reserved::int AS reserved, total::int AS total
                   FROM stock_snapshots
                  WHERE '.implode(' AND ', $where).'
                  ORDER BY available ASC, sku ASC
                  LIMIT 500',
                $params
            );

            McpAudit::record('get_stock_snapshot', $args, $started, count($rows));

            return Response::json([
                'brand' => $brand,
                'snapshot' => [
                    'snapshot_id' => $snapshotId,
                    'filename' => $latest['filename'] ?? null,
                    'snapshot_date' => $latest['snapshot_date'] ?? null,
                    'imported_at' => $latest['imported_at'] ?? null,
                ],
                'row_count' => count($rows),
                'rows' => $rows,
            ]);
        } catch (\Throwable $e) {
            McpAudit::record('get_stock_snapshot', $args, $started, null, $e->getMessage());

            return Response::error('Gagal mengambil Stock Snapshot: '.($e instanceof \PDOException ? ReadOnlyDb::pgMessage($e) : $e->getMessage()));
        }
    }

    /** @return array<string, Type> */
    public function schema(JsonSchema $schema): array
    {
        return [
            'brand' => $schema->string()->enum(['amura', 'reglow'])->description('Brand wajib: amura atau reglow.')->required(),
            'sku' => $schema->string()->description('Filter opsional substring SKU.'),
            'warehouse' => $schema->string()->description('Filter opsional substring nama gudang.'),
            'low_stock_max' => $schema->integer()->description('Filter opsional hanya SKU dengan available <= angka ini.'),
        ];
    }
}
