<?php

namespace App\TodoProgram;

use Illuminate\Support\Facades\DB;

/**
 * Rumus tunggal atribusi omzet order lagi (GMV Finance) dari tabel orders (dipakai Lead Control Room & Riwayat CS).
 * Seluruh method di kelas ini murni baca (read-only) dan tidak mengubah flow_status.
 */
class OrderAttribution
{
    public const REVENUE_EXPR = 'COALESCE(o.finance_value, GREATEST(0, COALESCE(o.total, 0) - COALESCE(o.shipping_fee, 0) - COALESCE(o.cod_fee, 0)))';

    public const VALID_ORDER_WHERE = "COALESCE(o.status_order, '') NOT IN ('cancelled', 'canceled', 'batal', 'returned')
        AND COALESCE(o.status_fulfillment, '') NOT IN ('cancelled', 'request_cancel', 'request_return')";

    /**
     * Atribusi per baris todo_customers untuk satu program (dipakai LeadTodoProgramController::syncOrderAttribution).
     *
     * @return list<object>
     */
    public static function rowsForProgram(int $programId, string $brand, int $attributionDays): array
    {
        $days = max(1, min(90, $attributionDays));
        $rev = self::REVENUE_EXPR;
        $valid = self::VALID_ORDER_WHERE;

        return DB::select(
            "WITH first_sent AS (
                SELECT tc.id AS tc_id, tc.todo_id, tc.customer_id,
                       COALESCE(tc.flow_status, 'belum') AS flow_status,
                       min(e.created_at) AS sent_at
                FROM todo_customers tc
                JOIN todos t ON t.id = tc.todo_id
                JOIN todo_customer_events e ON e.todo_customer_id = tc.id AND e.kind = 'sent'
                WHERE t.program_id = ?
                GROUP BY tc.id, tc.todo_id, tc.customer_id, tc.flow_status
            )
            SELECT fs.tc_id, fs.todo_id, fs.flow_status,
                   COALESCE(SUM({$rev}), 0) AS revenue
            FROM first_sent fs
            JOIN orders o ON o.customer_id = fs.customer_id
            WHERE o.brand = ?
              AND {$valid}
              AND o.order_at > fs.sent_at
              AND o.order_at <= fs.sent_at + (? * interval '1 day')
            GROUP BY fs.tc_id, fs.todo_id, fs.flow_status",
            [$programId, $brand, $days]
        );
    }

    /**
     * Total omzet order lagi per todo_id dalam satu query agregat (dipakai GET /api/todo-programs/history).
     *
     * @param  list<int>  $todoIds
     * @return array<int, float>
     */
    public static function revenueByTodoIds(array $todoIds): array
    {
        return array_map(fn ($r) => $r['revenue'], self::statsByTodoIds($todoIds));
    }

    /**
     * Omzet dan jumlah customer yang order lagi dalam masa atribusi, per todo.
     *
     * @param  list<int>  $todoIds
     * @return array<int, array{revenue: float, customers: int}>
     */
    public static function statsByTodoIds(array $todoIds): array
    {
        if ($todoIds === []) {
            return [];
        }
        $marks = implode(',', array_fill(0, count($todoIds), '?'));
        $rev = self::REVENUE_EXPR;
        $valid = self::VALID_ORDER_WHERE;

        $rows = DB::select(
            "WITH first_sent AS (
                SELECT tc.id AS tc_id, tc.todo_id, tc.customer_id, p.brand,
                       LEAST(90, GREATEST(1, COALESCE(p.attribution_days, 14))) AS attr_days,
                       min(e.created_at) AS sent_at
                FROM todo_customers tc
                JOIN todos t ON t.id = tc.todo_id
                JOIN todo_programs p ON p.id = t.program_id
                JOIN todo_customer_events e ON e.todo_customer_id = tc.id AND e.kind = 'sent'
                WHERE tc.todo_id IN ({$marks})
                GROUP BY tc.id, tc.todo_id, tc.customer_id, p.brand, p.attribution_days
            )
            SELECT fs.todo_id, COALESCE(SUM({$rev}), 0) AS revenue, count(DISTINCT fs.customer_id) AS customers
            FROM first_sent fs
            JOIN orders o ON o.customer_id = fs.customer_id AND o.brand = fs.brand
            WHERE {$valid}
              AND o.order_at > fs.sent_at
              AND o.order_at <= fs.sent_at + (fs.attr_days * interval '1 day')
            GROUP BY fs.todo_id",
            $todoIds
        );

        $out = [];
        foreach ($rows as $r) {
            $out[(int) $r->todo_id] = ['revenue' => round((float) $r->revenue), 'customers' => (int) $r->customers];
        }

        return $out;
    }

    /**
     * Omzet order lagi per todo_customer_id (untuk maks 50 baris di satu halaman queue riwayat).
     *
     * @param  list<int>  $todoCustomerIds
     * @return array<int, float>
     */
    public static function revenueByTodoCustomerIds(array $todoCustomerIds): array
    {
        if ($todoCustomerIds === []) {
            return [];
        }
        $marks = implode(',', array_fill(0, count($todoCustomerIds), '?'));
        $rev = self::REVENUE_EXPR;
        $valid = self::VALID_ORDER_WHERE;

        $rows = DB::select(
            "WITH first_sent AS (
                SELECT tc.id AS tc_id, tc.customer_id, p.brand,
                       LEAST(90, GREATEST(1, COALESCE(p.attribution_days, 14))) AS attr_days,
                       min(e.created_at) AS sent_at
                FROM todo_customers tc
                JOIN todos t ON t.id = tc.todo_id
                JOIN todo_programs p ON p.id = t.program_id
                JOIN todo_customer_events e ON e.todo_customer_id = tc.id AND e.kind = 'sent'
                WHERE tc.id IN ({$marks})
                GROUP BY tc.id, tc.customer_id, p.brand, p.attribution_days
            )
            SELECT fs.tc_id, COALESCE(SUM({$rev}), 0) AS revenue
            FROM first_sent fs
            JOIN orders o ON o.customer_id = fs.customer_id AND o.brand = fs.brand
            WHERE {$valid}
              AND o.order_at > fs.sent_at
              AND o.order_at <= fs.sent_at + (fs.attr_days * interval '1 day')
            GROUP BY fs.tc_id",
            $todoCustomerIds
        );

        $out = [];
        foreach ($rows as $r) {
            $val = round((float) $r->revenue);
            if ($val > 0) {
                $out[(int) $r->tc_id] = $val;
            }
        }

        return $out;
    }
}
