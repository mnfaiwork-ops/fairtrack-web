<?php

namespace App\Http\Controllers;

use App\Console\Commands\DerivedRunRequested;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/** Penulisan Pengaturan Lead dan halaman Deteksi Duplikasi / Belum Ter-assign; admin+. */
class LeadSettingsController extends Controller
{
    private const BRANDS = ['amura', 'reglow'];

    private const MONTH = 'regex:/^\d{4}-\d{2}$/';

    private const CS_NEW_PLACEHOLDER = '(belum ada CS New)';

    public function skuPriceSave(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['required', Rule::in(self::BRANDS)],
            'sku' => ['required', 'string', 'max:200'],
            'product_name' => ['nullable', 'string', 'max:500'],
            'price' => ['required', 'numeric', 'min:0'],
            'is_gift' => ['required', 'boolean'],
        ]);
        // Harga yang diedit hanya baris dasar (valid_from 2000-01-01), sama seperti SKU_PRICE_UPSERT_SQL.
        DB::table('sku_prices')->upsert([[
            'brand' => $data['brand'], 'sku' => trim($data['sku']), 'product_name' => $data['product_name'] ?? null,
            'end_user_price' => $data['is_gift'] ? 0 : $data['price'], 'is_gift' => $data['is_gift'],
            'valid_from' => '2000-01-01', 'updated_at' => now(),
        ]], ['brand', 'sku', 'valid_from'], ['product_name', 'end_user_price', 'is_gift', 'updated_at']);

        return response()->json(['ok' => true]);
    }

    public function skuPriceDelete(int $id): JsonResponse
    {
        DB::table('sku_prices')->where('id', $id)->delete();

        return response()->json(['ok' => true]);
    }

    public function mappingAdd(Request $request): JsonResponse
    {
        $data = $request->validate([
            'cs_new_name' => ['required', 'string', 'max:200'],
            'cs_retention_name' => ['required', 'string', 'max:200'],
            'brand' => ['nullable', 'string', 'max:20'],
        ]);
        $name = trim($data['cs_new_name']);
        // Satu CS New hanya boleh punya satu pasangan aktif; placeholder boleh banyak.
        DB::transaction(function () use ($data, $name) {
            if ($name !== self::CS_NEW_PLACEHOLDER) {
                DB::table('cs_new_mappings')->where('cs_new_name', $name)->where('is_active', true)->update(['is_active' => false]);
            }
            DB::table('cs_new_mappings')->insert([
                'cs_new_name' => $name, 'cs_retention_name' => trim($data['cs_retention_name']),
                'brand' => $data['brand'] ?? null,
            ]);
        });

        return response()->json(['ok' => true], 201);
    }

    public function mappingRemove(int $id): JsonResponse
    {
        DB::table('cs_new_mappings')->where('id', $id)->update(['is_active' => false]);

        return response()->json(['ok' => true]);
    }

    public function gmvTarget(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['required', Rule::in(self::BRANDS)],
            'month' => ['required', self::MONTH],
            'amount' => ['present', 'nullable', 'numeric', 'min:0'],
        ]);
        $key = ['brand' => $data['brand'], 'month' => $data['month']];
        $this->saveTarget('gmv_targets', $key, $data['amount']);

        return response()->json(['ok' => true]);
    }

    public function csTarget(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['required', Rule::in(self::BRANDS)],
            'month' => ['required', self::MONTH],
            'cs_name' => ['required', 'string', 'max:200'],
            'amount' => ['present', 'nullable', 'numeric', 'min:0'],
        ]);
        $key = ['brand' => $data['brand'], 'month' => $data['month'], 'cs_name' => $data['cs_name']];
        $this->saveTarget('cs_targets', $key, $data['amount']);

        return response()->json(['ok' => true]);
    }

    private function saveTarget(string $table, array $key, mixed $amount): void
    {
        if ($amount === null) {
            DB::table($table)->where($key)->delete();

            return;
        }
        DB::table($table)->upsert([[...$key, 'amount' => $amount, 'updated_at' => now()]], array_keys($key), ['amount', 'updated_at']);
    }

    public function broadcastCategory(Request $request): JsonResponse
    {
        $data = $request->validate([
            'broadcast_name' => ['required', 'string', 'max:500'],
            'category' => ['present', 'nullable', Rule::in(['marketing', 'utility', 'otp'])],
        ]);
        if ($data['category'] === null) {
            DB::table('everpro_broadcast_categories')->where('broadcast_name', $data['broadcast_name'])->delete();
        } else {
            DB::table('everpro_broadcast_categories')->upsert([[
                'broadcast_name' => $data['broadcast_name'], 'category' => $data['category'], 'updated_at' => now(),
            ]], ['broadcast_name'], ['category', 'updated_at']);
        }

        return response()->json(['ok' => true]);
    }

    public function duplicateClose(Request $request, int $id): JsonResponse
    {
        $data = $request->validate(['reason' => ['required', 'string', 'max:2000']]);
        $updated = DB::table('duplicate_detections')->where('id', $id)->update([
            'is_dismissed' => true, 'dismiss_reason' => $data['reason'], 'dismissed_at' => now(),
        ]);
        abort_unless($updated, 404);

        return response()->json(['ok' => true]);
    }

    public function unassignedAssign(Request $request): JsonResponse
    {
        $data = $request->validate([
            'customer_ids' => ['required', 'array', 'max:5000'],
            'customer_ids.*' => ['integer'],
            'brand' => ['required', Rule::in(self::BRANDS)],
        ]);
        DB::transaction(function () use ($data) {
            DB::table('customers')->whereIn('id', $data['customer_ids'])->update(['brand' => $data['brand']]);
            DB::table('orders')->whereNull('brand')->whereIn('customer_id', $data['customer_ids'])->update(['brand' => $data['brand']]);
        });
        DerivedRunRequested::request(['cltv', 'btyd']);

        return response()->json(['ok' => true]);
    }

    /** Pelanggan tanpa brand yang salah satu ordernya sudah punya brand: brand itu dipakai lagi. */
    public function unassignedBackfill(): JsonResponse
    {
        $rows = DB::select(
            'SELECT DISTINCT ON (customer_id) customer_id, brand FROM orders
              WHERE brand IS NOT NULL AND customer_id IN (SELECT id FROM customers WHERE brand IS NULL)
              ORDER BY customer_id, id'
        );
        DB::transaction(function () use ($rows) {
            foreach ($rows as $row) {
                DB::table('customers')->where('id', $row->customer_id)->update(['brand' => $row->brand]);
                DB::table('orders')->whereNull('brand')->where('customer_id', $row->customer_id)->update(['brand' => $row->brand]);
            }
        });
        if ($rows) {
            DerivedRunRequested::request(['cltv', 'btyd']);
        }

        return response()->json(['resolved' => count($rows)]);
    }

    /** Khusus owner. Keputusan Fai 5 Nov: reset brand dan reset semua tidak tersedia di web. */
    public function unassignedDelete(): JsonResponse
    {
        $ids = 'SELECT id FROM customers WHERE brand IS NULL';
        $count = DB::table('customers')->whereNull('brand')->count();
        if ($count === 0) {
            return response()->json(['deleted' => 0]);
        }
        DB::transaction(function () use ($ids) {
            foreach (['onboarding', 'follow_ups', 'daily_tracker', 'return_alerts', 'return_handling_events', 'everpro_blasts', 'todo_customers'] as $table) {
                DB::delete("DELETE FROM {$table} WHERE customer_id IN ({$ids})");
            }
            DB::delete("DELETE FROM duplicate_detections WHERE matched_customer_id IN ({$ids})
                OR new_order_id IN (SELECT id FROM orders WHERE customer_id IN ({$ids}))");
            DB::delete("DELETE FROM orders WHERE customer_id IN ({$ids})");
            DB::table('customers')->whereNull('brand')->delete();
        });
        DerivedRunRequested::request(['cltv', 'btyd']);

        return response()->json(['deleted' => $count]);
    }

    public function derivedRun(Request $request): JsonResponse
    {
        $data = $request->validate([
            'parts' => ['required', 'array', 'min:1'],
            'parts.*' => [Rule::in(DerivedRunRequested::PARTS)],
        ]);
        DerivedRunRequested::request($data['parts']);

        return response()->json(DerivedRunRequested::status(), 202);
    }

    public function derivedStatus(): JsonResponse
    {
        return response()->json(DerivedRunRequested::status());
    }
}
