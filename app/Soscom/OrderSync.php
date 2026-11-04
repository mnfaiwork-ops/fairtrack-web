<?php

namespace App\Soscom;

use App\Cs\ScheduleGenerator;
use App\Support\CustomerStats;
use Illuminate\Support\Facades\DB;

/**
 * Upsert hasil /orders/export, padanan importWarehouse.ts Lead: order dicocokkan lewat
 * reference_no (order_id dari xlsx kadang placeholder "0"), order lama hanya diperbarui
 * status/resi/catatan/alasan retur, order baru ikut membuat atau menautkan customer lewat no. HP,
 * lalu alert retur per tahap dan statistik customer yang tersentuh dihitung ulang.
 *
 * Jadwal CP1-CP3 order ikut dibuat di sini. Belum di sini: RFM dan CLTV (belum diport).
 */
class OrderSync
{
    /** Kolom order lama yang boleh berubah saat ditarik ulang. */
    private const MUTABLE = ['status_order', 'status_fulfillment', 'awb', 'note', 'reason_return'];

    public function __construct(private OrderMapper $mapper, private ScheduleGenerator $schedule)
    {
    }

    /**
     * @param  list<array<string, mixed>>  $rows
     * @return array{fetched:int, inserted:int, updated:int, unchanged:int, new_return_alerts:int}
     */
    public function sync(string $brand, array $rows): array
    {
        $result = ['fetched' => count($rows), 'inserted' => 0, 'updated' => 0, 'unchanged' => 0, 'new_return_alerts' => 0];

        DB::transaction(function () use ($brand, $rows, &$result) {
            $roster = $this->roster($brand);
            $touched = [];

            foreach ($rows as $row) {
                $o = $this->mapper->map($row, $brand, $roster);
                $existing = $this->findExisting($o['order_id'], $o['reference_no']);

                if ($existing) {
                    $orderRowId = $existing->id;
                    $customerId = $existing->customer_id;
                    $changes = $this->changes($existing, $o);
                    if ($changes) {
                        DB::table('orders')->where('id', $existing->id)->update($changes);
                        $result['updated']++;
                    } else {
                        $result['unchanged']++;
                    }
                    $isNewOrChanged = (bool) $changes;
                } else {
                    $customerId = $this->upsertCustomer($o);
                    $orderRowId = DB::table('orders')->insertGetId([...$o, 'customer_id' => $customerId]);
                    $result['inserted']++;
                    $isNewOrChanged = true;
                }

                if ($customerId !== null) {
                    $touched[$customerId] = true;
                }
                if ($isNewOrChanged) {
                    $this->schedule->forOrder($orderRowId);
                }
                $category = $this->returnCategory($o['status_order'], $o['status_fulfillment']);
                if ($category && $isNewOrChanged && $this->upsertReturnAlert($orderRowId, $customerId, $category, $o['reason_return'])) {
                    $result['new_return_alerts']++;
                }
            }

            CustomerStats::refresh(array_keys($touched));
        });

        return $result;
    }

