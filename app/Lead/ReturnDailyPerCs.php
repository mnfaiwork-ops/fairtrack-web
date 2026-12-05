<?php

namespace App\Lead;

use App\Cs\CsScope;
use Illuminate\Support\Facades\DB;

/**
 * Retur Harian per CS (khusus web): retur yang masuk pada satu hari per CS aktif, dibagi
 * Sendiri / Dari CS New, dibandingkan dengan rata-rata 30 hari sebelumnya.
 * Definisi: docs/superpowers/specs/2026-12-05-retur-harian-per-cs-design.md.
 *
 * Hari retur = alert pertama order itu (tanggal WIB); satu order dihitung sekali. Dari CS New memakai
 * cs_new_list bertanggal seperti CsScope; Sendiri = retensi CS itu yang bukan Dari CS New miliknya,
 * jadi Total = Sendiri + Dari CS New.
 */
class ReturnDailyPerCs
{
    public const BASELINE_DAYS = 30;

    public const RISE_MIN = 3;

    public const RISE_FACTOR = 2;

    /** Rasio retur: order bertanggal RATIO_FROM..RATIO_TO hari sebelum hari yang direview (sudah matang). */
    public const RATIO_FROM = 44;

    public const RATIO_TO = 14;

    public const PARTS = ['total', 'own', 'csnew'];

    private const TOP = 3;

    private const WIB = "AT TIME ZONE 'Asia/Jakarta'";

    /**
     * CS aktif untuk brand ini: nama => daftar nama retensi ter-normalisasi (nama + cs_alias).
     *
     * @return array<string, list<string>>
     */
    public static function activeCs(string $brand): array
    {
        $names = DB::table('users')->where('role', 'cs')->where('is_active', true)
            ->where(fn ($q) => $q->whereNull('brand_scope')->orWhere('brand_scope', $brand))
            ->selectRaw("coalesce(nullif(trim(display_name), ''), username) AS name")
            ->orderBy('name')->pluck('name')->unique()->values()->all();
        if (! $names) {
            return [];
        }
        $aliases = DB::table('cs_alias')->whereIn('cs_name', $names)->get(['cs_name', 'alias'])->groupBy('cs_name');

        $out = [];
        foreach ($names as $name) {
            $all = [$name, ...($aliases[$name] ?? collect())->pluck('alias')->all()];
            $out[$name] = array_values(array_unique(array_map(fn (string $n) => mb_strtolower(trim($n)), $all)));
        }

        return $out;
    }

