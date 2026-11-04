<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Penulisan halaman Lead (admin/owner): import EverPro, daftar broadcast, riwayat export blast,
 * snapshot stok, dan segmen tersimpan. File tetap dibaca di browser; yang dikirim ke sini barisnya.
 */
class LeadWriteController extends Controller
{
    private const CHUNK = 500;

    public function everproStart(Request $request): JsonResponse
    {
        $data = $request->validate(['filename' => ['required', 'string', 'max:255']]);
        $id = DB::table('import_batches')->insertGetId([
            'import_type' => 'everpro', 'filename' => $data['filename'], 'total_rows' => 0, 'status' => 'running',
        ]);

        return response()->json(['id' => $id], 201);
    }

    /** Baris yang sama (nomor, broadcast, waktu) diabaikan, jadi file yang terupload dua kali tidak dobel. */
    public function everproRows(Request $request, int $batch): JsonResponse
    {
        $data = $request->validate([
            'rows' => ['required', 'array', 'max:2000'],
            'rows.*.broadcast' => ['nullable', 'string'],
            'rows.*.from' => ['nullable', 'string'],
            'rows.*.to' => ['nullable', 'string'],
            'rows.*.status' => ['nullable', 'string'],
            'rows.*.reason' => ['nullable', 'string'],
            'rows.*.created_at_wib' => ['nullable', 'string'],
        ]);
        abort_unless(DB::table('import_batches')->where('id', $batch)->where('import_type', 'everpro')->exists(), 404);

        $keys = array_values(array_unique(array_filter(array_map(fn ($r) => self::phoneKey((string) ($r['to'] ?? '')), $data['rows']))));
        $byKey = [];
        foreach (array_chunk($keys, self::CHUNK) as $chunk) {
            $variants = array_merge(...array_map(fn ($k) => [$k, '0'.substr($k, 2), '+'.$k, substr($k, 2)], $chunk));
            foreach (DB::table('customers')->whereIn('customer_phone', $variants)->orderByDesc('id')->get(['id', 'customer_phone']) as $c) {
                $byKey[self::phoneKey($c->customer_phone)] = $c->id;
            }
        }

        $matched = 0;
        $rows = [];
        foreach ($data['rows'] as $r) {
            $customer = $byKey[self::phoneKey((string) ($r['to'] ?? ''))] ?? null;
            $matched += $customer ? 1 : 0;
            $rows[] = [
                'import_batch_id' => $batch, 'broadcast_name' => $r['broadcast'] ?: null, 'from_number' => $r['from'] ?: null,
                'to_number' => $r['to'] ?: null, 'blast_status' => $r['status'] ?: null, 'reason' => $r['reason'] ?: null,
                'created_at_wib' => $r['created_at_wib'] ?: null, 'customer_id' => $customer,
            ];
        }
        DB::transaction(function () use ($rows) {
            foreach (array_chunk($rows, self::CHUNK) as $chunk) {
                DB::table('everpro_blasts')->insertOrIgnore($chunk);
            }
        });

        return response()->json(['matched' => $matched, 'unmatched' => count($rows) - $matched]);
    }

    public function everproFinish(Request $request, int $batch): JsonResponse
    {
        $data = $request->validate(['total' => ['required', 'integer', 'min:0'], 'failed' => ['sometimes', 'boolean']]);
        DB::table('import_batches')->where('id', $batch)->update(($data['failed'] ?? false)
            ? ['status' => 'failed']
            : ['total_rows' => $data['total'], 'success_rows' => $data['total'], 'status' => 'success']);

        return response()->json(['id' => $batch]);
    }

    public function everproDelete(int $batch): JsonResponse
    {
        DB::transaction(function () use ($batch) {
            DB::table('everpro_blasts')->where('import_batch_id', $batch)->delete();
            DB::table('import_batches')->where('id', $batch)->delete();
        });

        return response()->json(null, 204);
    }

