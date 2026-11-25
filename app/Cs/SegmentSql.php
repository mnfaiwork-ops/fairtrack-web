<?php

namespace App\Cs;

/**
 * Padanan compileConditionsToSQL di segmentEngine.ts FT CS, untuk Postgres. Akun CS tidak boleh
 * mengirim SQL, jadi kondisi builder dikirim sebagai JSON dan diterjemahkan di sini. Field yang tidak
 * dikenal jadi TRUE, sama seperti desktop.
 *
 * Beda yang disengaja dari desktop:
 * - Waktu dibandingkan dalam WIB. Desktop memakai date('now') SQLite yang UTC.
 * - blasted_not_closing dan contacted_not_closing membaca created_at_wib lewat everpro_wib(). Desktop
 *   membandingkan teks 'DD-MM-YYYY' dengan tanggal 'YYYY-MM-DD', jadi hasilnya acak.
 * - LIKE produk dan kota memakai ILIKE: LIKE SQLite tidak peduli huruf besar.
 * - Subquery order, onboarding, dan follow up tidak dibatasi ke CS ini. Di desktop tabel itu memang
 *   hanya berisi data CS tersebut; di web pelanggannya sudah dibatasi CsScope::customers.
 */
final class SegmentSql
{
    private const READONLY_STAGE = 30;

    private const BLASTED = "blast_status IN ('success','delivered','read')";

    /**
     * @param  list<array<string, mixed>>  $conditions
     * @return array{0:string, 1:list<mixed>}
     */
    public static function compile(array $conditions, string $logic, int $userId): array
    {
        if (! $conditions) {
            return ['TRUE', []];
        }
        $sql = [];
        $params = [];
        foreach ($conditions as $cond) {
            [$s, $p] = self::one($cond, $userId);
            $sql[] = "({$s})";
            array_push($params, ...$p);
        }

        return [implode($logic === 'OR' ? ' OR ' : ' AND ', $sql), $params];
    }

    private static function wib(string $col): string
    {
        return "({$col} AT TIME ZONE 'Asia/Jakarta')";
    }

    /** Tanggal WIB n hari lalu, padanan date('now', '-n days'). */
    private static function daysAgo(): string
    {
        return "((now() AT TIME ZONE 'Asia/Jakarta')::date - ?::int)";
    }

    private static function int(mixed $v): int
    {
        return is_numeric($v) ? (int) $v : 0;
    }

    private static function num(mixed $v): float
    {
        return is_numeric($v) ? (float) $v : 0.0;
    }

    /** @return list<string> */
    private static function productList(mixed $value): array
    {
        $list = is_array($value) ? $value : [$value];

        return array_values(array_filter(array_map(fn ($v) => is_scalar($v) ? trim((string) $v) : '', $list), fn ($v) => $v !== ''));
    }

    /** @return array{0:string, 1:list<mixed>} */
    private static function productMatch(mixed $value): array
    {
        $list = self::productList($value);
        if (! $list) {
            return ['TRUE', []];
        }

        return ['('.implode(' OR ', array_fill(0, count($list), 'product_summary ILIKE ?')).')', array_map(fn ($p) => '%'.addcslashes($p, '\\%_').'%', $list)];
    }

