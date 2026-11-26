<?php

namespace App\Lead;

/**
 * Penulisan ulang ringan SQL dialek SQLite dari kode Lead supaya jalan di Postgres lewat PDO.
 * Fungsi tanggal dan operator ada di skema sqlite_compat; di sini hanya hal yang harus berubah di
 * teks SQL-nya: placeholder $N, LIKE (SQLite tidak membedakan huruf besar/kecil), CAST AS REAL/INTEGER, char(), COLLATE BINARY,
 * alias kolom di HAVING/ORDER BY, dan identifier camelCase (Postgres melipatnya jadi huruf kecil, padahal kode Lead membaca `row.orderCount`).
 * Isi string '...', identifier "..." dan komentar tidak pernah diubah.
 */
final class SqliteSql
{
    /**
     * @param  list<mixed>  $params  nilai untuk $1, $2, ...
     * @return array{0: string, 1: list<mixed>} SQL dengan ? posisional + parameter urut kemunculan
     */
    public static function prepare(string $sql, array $params): array
    {
        // Sebagian kode Lead (btydQueries, btydSql) memakai ? posisional, bukan $N.
        if (! preg_match('/\$\d/', $sql) && $params !== []) {
            return [self::prepare($sql, [])[0], $params];
        }

        $sql = self::nativeBusinessDay($sql);
        $out = '';
        $bound = [];
        foreach (self::tokens(self::castIntegers(self::inlineAliases($sql))) as [$kind, $text]) {
            if ($kind !== 'code') {
                $out .= $text;

                continue;
            }
            $text = preg_replace_callback('/\$(\d+)/', function ($m) use ($params, &$bound) {
                $i = (int) $m[1] - 1;
                if (! array_key_exists($i, $params)) {
                    throw new \InvalidArgumentException("Parameter \${$m[1]} tidak dikirim");
                }
                $bound[] = $params[$i];

                return '?';
            }, $text);
            $text = preg_replace('/\bLIKE\b/i', 'ILIKE', $text);
            // rowid SQLite = primary key id di semua tabel yang memakainya.
            $text = preg_replace('/\b(\w+)\.rowid\b/i', '$1.id', $text);
            // SQLite: `a IS b` dan `a IS NOT b` membandingkan nilai apa saja, termasuk NULL.
            $text = preg_replace('/\bIS\s+(?!NOT\b|NULL\b|TRUE\b|FALSE\b|DISTINCT\b)/i', 'IS NOT DISTINCT FROM ', $text);
            $text = preg_replace('/\bIS\s+NOT\s+(?!NULL\b|TRUE\b|FALSE\b|DISTINCT\b)/i', 'IS DISTINCT FROM ', $text);
            // Daftar IN kosong sah di SQLite (selalu salah, NOT IN selalu benar), syntax error di Postgres.
            $text = preg_replace('/\bNOT\s+IN\s*\(\s*\)/i', "<> ALL ('{}')", $text);
            $text = preg_replace('/\bIN\s*\(\s*\)/i', "= ANY ('{}')", $text);
            $text = preg_replace('/\bAS\s+REAL\b/i', 'AS DOUBLE PRECISION', $text);
            $text = preg_replace('/(?<![\w.$])char\s*\(/i', 'sqlite_compat.char_codes(', $text);
            // BINARY kata tercadang di Postgres; padanannya collation "C" (urut per byte seperti SQLite).
            $text = preg_replace('/\bCOLLATE\s+BINARY\b/i', 'COLLATE "C"', $text);
            $text = preg_replace('/(?<![\w$])([a-z_][a-z0-9_]*[A-Z][A-Za-z0-9_]*)\b/', '"$1"', $text);
            $out .= $text;
        }

        return [$out, $bound];
    }

