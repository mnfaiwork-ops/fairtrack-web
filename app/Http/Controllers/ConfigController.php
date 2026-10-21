<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** app_config (pengaturan Lead) untuk getConfig()/setConfig() di frontend web; admin+. */
class ConfigController extends Controller
{
    public function show(string $key): JsonResponse
    {
        return response()->json(['key' => $key, 'value' => DB::table('app_config')->where('key', $key)->value('value')]);
    }

    public function update(Request $request, string $key): JsonResponse
    {
        $value = $request->validate(['value' => ['present', 'nullable', 'string']])['value'];
        DB::table('app_config')->upsert([['key' => $key, 'value' => $value]], ['key'], ['value']);

        return response()->json(['key' => $key, 'value' => $value]);
    }
}