    /**
     * cs_new_mappings aktif + nama retention yang sudah tercatat di orders (tanpa handle gabungan
     * "A & B"), kecuali nama yang dipetakan sebagai CS New di brand yang sama (csRules.ts Lead 1.20.0).
     */
    private function roster(string $brand): array
    {
        return array_column(DB::select(
            "SELECT name FROM (
               SELECT lower(trim(cs_retention_name)) AS name FROM cs_new_mappings
                WHERE is_active AND brand = ? AND trim(coalesce(cs_retention_name, '')) <> ''
               UNION
               SELECT lower(trim(cs_retention_name)) FROM orders
                WHERE brand = ? AND trim(coalesce(cs_retention_name, '')) <> '' AND cs_retention_name NOT LIKE '%&%'
             ) r
             WHERE NOT EXISTS (
               SELECT 1 FROM cs_new_mappings m
                WHERE m.is_active AND m.brand = ? AND lower(trim(m.cs_new_name)) = r.name
             )",
            [$brand, $brand, $brand]
        ), 'name');
    }

    private function findExisting(?string $orderId, ?string $referenceNo): ?object
    {
        $query = DB::table('orders')->select('id', 'order_id', 'reference_no', 'customer_id', 'awb_date', 'complete_date', ...self::MUTABLE);
        if ($referenceNo !== null) {
            // Data Lead punya resi kembar: baris placeholder (order_id "0") dari batch awal + baris
            // asli. Yang diperbarui baris asli: order_id sama dengan API, lalu yang bukan placeholder.
            return $query->where('reference_no', $referenceNo)
                ->orderByRaw('order_id IS NOT DISTINCT FROM ? DESC', [$orderId])
                ->orderByRaw("coalesce(order_id, '') IN ('', '0')")
                ->orderBy('id')
                ->first();
        }
        if ($orderId !== null) {
            return $query->where('order_id', $orderId)->whereNull('reference_no')->orderBy('id')->first();
        }

        return null;
    }

    /** @return array<string, mixed> kolom yang berubah; kosong = order tidak berubah */
    private function changes(object $existing, array $o): array
    {
        $changes = [];
        foreach (self::MUTABLE as $col) {
            // Export xlsx lama menyimpan sel kosong sebagai '', API sebagai NULL lewat mapper.
            $old = trim((string) $existing->{$col});
            if (($old === '' ? null : $old) !== $o[$col]) {
                $changes[$col] = $o[$col];
            }
        }
        // Tanggal resi & selesai hanya diisi sekali, tidak pernah ditimpa.
        foreach (['awb_date', 'complete_date'] as $col) {
            if ($existing->{$col} === null && $o[$col] !== null) {
                $changes[$col] = $o[$col];
            }
        }
        // order_id placeholder dari xlsx ("0") diganti id asli, kecuali pasangan itu sudah ada.
        if (in_array($existing->order_id, [null, '', '0'], true) && $o['order_id'] !== null
            && ! DB::table('orders')->where('order_id', $o['order_id'])->where('reference_no', $existing->reference_no)->exists()) {
            $changes['order_id'] = $o['order_id'];
        }

        return $changes;
    }

    private function upsertCustomer(array $o): ?int
    {
        if ($o['customer_phone'] === null) {
            return null;
        }

        $id = DB::table('customers')->where('customer_phone', $o['customer_phone'])->orderBy('id')->value('id');
        if ($id !== null) {
            DB::table('customers')->where('id', $id)->update(['brand' => $o['brand']]);

            return $id;
        }

        return DB::table('customers')->insertGetId([
            'customer_name' => $o['customer_name'],
            'customer_phone' => $o['customer_phone'],
            'customer_address' => $o['customer_address'],
            'customer_district' => $o['customer_district'],
            'brand' => $o['brand'],
            'first_order_at' => $o['order_at'],
            'last_order_at' => $o['order_at'],
        ]);
    }

    private function returnCategory(?string $statusOrder, ?string $statusFulfillment): ?string
    {
        return match (true) {
            $statusFulfillment === 'problem' => 'problem',
            $statusOrder === 'returned' && $statusFulfillment === 'request_return' => 'return_process',
            $statusOrder === 'returned' && $statusFulfillment === 'returned' => 'returned',
            default => null,
        };
    }

    /**
     * true hanya bila alert baru dibuat. Alert yang sudah ada cuma diisi alasan returnya kalau
     * masih kosong: tahap `problem` muncul sebelum kurir memberi alasan, dan alasan yang sudah
     * dibaca CS tidak ditimpa.
     */
    private function upsertReturnAlert(int $orderRowId, ?int $customerId, string $category, ?string $reason): bool
    {
        $existing = DB::table('return_alerts')->where('order_id', $orderRowId)->where('category', $category);
        if ($existing->exists()) {
            if ($reason !== null) {
                (clone $existing)->whereRaw("trim(coalesce(reason_return, '')) = ''")->update(['reason_return' => $reason]);
            }

            return false;
        }

        DB::table('return_alerts')->insert([
            'order_id' => $orderRowId, 'customer_id' => $customerId, 'category' => $category, 'reason_return' => $reason,
        ]);

        return true;
    }
}
