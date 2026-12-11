<?php

namespace App\Http\Controllers;

use App\Cs\CsScope;
use App\FollowUp\FollowUpBulananExtra;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Follow Up Bulanan sisi CS (followUpBulananQueries.ts FT CS).
 *   berjalan    customer yang beli bulan lalu, dan tanggal closing-nya bulan ini kalau ada
 *   sebelumnya  customer yang order terakhirnya 2 bulan lalu
 *   jatuh_tempo khusus web: jatuh tempo beli ulang bulan ini menurut siklus beli (FollowUpBulananExtra)
 * Semua mode membawa segmen RFM dan CP terakhir yang ditandai (khusus web).
 * Bulan dihitung WIB. Hanya order milik akun yang login yang menentukan daftar.
 */
class FollowUpBulananController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $data = $request->validate([
            'mode' => ['required', 'in:berjalan,sebelumnya,jatuh_tempo'],
            'month' => ['required', 'date_format:Y-m'],
            'brand' => ['nullable', 'in:amura,reglow'],
            'page' => ['nullable', 'integer', 'min:0'],
            'page_size' => ['nullable', 'integer', 'min:1', 'max:50000'],
        ]);
        $month = Carbon::createFromFormat('!Y-m', $data['month'], 'Asia/Jakarta');
        $brand = $data['brand'] ?? null;
        [$scope, $scopeBindings] = CsScope::orders($request->user());
        $wibAt = fn (string $alias) => "({$alias}.order_at AT TIME ZONE 'Asia/Jakarta')";
        $brandCond = fn (string $alias) => $brand ? "AND {$alias}.brand = ?" : '';
        $brandArg = $brand ? [$brand] : [];
        $size = $data['page_size'] ?? 50;

        if ($data['mode'] === 'jatuh_tempo') {
            $res = FollowUpBulananExtra::jatuhTempo($scope, $scopeBindings, $brand, $month, $data['page'] ?? 0, $size);

            return response()->json(['total' => $res['total'], 'rows' => FollowUpBulananExtra::attach($res['rows'], $brand)]);
        }

        if ($data['mode'] === 'berjalan') {
            $baseStart = $month->copy()->subMonth()->toDateString();
            $curStart = $month->toDateString();
            $curEnd = $month->copy()->addMonth()->toDateString();

            // "Lama" dan closing dibatasi brand: pembelian brand lain bukan riwayat cohort brand ini.
            $select = "c.id AS customer_id, c.customer_name, c.customer_phone,
                COALESCE(o2.cs_new_name, o2.cs_retention_name, o2.cs_raw) AS cs,
                CASE WHEN EXISTS (SELECT 1 FROM orders px WHERE px.customer_id = c.id AND {$wibAt('px')} < ?::timestamp {$brandCond('px')})
                     THEN 'lama' ELSE '1x_beli' END AS tipe,
                to_char(bo.tanggal_beli, 'YYYY-MM-DD HH24:MI:SS') AS tanggal_beli, o2.product_summary AS jenis_barang, o2.total AS harga_terakhir,
                (SELECT to_char(min({$wibAt('cur')}), 'YYYY-MM-DD HH24:MI:SS') FROM orders cur
                  WHERE cur.customer_id = c.id AND {$wibAt('cur')} >= ?::timestamp AND {$wibAt('cur')} < ?::timestamp {$brandCond('cur')}) AS closing_date";
            $selectArgs = [$baseStart, ...$brandArg, $curStart, $curEnd, ...$brandArg];
            $core = "FROM (
                SELECT o.customer_id, max({$wibAt('o')}) AS tanggal_beli FROM orders o
                 WHERE {$wibAt('o')} >= ?::timestamp AND {$wibAt('o')} < ?::timestamp AND {$scope} {$brandCond('o')}
                 GROUP BY o.customer_id
               ) bo";
            $coreArgs = [$baseStart, $curStart, ...$scopeBindings, ...$brandArg];
            $outerWhere = '';
            $outerArgs = [];
        } else {
            $start = $month->copy()->subMonths(2)->toDateString();
            $end = $month->copy()->subMonth()->toDateString();

            $select = "c.id AS customer_id, c.customer_name, c.customer_phone,
                COALESCE(o2.cs_new_name, o2.cs_retention_name, o2.cs_raw) AS cs, NULL AS tipe,
                to_char(bo.tanggal_beli, 'YYYY-MM-DD HH24:MI:SS') AS tanggal_beli, o2.product_summary AS jenis_barang, o2.total AS harga_terakhir,
                NULL AS closing_date";
            $selectArgs = [];
            $core = "FROM (
                SELECT o.customer_id, max({$wibAt('o')}) AS tanggal_beli FROM orders o
                 WHERE {$scope} {$brandCond('o')} GROUP BY o.customer_id
               ) bo";
            $coreArgs = [...$scopeBindings, ...$brandArg];
            $outerWhere = 'WHERE bo.tanggal_beli >= ?::timestamp AND bo.tanggal_beli < ?::timestamp';
            $outerArgs = [$start, $end];
        }

        $join = "JOIN customers c ON c.id = bo.customer_id
            JOIN LATERAL (
              SELECT x.cs_new_name, x.cs_retention_name, x.cs_raw, x.product_summary, x.total FROM orders x
               WHERE x.customer_id = c.id AND {$wibAt('x')} = bo.tanggal_beli ORDER BY x.id DESC LIMIT 1
            ) o2 ON true";

        return response()->json([
            'total' => (int) DB::selectOne("SELECT count(*) AS n {$core} JOIN customers c ON c.id = bo.customer_id {$outerWhere}", [...$coreArgs, ...$outerArgs])->n,
            'rows' => FollowUpBulananExtra::attach(array_map(function ($r) {
                $r->harga_terakhir = $r->harga_terakhir === null ? null : (float) $r->harga_terakhir;

                return $r;
            }, DB::select(
                "SELECT {$select} {$core} {$join} {$outerWhere} ORDER BY bo.tanggal_beli DESC, c.id DESC LIMIT ? OFFSET ?",
                [...$selectArgs, ...$coreArgs, ...$outerArgs, $size, ($data['page'] ?? 0) * $size]
            )), $brand),
        ]);
    }
}