    /**
     * BUSINESS_DAY() dari orderScopeSql.ts (tutup 14:00 WIB, Minggu ikut Senin) memanggil date()/strftime()
     * sqlite_compat lima kali per baris; plpgsql _apply tidak bisa di-inline, jadi 324 rb order Amura butuh
     * sekitar 5 detik. Teks persis ekspresi itu diganti padanan Postgres asli (sekitar 20x lebih cepat).
     * Dicek 25 Nov 2026 di fairtrack_web_verify: hasil sama untuk semua baris orders.
     * Cast ::timestamptz membuat kolom teks 'YYYY-MM-DD HH:MM:SS' dibaca sebagai jam dinding Jakarta, sama dengan _wall().
     */
    private static function nativeBusinessDay(string $sql): string
    {
        $shifted = fn (string $a, string $b) => "date\\(\\s*{$a}order_at\\s*,\\s*CASE WHEN CAST\\(strftime\\('%H',\\s*{$b}order_at\\)\\s+AS\\s+INTEGER\\)\\s*>=\\s*14\\s+THEN\\s+'\\+1 day'\\s+ELSE\\s+'\\+0 days'\\s+END\\s*\\)";
        $pattern = '/date\(\s*'.$shifted('(?<a>(?:[A-Za-z_]\w*\.)?)', '\k<a>').'\s*,\s*CASE WHEN strftime\(\'%w\',\s*'.$shifted('\k<a>', '\k<a>')
            ."\\)\\s*=\\s*'0'\\s+THEN\\s+'\\+1 day'\\s+ELSE\\s+'\\+0 days'\\s+END\\s*\\)/";

        return preg_replace_callback($pattern, function ($m) {
            $wall = "((({$m['a']}order_at)::timestamptz AT TIME ZONE 'Asia/Jakarta') + interval '10 hours')";

            return "to_char({$wall}::date + CASE WHEN extract(isodow FROM {$wall}) = 7 THEN 1 ELSE 0 END, 'YYYY-MM-DD')";
        }, $sql);
    }

    /** Satu pernyataan SELECT/WITH saja (gateway baca). */
    public static function isRead(string $sql): bool
    {
        $code = '';
        foreach (self::tokens($sql, $unterminated) as [$kind, $text]) {
            $code .= $kind === 'code' ? $text : ($kind === 'comment' ? ' ' : "''");
        }
        if ($unterminated) {
            return false;
        }
        $code = trim($code);
        if (str_contains(rtrim($code, "; \t\n\r"), ';')) {
            return false;
        }

        return (bool) preg_match('/^\(*\s*(SELECT|WITH)\b/i', $code);
    }

    /** Pastikan tanda kurung '(' dan ')' di luar string/identifier/komentar seimbang. */
    public static function hasBalancedParentheses(string $sql): bool
    {
        $depth = 0;
        foreach (self::tokens($sql, $unterminated) as [$kind, $text]) {
            if ($kind !== 'code') {
                continue;
            }
            $len = strlen($text);
            for ($i = 0; $i < $len; $i++) {
                if ($text[$i] === '(') {
                    $depth++;
                } elseif ($text[$i] === ')') {
                    $depth--;
                    if ($depth < 0) {
                        return false;
                    }
                }
            }
        }

        return ! $unterminated && $depth === 0;
    }

