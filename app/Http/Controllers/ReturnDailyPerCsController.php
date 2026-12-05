<?php

namespace App\Http\Controllers;

use App\Lead\ReturnDailyPerCs;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/** Retur Harian per CS (khusus web) di halaman Return Alert Lead. Logika di App\Lead\ReturnDailyPerCs. */
class ReturnDailyPerCsController extends Controller
{
    public function show(Request $request): JsonResponse
    {
        [$brand, $date] = $this->filter($request);

        return response()->json(ReturnDailyPerCs::summary($brand, $date));
    }

    public function orders(Request $request): JsonResponse
    {
        [$brand, $date] = $this->filter($request);
        $v = $request->validate([
            'cs' => ['required', 'string', 'max:200'],
            'part' => ['required', Rule::in(ReturnDailyPerCs::PARTS)],
        ]);
        $res = ReturnDailyPerCs::orders($brand, $date, $v['cs'], $v['part']);
        abort_if($res === null, 404, 'CS tidak aktif untuk brand ini.');

        return response()->json($res);
    }

    /** @return array{0:string, 1:string} brand dan tanggal WIB (bawaan kemarin, tidak boleh lewat hari ini) */
    private function filter(Request $request): array
    {
        $today = now('Asia/Jakarta')->toDateString();
        $v = $request->validate([
            'brand' => ['required', Rule::in(['amura', 'reglow'])],
            'date' => ['nullable', 'date_format:Y-m-d', 'before_or_equal:'.$today],
        ]);

        return [$v['brand'], $v['date'] ?? now('Asia/Jakarta')->subDay()->toDateString()];
    }
}
