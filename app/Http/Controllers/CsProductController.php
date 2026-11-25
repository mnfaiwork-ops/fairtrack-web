<?php

namespace App\Http\Controllers;

use App\Cs\CsScope;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Analisis Produk sisi CS (analisisProdukQueries.ts FT CS). Server hanya memberi order sah milik akun
 * yang login; pemecahan product_summary dan hitungannya tetap di browser seperti desktop.
 */
class CsProductController extends Controller
{
    public function orders(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['nullable', 'in:amura,reglow'],
            'period_days' => ['nullable', 'integer', 'min:1', 'max:3650'],
        ]);
        [$scope, $bindings] = CsScope::orders($request->user());
        $where = [
            $scope,
            "o.status_order NOT IN ('cancelled','returned')",
            "o.status_fulfillment NOT IN ('cancelled','request_cancel','request_return')",
            'o.product_summary IS NOT NULL',
        ];
        if (! empty($data['brand'])) {
            $where[] = 'o.brand = ?';
            $bindings[] = $data['brand'];
        }
        if (! empty($data['period_days'])) {
            // date('now', '-n days') di desktop; di sini hari WIB.
            $where[] = "(o.order_at AT TIME ZONE 'Asia/Jakarta') >= (now() AT TIME ZONE 'Asia/Jakarta')::date - ?::int";
            $bindings[] = (int) $data['period_days'];
        }
        $rows = DB::select(
            "SELECT to_char(o.order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS order_at,
                    o.product_summary, o.total::float AS total, o.customer_id, c.rfm_segment
               FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
              WHERE ".implode(' AND ', $where),
            $bindings
        );

        return response()->json(['rows' => $rows]);
    }
}
