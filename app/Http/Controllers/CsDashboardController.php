<?php

namespace App\Http\Controllers;

use App\Cs\CsScope;
use App\Support\BusinessDays;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Dashboard sisi CS (dashboardQueries.ts FT CS). Angka uang memakai aturan CS Performa Lead: GMV Finance
 * semua order yang dipegang CS sebagai retention (retur ikut, batal 0), dikelompokkan per hari bisnis.
 */
class CsDashboardController extends Controller
{
    private const VALID_ORDER = "o.status_order NOT IN ('cancelled','returned') AND o.status_fulfillment NOT IN ('cancelled','request_cancel','request_return')";

    /** Order batal bernilai 0 (gmvValue.CANCELLED, FT CS 1.0.47); retur tetap dihitung. */
    private const GMV = "(CASE WHEN COALESCE(o.status_order, '') = 'cancelled' OR COALESCE(o.status_fulfillment, '') IN ('cancelled', 'request_cancel') THEN 0
        ELSE COALESCE(o.finance_value, GREATEST(0, COALESCE(o.total, 0) - COALESCE(o.shipping_fee, 0) - COALESCE(o.cod_fee, 0))) END)";

    private const DATE = 'date_format:Y-m-d';

    /** @return array{0:string, 1:list<mixed>} predikat order milik CS sebagai retention, plus brand */
    private function mine(Request $request): array
    {
        [$sql, $names] = CsScope::retentionPredicate($request->user());
        if ($brand = $request->query('brand')) {
            $sql .= ' AND o.brand = ?';
            $names[] = $brand;
        }

        return [$sql, $names];
    }

    /** @return array{0:string, 1:list<string>} rentang hari bisnis opsional */
    private function range(Request $request): array
    {
        $data = $request->validate([
            'from' => ['nullable', self::DATE], 'to' => ['nullable', self::DATE], 'brand' => ['nullable', 'in:amura,reglow'],
        ]);
        $day = CsScope::businessDaySql('o');
        $sql = '';
        $bindings = [];
        foreach (['from' => '>=', 'to' => '<='] as $key => $op) {
            if (! empty($data[$key])) {
                $sql .= " AND {$day} {$op} ?";
                $bindings[] = $data[$key];
            }
        }

        return [$sql, $bindings];
    }

    public function summary(Request $request): JsonResponse
    {
        [$range, $rangeBindings] = $this->range($request);
        [$mine, $bindings] = $this->mine($request);
        $gmv = self::GMV;
        $valid = self::VALID_ORDER;
        $row = DB::selectOne(
            "SELECT COALESCE(SUM(CASE WHEN {$valid} THEN 1 ELSE 0 END), 0) AS c, COALESCE(SUM({$gmv}), 0) AS gmv,
                    COALESCE(SUM(CASE WHEN {$valid} THEN {$gmv} ELSE 0 END), 0) AS gmv_valid
               FROM orders o WHERE {$mine}{$range}",
            [...$bindings, ...$rangeBindings]
        );

        return response()->json(['closing_count' => (int) $row->c, 'gmv' => (float) $row->gmv, 'gmv_valid' => (float) $row->gmv_valid]);
    }

    public function terancam(Request $request): JsonResponse
    {
        $this->range($request);
        [$mine, $bindings] = $this->mine($request);
        $value = DB::selectOne(
            "SELECT COALESCE(SUM(o.total), 0) AS v FROM orders o WHERE {$mine}
                AND o.id IN (SELECT ra.order_id FROM return_alerts ra WHERE NOT ra.is_handled OR ra.resolution = 'returned_warehouse')",
            $bindings
        )->v;

        return response()->json(['value' => (float) $value]);
    }

    public function daily(Request $request): JsonResponse
    {
        [$range, $rangeBindings] = $this->range($request);
        [$mine, $bindings] = $this->mine($request);
        $gmv = self::GMV;
        $valid = self::VALID_ORDER;
        $day = CsScope::businessDaySql('o');
        $rows = DB::select(
            "SELECT substr({$day}, 1, 7) AS ym, substr({$day}, 9, 2)::int AS day,
                    COALESCE(SUM(CASE WHEN {$valid} THEN 1 ELSE 0 END), 0)::int AS c, COALESCE(SUM({$gmv}), 0)::float AS gmv,
                    COALESCE(SUM(CASE WHEN {$valid} THEN {$gmv} ELSE 0 END), 0)::float AS gmv_valid
               FROM orders o WHERE {$mine}{$range} GROUP BY 1, 2",
            [...$bindings, ...$rangeBindings]
        );

        return response()->json(['rows' => $rows]);
    }

    public function target(Request $request): JsonResponse
    {
        $data = $request->validate(['month' => ['required', 'regex:/^\d{4}-\d{2}$/'], 'brand' => ['nullable', 'in:amura,reglow']]);
        $row = DB::table('cs_targets')->where('month', $data['month'])
            ->whereRaw('lower(trim(cs_name)) = lower(trim(?))', [CsScope::name($request->user())])
            ->when($data['brand'] ?? null, fn ($q, $brand) => $q->where('brand', $brand))
            ->selectRaw('COUNT(*) AS n, SUM(amount) AS amount')->first();

        return response()->json(['amount' => $row->n > 0 ? (float) $row->amount : null]);
    }

    /** Pembeli pertama bulan cohort yang berasal dari CS New milik akun ini, dan yang order lagi bulan berikutnya. */
    public function conversion(Request $request): JsonResponse
    {
        $data = $request->validate([
            'cohort_month' => ['required', 'regex:/^\d{4}-\d{2}$/'], 'conversion_month' => ['required', 'regex:/^\d{4}-\d{2}$/'],
            'brand' => ['nullable', 'in:amura,reglow'],
        ]);
        [$csNew, $csNewBindings] = CsScope::csNewOrders($request->user());
        if ($csNew === 'FALSE') {
            return response()->json(['cohort_size' => 0, 'rows' => []]);
        }
        $valid = self::VALID_ORDER;
        $brand = ! empty($data['brand']) ? ' AND o.brand = ?' : '';
        $brandBinding = ! empty($data['brand']) ? [$data['brand']] : [];
        $month = "to_char(%s AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM')";
        // Mulai dari order CS ini di bulan cohort (cand), baru cari order pertama pelanggan-pelanggan itu.
        // Hasil sama dengan menghitung order pertama semua pelanggan brand lalu menyaring, tetapi tidak
        // memindai MIN(order_at) atas seluruh order brand di setiap panggilan (uji beban 25 Nov 2026).
        $cohort = "WITH cand AS (
              SELECT DISTINCT o.customer_id, o.order_at FROM orders o
               WHERE {$valid} AND o.customer_id IS NOT NULL{$brand} AND ".sprintf($month, 'o.order_at')." = ? AND {$csNew}
            ), first_order AS (
              SELECT o.customer_id, MIN(o.order_at) AS first_at FROM orders o
               WHERE {$valid}{$brand} AND o.customer_id IN (SELECT customer_id FROM cand) GROUP BY o.customer_id
            ), cohort AS (
              SELECT DISTINCT fo.customer_id FROM first_order fo
                JOIN cand c ON c.customer_id = fo.customer_id AND c.order_at = fo.first_at
            )";
        $bindings = [...$brandBinding, $data['cohort_month'], ...$csNewBindings, ...$brandBinding];

        $size = DB::selectOne("{$cohort} SELECT COUNT(*) AS c FROM cohort", $bindings)->c;
        $rows = DB::select(
            "{$cohort}, conv AS (
               SELECT o.customer_id, substr(to_char(MIN(o.order_at) AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD'), 9, 2)::int AS day
                 FROM orders o
                WHERE o.customer_id IN (SELECT customer_id FROM cohort) AND {$valid}{$brand} AND ".sprintf($month, 'o.order_at').' = ?
                GROUP BY o.customer_id
             ) SELECT day, COUNT(*)::int AS c FROM conv GROUP BY day',
            [...$bindings, ...$brandBinding, $data['conversion_month']]
        );

        return response()->json(['cohort_size' => (int) $size, 'rows' => $rows]);
    }

    /** Kartu CLTV: cohort dan kualitas data atas pelanggan CS (di desktop customer_cltv hanya berisi itu). */
    public function cltv(Request $request): JsonResponse
    {
        $data = $request->validate(['brand' => ['required', 'in:amura,reglow']]);
        [$orders, $bindings] = CsScope::orders($request->user());
        $mine = "cl.customer_id IN (SELECT o.customer_id FROM orders o WHERE {$orders})";
        $trend = DB::select(
            "SELECT to_char(cl.first_order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM') AS month, COUNT(*)::int AS customers,
                CASE WHEN COUNT(cltv_3m) = COUNT(*) THEN AVG(cltv_3m) END AS cltv_3m,
                CASE WHEN COUNT(cltv_6m) = COUNT(*) THEN AVG(cltv_6m) END AS cltv_6m,
                CASE WHEN COUNT(cltv_12m) = COUNT(*) THEN AVG(cltv_12m) END AS cltv_12m,
                (CASE WHEN COUNT(cltv_12m) = COUNT(*) THEN SUM(purchases_12m) * 1.0 / COUNT(*) END)::float AS freq_12m,
                CASE WHEN COUNT(cltv_12m) = COUNT(*) THEN SUM(cltv_12m) / NULLIF(SUM(purchases_12m), 0) END AS aov_12m,
                (CASE WHEN COUNT(cltv_3m) = COUNT(*) THEN AVG(CASE WHEN purchases_3m >= 2 THEN 1.0 ELSE 0 END) END)::float AS repeat_3m
               FROM customer_cltv cl
              WHERE cl.brand = ? AND NOT cl.is_pre_data AND {$mine}
              GROUP BY 1 ORDER BY 1",
            [$data['brand'], ...$bindings]
        );

        $asOf = DB::table('app_config')->where('key', 'cltv_as_of')->value('value');
        if (is_string($asOf) && $asOf !== '') {
            try {
                \Illuminate\Support\Carbon::parse($asOf);
            } catch (\Throwable) {
                $asOf = null;
            }
        } else {
            $asOf = null;
        }
        $quality = ['valid_orders' => 0, 'fallback_orders' => 0, 'future_orders' => 0, 'as_of' => $asOf];
        if ($asOf) {
            $valid = self::VALID_ORDER;
            $row = DB::selectOne(
                "SELECT COALESCE(SUM(CASE WHEN o.order_at <= ?::timestamptz THEN 1 ELSE 0 END), 0)::int AS valid_orders,
                        COALESCE(SUM(CASE WHEN o.order_at <= ?::timestamptz AND o.finance_source = 'fallback' THEN 1 ELSE 0 END), 0)::int AS fallback_orders,
                        COALESCE(SUM(CASE WHEN o.order_at > ?::timestamptz THEN 1 ELSE 0 END), 0)::int AS future_orders
                   FROM orders o
                  WHERE o.brand = ? AND o.customer_id IS NOT NULL AND o.order_at IS NOT NULL AND {$valid} AND {$orders}",
                [$asOf, $asOf, $asOf, $data['brand'], ...$bindings]
            );
            $quality = [...(array) $row, 'as_of' => $asOf];
        }

        return response()->json(['trend' => $trend, 'quality' => $quality]);
    }

    public function segments(Request $request): JsonResponse
    {
        $data = $request->validate(['brand' => ['nullable', 'in:amura,reglow']]);
        [$customers, $bindings] = CsScope::customers($request->user());
        $brand = ! empty($data['brand']) ? ' AND c.brand = ?' : '';
        $rows = DB::select(
            "SELECT c.rfm_segment, COUNT(*)::int AS c, COALESCE(AVG(c.total_spend), 0)::float AS avg_spend, COALESCE(AVG(c.total_orders), 0)::float AS avg_orders
               FROM customers c WHERE {$customers}{$brand} GROUP BY c.rfm_segment",
            [...$bindings, ...(! empty($data['brand']) ? [$data['brand']] : [])]
        );

        return response()->json(['rows' => $rows]);
    }

    /** Ringkasan omzet harian pribadi CS (Hari Ini vs Kemarin & Target Harian). */
    public function dailyRevenue(Request $request): JsonResponse
    {
        $data = $request->validate(['brand' => ['nullable', 'in:amura,reglow']]);
        $now = now('Asia/Jakarta');
        $todayIso = $now->toDateString();
        $yest = $now->copy()->subDay();
        if ($yest->isSunday()) {
            $yest = $yest->subDay();
        }
        $yestIso = $yest->toDateString();

        [$mine, $bindings] = $this->mine($request);
        $day = CsScope::businessDaySql('o');
        $gmv = self::GMV;
        $valid = self::VALID_ORDER;

        $rows = DB::select(
            "SELECT {$day} AS bday,
                    COALESCE(SUM(CASE WHEN {$valid} THEN 1 ELSE 0 END), 0)::int AS orders,
                    COALESCE(SUM({$gmv}), 0)::float AS gmv,
                    COALESCE(SUM(CASE WHEN {$valid} THEN COALESCE(o.product_price, 0) - COALESCE(o.discount, 0) ELSE 0 END), 0)::float AS net_product,
                    COALESCE(SUM(CASE WHEN {$valid} THEN COALESCE(o.shipping_fee, 0) ELSE 0 END), 0)::float AS shipping,
                    COALESCE(SUM(CASE WHEN {$valid} THEN COALESCE(o.discount_shipping_fee, 0) ELSE 0 END), 0)::float AS disc_shipping,
                    COALESCE(SUM(CASE WHEN {$valid} THEN COALESCE(o.cod_fee, 0) ELSE 0 END), 0)::float AS cod_fee,
                    COALESCE(SUM(CASE WHEN {$valid} THEN COALESCE(o.other_fee, 0) ELSE 0 END), 0)::float AS other_fee,
                    COALESCE(SUM(CASE WHEN {$valid} THEN COALESCE(o.total, 0) ELSE 0 END), 0)::float AS total_bill
               FROM orders o
              WHERE {$mine} AND {$day} IN (?, ?)
              GROUP BY 1",
            [...$bindings, $todayIso, $yestIso]
        );
        $empty = [
            'gmv' => 0.0, 'orders' => 0,
            'net_product' => 0.0, 'shipping' => 0.0, 'disc_shipping' => 0.0,
            'cod_fee' => 0.0, 'other_fee' => 0.0, 'total_bill' => 0.0,
        ];
        $byDay = [];
        foreach ($rows as $r) {
            $byDay[(string) $r->bday] = [
                'gmv' => (float) $r->gmv,
                'orders' => (int) $r->orders,
                'net_product' => (float) $r->net_product,
                'shipping' => (float) $r->shipping,
                'disc_shipping' => (float) $r->disc_shipping,
                'cod_fee' => (float) $r->cod_fee,
                'other_fee' => (float) $r->other_fee,
                'total_bill' => (float) $r->total_bill,
            ];
        }
        $today = $byDay[$todayIso] ?? $empty;
        $yesterday = $byDay[$yestIso] ?? $empty;
        $todayNetShipping = max(0.0, $today['shipping'] - $today['disc_shipping']);

        $brand = $data['brand'] ?? $request->user()->brand_scope;
        $csName = CsScope::name($request->user());
        $month = $now->format('Y-m');
        $monthlyTarget = (float) (DB::table('cs_targets')
            ->where('month', $month)
            ->when($brand, fn ($q) => $q->where('brand', $brand))
            ->whereRaw('lower(trim(cs_name)) = ?', [mb_strtolower(trim($csName))])
            ->value('amount') ?? 0);

        $workdays = max(1, BusinessDays::inMonth($now));
        $dailyTarget = $monthlyTarget > 0 ? round($monthlyTarget / $workdays, 2) : 0.0;

        return response()->json([
            'today_iso' => $todayIso,
            'yesterday_iso' => $yestIso,
            'today_gmv' => $today['gmv'],
            'today_orders' => $today['orders'],
            'today_net_product' => $today['net_product'],
            'today_shipping' => $today['shipping'],
            'today_disc_shipping' => $today['disc_shipping'],
            'today_net_shipping' => $todayNetShipping,
            'today_cod_fee' => $today['cod_fee'],
            'today_other_fee' => $today['other_fee'],
            'today_total_bill' => $today['total_bill'],
            'yesterday_gmv' => $yesterday['gmv'],
            'yesterday_orders' => $yesterday['orders'],
            'daily_target' => $dailyTarget,
        ]);
    }
}
