<?php

namespace App\FollowUp;

use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Tambahan khusus web untuk Follow Up Bulanan (CS dan Lead):
 *   jatuhTempo  customer yang jatuh tempo beli ulang di bulan ini menurut siklus belinya sendiri
 *   enrich      segmen RFM dan CP terakhir yang ditandai (berapa hari lalu) per customer
 *
 * Siklus = rata-rata jarak hari antar hari beli (order sah, sebelum bulan itu). Customer dengan satu
 * hari beli memakai DEFAULT_CYCLE. Jatuh tempo = hari beli terakhir + siklus (tanggal WIB).
 * Closing = order sah pertama customer di bulan itu, brand yang sama, CS mana pun.
 */
class FollowUpBulananExtra
{
    public const DEFAULT_CYCLE = 30;

    public const STAGE_LABELS = [0 => 'CP1', 15 => 'CP2', 30 => 'CP3', 35 => 'CP4', 39 => 'CP5'];

    private const VALID = "coalesce(%s.status_order, '') NOT IN ('cancelled', 'returned', 'request_return')";

    private static function wib(string $a): string
    {
        return "({$a}.order_at AT TIME ZONE 'Asia/Jakarta')";
    }

    /**
     * @param  string  $scope  predikat SQL atas order alias `o` (kepemilikan CS), boleh 'true'
     * @param  list<mixed>  $scopeBindings
     * @return array{total: int, rows: list<object>}
     */
    public static function jatuhTempo(string $scope, array $scopeBindings, ?string $brand, Carbon $month, int $page, int $size): array
    {
        $start = $month->copy()->startOfMonth()->toDateString();
        $end = $month->copy()->startOfMonth()->addMonth()->toDateString();
        $brandO = $brand ? 'AND o.brand = ?' : '';
        $brandArg = $brand ? [$brand] : [];
        $valid = fn (string $a) => sprintf(self::VALID, $a);
        $cycle = self::DEFAULT_CYCLE;
        $wo = self::wib('o');

        $cte = "WITH h AS (
              SELECT o.customer_id, count(DISTINCT {$wo}::date) AS days_n,
                     min({$wo}) AS first_at, max({$wo}) AS last_at
                FROM orders o
               WHERE {$scope} {$brandO} AND {$valid('o')} AND {$wo} < ?::timestamp
               GROUP BY o.customer_id
            ), d AS (
              SELECT customer_id, days_n, last_at,
                     CASE WHEN days_n >= 2
                          THEN greatest(1, round((last_at::date - first_at::date)::numeric / (days_n - 1)))::int
                          ELSE {$cycle} END AS cycle_days
                FROM h
            ), j AS (
              SELECT d.*, (d.last_at::date + d.cycle_days) AS due FROM d
               WHERE d.last_at::date + d.cycle_days >= ?::date AND d.last_at::date + d.cycle_days < ?::date
            )";
        $cteArgs = [...$scopeBindings, ...$brandArg, $start, $start, $end];

        $total = (int) DB::selectOne("{$cte} SELECT count(*) AS n FROM j", $cteArgs)->n;

        $brandCur = $brand ? 'AND cur.brand = ?' : '';
        $brandX = $brand ? 'AND x.brand = ?' : '';
        $rows = DB::select(
            "{$cte}
             SELECT c.id AS customer_id, c.customer_name, c.customer_phone,
                    COALESCE(o2.cs_new_name, o2.cs_retention_name, o2.cs_raw) AS cs,
                    to_char(j.last_at, 'YYYY-MM-DD HH24:MI:SS') AS tanggal_beli,
                    o2.product_summary AS jenis_barang, o2.total AS harga_terakhir,
                    j.days_n AS jumlah_beli, j.cycle_days AS siklus_hari, (j.days_n < 2) AS siklus_default,
                    to_char(j.due, 'YYYY-MM-DD') AS jatuh_tempo,
                    (SELECT to_char(min(".self::wib('cur')."), 'YYYY-MM-DD HH24:MI:SS') FROM orders cur
                      WHERE cur.customer_id = c.id AND {$valid('cur')} {$brandCur}
                        AND ".self::wib('cur')." >= ?::timestamp AND ".self::wib('cur')." < ?::timestamp) AS closing_date
               FROM j
               JOIN customers c ON c.id = j.customer_id
               JOIN LATERAL (
                 SELECT x.cs_new_name, x.cs_retention_name, x.cs_raw, x.product_summary, x.total FROM orders x
                  WHERE x.customer_id = j.customer_id AND ".self::wib('x')." = j.last_at {$brandX}
                  ORDER BY x.id DESC LIMIT 1
               ) o2 ON true
              ORDER BY j.due, c.id
              LIMIT ? OFFSET ?",
            [...$cteArgs, ...$brandArg, $start, $end, ...$brandArg, $size, $page * $size]
        );

