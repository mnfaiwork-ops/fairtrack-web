<?php

namespace App\Http\Controllers;

use App\Kirimdev\KirimdevClient;
use App\Kirimdev\KirimdevException;
use App\Kirimdev\KirimdevSync;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Kirimdev Template Manager (Lead 1.23.0) di web. Di desktop aplikasi memanggil Kirimdev langsung dengan key
 * di Pengaturan; di web key hanya ada di .env server, jadi pengajuan template dan refresh lewat sini.
 * Payload dibangun di browser (buildTemplatePayload, logika yang sama dengan desktop); server memeriksa
 * nomornya milik brand, meneruskan ke Kirimdev, lalu menyimpan barisnya sebagai pending.
 */
class KirimdevTemplateController extends Controller
{
    public function access(Request $request): JsonResponse
    {
        $brand = $this->brand($request);
        $allowed = $this->key($brand) !== '';

        return response()->json([
            'allowed' => $allowed,
            'reason' => $allowed ? null : 'Belum ada API key Kirimdev untuk brand ini di server. Minta Fai mengisinya di .env.',
        ]);
    }

    public function refresh(Request $request, KirimdevSync $sync): JsonResponse
    {
        return response()->json($sync->refreshTemplates($this->brand($request)));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'phone_number_id' => ['required', 'string', 'max:64'],
            'idempotency_key' => ['required', 'string', 'max:128'],
            'payload' => ['required', 'array'],
            'payload.name' => ['required', 'string', 'regex:/^[a-z0-9_]{1,512}$/'],
            'payload.category' => ['required', Rule::in(['MARKETING', 'UTILITY', 'AUTHENTICATION'])],
            'payload.components' => ['required', 'array', 'min:1'],
            'variables' => ['nullable', 'string', 'max:20000'],
            'match_key' => ['nullable', 'string', 'max:20000'],
        ]);
        $brand = DB::table('kirimdev_accounts')->where('phone_number_id', $data['phone_number_id'])->value('brand');
        if (! in_array($brand, KirimdevSync::BRANDS, true)) {
            return response()->json(['error' => 'Nomor CS ini tidak dikenal. Jalankan sinkron Kirimdev dulu.'], 422);
        }
        $key = $this->key($brand);
        if ($key === '') {
            return response()->json(['error' => 'Belum ada API key Kirimdev untuk brand ini di server.'], 422);
        }

        $payload = ['name' => $data['payload']['name'], 'category' => $data['payload']['category'], 'components' => $data['payload']['components']];
        try {
            $created = (new KirimdevClient($key))->createTemplate($data['phone_number_id'], $payload, $data['idempotency_key']);
        } catch (KirimdevException $e) {
            // 502: Kirimdev yang menolak, bukan request ini. Status aslinya dibawa supaya pesan di form sama dengan desktop.
            return response()->json(['error' => mb_substr($e->getMessage(), 0, 300), 'kirimdev_status' => $e->status, 'code' => $e->errorCode], 502);
        }

        $body = collect($payload['components'])->firstWhere('type', 'BODY')['text'] ?? '';
        $now = now()->toIso8601String();
        DB::statement(
            "INSERT INTO kirimdev_templates (phone_number_id, name, language, brand, status, category, content, match_key, created_at, id, updated_at, variables, submitted_from_ft, components)
             VALUES (?,?,'id',?,'pending',?,?,?,?,?,?,?,1,?)
             ON CONFLICT (phone_number_id, name, language) DO UPDATE SET
               status='pending', category=excluded.category, content=excluded.content, match_key=excluded.match_key,
               id=COALESCE(excluded.id, kirimdev_templates.id), updated_at=excluded.updated_at,
               variables=excluded.variables, submitted_from_ft=1, components=excluded.components",
            [
                $data['phone_number_id'], $payload['name'], $brand, $payload['category'], $body, $data['match_key'] ?? null,
                $now, $created['id'] ?? null, $now, $data['variables'] ?? null, json_encode($payload['components']),
            ],
        );

        return response()->json(['id' => $created['id'] ?? null, 'name' => $payload['name'], 'status' => $created['status'] ?? 'pending'], 201);
    }

    private function brand(Request $request): string
    {
        return $request->validate(['brand' => ['required', Rule::in(KirimdevSync::BRANDS)]])['brand'];
    }

    private function key(string $brand): string
    {
        return (string) config("services.kirimdev.{$brand}");
    }
}
