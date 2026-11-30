<?php

namespace App\Mcp\Tools\Read;

use App\Mcp\Support\McpAudit;
use App\Mcp\Support\ReadOnlyDb;
use App\Support\BusinessDays;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\JsonSchema\Types\Type;
use Illuminate\Support\Carbon;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tool;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('get_mom_runrate')]
#[Description('Tren bulanan (MoM) GMV Finance, order sah, target bulanan, pertumbuhan MoM %, dan proyeksi runrate bulan berjalan untuk brand tertentu. days_elapsed dan days_in_month dihitung dalam hari kerja Senin-Sabtu.')]
#[IsReadOnly]
class GetMomRunrateTool extends Tool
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

            $months = max(1, min(12, (int) ($request->get('months') ?? 3)));
            $now = Carbon::now('Asia/Jakarta');
            $currentMonth = $now->format('Y-m');
            $startMonth = $now->copy()->startOfMonth()->subMonths($months - 1)->format('Y-m');

            $day = ReadOnlyDb::businessDaySql('o');
            $valid = ReadOnlyDb::validOrderSql('o');
            $gmv = ReadOnlyDb::gmvFinanceSql('o');

            $rows = ReadOnlyDb::select(
                "SELECT substr({$day}, 1, 7) AS month,
                        COUNT(*)::int AS total_orders,
                        COALESCE(SUM(CASE WHEN {$valid} THEN 1 ELSE 0 END), 0)::int AS valid_orders,
                        COALESCE(SUM({$gmv}), 0)::float AS gmv_finance,
                        COALESCE(SUM(CASE WHEN {$valid} THEN {$gmv} ELSE 0 END), 0)::float AS gmv_valid
                   FROM orders o
                  WHERE o.brand = ?
                    AND substr({$day}, 1, 7) >= ?
                    AND substr({$day}, 1, 7) <= ?
                  GROUP BY 1
                  ORDER BY 1 ASC",
                [$brand, $startMonth, $currentMonth]
            );

            $targetRows = ReadOnlyDb::select(
                'SELECT month, amount::float AS target_amount
                   FROM gmv_targets
                  WHERE brand = ? AND month >= ? AND month <= ?',
                [$brand, $startMonth, $currentMonth]
            );
            $targets = [];
            foreach ($targetRows as $tr) {
                $targets[(string) $tr['month']] = (float) $tr['target_amount'];
            }

            // Hari kerja Senin-Sabtu, sama dengan Runrate di web (Minggu dibukukan ke Senin).
            $daysElapsed = max(1, BusinessDays::elapsedThrough($now));
            $daysInMonth = BusinessDays::inMonth($now);

            $series = [];
            $prevGmv = null;
            foreach ($rows as $r) {
                $m = (string) $r['month'];
                $gmvFin = round((float) $r['gmv_finance'], 2);
                $target = $targets[$m] ?? null;
                $momPct = ($prevGmv !== null && $prevGmv > 0)
                    ? round((($gmvFin - $prevGmv) / $prevGmv) * 100, 2)
                    : null;

                $entry = [
                    'month' => $m,
                    'total_orders' => (int) $r['total_orders'],
                    'valid_orders' => (int) $r['valid_orders'],
                    'gmv_finance' => $gmvFin,
                    'gmv_valid' => round((float) $r['gmv_valid'], 2),
                    'target_gmv' => $target !== null ? round($target, 2) : null,
                    'achievement_pct' => ($target !== null && $target > 0) ? round(($gmvFin / $target) * 100, 2) : null,
                    'mom_growth_pct' => $momPct,
                ];

                if ($m === $currentMonth) {
                    $projected = round(($gmvFin / $daysElapsed) * $daysInMonth, 2);
                    $entry['runrate_projected_gmv'] = $projected;
                    $entry['runrate_projected_pct'] = ($target !== null && $target > 0)
                        ? round(($projected / $target) * 100, 2)
                        : null;
                    $entry['days_elapsed'] = $daysElapsed;
                    $entry['days_in_month'] = $daysInMonth;
                }

                $series[] = $entry;
                $prevGmv = $gmvFin;
            }

            McpAudit::record('get_mom_runrate', $args, $started, count($series));

            return Response::json([
                'brand' => $brand,
                'months_requested' => $months,
                'as_of_wib' => $now->format('Y-m-d H:i:s'),
                'series' => $series,
            ]);
        } catch (\Throwable $e) {
            McpAudit::record('get_mom_runrate', $args, $started, null, $e->getMessage());

            return Response::error('Gagal mengambil MoM & Runrate: '.($e instanceof \PDOException ? ReadOnlyDb::pgMessage($e) : $e->getMessage()));
        }
    }

    /** @return array<string, Type> */
    public function schema(JsonSchema $schema): array
    {
        return [
            'brand' => $schema->string()->enum(['amura', 'reglow'])->description('Brand wajib: amura atau reglow.')->required(),
            'months' => $schema->integer()->description('Jumlah bulan terakhir yang dihitung, 1–12 (default: 3).'),
        ];
    }
}
