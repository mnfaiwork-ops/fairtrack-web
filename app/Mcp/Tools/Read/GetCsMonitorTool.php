<?php

namespace App\Mcp\Tools\Read;

use App\Mcp\Support\McpAudit;
use App\Mcp\Support\ReadOnlyDb;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\JsonSchema\Types\Type;
use Illuminate\Support\Carbon;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tool;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('get_cs_monitor')]
#[Description('Monitor performa CS retention per brand dan bulan (YYYY-MM): closing sah, GMV Finance, GMV valid, target CS, % capaian, dan jumlah return alert aktif.')]
#[IsReadOnly]
class GetCsMonitorTool extends Tool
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

            $month = (string) ($request->get('month') ?: Carbon::now('Asia/Jakarta')->format('Y-m'));
            if (! preg_match('/^\d{4}-\d{2}$/', $month)) {
                return Response::error('Parameter month harus berformat YYYY-MM.');
            }

            $csFilter = trim((string) ($request->get('cs_name') ?? ''));
            $day = ReadOnlyDb::businessDaySql('o');
            $valid = ReadOnlyDb::validOrderSql('o');
            $gmv = ReadOnlyDb::gmvFinanceSql('o');

            $params = [$brand, $month];
            $csWhere = '';
            if ($csFilter !== '') {
                $csWhere = ' AND lower(trim(o.cs_retention_name)) LIKE ?';
                $params[] = '%'.mb_strtolower($csFilter).'%';
            }

            $orderRows = ReadOnlyDb::select(
                "SELECT trim(o.cs_retention_name) AS cs_name,
                        COUNT(*)::int AS total_orders,
                        COALESCE(SUM(CASE WHEN {$valid} THEN 1 ELSE 0 END), 0)::int AS valid_orders,
                        COALESCE(SUM({$gmv}), 0)::float AS gmv_finance,
                        COALESCE(SUM(CASE WHEN {$valid} THEN {$gmv} ELSE 0 END), 0)::float AS gmv_valid
                   FROM orders o
                  WHERE o.brand = ?
                    AND substr({$day}, 1, 7) = ?
                    AND o.cs_retention_name IS NOT NULL
                    AND trim(o.cs_retention_name) <> ''{$csWhere}
                  GROUP BY lower(trim(o.cs_retention_name)), trim(o.cs_retention_name)
                  ORDER BY gmv_finance DESC",
                $params
            );

            $targetRows = ReadOnlyDb::select(
                'SELECT lower(trim(cs_name)) AS cs_key, cs_name, amount::float AS target_amount
                   FROM cs_targets
                  WHERE brand = ? AND month = ?',
                [$brand, $month]
            );
            $targets = [];
            foreach ($targetRows as $tr) {
                $targets[(string) $tr['cs_key']] = (float) $tr['target_amount'];
            }

            $alertRows = ReadOnlyDb::select(
                "SELECT lower(trim(o.cs_retention_name)) AS cs_key, COUNT(*)::int AS open_alerts
                   FROM return_alerts ra
                   JOIN orders o ON o.id = ra.order_id
                  WHERE o.brand = ?
                    AND (NOT ra.is_handled OR ra.resolution = 'returned_warehouse')
                    AND o.cs_retention_name IS NOT NULL
                    AND trim(o.cs_retention_name) <> ''
                  GROUP BY lower(trim(o.cs_retention_name))",
                [$brand]
            );
            $alerts = [];
            foreach ($alertRows as $ar) {
                $alerts[(string) $ar['cs_key']] = (int) $ar['open_alerts'];
            }

            // Gabungkan jika ada nama dengan casing berbeda.
            $merged = [];
            foreach ($orderRows as $r) {
                $key = mb_strtolower(trim((string) $r['cs_name']));
                if (! isset($merged[$key])) {
                    $merged[$key] = [
                        'cs_name' => (string) $r['cs_name'],
                        'total_orders' => 0,
                        'valid_orders' => 0,
                        'gmv_finance' => 0.0,
                        'gmv_valid' => 0.0,
                        'target_amount' => $targets[$key] ?? null,
                        'open_return_alerts' => $alerts[$key] ?? 0,
                    ];
                }
                $merged[$key]['total_orders'] += (int) $r['total_orders'];
                $merged[$key]['valid_orders'] += (int) $r['valid_orders'];
                $merged[$key]['gmv_finance'] += (float) $r['gmv_finance'];
                $merged[$key]['gmv_valid'] += (float) $r['gmv_valid'];
            }

            $list = [];
            foreach ($merged as $item) {
                $target = $item['target_amount'];
                $item['gmv_finance'] = round($item['gmv_finance'], 2);
                $item['gmv_valid'] = round($item['gmv_valid'], 2);
                $item['achievement_pct'] = ($target !== null && $target > 0)
                    ? round(($item['gmv_finance'] / $target) * 100, 2)
                    : null;
                $list[] = $item;
            }
            usort($list, fn (array $a, array $b) => $b['gmv_finance'] <=> $a['gmv_finance']);

            McpAudit::record('get_cs_monitor', $args, $started, count($list));

            return Response::json([
                'brand' => $brand,
                'month' => $month,
                'cs_count' => count($list),
                'rows' => $list,
            ]);
        } catch (\Throwable $e) {
            McpAudit::record('get_cs_monitor', $args, $started, null, $e->getMessage());

            return Response::error('Gagal mengambil Monitor CS: '.($e instanceof \PDOException ? ReadOnlyDb::pgMessage($e) : $e->getMessage()));
        }
    }

    /** @return array<string, Type> */
    public function schema(JsonSchema $schema): array
    {
        return [
            'brand' => $schema->string()->enum(['amura', 'reglow'])->description('Brand wajib: amura atau reglow.')->required(),
            'month' => $schema->string()->description('Bulan hari bisnis YYYY-MM (default: bulan berjalan WIB).'),
            'cs_name' => $schema->string()->description('Filter opsional nama CS (pencarian substring tidak peka huruf besar/kecil).'),
        ];
    }
}
