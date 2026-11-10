<?php

namespace App\Http\Controllers;

use App\Jobs\RunKirimdevSync;
use App\Kirimdev\KirimdevSync;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

/** Status sinkron Kirimdev untuk halaman Lead. Key tidak pernah dikirim ke browser, hanya terisi atau tidak. */
class KirimdevSyncController extends Controller
{
    public function status(): JsonResponse
    {
        $brands = [];
        foreach (KirimdevSync::BRANDS as $brand) {
            $last = json_decode((string) DB::table('app_config')->where('key', KirimdevSync::statusKey($brand))->value('value'), true);
            $brands[] = [
                'brand' => $brand, 'has_key' => (string) config("services.kirimdev.{$brand}") !== '',
                'finished_at' => $last['finished_at'] ?? null, 'accounts' => $last['accounts'] ?? 0,
                'broadcasts' => $last['broadcasts'] ?? 0, 'recipients' => $last['recipients'] ?? 0, 'error' => $last['error'] ?? null,
            ];
        }

        return response()->json(['brands' => $brands, 'queued' => DB::table('jobs')->where('payload', 'like', '%RunKirimdevSync%')->exists()]);
    }

    public function run(): JsonResponse
    {
        RunKirimdevSync::dispatch();

        return response()->json(['queued' => true], 202);
    }
}
