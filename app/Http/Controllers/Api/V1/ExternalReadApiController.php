<?php

namespace App\Http\Controllers\Api\V1;

use App\Everpro\EverproCsvExporter;
use App\Http\Controllers\Controller;
use App\Mcp\Support\ReadOnlyDb;
use App\Models\ApiToken;
use App\Support\BusinessDays;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

/**
 * REST API Eksternal v1 (/api/v1) — Read-Only.
 * Semua query dieksekusi lewat koneksi pgsql_lead_ro (role fairtrack_lead_ro, SET TRANSACTION READ ONLY, timeout 20s).
 * Nomor HP customer dikembalikan utuh tanpa masking sesuai aturan bisnis FairTrack.
 */
class ExternalReadApiController extends Controller
{
    public const DEFAULT_LIMIT = 100;

    public const MAX_LIMIT = 500;

    public function me(Request $request): JsonResponse
    {
        /** @var ApiToken $token */
        $token = $request->attributes->get('api_token');
        $user = $request->user();

        return response()->json([
            'token' => [
                'id' => $token->id,
                'name' => $token->name,
                'scopes' => $token->scopes ?? [],
                'brand_scope' => $token->brand_scope,
                'rate_limit_per_minute' => $token->rate_limit,
                'allowed_ips' => $token->allowed_ips,
                'expires_at' => $token->expires_at?->setTimezone('Asia/Jakarta')->toIso8601String(),
            ],
            'user' => [
                'username' => $user->username,
                'display_name' => $user->display_name,
                'role' => $user->role,
            ],
            'server_time_wib' => Carbon::now('Asia/Jakarta')->toIso8601String(),
        ]);
    }

    public function dashboardKpi(Request $request): JsonResponse
    {
        $now = Carbon::now('Asia/Jakarta');
        $data = $request->validate([
            'brand' => ['nullable', 'in:amura,reglow,all'],
            'from' => ['nullable', 'date_format:Y-m-d'],
            'to' => ['nullable', 'date_format:Y-m-d'],
        ]);

        $brand = $this->resolveOptionalBrand($request, $data['brand'] ?? 'all');
        $from = $data['from'] ?? $now->copy()->startOfMonth()->format('Y-m-d');
        $to = $data['to'] ?? $now->format('Y-m-d');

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
            $byBrand[] = [
                'brand' => $b,
                'total_orders' => (int) $r['total_orders'],
                'valid_orders' => (int) $r['valid_orders'],
                'cancelled_orders' => (int) $r['cancelled_orders'],
                'returned_orders' => (int) $r['returned_orders'],
                'gmv_finance' => round($gmvFin, 2),
                'gmv_valid' => round((float) $r['gmv_valid'], 2),
                'target_gmv' => round($target, 2),
                'achievement_pct' => $target > 0 ? round(($gmvFin / $target) * 100, 2) : null,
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

        return response()->json([
            'brand' => $brand,
            'period' => ['from' => $from, 'to' => $to, 'timezone' => 'Asia/Jakarta', 'business_day_cutoff' => '14:00 WIB'],
            'totals' => $totals,
            'by_brand' => $byBrand,
        ]);
    }

    public function momRunrate(Request $request): JsonResponse
    {
        $brand = $this->resolveRequiredBrand($request);
        $data = $request->validate([
            'months' => ['nullable', 'integer', 'min:1', 'max:12'],
        ]);

        $months = (int) ($data['months'] ?? 3);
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
            $entry = [
                'month' => $m,
                'total_orders' => (int) $r['total_orders'],
                'valid_orders' => (int) $r['valid_orders'],
                'gmv_finance' => $gmvFin,
                'gmv_valid' => round((float) $r['gmv_valid'], 2),
                'target_gmv' => $target !== null ? round($target, 2) : null,
                'achievement_pct' => ($target !== null && $target > 0) ? round(($gmvFin / $target) * 100, 2) : null,
                'mom_growth_pct' => ($prevGmv !== null && $prevGmv > 0) ? round((($gmvFin - $prevGmv) / $prevGmv) * 100, 2) : null,
            ];
            if ($m === $currentMonth) {
                $projected = round(($gmvFin / $daysElapsed) * $daysInMonth, 2);
                $entry['runrate_projected_gmv'] = $projected;
                $entry['runrate_projected_pct'] = ($target !== null && $target > 0) ? round(($projected / $target) * 100, 2) : null;
                $entry['days_elapsed'] = $daysElapsed;
                $entry['days_in_month'] = $daysInMonth;
            }
            $series[] = $entry;
            $prevGmv = $gmvFin;
        }

        return response()->json([
            'brand' => $brand,
            'months_requested' => $months,
            'as_of_wib' => $now->format('Y-m-d H:i:s'),
            'series' => $series,
        ]);
    }

