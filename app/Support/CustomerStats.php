<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;

class CustomerStats
{
    /**
     * Hitung ulang jumlah order, spend, tanggal order pertama/terakhir dari tabel orders, lalu
     * nama/alamat/kecamatan mengikuti order terbaru, kecuali nilai yang diketik manual di CS
     * (tidak sama dengan order mana pun). Padanan refreshCustomerOrderStats() Lead.
     *
     * @param  list<int>  $ids
     */
    public static function refresh(array $ids): void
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