        foreach ($rows as $r) {
            $r->harga_terakhir = $r->harga_terakhir === null ? null : (float) $r->harga_terakhir;
            $r->jumlah_beli = (int) $r->jumlah_beli;
            $r->siklus_hari = (int) $r->siklus_hari;
            $r->siklus_default = (bool) $r->siklus_default;
        }

        return ['total' => $total, 'rows' => $rows];
    }

    /**
     * Segmen RFM dan CP terakhir yang sudah ditandai (onboarding atau follow up), per customer.
     *
     * @param  list<int>  $ids
     * @return array<int, array{segment: ?string, cp_label: ?string, cp_marked_at: ?string, cp_days: ?int}>
     */
    public static function enrich(array $ids, ?string $brand): array
    {
        $ids = array_values(array_unique(array_map('intval', $ids)));
        if ($ids === []) {
            return [];
        }
        $in = implode(',', array_fill(0, count($ids), '?'));
        $brandO = $brand ? 'AND o.brand = ?' : '';
        $brandArg = $brand ? [$brand] : [];

        $rows = DB::select(
            "SELECT c.id, c.rfm_segment, cp.src, cp.stage,
                    to_char(cp.completed_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS marked_at,
                    (now() AT TIME ZONE 'Asia/Jakarta')::date - (cp.completed_at AT TIME ZONE 'Asia/Jakarta')::date AS days
               FROM customers c
               LEFT JOIN LATERAL (
                 SELECT * FROM (
                   SELECT 'onboarding' AS src, s.stage, s.completed_at FROM onboarding s JOIN orders o ON o.id = s.order_id
                    WHERE o.customer_id = c.id AND s.status = 'sudah' AND s.completed_at IS NOT NULL {$brandO}
                   UNION ALL
                   SELECT 'follow_ups', s.stage, s.completed_at FROM follow_ups s JOIN orders o ON o.id = s.order_id
                    WHERE o.customer_id = c.id AND s.status = 'sudah' AND s.completed_at IS NOT NULL {$brandO}
                 ) u ORDER BY u.completed_at DESC, u.stage DESC LIMIT 1
               ) cp ON true
              WHERE c.id IN ({$in})",
            [...$brandArg, ...$brandArg, ...$ids]
        );

        $out = [];
        foreach ($rows as $r) {
            $label = $r->stage === null ? null
                : ($r->src === 'onboarding' ? 'Onboarding ' : 'Follow Up ').(self::STAGE_LABELS[(int) $r->stage] ?? 'CP?');
            $out[(int) $r->id] = [
                'segment' => $r->rfm_segment,
                'cp_label' => $label,
                'cp_marked_at' => $r->marked_at,
                'cp_days' => $r->days === null ? null : (int) $r->days,
            ];
        }

        return $out;
    }

    /** Tempel hasil enrich ke tiap baris (kolom segment, cp_label, cp_marked_at, cp_days). */
    public static function attach(array $rows, ?string $brand): array
    {
        $extra = self::enrich(array_map(fn ($r) => (int) $r->customer_id, $rows), $brand);
        foreach ($rows as $r) {
            $e = $extra[(int) $r->customer_id] ?? ['segment' => null, 'cp_label' => null, 'cp_marked_at' => null, 'cp_days' => null];
            foreach ($e as $k => $v) {
                $r->{$k} = $v;
            }
        }

        return $rows;
    }
}
