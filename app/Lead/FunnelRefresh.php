<?php

namespace App\Lead;

use Illuminate\Support\Facades\DB;

/**
 * Mengisi funnel_gate_rows untuk halaman Corong Drop-off (khusus web, tidak ada di desktop).
 * Definisi: docs/superpowers/specs/2026-12-04-corong-drop-off-design.md bagian 3.
 */
class FunnelRefresh
{
    /** Batas At-Risk per brand; harus sama dengan thresholdsFor di frontend/src/lib/rfmSegment.ts. */
    public const AT_RISK_DAYS = ['amura' => 90, 'reglow' => 120];

    /**
     * @param  string|null  $today  tanggal WIB 'YYYY-MM-DD' yang dianggap hari ini; null = hari ini
     * @return array<string,int> jumlah baris per brand
     */
    public static function run(?string $today = null): array
    {
        $asOf = $today ?? now('Asia/Jakarta')->toDateString();
        $counts = [];
        foreach (self::AT_RISK_DAYS as $brand => $atRisk) {
            DB::transaction(function () use ($brand, $atRisk, $asOf, &$counts) {
                DB::delete('DELETE FROM funnel_gate_rows WHERE brand = ?', [$brand]);
                $counts[$brand] = DB::affectingStatement(self::SQL, [$brand, $asOf, $atRisk]);
            });
        }

        return $counts;
    }

