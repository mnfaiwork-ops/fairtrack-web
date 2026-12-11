<?php

namespace App\Http\Controllers;

use App\FollowUp\FollowUpBulananExtra;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

/**
 * Follow Up Bulanan Lead, bagian khusus web: tab Jatuh Tempo Siklus dan kolom segmen + CP terakhir.
 * Filter CS sama dengan halaman Lead: nama retensi order, atau retensi pasangan CS New yang aktif.
 */
class LeadFollowUpBulananController extends Controller
{
    public function jatuhTempo(Request $request): JsonResponse
    {
        $v = $request->validate([
            'month' => ['required', 'date_format:Y-m'],
            'brand' => ['nullable', 'in:amura,reglow'],
            'cs' => ['nullable', 'string', 'max:200'],
            'page' => ['nullable', 'integer', 'min:0'],
            'page_size' => ['nullable', 'integer', 'min:1', 'max:50000'],
        ]);
        $scope = 'true';
        $bindings = [];
        if (! empty($v['cs'])) {
            $scope = '(COALESCE(o.cs_retention_name, (SELECT m.cs_retention_name FROM cs_new_mappings m
                        WHERE m.cs_new_name = o.cs_new_name AND m.is_active LIMIT 1)) = ?)';
            $bindings = [$v['cs']];
        }
        $brand = $v['brand'] ?? null;
        $res = FollowUpBulananExtra::jatuhTempo(
            $scope, $bindings, $brand, Carbon::createFromFormat('!Y-m', $v['month'], 'Asia/Jakarta'),
            $v['page'] ?? 0, $v['page_size'] ?? 50,
        );

        return response()->json(['total' => $res['total'], 'rows' => FollowUpBulananExtra::attach($res['rows'], $brand)]);
    }

    public function extra(Request $request): JsonResponse
    {
        $v = $request->validate([
            'brand' => ['nullable', 'in:amura,reglow'],
            'ids' => ['present', 'array', 'max:50000'],
            'ids.*' => ['integer'],
        ]);

        return response()->json(['extra' => (object) FollowUpBulananExtra::enrich($v['ids'], $v['brand'] ?? null)]);
    }
}