    private static function date(mixed $v): ?string
    {
        return is_string($v) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $v) ? $v : null;
    }

    /** @return array{0:string, 1:list<mixed>} */
    private static function periodBounds(string $col, mixed $from, mixed $to): array
    {
        $parts = [];
        $params = [];
        if ($f = self::date($from)) {
            $parts[] = self::wib($col).' >= ?::date';
            $params[] = $f;
        }
        if ($t = self::date($to)) {
            $parts[] = self::wib($col).' < ?::date + 1';
            $params[] = $t;
        }

        return [$parts ? implode(' AND ', $parts) : 'TRUE', $params];
    }

    /**
     * @param  array<string, mixed>  $cond
     * @return array{0:string, 1:list<mixed>}
     */
    private static function one(array $cond, int $userId): array
    {
        $field = $cond['field'] ?? null;
        $op = $cond['operator'] ?? null;
        $value = $cond['value'] ?? null;
        $ago = self::daysAgo();
        $completeOrder = "SELECT 1 FROM orders WHERE customer_id = c.id AND status_fulfillment = 'complete'";

        switch ($field) {
            case 'brand_bought':
            case 'brand_not_bought':
                $not = $field === 'brand_not_bought' ? 'NOT ' : '';

                return ["{$not}EXISTS ({$completeOrder} AND brand = ?)", [is_scalar($value) ? (string) $value : '']];
            case 'product_bought':
            case 'sku_bought':
            case 'sku_not_bought':
                [$p, $pp] = self::productMatch($value);
                $not = $field === 'sku_not_bought' ? 'NOT ' : '';

                return ["{$not}EXISTS ({$completeOrder} AND {$p})", $pp];
            case 'product_bought_period':
                [$p, $pp] = self::productMatch(is_array($value) ? ($value['product'] ?? null) : null);
                [$w, $wp] = self::periodBounds('complete_date', $value['from'] ?? null, $value['to'] ?? null);

                return ["EXISTS ({$completeOrder} AND {$p} AND {$w})", [...$pp, ...$wp]];

            case 'period_last_order':
                if ($op === 'dalam_x_hari' || $op === 'lebih_dari_x_hari') {
                    $cmp = $op === 'dalam_x_hari' ? '>=' : '<';

                    return [self::wib('c.last_order_at')." {$cmp} {$ago}", [self::int($value['days'] ?? null)]];
                }

                return self::periodBounds('c.last_order_at', $value['from'] ?? null, $value['to'] ?? null);

            case 'min_orders':
                return ['c.total_orders >= ?', [self::num($value)]];
            case 'min_spend':
                return ['c.total_spend >= ?', [self::num($value)]];

            case 'rfm_segment':
                $segments = array_values(array_filter(is_array($value) ? $value : [$value], 'is_string'));
                if (! $segments) {
                    return ['FALSE', []];
                }

                return ['c.rfm_segment IN ('.implode(',', array_fill(0, count($segments), '?')).')', $segments];
            case 'rfm_r':
            case 'rfm_f':
            case 'rfm_m':
                $col = 'c.'.$field;
                if ($op === 'gte' || $op === 'lte') {
                    return ["{$col} ".($op === 'gte' ? '>=' : '<=').' ?', [self::num($value)]];
                }

                return ["{$col} BETWEEN ? AND ?", [self::num($value['from'] ?? null), self::num($value['to'] ?? null)]];

            case 'kota':
            case 'provinsi':
                $v = addcslashes(is_scalar($value) ? (string) $value : '', '\\%_');

                return ['c.customer_district ILIKE ?', [$field === 'kota' ? "%{$v}%" : "{$v}%"]];

            case 'has_onboarding':
                return ["EXISTS (SELECT 1 FROM onboarding WHERE customer_id = c.id AND status = 'belum' AND stage <> ".self::READONLY_STAGE.')', []];
            case 'has_return_alert':
                return ['EXISTS (SELECT 1 FROM return_alerts WHERE customer_id = c.id AND NOT is_handled)', []];
            case 'blasted_everpro':
                return ['EXISTS (SELECT 1 FROM everpro_blasts WHERE customer_id = c.id AND '.self::BLASTED.')', []];

            case 'last_followup_days':
            case 'last_closing_days':
                $col = $field === 'last_followup_days' ? 'c.last_followup_at' : 'c.last_closing_at';
                if ($op === 'belum_pernah') {
                    return ["{$col} IS NULL", []];
                }
                if ($op === 'kurang_dari') {
                    return [self::wib($col)." >= {$ago}", [self::int($value)]];
                }

                return ["({$col} IS NULL OR ".self::wib($col)." < {$ago})", [self::int($value)]];

            case 'blasted_not_closing':
                $n = self::int($value);

                return ['(EXISTS (SELECT 1 FROM everpro_blasts WHERE customer_id = c.id AND '.self::BLASTED." AND everpro_wib(created_at_wib) >= {$ago})
                    AND (c.last_closing_at IS NULL OR ".self::wib('c.last_closing_at').' < (
                      SELECT max(everpro_wib(created_at_wib)) FROM everpro_blasts WHERE customer_id = c.id AND '.self::BLASTED.')))', [$n]];
            case 'contacted_not_closing':
                $n = self::int($value);
                $organic = "status = 'sudah' AND channel = 'organic_wa'";

                return ['(EXISTS (
                      SELECT 1 FROM everpro_blasts WHERE customer_id = c.id AND '.self::BLASTED." AND everpro_wib(created_at_wib) >= {$ago}
                      UNION ALL SELECT 1 FROM onboarding WHERE customer_id = c.id AND {$organic} AND ".self::wib('completed_at')." >= {$ago}
                      UNION ALL SELECT 1 FROM follow_ups WHERE customer_id = c.id AND {$organic} AND ".self::wib('completed_at')." >= {$ago})
                    AND (c.last_closing_at IS NULL OR ".self::wib('c.last_closing_at').' < (
                      SELECT max(d) FROM (
                        SELECT max(everpro_wib(created_at_wib)) AS d FROM everpro_blasts WHERE customer_id = c.id AND '.self::BLASTED."
                        UNION ALL SELECT max(".self::wib('completed_at').") FROM onboarding WHERE customer_id = c.id AND {$organic}
                        UNION ALL SELECT max(".self::wib('completed_at').") FROM follow_ups WHERE customer_id = c.id AND {$organic}) x)))", [$n, $n, $n]];

            case 'blasted_no_order_window':
                $days = self::int($value['days'] ?? null);
                $blast = '(SELECT max(everpro_wib(created_at_wib)) FROM everpro_blasts WHERE customer_id = c.id AND '.self::BLASTED." AND everpro_wib(created_at_wib) <= {$ago})";

                return ["({$blast} IS NOT NULL AND NOT EXISTS (
                      SELECT 1 FROM orders o WHERE o.customer_id = c.id AND o.status_fulfillment = 'complete'
                        AND ".self::wib('o.order_at')." BETWEEN {$blast} AND {$blast}::date + ?::int))",
                    [$days, $days, $days, self::int($value['window_days'] ?? null)]];

            case 'closing_status':
                // daily_tracker dibatasi ke akun ini: di desktop tabel itu hanya berisi catatan CS tersebut.
                $last = "(SELECT max(d) FROM (
                      SELECT completed_at AS d FROM onboarding WHERE customer_id = c.id AND status = 'sudah'
                      UNION ALL SELECT completed_at FROM follow_ups WHERE customer_id = c.id AND status = 'sudah'
                      UNION ALL SELECT created_at FROM daily_tracker WHERE customer_id = c.id AND user_id = ?) x)";
                $sql = "EXISTS ({$completeOrder} AND complete_date > {$last})";

                return [$value === 'sudah' ? $sql : "NOT {$sql}", [$userId]];

            default:
                return ['TRUE', []];
        }
    }
}
