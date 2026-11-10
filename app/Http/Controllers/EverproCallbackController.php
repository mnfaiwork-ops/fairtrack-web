<?php

namespace App\Http\Controllers;

use App\Everpro\EverproCrypto;
use App\Jobs\ProcessEverproCallback;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Penerima callback Everpro Chat, satu URL per brand. Hanya cek signature dan simpan payload mentah;
 * dekripsi dan pemetaan dikerjakan job supaya balasan 200 cepat. Isi payload tidak pernah masuk log.
 */
class EverproCallbackController extends Controller
{
    public function receive(Request $request, string $brand): JsonResponse
    {
        $raw = $request->getContent();
        $key = (string) config("services.everpro.{$brand}.callback_key");
        $signature = (string) $request->header('x-everpro-signature');
        if ($key === '' || $signature === '' || ! hash_equals(EverproCrypto::sign($raw, $key), strtolower($signature))) {
            Log::warning('everpro.callback.rejected', ['brand' => $brand, 'reason' => $key === '' ? 'no_key' : 'bad_signature']);

            return response()->json(['error' => 'Signature tidak valid'], 401);
        }

        $body = json_decode($raw, true);
        $id = is_array($body) ? ($body['id'] ?? null) : null;
        $event = is_array($body) ? ($body['event'] ?? null) : null;
        if (! is_string($id) || $id === '' || ! is_string($event) || $event === '') {
            return response()->json(['error' => 'Payload tidak lengkap'], 422);
        }
        $encrypted = $body['encrypted_data'] ?? null;

        // Kiriman ulang dengan id yang sama tidak membuat baris baru dan tidak diproses dua kali.
        $added = DB::table('everpro_callbacks')->insertOrIgnore([
            'callback_id' => $id, 'brand' => $brand, 'event' => $event,
            'encrypted_payload' => is_string($encrypted) ? $encrypted : null,
        ]);
        if ($added > 0) {
            ProcessEverproCallback::dispatch($id);
        }

        return response()->json(['ok' => true]);
    }
}