    /** @return array{date:string, baseline_days:int, rows:list<array<string,mixed>>} */
    public static function summary(string $brand, string $date): array
    {
        $cs = self::activeCs($brand);
        $out = ['date' => $date, 'baseline_days' => self::BASELINE_DAYS, 'rows' => []];
        if (! $cs) {
            return $out;
        }

        [$namesSql, $namesBind] = self::namesCte($cs);
        $att = self::attributionCte();
        $counts = DB::select("WITH {$namesSql}, ".self::firstAlertCte().",
            b AS (SELECT f.order_id, f.d FROM fa f JOIN orders o ON o.id = f.order_id
                   WHERE o.brand = ? AND coalesce(o.status_order, '') <> 'cancelled'
                     AND f.d BETWEEN ?::date - ".self::BASELINE_DAYS." AND ?::date),
            {$att}
            SELECT att.cs, att.part, count(*) FILTER (WHERE b.d = ?::date) AS today,
                   count(*) FILTER (WHERE b.d < ?::date) AS prev,
                   coalesce(sum(o.total) FILTER (WHERE b.d = ?::date), 0) AS value
              FROM att JOIN b ON b.order_id = att.order_id JOIN orders o ON o.id = att.order_id
             GROUP BY att.cs, att.part", [...$namesBind, $brand, $date, $date, $date, $date, $date]);

        $ratio = collect(DB::select("WITH {$namesSql},
            b AS (SELECT o.id AS order_id FROM orders o
                   WHERE o.brand = ? AND coalesce(o.status_order, '') <> 'cancelled'
                     AND (o.order_at ".self::WIB.')::date BETWEEN ?::date - '.self::RATIO_FROM.' AND ?::date - '.self::RATIO_TO."),
            {$att}
            SELECT att.cs, count(*) AS orders,
                   count(*) FILTER (WHERE EXISTS (SELECT 1 FROM return_alerts ra WHERE ra.order_id = att.order_id)) AS returns
              FROM att GROUP BY att.cs", [...$namesBind, $brand, $date, $date]))->keyBy('cs');

        $c = [];
        foreach ($counts as $r) {
            $c[$r->cs][$r->part] = [(int) $r->today, (int) $r->prev, (float) $r->value];
        }

        foreach (array_keys($cs) as $name) {
            $own = $c[$name]['own'] ?? [0, 0, 0.0];
            $new = $c[$name]['csnew'] ?? [0, 0, 0.0];
            $rt = $ratio[$name] ?? null;
            $orders = (int) ($rt->orders ?? 0);
            $returns = (int) ($rt->returns ?? 0);
            $out['rows'][] = [
                'cs' => $name,
                'total' => self::cell($own[0] + $new[0], $own[1] + $new[1], $own[2] + $new[2]),
                'own' => self::cell($own[0], $own[1], $own[2]),
                'csNew' => self::cell($new[0], $new[1], $new[2]),
                'ratio30' => ['orders' => $orders, 'returns' => $returns, 'pct' => $orders > 0 ? round($returns * 100 / $orders, 1) : null],
            ];
        }

        usort($out['rows'], function (array $a, array $b) {
            $ra = $a['total']['rising'] || $a['own']['rising'] || $a['csNew']['rising'];
            $rb = $b['total']['rising'] || $b['own']['rising'] || $b['csNew']['rising'];

            return [$rb, $b['total']['count'], $a['cs']] <=> [$ra, $a['total']['count'], $b['cs']];
        });

        return $out;
    }

    /**
     * Order yang dihitung di satu sel tabel, plus alasan dan kurir terbanyak. null = CS tidak aktif.
     *
     * @return array{orders:list<array<string,mixed>>, top_reasons:list<array{label:string,count:int}>, top_couriers:list<array{label:string,count:int}>}|null
     */
    public static function orders(string $brand, string $date, string $csName, string $part): ?array
    {
        $cs = self::activeCs($brand);
        if (! isset($cs[$csName])) {
            return null;
        }

        [$namesSql, $namesBind] = self::namesCte($cs);
        $rows = DB::select("WITH {$namesSql}, ".self::firstAlertCte().",
            b AS (SELECT f.order_id, f.first_at FROM fa f JOIN orders o ON o.id = f.order_id
                   WHERE o.brand = ? AND coalesce(o.status_order, '') <> 'cancelled' AND f.d = ?::date),
            ".self::attributionCte()."
            SELECT att.part, o.order_id, coalesce(nullif(trim(c.customer_name), ''), o.customer_name) AS customer_name,
                   o.cs_new_name, o.cs_retention_name, coalesce(nullif(trim(o.courier), ''), 'Tidak diketahui') AS courier,
                   o.total, to_char(o.order_at ".self::WIB.", 'YYYY-MM-DD') AS order_date,
                   to_char(b.first_at ".self::WIB.", 'YYYY-MM-DD HH24:MI') AS first_alert_at,
                   (SELECT string_agg(DISTINCT ra.category, ', ') FROM return_alerts ra WHERE ra.order_id = o.id) AS categories,
                   (SELECT trim(ra.reason_return) FROM return_alerts ra
                     WHERE ra.order_id = o.id AND trim(coalesce(ra.reason_return, '')) <> ''
                     ORDER BY ra.detected_at DESC, ra.id DESC LIMIT 1) AS reason
              FROM att JOIN b ON b.order_id = att.order_id
              JOIN orders o ON o.id = att.order_id
              LEFT JOIN customers c ON c.id = o.customer_id
             WHERE att.cs = ? AND (? = 'total' OR att.part = ?)
             ORDER BY b.first_at, o.id", [...$namesBind, $brand, $date, $csName, $part, $part]);

        $list = array_map(fn ($r) => [
            'order_id' => $r->order_id, 'customer_name' => $r->customer_name, 'cs_new_name' => $r->cs_new_name,
            'cs_retention_name' => $r->cs_retention_name, 'courier' => $r->courier,
            'total' => $r->total === null ? null : (float) $r->total, 'order_date' => $r->order_date,
            'first_alert_at' => $r->first_alert_at, 'categories' => $r->categories, 'reason' => $r->reason, 'part' => $r->part,
        ], $rows);

        return [
            'orders' => $list,
            'top_reasons' => self::top(array_map(fn ($r) => $r['reason'] ?? '(tanpa alasan)', $list)),
            'top_couriers' => self::top(array_column($list, 'courier')),
        ];
    }

    /** @return array{count:int, value:float, baseline:float, rising:bool} value = jumlah total pesanan yang retur hari itu */
    private static function cell(int $today, int $prev, float $value): array
    {
        $baseline = $prev / self::BASELINE_DAYS;

        return [
            'count' => $today,
            'value' => $value,
            'baseline' => round($baseline, 4),
            'rising' => $today >= self::RISE_MIN && $today >= self::RISE_FACTOR * $baseline,
        ];
    }

    /** @return list<array{label:string,count:int}> */
    private static function top(array $labels): array
    {
        $counts = array_count_values($labels);
        uksort($counts, fn ($a, $b) => [$counts[$b], $a] <=> [$counts[$a], $b]);

        return array_map(fn ($l) => ['label' => (string) $l, 'count' => $counts[$l]], array_slice(array_keys($counts), 0, self::TOP));
    }

    /** CTE n(cs, norm) dari daftar CS aktif. @return array{0:string, 1:list<string>} */
    private static function namesCte(array $cs): array
    {
        $values = [];
        $bind = [];
        foreach ($cs as $name => $norms) {
            foreach ($norms as $norm) {
                $values[] = '(?::text, ?::text)';
                array_push($bind, $name, $norm);
            }
        }

        return ['n(cs, norm) AS (VALUES '.implode(', ', $values).')', $bind];
    }

    /** CTE fa(order_id, first_at, d): alert pertama per order dan tanggal WIB-nya. */
    private static function firstAlertCte(): string
    {
        return 'fa AS (SELECT ra.order_id, min(ra.detected_at) AS first_at, (min(ra.detected_at) '.self::WIB.')::date AS d
                         FROM return_alerts ra WHERE ra.order_id IS NOT NULL GROUP BY ra.order_id)';
    }

    /** CTE att(order_id, cs, part) atas CTE b(order_id): pemilik tiap order, Sendiri dan Dari CS New saling lepas. */
    private static function attributionCte(): string
    {
        $day = CsScope::businessDaySql('o');
        $pair = "l.is_active AND lower(trim(l.cs_new_name)) = lower(trim(o.cs_new_name))
                 AND (l.brand IS NULL OR l.brand = 'both' OR l.brand = o.brand)
                 AND (l.valid_from IS NULL OR {$day} >= l.valid_from)
                 AND (l.valid_until IS NULL OR {$day} <= l.valid_until)";

        return "att AS (
            SELECT DISTINCT b.order_id, l.cs_retention_name AS cs, 'csnew' AS part
              FROM b JOIN orders o ON o.id = b.order_id
              JOIN cs_new_list l ON {$pair}
             WHERE l.cs_retention_name IN (SELECT cs FROM n)
            UNION ALL
            SELECT DISTINCT b.order_id, n.cs, 'own' AS part
              FROM b JOIN orders o ON o.id = b.order_id
              JOIN n ON n.norm = lower(trim(o.cs_retention_name))
             WHERE NOT EXISTS (SELECT 1 FROM cs_new_list l WHERE l.cs_retention_name = n.cs AND {$pair}))";
    }
}