    public function csMonitor(Request $request): JsonResponse
    {
        $brand = $this->resolveRequiredBrand($request);
        $data = $request->validate([
            'month' => ['nullable', 'regex:/^\d{4}-\d{2}$/'],
            'cs_name' => ['nullable', 'string', 'max:120'],
        ]);

        $month = $data['month'] ?? Carbon::now('Asia/Jakarta')->format('Y-m');
        $csFilter = trim((string) ($data['cs_name'] ?? ''));

        $day = ReadOnlyDb::businessDaySql('o');
        $valid = ReadOnlyDb::validOrderSql('o');
        $gmv = ReadOnlyDb::gmvFinanceSql('o');

        $params = [$brand, $month];
        $csWhere = '';
        if ($csFilter !== '') {
            $csWhere = ' AND lower(trim(o.cs_retention_name)) LIKE ?';
            $params[] = '%'.self::escapeLike(mb_strtolower($csFilter)).'%';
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
            'SELECT lower(trim(cs_name)) AS cs_key, amount::float AS target_amount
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

        return response()->json([
            'brand' => $brand,
            'month' => $month,
            'cs_count' => count($list),
            'rows' => $list,
        ]);
    }

    public function rfmCltvSummary(Request $request): JsonResponse
    {
        $brand = $this->resolveRequiredBrand($request);

        $rfmRows = ReadOnlyDb::select(
            "SELECT COALESCE(NULLIF(trim(rfm_segment), ''), '(unclassified)') AS segment,
                    COUNT(*)::int AS customer_count,
                    COALESCE(SUM(total_spend), 0)::float AS total_spend,
                    COALESCE(AVG(total_orders), 0)::float AS avg_orders
               FROM customers
              WHERE brand = ?
              GROUP BY 1
              ORDER BY customer_count DESC",
            [$brand]
        );

        $cltvRows = ReadOnlyDb::select(
            "SELECT COALESCE(NULLIF(trim(status), ''), '(unknown)') AS status,
                    COUNT(*)::int AS customer_count,
                    COALESCE(AVG(cltv_12m), 0)::float AS avg_cltv_12m,
                    COALESCE(SUM(cltv_to_date), 0)::float AS sum_cltv_to_date,
                    COALESCE(AVG(aov), 0)::float AS avg_aov,
                    MAX(as_of) AS as_of
               FROM customer_cltv
              WHERE brand = ?
              GROUP BY 1
              ORDER BY customer_count DESC",
            [$brand]
        );

        return response()->json([
            'brand' => $brand,
            'rfm_segments' => array_map(fn (array $r) => [
                'segment' => $r['segment'],
                'customer_count' => (int) $r['customer_count'],
                'total_spend' => round((float) $r['total_spend'], 2),
                'avg_orders' => round((float) $r['avg_orders'], 2),
            ], $rfmRows),
            'cltv_statuses' => array_map(fn (array $r) => [
                'status' => $r['status'],
                'customer_count' => (int) $r['customer_count'],
                'avg_cltv_12m' => round((float) $r['avg_cltv_12m'], 2),
                'sum_cltv_to_date' => round((float) $r['sum_cltv_to_date'], 2),
                'avg_aov' => round((float) $r['avg_aov'], 2),
                'as_of' => $r['as_of'],
            ], $cltvRows),
        ]);
    }

    public function orders(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['nullable', 'in:amura,reglow,all'],
            'from' => ['nullable', 'date_format:Y-m-d'],
            'to' => ['nullable', 'date_format:Y-m-d'],
            'status' => ['nullable', 'in:all,valid,cancelled,returned'],
            'cs_name' => ['nullable', 'string', 'max:120'],
            'customer_phone' => ['nullable', 'string', 'max:50'],
            'q' => ['nullable', 'string', 'max:200'],
            'limit' => ['nullable', 'integer', 'min:1', 'max:'.self::MAX_LIMIT],
            'offset' => ['nullable', 'integer', 'min:0'],
        ]);