    public function broadcastSave(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['required', 'string', 'max:20'],
            'name' => ['required', 'string', 'max:500'],
            'cs_name' => ['nullable', 'string', 'max:255'],
            'date' => ['required', 'date_format:Y-m-d'],
            'channel' => ['nullable', 'string', 'max:50'],
            'source' => ['nullable', 'string', 'max:50'],
            'filename' => ['nullable', 'string', 'max:255'],
            'members' => ['present', 'array', 'max:100000'],
        ]);

        $result = DB::transaction(function () use ($data) {
            $key = ['brand' => $data['brand'], 'name' => $data['name'], 'broadcast_date' => $data['date']];
            $fields = [
                'cs_name' => $data['cs_name'] ?? null, 'channel' => $data['channel'] ?? null, 'source' => $data['source'] ?? null,
                'filename' => $data['filename'] ?? null, 'phone_count' => count($data['members']), 'created_at' => now(),
            ];
            $id = DB::table('broadcast_lists')->where($key)->value('id');
            $replaced = $id !== null;
            if ($replaced) {
                DB::table('broadcast_list_members')->where('list_id', $id)->delete();
                DB::table('broadcast_lists')->where('id', $id)->update($fields);
            } else {
                $id = DB::table('broadcast_lists')->insertGetId([...$key, ...$fields]);
            }
            foreach (array_chunk($data['members'], self::CHUNK) as $chunk) {
                DB::table('broadcast_list_members')->insertOrIgnore(array_map(
                    fn ($m) => ['list_id' => $id, 'phone' => (string) $m['phone'], 'name' => $m['name'] ?? null], $chunk
                ));
            }

            return ['id' => $id, 'replaced' => $replaced];
        });

        return response()->json($result);
    }

    public function broadcastDelete(int $list): JsonResponse
    {
        DB::transaction(function () use ($list) {
            DB::table('broadcast_list_members')->where('list_id', $list)->delete();
            DB::table('broadcast_lists')->where('id', $list)->delete();
        });

        return response()->json(null, 204);
    }

    public function blastExportLog(Request $request): JsonResponse
    {
        $data = $request->validate([
            'filename' => ['required', 'string', 'max:255'],
            'segment_name' => ['nullable', 'string', 'max:500'],
            'brand' => ['nullable', 'string', 'max:20'],
            'customer_count' => ['required', 'integer', 'min:0'],
        ]);
        DB::table('blast_list_exports')->insert($data);

        return response()->json(null, 204);
    }

    public function stockSave(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['required', 'string', 'max:20'],
            'filename' => ['required', 'string', 'max:255'],
            'snapshot_date' => ['required', 'date_format:Y-m-d'],
            'ignored_count' => ['required', 'integer', 'min:0'],
            'rows' => ['present', 'array', 'max:50000'],
        ]);

        $id = DB::transaction(function () use ($data) {
            $id = DB::table('stock_imports')->insertGetId([
                'brand' => $data['brand'], 'filename' => $data['filename'], 'snapshot_date' => $data['snapshot_date'],
                'sku_count' => count($data['rows']), 'ignored_count' => $data['ignored_count'], 'imported_at' => now(),
            ]);
            foreach (array_chunk($data['rows'], self::CHUNK) as $chunk) {
                DB::table('stock_snapshots')->insert(array_map(fn ($r) => [
                    'snapshot_id' => $id, 'brand' => $data['brand'], 'sku' => $r['sku'], 'product_name' => $r['productName'],
                    'variation_label' => $r['variationLabel'] ?? null, 'variation_value' => $r['variationValue'] ?? null,
                    'warehouse' => $r['warehouse'], 'available' => $r['available'], 'on_order' => $r['onOrder'],
                    'reserved' => $r['reserved'], 'total' => $r['total'],
                ], $chunk));
            }

            return $id;
        });

        return response()->json(['id' => $id], 201);
    }

    public function stockDelete(int $import): JsonResponse
    {
        DB::transaction(function () use ($import) {
            DB::table('stock_snapshots')->where('snapshot_id', $import)->delete();
            DB::table('stock_imports')->where('id', $import)->delete();
        });

        return response()->json(null, 204);
    }

    public function segmentSave(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:500'],
            'description' => ['nullable', 'string', 'max:2000'],
            'conditions_json' => ['required', 'string'],
            'brand' => ['nullable', 'string', 'max:20'],
        ]);
        $id = DB::table('saved_segments')->insertGetId([...$data, 'created_at' => now(), 'updated_at' => now()]);

        return response()->json(['id' => $id], 201);
    }

    public function segmentDelete(int $segment): JsonResponse
    {
        DB::table('saved_segments')->where('id', $segment)->delete();

        return response()->json(null, 204);
    }

    public function segmentTouch(int $segment): JsonResponse
    {
        DB::table('saved_segments')->where('id', $segment)->update(['updated_at' => now()]);

        return response()->json(['id' => $segment]);
    }

    /** Bentuk 62xxxx, sama dengan normalizePhone di parser.ts Lead. */
    private static function phoneKey(string $phone): string
    {
        $digits = preg_replace('/\D/', '', $phone);
        if (str_starts_with($digits, '0')) {
            return '62'.substr($digits, 1);
        }

        return str_starts_with($digits, '8') ? '62'.$digits : $digits;
    }
}
