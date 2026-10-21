<?php

namespace App\Soscom;

use Illuminate\Support\Facades\DB;

/**
 * Upsert hasil /orders/export, padanan importWarehouse.ts Lead: order dicocokkan lewat
 * reference_no (order_id dari xlsx kadang placeholder "0"), order lama hanya diperbarui
 * status/resi/catatan/alasan retur, order baru ikut membuat atau menautkan customer lewat no. HP,
 * lalu alert retur per tahap dan statistik customer yang tersentuh dihitung ulang.
 *
 * Belum di sini: RFM, CLTV, dan jadwal onboarding/follow-up untuk order baru (belum diport).
 */
class OrderSync
{
    /** Kolom order lama yang boleh berubah saat ditarik ulang. */
    private const MUTABLE = ['status_order', 'status_fulfillment', 'awb', 'note', 'reason_return'];

    public function __construct(private OrderMapper $mapper)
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
                $category = $this->returnCategory($o['status_order'], $o['status_fulfillment']);
                if ($category && $isNewOrChanged && $this->upsertReturnAlert($orderRowId, $customerId, $category, $o['reason_return'])) {
                    $result['new_return_alerts']++;
                }
            }

            $this->refreshCustomers(array_keys($touched));
        });

        return $result;
    }

    /** cs_new_mappings aktif + nama retention yang sudah tercatat di orders (tanpa handle gabungan "A & B"). */
    private function roster(string $brand): array
    {
        return array_column(DB::select(
            "SELECT lower(trim(cs_retention_name)) AS name FROM cs_new_mappings
              WHERE is_active AND brand = ? AND trim(coalesce(cs_retention_name, '')) <> ''
             UNION
             SELECT lower(trim(cs_retention_name)) FROM orders
              WHERE brand = ? AND trim(coalesce(cs_retention_name, '')) <> '' AND cs_retention_name NOT LIKE '%&%'",
            [$brand, $brand]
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

    /**
     * Hitung ulang jumlah order, spend, tanggal order pertama/terakhir dari tabel orders, lalu
     * nama/alamat/kecamatan mengikuti order terbaru, kecuali nilai yang diketik manual di CS
     * (tidak sama dengan order mana pun). Padanan refreshCustomerOrderStats() Lead.
     *
     * @param  list<int>  $ids
     */
    private function refreshCustomers(array $ids): void
    {
        if (! $ids) {
            return;
        }
        $ids = '{'.implode(',', $ids).'}';

        DB::update(
            'UPDATE customers SET total_orders = a.cnt, total_spend = a.spend, first_order_at = a.first, last_order_at = a.last
             FROM (SELECT customer_id, count(*) AS cnt, coalesce(sum(total), 0) AS spend,
                          min(order_at) AS first, max(order_at) AS last
                   FROM orders WHERE customer_id = ANY(?::bigint[]) GROUP BY customer_id) a
             WHERE customers.id = a.customer_id',
            [$ids]
        );

        $keep = fn (string $col, string $latest) => "CASE
            WHEN coalesce(trim({$latest}), '') <> ''
              AND (coalesce(trim(customers.{$col}), '') = ''
                OR EXISTS (SELECT 1 FROM orders x WHERE x.customer_id = customers.id
                           AND x.{$col} IS NOT DISTINCT FROM customers.{$col}))
            THEN {$latest} ELSE customers.{$col} END";
        DB::update(
            "UPDATE customers SET
                customer_name = {$keep('customer_name', 'l.n')},
                customer_address = {$keep('customer_address', 'l.a')},
                customer_district = {$keep('customer_district', 'l.d')}
             FROM (SELECT DISTINCT ON (customer_id) customer_id, customer_name AS n,
                          customer_address AS a, customer_district AS d
                   FROM orders WHERE customer_id = ANY(?::bigint[])
                   ORDER BY customer_id, order_at DESC NULLS LAST, id DESC) l
             WHERE customers.id = l.customer_id",
            [$ids]
        );
    }
}
