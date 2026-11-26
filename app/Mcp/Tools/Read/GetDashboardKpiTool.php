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

#[Name('get_dashboard_kpi')]
#[Description('Ambil ringkasan KPI Dashboard FairTrack (GMV Finance, GMV valid, order sah, total order, batal, retur, target GMV, dan persentase capaian) per brand dan rentang hari bisnis (cut-off 14.00 WIB, Minggu pindah ke Senin).')]
#[IsReadOnly]
class GetDashboardKpiTool extends Tool
{
    public function handle(Request $request): Response
    {
        $started = microtime(true);
        $args = $request->all();

        try {
            $now = Carbon::now('Asia/Jakarta');
            $brand = mb_strtolower(trim((string) ($request->get('brand') ?: 'all')));
            if (! in_array($brand, ['amura', 'reglow', 'all'], true)) {
                return Response::error("Parameter brand harus 'amura', 'reglow', atau 'all'.");
            }

            $from = (string) ($request->get('from') ?: $now->copy()->startOfMonth()->format('Y-m-d'));
            $to = (string) ($request->get('to') ?: $now->format('Y-m-d'));
            if (! preg_match('/^\d{4}-\d{2}-\d{2}$/', $from) || ! preg_match('/^\d{4}-\d{2}-\d{2}$/', $to)) {
                return Response::error('Parameter from dan to harus berformat YYYY-MM-DD.');
            }

            $day = ReadOnlyDb::businessDaySql('o');
            $valid = ReadOnlyDb::validOrderSql('o');
            $cancelled = ReadOnlyDb::cancelledOrderSql('o');
            $returned = ReadOnlyDb::returnedOrderSql('o');
            $gmv = ReadOnlyDb::gmvFinanceSql('o');

            $params = [$from, $to];
            $brandWhere = '';
            if ($brand !== 'all') {
                $brandWhere = ' AND o.brand = ?';
                $params[] = $brand;
            }

            $rows = ReadOnlyDb::select(
                "SELECT o.brand,
                        COUNT(*)::int AS total_orders,
                        COALESCE(SUM(CASE WHEN {$valid} THEN 1 ELSE 0 END), 0)::int AS valid_orders,
                        COALESCE(SUM(CASE WHEN {$cancelled} THEN 1 ELSE 0 END), 0)::int AS cancelled_orders,
                        COALESCE(SUM(CASE WHEN {$returned} THEN 1 ELSE 0 END), 0)::int AS returned_orders,
                        COALESCE(SUM({$gmv}), 0)::float AS gmv_finance,
                        COALESCE(SUM(CASE WHEN {$valid} THEN {$gmv} ELSE 0 END), 0)::float AS gmv_valid
                   FROM orders o
                  WHERE {$day} >= ? AND {$day} <= ?{$brandWhere}
                  GROUP BY o.brand
                  ORDER BY o.brand",
                $params
            );

            // Ambil target GMV untuk bulan-bulan yang tercakup rentang from..to.
            $fromMonth = substr($from, 0, 7);
            $toMonth = substr($to, 0, 7);
            $targetParams = [$fromMonth, $toMonth];
            $targetBrandWhere = '';
            if ($brand !== 'all') {
                $targetBrandWhere = ' AND brand = ?';
                $targetParams[] = $brand;
            }
            $targetRows = ReadOnlyDb::select(
                "SELECT brand, COALESCE(SUM(amount), 0)::float AS target_amount
                   FROM gmv_targets
                  WHERE month >= ? AND month <= ?{$targetBrandWhere}
                  GROUP BY brand",
                $targetParams
            );
            $targetsByBrand = [];
            foreach ($targetRows as $tr) {
                $targetsByBrand[(string) $tr['brand']] = (float) $tr['target_amount'];
            }

            $byBrand = [];
            $totals = [
                'total_orders' => 0,
                'valid_orders' => 0,
                'cancelled_orders' => 0,
                'returned_orders' => 0,
                'gmv_finance' => 0.0,
                'gmv_valid' => 0.0,
                'target_gmv' => 0.0,
            ];

            foreach ($rows as $r) {
                $b = (string) $r['brand'];
                $target = $targetsByBrand[$b] ?? 0.0;
                $gmvFin = (float) $r['gmv_finance'];
                $pct = $target > 0 ? round(($gmvFin / $target) * 100, 2) : null;

                $byBrand[] = [
                    'brand' => $b,
                    'total_orders' => (int) $r['total_orders'],
                    'valid_orders' => (int) $r['valid_orders'],
                    'cancelled_orders' => (int) $r['cancelled_orders'],
                    'returned_orders' => (int) $r['returned_orders'],
                    'gmv_finance' => round($gmvFin, 2),
                    'gmv_valid' => round((float) $r['gmv_valid'], 2),
                    'target_gmv' => round($target, 2),
                    'achievement_pct' => $pct,
                ];

                $totals['total_orders'] += (int) $r['total_orders'];
                $totals['valid_orders'] += (int) $r['valid_orders'];
                $totals['cancelled_orders'] += (int) $r['cancelled_orders'];
                $totals['returned_orders'] += (int) $r['returned_orders'];
                $totals['gmv_finance'] += $gmvFin;
                $totals['gmv_valid'] += (float) $r['gmv_valid'];
                $totals['target_gmv'] += $target;
            }

            $totals['gmv_finance'] = round($totals['gmv_finance'], 2);
            $totals['gmv_valid'] = round($totals['gmv_valid'], 2);
            $totals['target_gmv'] = round($totals['target_gmv'], 2);
            $totals['achievement_pct'] = $totals['target_gmv'] > 0
                ? round(($totals['gmv_finance'] / $totals['target_gmv']) * 100, 2)
                : null;

            McpAudit::record('get_dashboard_kpi', $args, $started, count($byBrand));

            return Response::json([
                'brand' => $brand,
                'period' => ['from' => $from, 'to' => $to, 'timezone' => 'Asia/Jakarta', 'business_day_cutoff' => '14:00 WIB'],
                'totals' => $totals,
                'by_brand' => $byBrand,
            ]);
        } catch (\Throwable $e) {
            McpAudit::record('get_dashboard_kpi', $args, $started, null, $e->getMessage());

            return Response::error('Gagal mengambil KPI Dashboard: '.($e instanceof \PDOException ? ReadOnlyDb::pgMessage($e) : $e->getMessage()));
        }
    }

    /** @return array<string, Type> */
    public function schema(JsonSchema $schema): array
    {
        return [
            'brand' => $schema->string()->enum(['amura', 'reglow', 'all'])->description('Filter brand: amura, reglow, atau all (default: all).'),
            'from' => $schema->string()->description('Tanggal mulai hari bisnis YYYY-MM-DD (default: awal bulan ini WIB).'),
            'to' => $schema->string()->description('Tanggal akhir hari bisnis YYYY-MM-DD (default: hari ini WIB).'),
        ];
    }
}
