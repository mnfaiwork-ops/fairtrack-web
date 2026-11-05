<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Preferensi per user (user_preferences). Pengganti app_config yang di desktop berlaku untuk satu
 * mesin; di web tiap akun punya pilihannya sendiri, mis. workspace aktif.
 */
class PreferenceController extends Controller
{
    /** Kunci yang boleh disimpan → aturan validasi nilainya. */
    private const KEYS = [
        'active_brand' => ['nullable', 'in:amura,reglow'],
        'table_hidden_columns_onboarding' => ['nullable', 'string', 'max:200'],
        'table_hidden_columns_follow_ups' => ['nullable', 'string', 'max:200'],
    ];

    public function show(Request $request, string $key): JsonResponse
    {
        abort_unless(isset(self::KEYS[$key]), 404);

        $value = DB::table('user_preferences')->where('user_id', $request->user()->id)->where('key', $key)->value('value');

        return response()->json(['key' => $key, 'value' => $value]);
    }

    public function update(Request $request, string $key): JsonResponse
    {
        abort_unless(isset(self::KEYS[$key]), 404);
        $data = $request->validate(['value' => self::KEYS[$key]]);

        DB::table('user_preferences')->upsert(
            [['user_id' => $request->user()->id, 'key' => $key, 'value' => $data['value'] ?? null]],
            ['user_id', 'key'],
            ['value'],
        );

        return response()->json(['key' => $key, 'value' => $data['value'] ?? null]);
    }
}