    // Onboarding: customer tanpa tahap 'sudah' yang punya tahap di-skip dikeluarkan dari perbandingan.
    // Skip terbanyak karena "Customer sudah repeat order": mereka naik sebelum jadwal, jadi kalau ikut
    // dihitung sebagai "belum dijalankan", % naik kelompok itu naik dengan sendirinya.
    // Subquery korelasi per customer timeout di data penuh, jadi semuanya CTE + join.
    // Hari bisnis order: tanggal WIB dari order_at + 10 jam (tutup 14.00), Minggu pindah ke Senin,
    // sama dengan CsScope::businessDaySql.
    private const SQL = <<<'SQL'
        INSERT INTO funnel_gate_rows (brand, gate, customer_id, first_order_date, entry_order_id, entry_date, cs, status,
            target_date, target_value, onboarding_state, has_followup, entry_skus, as_of, computed_at)
        WITH p AS (SELECT ?::text AS brand, ?::date AS as_of, ?::int AS at_risk),
        v AS (
          SELECT o.id, o.customer_id, o.order_at, (o.order_at AT TIME ZONE 'Asia/Jakarta')::date AS d,
                 coalesce(o.finance_value, o.total) AS val,
                 nullif(trim(o.cs_retention_name), '') AS csr, nullif(trim(o.cs_new_name), '') AS csn,
                 o.product_summary AS ps,
                 row_number() OVER (PARTITION BY o.customer_id ORDER BY o.order_at, o.id) AS n
            FROM orders o, p
           WHERE o.brand = p.brand AND o.customer_id IS NOT NULL
             AND coalesce(o.status_order, '') NOT IN ('cancelled', 'returned', 'request_return')
             AND (o.order_at AT TIME ZONE 'Asia/Jakarta')::date <= p.as_of
        ),
        c AS (SELECT customer_id, max(n) AS mx, max(d) AS last_d FROM v GROUP BY customer_id),
        f AS (SELECT customer_id, d AS d1 FROM v WHERE n = 1),
        g(gate, entry, need) AS (VALUES (1, 1, 2), (2, 2, 3), (3, 3, 4), (4, 4, 6)),
        e AS (
          SELECT g.gate, g.need, v.id, v.customer_id, v.d, v.csr, v.csn, v.ps,
                 to_char(((v.order_at AT TIME ZONE 'Asia/Jakarta') + interval '10 hours')::date
                   + CASE WHEN extract(dow FROM ((v.order_at AT TIME ZONE 'Asia/Jakarta') + interval '10 hours')::date) = 0 THEN 1 ELSE 0 END,
                   'YYYY-MM-DD') AS bday
            FROM g JOIN v ON v.n = g.entry
        ),
        cs1 AS (
          SELECT e.customer_id, min(nullif(trim(l.cs_retention_name), '')) AS cs
            FROM e CROSS JOIN p
            JOIN cs_new_list l
              ON l.is_active AND lower(trim(l.cs_new_name)) = lower(e.csn)
             AND (l.brand IS NULL OR l.brand = 'both' OR l.brand = p.brand)
             AND (l.valid_from IS NULL OR e.bday >= l.valid_from)
             AND (l.valid_until IS NULL OR e.bday <= l.valid_until)
           WHERE e.gate = 1
           GROUP BY e.customer_id
        ),
        gifts AS (SELECT DISTINCT upper(trim(s.sku)) AS sku FROM sku_prices s, p WHERE s.brand = p.brand AND s.is_gift),
        sk AS (
          SELECT e.gate, e.customer_id, array_agg(DISTINCT x.sku ORDER BY x.sku) AS skus
            FROM e CROSS JOIN LATERAL (
              SELECT upper(trim(regexp_replace(trim(item), '^[0-9]+\s+', ''))) AS sku
                FROM unnest(string_to_array(coalesce(e.ps, ''), ',')) AS item
            ) x
           WHERE x.sku <> '' AND x.sku NOT LIKE 'FREE-%' AND x.sku NOT IN (SELECT sku FROM gifts)
           GROUP BY e.gate, e.customer_id
        ),
        ob AS (
          SELECT order_id,
                 count(*) FILTER (WHERE status = 'skip') AS skipped,
                 count(*) FILTER (WHERE status = 'sudah') AS done
            FROM onboarding ob JOIN e ON e.gate = 1 AND e.id = ob.order_id
           GROUP BY order_id
        ),
        base AS (
          SELECT e.gate, e.customer_id, f.d1, e.id AS entry_id, e.d AS entry_date,
                 CASE WHEN e.gate = 1 THEN coalesce(cs1.cs, e.csr, '(belum ter-assign)')
                      ELSE coalesce(e.csr, '(belum ter-assign)') END AS cs,
                 CASE WHEN c.mx >= e.need THEN 'naik'
                      WHEN p.as_of - c.last_d > p.at_risk THEN 'drop'
                      ELSE 'jalan' END AS status,
                 t.d AS target_date, t.val AS target_value,
                 CASE WHEN e.gate <> 1 THEN NULL
                      WHEN ob.order_id IS NULL THEN 'tanpa_jadwal'
                      WHEN ob.done > 0 THEN 'dijalankan'
                      WHEN ob.skipped > 0 THEN 'diabaikan'
                      ELSE 'terjadwal' END AS onboarding_state,
                 coalesce(sk.skus, '{}'::text[]) AS skus
            FROM e CROSS JOIN p
            JOIN c ON c.customer_id = e.customer_id
            JOIN f ON f.customer_id = e.customer_id
            LEFT JOIN v t ON t.customer_id = e.customer_id AND t.n = e.need
            LEFT JOIN cs1 ON e.gate = 1 AND cs1.customer_id = e.customer_id
            LEFT JOIN ob ON e.gate = 1 AND ob.order_id = e.id
            LEFT JOIN sk ON sk.gate = e.gate AND sk.customer_id = e.customer_id
        ),
        fu AS (
          SELECT DISTINCT b.gate, b.customer_id
            FROM base b
            JOIN daily_tracker dt ON dt.customer_id = b.customer_id
             AND dt.track_date ~ '^\d{4}-\d{2}-\d{2}$'
             AND dt.track_date::date >= b.entry_date
             AND dt.track_date::date < least(coalesce(b.target_date, b.entry_date + 90), b.entry_date + 90)
        )
        SELECT p.brand, b.gate, b.customer_id, b.d1, b.entry_id, b.entry_date, b.cs, b.status,
               b.target_date, b.target_value, b.onboarding_state, fu.customer_id IS NOT NULL AS has_followup, b.skus, p.as_of, now() AS computed_at
          FROM base b CROSS JOIN p
          LEFT JOIN fu ON fu.gate = b.gate AND fu.customer_id = b.customer_id
        SQL;
}