        $brand = $this->resolveOptionalBrand($request, $data['brand'] ?? 'all');
        $status = $data['status'] ?? 'all';
        $limit = (int) ($data['limit'] ?? self::DEFAULT_LIMIT);
        $offset = (int) ($data['offset'] ?? 0);

        $day = ReadOnlyDb::businessDaySql('o');
        $gmv = ReadOnlyDb::gmvFinanceSql('o');

        $where = ['1=1'];
        $params = [];
        if ($brand !== 'all') {
            $where[] = 'o.brand = ?';
            $params[] = $brand;
        }
        if (! empty($data['from'])) {
            $where[] = "{$day} >= ?";
            $params[] = $data['from'];
        }
        if (! empty($data['to'])) {
            $where[] = "{$day} <= ?";
            $params[] = $data['to'];
        }
        if ($status === 'valid') {
            $where[] = '('.ReadOnlyDb::validOrderSql('o').')';
        } elseif ($status === 'cancelled') {
            $where[] = '('.ReadOnlyDb::cancelledOrderSql('o').')';
        } elseif ($status === 'returned') {
            $where[] = '('.ReadOnlyDb::returnedOrderSql('o').')';
        }
        if (($cs = trim((string) ($data['cs_name'] ?? ''))) !== '') {
            $where[] = 'o.cs_retention_name ILIKE ?';
            $params[] = '%'.self::escapeLike($cs).'%';
        }
        if (($phone = trim((string) ($data['customer_phone'] ?? ''))) !== '') {
            $where[] = 'o.customer_phone LIKE ?';
            $params[] = '%'.self::escapeLike($phone).'%';
        }
        if (($q = trim((string) ($data['q'] ?? ''))) !== '') {
            $like = '%'.self::escapeLike($q).'%';
            $where[] = '(o.order_id ILIKE ? OR o.reference_no ILIKE ? OR o.awb ILIKE ? OR o.customer_name ILIKE ? OR o.customer_phone LIKE ?)';
            array_push($params, $like, $like, $like, $like, $like);
        }

        $whereSql = implode(' AND ', $where);
        $total = (int) (ReadOnlyDb::selectOne("SELECT COUNT(*)::int AS n FROM orders o WHERE {$whereSql}", $params)['n'] ?? 0);

        $rows = ReadOnlyDb::select(
            "SELECT o.id,
                    o.order_id,
                    o.reference_no,
                    o.brand,
                    to_char(o.order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS order_at,
                    {$day} AS business_day,
                    o.leads,
                    o.cs_new_name,
                    o.cs_retention_name,
                    o.customer_id,
                    o.customer_name,
                    o.customer_phone,
                    o.customer_district,
                    o.product_summary,
                    o.qty,
                    o.total::float AS total,
                    o.shipping_fee::float AS shipping_fee,
                    o.cod_fee::float AS cod_fee,
                    o.discount::float AS discount,
                    {$gmv}::float AS gmv_finance,
                    o.payment_method,
                    o.courier,
                    o.awb,
                    o.status_order,
                    o.status_fulfillment
               FROM orders o
              WHERE {$whereSql}
              ORDER BY o.order_at DESC NULLS LAST, o.id DESC
              LIMIT ? OFFSET ?",
            [...$params, $limit, $offset]
        );

        $hasMore = ($offset + count($rows)) < $total;

        return response()->json([
            'brand' => $brand,
            'total' => $total,
            'limit' => $limit,
            'offset' => $offset,
            'returned_rows' => count($rows),
            'has_more' => $hasMore,
            'next_offset' => $hasMore ? $offset + $limit : null,
            'rows' => $rows,
        ]);
    }

