<?php

namespace App\Http\Controllers;

use App\Cs\CsScope;
use App\Cs\SegmentSql;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** Segmentasi sisi CS (segmentasiQueries.ts FT CS). Hanya pelanggan milik akun yang login. */
class CsSegmentController extends Controller
{
    private const ROW_COLUMNS = "c.id, c.customer_name, c.customer_phone, c.customer_district, c.brand,
        c.rfm_r, c.rfm_f, c.rfm_m, c.rfm_segment, c.total_orders, c.total_spend,
        to_char(c.last_order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS last_order_at,
        to_char(c.last_followup_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS last_followup_at,
        to_char(c.last_closing_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS last_closing_at";

    public function counts(Request $request): JsonResponse
    {
        $data = $request->validate(['brand' => ['nullable', 'in:amura,reglow']]);
        [$scope, $bindings] = CsScope::customers($request->user());
        if (! empty($data['brand'])) {
            $scope .= ' AND c.brand = ?';
            $bindings[] = $data['brand'];
        }
        $rows = DB::select(
            "SELECT c.rfm_segment, count(*) AS c, COALESCE(avg(c.total_spend), 0) AS avg_spend, COALESCE(avg(c.total_orders), 0) AS avg_orders
               FROM customers c WHERE {$scope} GROUP BY c.rfm_segment",
            $bindings
        );

        return response()->json(['rows' => array_map(fn ($r) => [
            'rfm_segment' => $r->rfm_segment, 'c' => (int) $r->c,
            'avg_spend' => (float) $r->avg_spend, 'avg_orders' => (float) $r->avg_orders,
        ], $rows)]);
    }

    public function customers(Request $request): JsonResponse
    {
        $data = $request->validate([
            'segment' => ['required', 'string', 'max:100'],
            'brand' => ['nullable', 'in:amura,reglow'],
        ]);
        [$scope, $bindings] = CsScope::customers($request->user());
        if ($data['segment'] === 'unsegmented') {
            $scope .= ' AND c.rfm_segment IS NULL';
        } else {
            $scope .= ' AND c.rfm_segment = ?';
            $bindings[] = $data['segment'];
        }

        return $this->rows($scope, $bindings, $data['brand'] ?? null);
    }

    /** POST karena kondisinya JSON bertingkat; tidak menulis apa pun. */
    public function preview(Request $request): JsonResponse
    {
        $data = $request->validate([
            'conditions' => ['present', 'array', 'max:50'],
            'conditions.*' => ['array'],
            'logic' => ['required', 'in:AND,OR'],
            'brand' => ['nullable', 'in:amura,reglow'],
        ]);
        $user = $request->user();
        [$where, $params] = SegmentSql::compile(array_values($data['conditions']), $data['logic'], $user->id);
        [$scope, $bindings] = CsScope::customers($user);

        return $this->rows("({$where}) AND {$scope}", [...$params, ...$bindings], $data['brand'] ?? null);
    }

    /** Pilihan provinsi, kota, dan produk untuk baris kondisi, dari data milik CS ini. */
    public function options(Request $request): JsonResponse
    {
        $user = $request->user();
        [$scope, $bindings] = CsScope::customers($user);
        $districts = DB::table('customers as c')->whereRaw($scope, $bindings)
            ->whereNotNull('c.customer_district')->where('c.customer_district', '<>', '')
            ->distinct()->pluck('c.customer_district');
        $provinces = [];
        $cities = [];
        foreach ($districts as $d) {
            $parts = explode(',', $d);
            if (($p = trim($parts[0])) !== '') {
                $provinces[$p] = true;
            }
            if (isset($parts[1]) && ($k = trim($parts[1])) !== '') {
                $cities[$k] = true;
            }
        }

        [$orders, $orderBindings] = CsScope::orders($user);
        $summaries = DB::table('orders as o')->whereRaw($orders, $orderBindings)
            ->whereNotNull('o.product_summary')->where('o.status_fulfillment', 'complete')
            ->distinct()->pluck('o.product_summary');
        $products = [];
        foreach ($summaries as $s) {
            foreach (explode(',', $s) as $item) {
                $sku = trim(implode(' ', array_slice(preg_split('/\s+/', trim($item)), 1)));
                if ($sku !== '') {
                    $products[$sku] = true;
                }
            }
        }

        return response()->json([
            'provinces' => self::sorted($provinces), 'cities' => self::sorted($cities), 'products' => self::sorted($products),
        ]);
    }

    public function saved(Request $request): JsonResponse
    {
        $rows = DB::table('cs_saved_segments')->where('user_id', $request->user()->id)
            ->orderByRaw('updated_at DESC NULLS LAST, created_at DESC')
            ->selectRaw("id, name, description, conditions_json, brand,
                to_char(created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS created_at,
                to_char(updated_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS updated_at")
            ->get();

        return response()->json(['rows' => $rows]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:200'],
            'description' => ['nullable', 'string', 'max:2000'],
            'conditions_json' => ['required', 'string', 'max:100000', 'json'],
            'brand' => ['nullable', 'in:amura,reglow'],
        ]);
        $id = DB::table('cs_saved_segments')->insertGetId([
            'user_id' => $request->user()->id, 'name' => $data['name'], 'description' => ($data['description'] ?? '') ?: null,
            'conditions_json' => $data['conditions_json'], 'brand' => $data['brand'] ?? null,
        ]);

        return response()->json(['id' => $id], 201);
    }

    public function destroy(Request $request, int $segment): JsonResponse
    {
        DB::table('cs_saved_segments')->where('id', $segment)->where('user_id', $request->user()->id)->delete();

        return response()->json(['ok' => true]);
    }

    public function touch(Request $request, int $segment): JsonResponse
    {
        DB::table('cs_saved_segments')->where('id', $segment)->where('user_id', $request->user()->id)->update(['updated_at' => now()]);

        return response()->json(['ok' => true]);
    }

    /** @param list<mixed> $bindings */
    private function rows(string $where, array $bindings, ?string $brand): JsonResponse
    {
        if ($brand) {
            $where .= ' AND c.brand = ?';
            $bindings[] = $brand;
        }
        $rows = DB::select('SELECT '.self::ROW_COLUMNS." FROM customers c WHERE {$where} ORDER BY c.total_spend DESC, c.id DESC", $bindings);

        return response()->json(['rows' => array_map(function ($r) {
            foreach (['rfm_r', 'rfm_f', 'rfm_m'] as $k) {
                $r->{$k} = $r->{$k} === null ? null : (int) $r->{$k};
            }
            $r->total_orders = (int) $r->total_orders;
            $r->total_spend = (float) $r->total_spend;

            return $r;
        }, $rows)]);
    }

    /** @param array<string, true> $set @return list<string> */
    private static function sorted(array $set): array
    {
        $list = array_map('strval', array_keys($set));
        sort($list, SORT_STRING);

        return $list;
    }
}
