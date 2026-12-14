<?php

namespace App\Http\Controllers;

use App\Cs\CpScripts;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Halaman Lead "Naskah CP" (khusus web, T16): atur naskah CP1/CP2 per brand, jalur, CP, dan lihat efektivitasnya.
 */
class LeadCpScriptController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $data = $request->validate(['brand' => ['required', Rule::in(CpScripts::BRANDS)]]);

        return response()->json(['scripts' => CpScripts::forBrand($data['brand'])]);
    }

    public function update(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['required', Rule::in(CpScripts::BRANDS)],
            'jalur' => ['required', Rule::in(CpScripts::JALUR)],
            'stage' => ['required', 'integer', Rule::in(CpScripts::STAGES)],
            'scripts' => ['required', 'array', 'min:1', 'max:20'],
            'scripts.*.code' => ['required', 'string', 'max:20', 'regex:/^[A-Za-z0-9-]+$/', 'distinct:ignore_case'],
            'scripts.*.angle' => ['nullable', 'string', 'max:255'],
            'scripts.*.body' => ['required', 'string', 'max:2000'],
            'scripts.*.active' => ['boolean'],
            'scripts.*.sort' => ['nullable', 'integer', 'min:0', 'max:100'],
        ]);

        $bad = [];
        foreach ($data['scripts'] as $sc) {
            foreach (CpScripts::unknownTags($sc['body']) as $t) {
                $bad[] = "{$sc['code']}: [{$t}]";
            }
        }
        abort_if($bad !== [], 422, 'Penanda tidak dikenal: '.implode(', ', $bad).'. Pakai [nama], [produk], [resi], atau [cs].');

        $res = CpScripts::upsert($data['brand'], $data['jalur'], (int) $data['stage'], $data['scripts'], $request->user()->id);

        return response()->json($res + ['scripts' => CpScripts::forBrand($data['brand'])]);
    }

    public function effectiveness(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['required', Rule::in(CpScripts::BRANDS)],
            'jalur' => ['required', Rule::in(CpScripts::JALUR)],
            'stage' => ['required', 'integer', Rule::in(CpScripts::STAGES)],
        ]);

        return response()->json(CpScripts::effectiveness($data['brand'], $data['jalur'], (int) $data['stage']));
    }
}
