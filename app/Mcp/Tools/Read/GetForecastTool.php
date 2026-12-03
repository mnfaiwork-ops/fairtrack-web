<?php

namespace App\Mcp\Tools\Read;

use App\Mcp\Support\McpAudit;
use App\Mcp\Support\ReadOnlyDb;
use App\Support\ForecastEngine;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\JsonSchema\Types\Type;
use Illuminate\Support\Carbon;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tool;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('get_forecast')]
#[Description('Proyeksi GMV akhir bulan (EOM) memakai model Hybrid Historis (pola kumulatif 3 bulan sebelumnya + bobot hari kerja Senin–Sabtu, Minggu libur) atau Regresi Linear, lengkap dengan rentang estimasi, kebutuhan harian, % target, dan proyeksi per CS.')]
#[IsReadOnly]
class GetForecastTool extends Tool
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

            $now = Carbon::now('Asia/Jakarta');
            $month = trim((string) ($request->get('month') ?? ''));
            if ($month === '') {
                $month = $now->format('Y-m');
            }
            if (! preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', $month)) {
                return Response::error("Parameter month harus berformat YYYY-MM (contoh: {$now->format('Y-m')}).");
            }

            $method = mb_strtolower(trim((string) ($request->get('method') ?? 'hybrid')));
            if (! in_array($method, ['hybrid', 'linear'], true)) {
                return Response::error("Parameter method wajib 'hybrid' atau 'linear'.");
            }

            $basis = mb_strtolower(trim((string) ($request->get('basis') ?? 'net')));
            if (! in_array($basis, ['net', 'gross'], true)) {
                return Response::error("Parameter basis wajib 'net' atau 'gross'.");
            }

            $scope = mb_strtolower(trim((string) ($request->get('scope') ?? 'retention')));
            if (! in_array($scope, ['retention', 'repeat', 'brand'], true)) {
                return Response::error("Parameter scope wajib 'retention', 'repeat', atau 'brand'.");
            }

            $includeCs = $request->get('include_cs');
            $includeCs = $includeCs === null ? true : (bool) $includeCs;

            $daySql = ReadOnlyDb::businessDaySql('o');
            $validSql = ReadOnlyDb::validOrderSql('o');
            $gmvSql = ReadOnlyDb::gmvFinanceSql('o');

            $clauses = ['o.brand = ?'];
            if ($basis === 'net') {
                $clauses[] = $validSql;
            }
            if ($scope === 'retention') {
                $clauses[] = "NULLIF(TRIM(COALESCE(o.cs_retention_name, '')), '') IS NOT NULL";
            } elseif ($scope === 'repeat') {
                $clauses[] = "UPPER(COALESCE(o.leads, '')) = 'REPEAT'";
            }
            $whereBase = implode(' AND ', $clauses);

            $prevMonths = ForecastEngine::prevYearMonths($month, 3);
            $startDate = ($method === 'hybrid' ? $prevMonths[0] : $month).'-01';
            $endDate = Carbon::createFromFormat('Y-m-d', $month.'-01', 'Asia/Jakarta')->endOfMonth()->format('Y-m-d');

            $rows = ReadOnlyDb::select(
                "SELECT substr({$daySql}, 1, 7) AS ym,
                        CAST(substr({$daySql}, 9, 2) AS INTEGER) AS day,
                        COALESCE(SUM({$gmvSql}), 0)::float AS gmv
                   FROM orders o
                  WHERE {$whereBase}
                    AND {$daySql} >= ?
                    AND {$daySql} <= ?
                  GROUP BY 1, 2
                  ORDER BY 1 ASC, 2 ASC",
                [$brand, $startDate, $endDate]
            );

            $grouped = [];
            foreach ($rows as $r) {
                $ym = (string) $r['ym'];
                $grouped[$ym][] = [
                    'day' => (int) $r['day'],
                    'gmv' => (float) $r['gmv'],
                ];
            }

            $targetRows = ReadOnlyDb::select(
                'SELECT amount::float AS amount FROM gmv_targets WHERE brand = ? AND month = ? LIMIT 1',
                [$brand, $month]
            );
            $targetGmv = isset($targetRows[0]['amount']) ? (float) $targetRows[0]['amount'] : 0.0;

            $daysElapsed = ForecastEngine::businessDaysElapsed($month, $now);
            $currentDaily = $grouped[$month] ?? [];

            if ($method === 'linear') {
                $forecast = ForecastEngine::buildLinear($month, $currentDaily, $daysElapsed, $targetGmv);
            } else {
                $historyMonths = [];
                foreach ($prevMonths as $pm) {
                    if (! empty($grouped[$pm])) {
                        $historyMonths[] = ['yearMonth' => $pm, 'daily' => $grouped[$pm]];
                    }
                }
                $forecast = ForecastEngine::buildHybrid($month, $currentDaily, $historyMonths, $daysElapsed, $targetGmv);
            }

            $payload = [
                'brand' => $brand,
                'month' => $month,
                'basis' => $basis,
                'scope' => $scope,
                'as_of_wib' => $now->format('Y-m-d H:i:s'),
                'forecast' => $forecast,
            ];

            if ($includeCs && ($forecast['ok'] ?? false)) {
                $csRows = ReadOnlyDb::select(
                    "SELECT o.cs_retention_name AS cs,
                            COALESCE(SUM({$gmvSql}), 0)::float AS gmv
                       FROM orders o
                      WHERE {$whereBase}
                        AND {$daySql} >= ?
                        AND {$daySql} <= ?
                        AND NULLIF(TRIM(COALESCE(o.cs_retention_name, '')), '') IS NOT NULL
                      GROUP BY o.cs_retention_name
                      ORDER BY gmv DESC",
                    [$brand, $month.'-01', $endDate]
                );

                $csTargets = [];
                foreach (ReadOnlyDb::select(
                    'SELECT cs_name, amount::float AS amount FROM cs_targets WHERE brand = ? AND month = ?',
                    [$brand, $month]
                ) as $tr) {
                    $csTargets[(string) $tr['cs_name']] = (float) $tr['amount'];
                }

                $denom = max(1, (int) $forecast['days_elapsed']);
                $daysInMonth = (int) $forecast['days_in_month'];
                $csForecast = [];
                foreach ($csRows as $cr) {
                    $cs = (string) $cr['cs'];
                    $cur = (float) $cr['gmv'];
                    $proj = ($cur / $denom) * $daysInMonth;
                    $tgt = $csTargets[$cs] ?? 0.0;
                    $csForecast[] = [
                        'cs' => $cs,
                        'current_gmv' => round($cur, 2),
                        'projected_eom_gmv' => round($proj, 2),
                        'target_gmv' => round($tgt, 2),
                        'pct_of_target' => $tgt > 0 ? round(($proj / $tgt) * 100.0, 2) : null,
                    ];
                }
                $payload['cs_forecast'] = $csForecast;
            }

            McpAudit::record('get_forecast', $args, $started, count($rows));

            return Response::json($payload);
        } catch (\Throwable $e) {
            McpAudit::record('get_forecast', $args, $started, null, $e->getMessage());

            return Response::error('Gagal menghitung forecast: '.($e instanceof \PDOException ? ReadOnlyDb::pgMessage($e) : $e->getMessage()));
        }
    }

    /** @return array<string, Type> */
    public function schema(JsonSchema $schema): array
    {
        return [
            'brand' => $schema->string()->enum(['amura', 'reglow'])->description('Brand wajib: amura atau reglow.')->required(),
            'month' => $schema->string()->description('Bulan format YYYY-MM (default: bulan berjalan WIB).'),
            'method' => $schema->string()->enum(['hybrid', 'linear'])->description('Metode proyeksi: hybrid (default, pola 3 bulan + bobot hari kerja) atau linear (regresi kumulatif).'),
            'basis' => $schema->string()->enum(['net', 'gross'])->description('net (default, tanpa cancel/retur) atau gross.'),
            'scope' => $schema->string()->enum(['retention', 'repeat', 'brand'])->description('retention (default, Tim Repeat), repeat (leads=REPEAT), atau brand (semua order).'),
            'include_cs' => $schema->boolean()->description('Sertakan proyeksi per CS (default: true).'),
        ];
    }
}
