<?php

namespace App\DeadCustomer;

use App\Mcp\Support\ReadOnlyDb;

/**
 * Rentetan broadcast tidak dibaca per customer (Everpro + template Kirimdev), dasar saran Dead Customer.
 * Rentetan = broadcast setelah read terakhir. Baris dengan gugur NULL adalah kandidat.
 * Spec: docs/superpowers/specs/2026-12-12-saran-dead-customer-mcp-design.md
 */
final class UnreadStreak
{
    public const MIN_UNREAD = 8;

    public const CATEGORY = 'nggak_ada_respon';

    /** Urutan prioritas alasan gugur. */
    public const REASONS = ['sudah_dead', 'order_sejak_rentetan', 'balas_sejak_rentetan', 'order_60_hari'];

    /**
     * @param  'amura'|'reglow'|'all'  $brand
     * @param  list<int>|null  $customerIds  batasi ke ID ini (cek ulang tool tulis)
     * @return array{0: string, 1: list<mixed>}
     */
    public static function sql(string $brand, int $minUnread, ?array $customerIds = null): array
    {
        $where = ['c.customer_phone IS NOT NULL', "c.customer_phone <> ''"];
        $params = [];
        if ($brand !== 'all') {
            $where[] = 'c.brand = ?';
            $params[] = $brand;
        }
        if ($customerIds !== null) {
            $ids = array_values(array_unique(array_map('intval', $customerIds)));
            $where[] = 'c.id = ANY(?::bigint[])';
            $params[] = '{'.implode(',', $ids ?: [0]).'}';
        }
        $params[] = $minUnread;
        $valid = ReadOnlyDb::validOrderSql('o');
        $whereSql = implode(' AND ', $where);

        $sql = <<<SQL
WITH cust AS (
    SELECT c.id, c.customer_name, c.customer_phone, c.brand, c.rfm_segment
      FROM customers c WHERE {$whereSql}
), ev AS (
    SELECT c.id AS cid, everpro_wib(b.created_at_wib) AS at, (b.blast_status = 'read') AS rd
      FROM everpro_blasts b
      JOIN cust c ON c.customer_phone = b.to_number AND (b.brand IS NULL OR b.brand = c.brand)
     WHERE COALESCE(b.blast_status, '') <> 'failed'
    UNION ALL
    SELECT c.id, (NULLIF(m.created_at, '')::timestamptz AT TIME ZONE 'Asia/Jakarta'), (m.status = 'read')
      FROM kirimdev_messages m JOIN cust c ON c.id = m.customer_id
     WHERE m.direction = 'outbound' AND m.template_name IS NOT NULL
), lr AS (
    SELECT cid, max(at) FILTER (WHERE rd) AS last_read FROM ev WHERE at IS NOT NULL GROUP BY cid
), run AS (
    SELECT e.cid, count(*)::int AS unread_run, min(e.at) AS run_start, max(e.at) AS run_end
      FROM ev e JOIN lr USING (cid)
     WHERE e.at IS NOT NULL AND (lr.last_read IS NULL OR e.at > lr.last_read)
     GROUP BY e.cid
    HAVING count(*) >= ?
), lo AS (
    SELECT o.customer_id AS cid, max(o.order_at AT TIME ZONE 'Asia/Jakarta') AS last_order,
           (array_agg(COALESCE(NULLIF(o.cs_retention_name, ''), o.cs_new_name) ORDER BY o.order_at DESC NULLS LAST))[1] AS cs_owner
      FROM orders o JOIN run r ON r.cid = o.customer_id
     WHERE {$valid}
     GROUP BY o.customer_id
), rp AS (
    SELECT m.customer_id AS cid, max(NULLIF(m.created_at, '')::timestamptz AT TIME ZONE 'Asia/Jakarta') AS last_in
      FROM kirimdev_messages m JOIN run r ON r.cid = m.customer_id
     WHERE m.direction = 'inbound'
     GROUP BY m.customer_id
)
SELECT c.id AS customer_id, c.customer_name, c.customer_phone, c.brand, c.rfm_segment,
       r.unread_run, to_char(r.run_start, 'YYYY-MM-DD HH24:MI') AS run_start, to_char(r.run_end, 'YYYY-MM-DD HH24:MI') AS run_end,
       to_char(lo.last_order, 'YYYY-MM-DD') AS last_order, lo.cs_owner,
       CASE WHEN dc.customer_id IS NOT NULL THEN 'sudah_dead'
            WHEN lo.last_order >= r.run_start THEN 'order_sejak_rentetan'
            WHEN rp.last_in >= r.run_start THEN 'balas_sejak_rentetan'
            WHEN lo.last_order >= (now() AT TIME ZONE 'Asia/Jakarta') - interval '60 days' THEN 'order_60_hari'
       END AS gugur
  FROM run r
  JOIN cust c ON c.id = r.cid
  LEFT JOIN lo ON lo.cid = r.cid
  LEFT JOIN rp ON rp.cid = r.cid
  LEFT JOIN dead_customers dc ON dc.customer_id = r.cid
 ORDER BY r.unread_run DESC, c.id
SQL;

        return [$sql, $params];
    }

    public static function note(int $unreadRun, string $runStart): string
    {
        return "Saran otomatis: {$unreadRun} broadcast tidak dibaca sejak ".substr($runStart, 0, 10);
    }
}
