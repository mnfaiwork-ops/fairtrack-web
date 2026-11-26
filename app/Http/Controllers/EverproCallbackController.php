<?php

namespace App\Http\Controllers;

use App\Everpro\EverproCrypto;
use App\Jobs\ProcessEverproCallback;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\RateLimiter;

/**
 * Penerima callback Everpro Chat, satu URL per brand. Hanya cek signature dan simpan payload mentah;
 * dekripsi dan pemetaan dikerjakan job supaya balasan 200 cepat. Isi payload tidak pernah masuk log.
 */
class EverproCallbackController extends Controller
{
    public function receive(Request $request, string $brand): JsonResponse
    {
        $invalidIpKey = 'everpro-invalid|'.$request->ip();
        if (RateLimiter::tooManyAttempts($invalidIpKey, 60)) {
            return response()->json(['error' => 'Terlalu banyak percobaan signature gagal'], 429);
        }

        $raw = $request->getContent();
        $key = (string) config("services.everpro.{$brand}.callback_key");
        $signature = (string) $request->header('x-everpro-signature');
        if ($key === '' || $signature === '' || ! hash_equals(EverproCrypto::sign($raw, $key), strtolower($signature))) {
            RateLimiter::hit($invalidIpKey, 60);
            Log::warning('everpro.callback.rejected', ['brand' => $brand, 'reason' => $key === '' ? 'no_key' : 'bad_signature']);

            return response()->json(['error' => 'Signature tidak valid'], 401);
        }

        if (! RateLimiter::attempt('everpro-verified|'.$brand, 3000, static fn () => true, 60)) {
            return response()->json(['error' => 'Batas laju callback tercapai'], 429);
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
