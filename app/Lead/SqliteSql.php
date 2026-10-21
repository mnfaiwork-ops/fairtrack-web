<?php

namespace App\Lead;

/**
 * Penulisan ulang ringan SQL dialek SQLite dari kode Lead supaya jalan di Postgres lewat PDO.
 * Fungsi tanggal dan operator ada di skema sqlite_compat; di sini hanya hal yang harus berubah di
 * teks SQL-nya: placeholder $N, LIKE (SQLite tidak membedakan huruf besar/kecil), CAST AS REAL, dan
 * identifier camelCase (Postgres melipatnya jadi huruf kecil, padahal kode Lead membaca `row.orderCount`).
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
        $out = '';
        $bound = [];
        foreach (self::tokens($sql) as [$kind, $text]) {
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
            $text = preg_replace('/\bAS\s+REAL\b/i', 'AS DOUBLE PRECISION', $text);
            $text = preg_replace('/(?<![\w$])([a-z_][a-z0-9_]*[A-Z][A-Za-z0-9_]*)\b/', '"$1"', $text);
            $out .= $text;
        }

        return [$out, $bound];
    }

    /** Satu pernyataan SELECT/WITH saja (gateway baca). */
    public static function isRead(string $sql): bool
    {
        $code = '';
        foreach (self::tokens($sql) as [$kind, $text]) {
            $code .= $kind === 'code' ? $text : ($kind === 'comment' ? ' ' : "''");
        }
        $code = trim($code);
        if (str_contains(rtrim($code, "; \t\n\r"), ';')) {
            return false;
        }

        return (bool) preg_match('/^\(*\s*(SELECT|WITH)\b/i', $code);
    }

    /** @return list<array{0: 'code'|'string'|'ident'|'comment', 1: string}> */
    private static function tokens(string $sql): array
    {
        $tokens = [];
        $len = strlen($sql);
        $buf = '';
        for ($i = 0; $i < $len; $i++) {
            $c = $sql[$i];
            $next = $sql[$i + 1] ?? '';
            if ($c === "'" || $c === '"') {
                $tokens[] = ['code', $buf];
                $buf = '';
                $j = $i + 1;
                while ($j < $len) {
                    if ($sql[$j] === $c) {
                        if (($sql[$j + 1] ?? '') === $c) {
                            $j += 2;

                            continue;
                        }
                        break;
                    }
                    $j++;
                }
                $tokens[] = [$c === "'" ? 'string' : 'ident', substr($sql, $i, $j - $i + 1)];
                $i = $j;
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
                $end = strpos($sql, '*/', $i + 2);
                $end = $end === false ? $len : $end + 2;
                $tokens[] = ['comment', substr($sql, $i, $end - $i)];
                $i = $end - 1;
            } else {
                $buf .= $c;
            }
        }
        $tokens[] = ['code', $buf];

        return array_values(array_filter($tokens, fn ($t) => $t[1] !== ''));
    }
}