    /**
     * SQLite membolehkan alias kolom SELECT dipakai di HAVING dan di dalam ekspresi ORDER BY
     * (`HAVING warn > 0`, `ORDER BY (a + b) DESC`); Postgres tidak. Pemakaian seperti itu diganti
     * ekspresi aslinya dalam kurung. `ORDER BY alias` polos dibiarkan karena Postgres menerimanya.
     * Hanya alias ber-AS, dan bukan ORDER BY milik UNION (yang hanya boleh memakai nama polos).
     */
    private static function inlineAliases(string $sql): string
    {
        [$lex, $depth] = self::lexemes($sql);
        $n = count($lex);
        $word = fn (int $i) => $lex[$i][0] === 'word' ? strtoupper($lex[$i][1]) : null;
        $sig = fn (int $i, int $step) => self::significant($lex, $i, $step);

        for ($s = 0; $s < $n; $s++) {
            if ($word($s) !== 'SELECT') {
                continue;
            }
            $d = $depth[$s];
            $prev = $sig($s, -1);
            $compound = $prev >= 0 && in_array($word($prev) ?? '', ['UNION', 'ALL', 'INTERSECT', 'EXCEPT'], true);

            // Daftar kolom: dari SELECT sampai FROM (atau akhir lingkup) di kedalaman yang sama.
            $aliases = [];
            $start = $s + 1;
            for ($i = $s + 1; $i <= $n; $i++) {
                $end = $i === $n || $depth[$i] < $d || ($depth[$i] === $d && in_array($word($i), ['FROM', 'UNION', 'INTERSECT', 'EXCEPT'], true));
                if (! $end && ! ($depth[$i] === $d && $lex[$i][1] === ',')) {
                    continue;
                }
                $last = $sig($i, -1);
                $as = $sig($last, -1);
                if ($last > $start && $lex[$last][0] === 'word' && $word($as) === 'AS') {
                    $parts = array_slice($lex, $start, $as - $start);
                    $name = strtolower($lex[$last][1]);
                    // SQLite mendahulukan kolom input daripada alias. Kalau ekspresinya sendiri memakai
                    // nama itu (`SUM(tracker) AS tracker`, `o.cs AS cs`), kolom input bernama sama ada,
                    // jadi alias ini tidak boleh diganti.
                    $shadows = array_filter($parts, fn ($l) => $l[0] === 'word' && strtolower($l[1]) === $name);
                    if ($shadows === []) {
                        $aliases[$name] = trim(implode('', array_map(fn ($l) => $l[0] === 'comment' ? ' ' : $l[1], $parts)));
                    }
                }
                $start = $i + 1;
                if ($end) {
                    break;
                }
            }
            if ($aliases === []) {
                continue;
            }

            $clause = null;
            $nested = null;
            for ($i++; $i < $n && $depth[$i] >= $d; $i++) {
                if ($nested !== null && $depth[$i] >= $nested) {
                    continue;
                }
                $nested = null;
                $w = $word($i);
                if ($depth[$i] === $d && $w !== null) {
                    if (in_array($w, ['UNION', 'INTERSECT', 'EXCEPT'], true)) {
                        break;
                    }
                    if ($w === 'HAVING' || ($w === 'BY' && $word($sig($i, -1)) === 'ORDER')) {
                        $clause = $w === 'BY' && $compound ? null : $w;

                        continue;
                    }
                    if (in_array($w, ['WHERE', 'GROUP', 'ORDER', 'LIMIT', 'OFFSET', 'WINDOW'], true)) {
                        $clause = null;

                        continue;
                    }
                }
                if ($w === 'SELECT') {
                    $nested = $depth[$i];

                    continue;
                }
                if ($clause === null || $w === null || ! isset($aliases[strtolower($lex[$i][1])])) {
                    continue;
                }
                $before = $sig($i, -1);
                $after = $sig($i, 1);
                if ($lex[$before][1] === '.' || ($lex[$after][1] ?? '') === '(') {
                    continue;
                }
                $bare = $depth[$i] === $d && ($lex[$before][1] === ',' || $word($before) === 'BY')
                    && ($after >= $n || $depth[$after] < $d || $lex[$after][1] === ','
                        || in_array($word($after), ['ASC', 'DESC', 'NULLS', 'COLLATE', 'LIMIT', 'OFFSET'], true));
                if ($clause === 'BY' && $bare) {
                    continue;
                }
                $lex[$i][1] = '('.$aliases[strtolower($lex[$i][1])].')';
            }
        }

        return implode('', array_map(fn ($l) => $l[1], $lex));
    }

    /**
     * SQLite memotong pecahan saat CAST(x AS INTEGER) (1.7 jadi 1) dan membaca angka di awal teks
     * ('3.9' jadi 3, 'abc' jadi 0); CAST Postgres membulatkan atau menolak. Diganti fungsi
     * sqlite_compat.cast_integer yang meniru SQLite.
     */
    private static function castIntegers(string $sql): string
    {
        [$lex, $depth] = self::lexemes($sql);
        $n = count($lex);
        for ($i = 0; $i < $n; $i++) {
            $open = self::significant($lex, $i, 1);
            if ($lex[$i][0] !== 'word' || strtoupper($lex[$i][1]) !== 'CAST' || ($lex[$open][1] ?? '') !== '(') {
                continue;
            }
            for ($close = $open + 1; $close < $n && ! ($lex[$close][1] === ')' && $depth[$close] === $depth[$open]); $close++);
            $type = self::significant($lex, $close, -1);
            $as = self::significant($lex, $type, -1);
            if ($close < $n && in_array(strtoupper($lex[$type][1]), ['INTEGER', 'INT'], true) && strtoupper($lex[$as][1]) === 'AS') {
                $lex[$i][1] = 'sqlite_compat.cast_integer';
                for ($j = $as; $j <= $type; $j++) {
                    $lex[$j][1] = '';
                }
            }
        }

        return implode('', array_map(fn ($l) => $l[1], $lex));
    }

    /**
     * Pecahan SQL per kata/tanda baca (isi string, identifier "...", dan komentar tetap utuh), plus
     * kedalaman kurung tiap pecahan; '(' dan ')' pasangannya berkedalaman sama.
     *
     * @return array{0: list<array{0: string, 1: string}>, 1: list<int>}
     */
    private static function lexemes(string $sql): array
    {
        $lex = [];
        foreach (self::tokens($sql) as [$kind, $text]) {
            if ($kind !== 'code') {
                $lex[] = [$kind, $text];

                continue;
            }
            preg_match_all('/\s+|[A-Za-z_][A-Za-z0-9_]*|\$\d+|[0-9.]+|./s', $text, $m);
            foreach ($m[0] as $t) {
                $lex[] = [ctype_space($t) ? 'space' : (preg_match('/^[A-Za-z_]/', $t) ? 'word' : 'punct'), $t];
            }
        }
        $depth = [];
        $d = 0;
        foreach ($lex as $i => [, $t]) {
            if ($t === ')') {
                $d--;
            }
            $depth[$i] = $d;
            if ($t === '(') {
                $d++;
            }
        }

        return [$lex, $depth];
    }