    public function unassignedOrders(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['nullable', 'in:amura,reglow,all'],
            'from' => ['nullable', 'date_format:Y-m-d'],
            'to' => ['nullable', 'date_format:Y-m-d'],
            'limit' => ['nullable', 'integer', 'min:1', 'max:'.self::MAX_LIMIT],
            'offset' => ['nullable', 'integer', 'min:0'],
        ]);

        $brand = $this->resolveOptionalBrand($request, $data['brand'] ?? 'all');
        $limit = (int) ($data['limit'] ?? self::DEFAULT_LIMIT);
        $offset = (int) ($data['offset'] ?? 0);

        $day = ReadOnlyDb::businessDaySql('o');
        $gmv = ReadOnlyDb::gmvFinanceSql('o');

        $where = ["(o.cs_retention_name IS NULL OR trim(o.cs_retention_name) = '')"];
        $params = [];
        if ($brand !== 'all') {
            $where[] = 'o.brand = ?';
            $params[] = $brand;
        }
        if (! empty($data['from'])) {
            $where[] = "{$day} >= ?";
            $params[] = $data['from'];
        }
        if (! empty($data['to'])) {
            $where[] = "{$day} <= ?";
            $params[] = $data['to'];
        }
        $whereSql = implode(' AND ', $where);

        $summary = ReadOnlyDb::selectOne(
            "SELECT COUNT(*)::int AS total_unassigned,
                    COALESCE(SUM({$gmv}), 0)::float AS total_gmv_finance
               FROM orders o
              WHERE {$whereSql}",
            $params
        );
        $total = (int) ($summary['total_unassigned'] ?? 0);

        $rows = ReadOnlyDb::select(
            "SELECT o.id,
                    o.brand,
                    o.order_id,
                    to_char(o.order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS order_at,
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

        $hasMore = ($offset + count($rows)) < $total;

        return response()->json([
            'brand' => $brand,
            'from' => $data['from'] ?? null,
            'to' => $data['to'] ?? null,
            'total_unassigned' => $total,
            'total_gmv_finance' => round((float) ($summary['total_gmv_finance'] ?? 0), 2),
            'limit' => $limit,
            'offset' => $offset,
            'returned_rows' => count($rows),
            'has_more' => $hasMore,
            'next_offset' => $hasMore ? $offset + $limit : null,
            'rows' => $rows,
        ]);
    }

    public function customers(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['nullable', 'in:amura,reglow,all'],
            'rfm_segment' => ['nullable', 'string', 'max:100'],
            'customer_phone' => ['nullable', 'string', 'max:50'],
            'q' => ['nullable', 'string', 'max:200'],
            'limit' => ['nullable', 'integer', 'min:1', 'max:'.self::MAX_LIMIT],
            'offset' => ['nullable', 'integer', 'min:0'],
        ]);

        $brand = $this->resolveOptionalBrand($request, $data['brand'] ?? 'all');
        $limit = (int) ($data['limit'] ?? self::DEFAULT_LIMIT);
        $offset = (int) ($data['offset'] ?? 0);

        $where = ['1=1'];
        $params = [];
        if ($brand !== 'all') {
            $where[] = 'c.brand = ?';
            $params[] = $brand;
        }
        if (($seg = trim((string) ($data['rfm_segment'] ?? ''))) !== '') {
            $where[] = 'c.rfm_segment = ?';
            $params[] = $seg;
        }
        if (($phone = trim((string) ($data['customer_phone'] ?? ''))) !== '') {
            $where[] = 'c.customer_phone LIKE ?';
            $params[] = '%'.self::escapeLike($phone).'%';
        }
        if (($q = trim((string) ($data['q'] ?? ''))) !== '') {
            $like = '%'.self::escapeLike($q).'%';
            $where[] = '(c.customer_name ILIKE ? OR c.customer_phone LIKE ? OR c.customer_district ILIKE ?)';
            array_push($params, $like, $like, $like);
        }

        $whereSql = implode(' AND ', $where);
        $total = (int) (ReadOnlyDb::selectOne("SELECT COUNT(*)::int AS n FROM customers c WHERE {$whereSql}", $params)['n'] ?? 0);

        $rows = ReadOnlyDb::select(
            "SELECT c.id,
                    c.brand,
                    c.customer_name,
                    c.customer_phone,
                    c.customer_address,
                    c.customer_district,
                    c.total_orders::int AS total_orders,
                    c.total_spend::float AS total_spend,
                    c.rfm_r,
                    c.rfm_f,
                    c.rfm_m,
                    c.rfm_segment,
                    to_char(c.first_order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS first_order_at,
                    to_char(c.last_order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS last_order_at,
                    to_char(c.last_followup_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS last_followup_at,
                    c.last_followup_channel,
                    to_char(c.last_closing_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS last_closing_at
               FROM customers c
              WHERE {$whereSql}
              ORDER BY c.total_spend DESC NULLS LAST, c.id DESC
              LIMIT ? OFFSET ?",
            [...$params, $limit, $offset]
        );

        $hasMore = ($offset + count($rows)) < $total;

        return response()->json([
            'brand' => $brand,
            'total' => $total,
            'limit' => $limit,
            'offset' => $offset,
            'returned_rows' => count($rows),
            'has_more' => $hasMore,
            'next_offset' => $hasMore ? $offset + $limit : null,
            'rows' => $rows,
        ]);
    }

    public function returnAlerts(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['nullable', 'in:amura,reglow,all'],
            'status' => ['nullable', 'in:unhandled,handled,all'],
            'limit' => ['nullable', 'integer', 'min:1', 'max:'.self::MAX_LIMIT],
            'offset' => ['nullable', 'integer', 'min:0'],
        ]);

        $brand = $this->resolveOptionalBrand($request, $data['brand'] ?? 'all');
        $status = $data['status'] ?? 'unhandled';
        $limit = (int) ($data['limit'] ?? self::DEFAULT_LIMIT);
        $offset = (int) ($data['offset'] ?? 0);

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
        $total = (int) ($summary['total_alerts'] ?? 0);

        $rows = ReadOnlyDb::select(
            "SELECT ra.id,
                    o.brand,
                    o.order_id,
                    o.awb,
                    o.courier,
                    to_char(o.order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS order_at,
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
                    to_char(ra.detected_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS detected_at,
                    to_char(ra.handled_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS handled_at
               FROM return_alerts ra
               JOIN orders o ON o.id = ra.order_id
              WHERE {$whereSql}
              ORDER BY ra.detected_at DESC NULLS LAST, ra.id DESC
              LIMIT ? OFFSET ?",
            [...$params, $limit, $offset]
        );

        $hasMore = ($offset + count($rows)) < $total;

        return response()->json([
            'brand' => $brand,
            'status' => $status,
            'total_alerts' => $total,
            'total_at_risk_value' => round((float) ($summary['total_at_risk_value'] ?? 0), 2),
            'limit' => $limit,
            'offset' => $offset,
            'returned_rows' => count($rows),
            'has_more' => $hasMore,
            'next_offset' => $hasMore ? $offset + $limit : null,
            'rows' => $rows,
        ]);
    }

    public function stockSnapshot(Request $request): JsonResponse
    {
        $brand = $this->resolveRequiredBrand($request);
        $data = $request->validate([
            'sku' => ['nullable', 'string', 'max:120'],
            'warehouse' => ['nullable', 'string', 'max:120'],
            'low_stock_max' => ['nullable', 'integer'],
        ]);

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
            return response()->json([
                'brand' => $brand,
                'snapshot' => null,
                'row_count' => 0,
                'rows' => [],
            ]);
        }

        $where = ['brand = ?', 'snapshot_id = ?'];
        $params = [$brand, $snapshotId];

        if (($sku = trim((string) ($data['sku'] ?? ''))) !== '') {
            $where[] = 'lower(sku) LIKE ?';
            $params[] = '%'.self::escapeLike(mb_strtolower($sku)).'%';
        }
        if (($wh = trim((string) ($data['warehouse'] ?? ''))) !== '') {
            $where[] = 'lower(warehouse) LIKE ?';
            $params[] = '%'.self::escapeLike(mb_strtolower($wh)).'%';
        }
        if (array_key_exists('low_stock_max', $data) && $data['low_stock_max'] !== null) {
            $where[] = 'available <= ?';
            $params[] = (int) $data['low_stock_max'];
        }

        $rows = ReadOnlyDb::select(
            'SELECT sku, product_name, variation_label, variation_value, warehouse,
                    available::int AS available, on_order::int AS on_order,
                    reserved::int AS reserved, total::int AS total
               FROM stock_snapshots
              WHERE '.implode(' AND ', $where).'
              ORDER BY available ASC, sku ASC
              LIMIT '.self::MAX_LIMIT,
            $params
        );

        return response()->json([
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
    }

    public function syncBroadcastStatus(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['nullable', 'in:amura,reglow,all'],
        ]);
        $brand = $this->resolveOptionalBrand($request, $data['brand'] ?? 'all');

        $params = [];
        $brandWhere = '';
        if ($brand !== 'all') {
            $brandWhere = ' WHERE brand = ?';
            $params[] = $brand;
        }

        $syncRuns = ReadOnlyDb::select(
            "SELECT id, brand, layer, start_date, end_date, status, rows_fetched, rows_upserted, error, started_at, finished_at
               FROM sync_runs{$brandWhere}
              ORDER BY id DESC
              LIMIT 10",
            $params
        );

        $kirimdev = ReadOnlyDb::select(
            "SELECT id, brand, name, status, phone_number, template_name, total_count, sent_count, failed_count, scheduled_at, created_at
               FROM kirimdev_broadcasts{$brandWhere}
              ORDER BY created_at DESC NULLS LAST, id DESC
              LIMIT 10",
            $params
        );

        $everpro = ReadOnlyDb::select(
            "SELECT brand,
                    COALESCE(NULLIF(trim(blast_status), ''), '(unknown)') AS blast_status,
                    COUNT(*)::int AS total_rows,
                    MAX(created_at_wib) AS latest_at_wib
               FROM everpro_blasts{$brandWhere}
              GROUP BY brand, 2
              ORDER BY brand, total_rows DESC",
            $params
        );

        return response()->json([
            'brand' => $brand,
            'recent_sync_runs' => $syncRuns,
            'recent_kirimdev_broadcasts' => $kirimdev,
            'everpro_blast_summary' => $everpro,
        ]);
    }

    /**
     * GET /api/v1/everpro/blasts
     * Menarik data Everpro Blast untuk sinkronisasi ke FT Lead Offline (JSON) atau langsung unduh
     * file .csv format persis Everpro (format=csv).
     */
    public function everproBlasts(Request $request)
    {
        $data = $request->validate([
            'brand' => ['required', 'in:amura,reglow'],
            'start_date' => ['nullable', 'date_format:Y-m-d'],
            'end_date' => ['nullable', 'date_format:Y-m-d'],
            'broadcast_name' => ['nullable', 'string', 'max:200'],
            'status' => ['nullable', 'string', 'max:40'],
            'format' => ['nullable', 'in:json,csv'],
            'limit' => ['nullable', 'integer', 'min:1', 'max:100000'],
            'offset' => ['nullable', 'integer', 'min:0'],
        ]);

        /** @var ApiToken|null $token */
        $token = $request->attributes->get('api_token');
        if ($token && $token->brand_scope !== null && $data['brand'] !== $token->brand_scope) {
            return response()->json(['error' => 'Token hanya memiliki akses ke brand '.$token->brand_scope], 403);
        }

        $rows = EverproCsvExporter::fetchRows($data, useReadOnly: true);

        if (($data['format'] ?? 'json') === 'csv') {
            return EverproCsvExporter::streamCsv(
                $rows,
                $data['brand'],
                $data['start_date'] ?? null,
                $data['end_date'] ?? null,
            );
        }

        return response()->json([
            'brand' => $data['brand'],
            'start_date' => $data['start_date'] ?? null,
            'end_date' => $data['end_date'] ?? null,
            'count' => count($rows),
            'rows' => array_map(fn ($r) => [
                'id' => (int) $r['id'],
                'broadcast' => $r['broadcast_name'],
                'from' => $r['from_number'],
                'to' => $r['to_number'],
                'status' => $r['blast_status'],
                'reason' => ($r['reason'] === null || trim((string) $r['reason']) === '') ? 'NULL' : $r['reason'],
                'msg' => '',
                'created_at_wib' => EverproCsvExporter::formatCreatedAtWib($r['created_at_wib'] ?? null),
            ], $rows),
        ]);
    }

    private function resolveOptionalBrand(Request $request, string $requested): string
    {
        /** @var ApiToken|null $token */
        $token = $request->attributes->get('api_token');
        if ($token && $token->brand_scope !== null && $requested === 'all') {
            return $token->brand_scope;
        }
        $this->assertTokenBrand($token, $requested);

        return $requested;
    }

    private function resolveRequiredBrand(Request $request): string
    {
        /** @var ApiToken|null $token */
        $token = $request->attributes->get('api_token');
        if (! $request->filled('brand') && $token && $token->brand_scope !== null) {
            return $token->brand_scope;
        }

        $brand = $request->validate([
            'brand' => ['required', 'in:amura,reglow'],
        ])['brand'];
        $this->assertTokenBrand($token, $brand);

        return $brand;
    }

    /** Lapis kedua brand lock: berlaku walau middleware terlewat atau brand datang dari sumber lain. */
    private function assertTokenBrand(?ApiToken $token, string $brand): void
    {
        if ($token && ! $token->allowsBrand($brand)) {
            abort(response()->json(['error' => 'Token ini hanya diizinkan untuk brand '.ucfirst((string) $token->brand_scope)], 403));
        }
    }

    private static function escapeLike(string $value): string
    {
        return addcslashes($value, '\\%_');
    }
}