    /** Indeks pecahan berikut (step 1) atau sebelumnya (step -1) yang bukan spasi/komentar. */
    private static function significant(array $lex, int $i, int $step): int
    {
        $n = count($lex);
        for ($i += $step; $i >= 0 && $i < $n && in_array($lex[$i][0], ['space', 'comment'], true); $i += $step);

        return $i;
    }

    /** @return list<array{0: 'code'|'string'|'ident'|'comment', 1: string}> */
    private static function tokens(string $sql, ?bool &$unterminated = false): array
    {
        $unterminated = false;
        $tokens = [];
        $len = strlen($sql);
        $buf = '';
        for ($i = 0; $i < $len; $i++) {
            $c = $sql[$i];
            $next = $sql[$i + 1] ?? '';
            if (($c === 'E' || $c === 'e') && $next === "'" && ($i === 0 || ! preg_match('/[A-Za-z0-9_$]/', $sql[$i - 1]))) {
                $tokens[] = ['code', $buf];
                $buf = '';
                $j = $i + 2;
                $closed = false;
                while ($j < $len) {
                    if ($sql[$j] === '\\') {
                        $j += 2;

                        continue;
                    }
                    if ($sql[$j] === "'") {
                        if (($sql[$j + 1] ?? '') === "'") {
                            $j += 2;

                            continue;
                        }
                        $closed = true;
                        break;
                    }
                    $j++;
                }
                if (! $closed) {
                    $unterminated = true;
                }
                $tokens[] = ['string', substr($sql, $i, $closed ? $j - $i + 1 : $len - $i)];
                $i = $j;
            } elseif ($c === "'" || $c === '"') {
                $tokens[] = ['code', $buf];
                $buf = '';
                $j = $i + 1;
                $closed = false;
                while ($j < $len) {
                    if ($sql[$j] === $c) {
                        if (($sql[$j + 1] ?? '') === $c) {
                            $j += 2;

                            continue;
                        }
                        $closed = true;
                        break;
                    }
                    $j++;
                }
                if (! $closed) {
                    $unterminated = true;
                }
                $tokens[] = [$c === "'" ? 'string' : 'ident', substr($sql, $i, $closed ? $j - $i + 1 : $len - $i)];
                $i = $j;
            } elseif ($c === '$' && preg_match('/\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/A', $sql, $dm, 0, $i) === 1) {
                $tokens[] = ['code', $buf];
                $buf = '';
                $delim = $dm[0];
                $dlen = strlen($delim);
                $end = strpos($sql, $delim, $i + $dlen);
                if ($end === false) {
                    $unterminated = true;
                    $tokens[] = ['string', substr($sql, $i)];
                    $i = $len;
                } else {
                    $tokens[] = ['string', substr($sql, $i, $end + $dlen - $i)];
                    $i = $end + $dlen - 1;
                }
            } elseif ($c === '-' && $next === '-') {
                $tokens[] = ['code', $buf];
                $buf = '';
                $end = strpos($sql, "\n", $i);
                $end = $end === false ? $len : $end;
                $tokens[] = ['comment', substr($sql, $i, $end - $i)];
                $i = $end - 1;
            } elseif ($c === '/' && $next === '*') {
                $tokens[] = ['code', $buf];
                $buf = '';
                $depth = 1;
                $j = $i + 2;
                while ($j < $len && $depth > 0) {
                    if ($sql[$j] === '/' && ($sql[$j + 1] ?? '') === '*') {
                        $depth++;
                        $j += 2;

                        continue;
                    }
                    if ($sql[$j] === '*' && ($sql[$j + 1] ?? '') === '/') {
                        $depth--;
                        $j += 2;

                        continue;
                    }
                    $j++;
                }
                if ($depth > 0) {
                    $unterminated = true;
                }
                $tokens[] = ['comment', substr($sql, $i, $j - $i)];
                $i = $j - 1;
            } else {
                $buf .= $c;
            }
        }
        $tokens[] = ['code', $buf];

        return array_values(array_filter($tokens, fn ($t) => $t[1] !== ''));
    }
}
