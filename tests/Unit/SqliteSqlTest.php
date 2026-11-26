<?php

namespace Tests\Unit;

use App\Lead\SqliteSql;
use PHPUnit\Framework\TestCase;

/** Penulisan ulang SQL dialek SQLite (kode Lead) supaya jalan di Postgres lewat PDO. */
class SqliteSqlTest extends TestCase
{
    public function test_placeholder_bernomor_jadi_posisional_dan_boleh_diulang(): void
    {
        [$sql, $params] = SqliteSql::prepare('SELECT * FROM t WHERE a = $2 AND b = $1 OR c = $2', ['x', 'y']);

        $this->assertSame('SELECT * FROM t WHERE a = ? AND b = ? OR c = ?', $sql);
        $this->assertSame(['y', 'x', 'y'], $params);
    }

    public function test_isi_string_dan_komentar_tidak_disentuh(): void
    {
        [$sql] = SqliteSql::prepare("SELECT '\$1 like it' AS s, x LIKE \$1 -- \$9 LIKE\nFROM t", ['%a%']);

        $this->assertSame("SELECT '\$1 like it' AS s, x ILIKE ? -- \$9 LIKE\nFROM t", $sql);
    }

    public function test_like_jadi_ilike_seperti_sqlite_tanpa_beda_huruf(): void
    {
        [$sql] = SqliteSql::prepare('SELECT 1 WHERE a LIKE $1 AND b NOT like $2', ['a', 'b']);

        $this->assertSame('SELECT 1 WHERE a ILIKE ? AND b NOT ILIKE ?', $sql);
    }

    public function test_cast_real_jadi_double_precision(): void
    {
        [$sql] = SqliteSql::prepare('SELECT CAST(x AS REAL), CAST(y AS real) FROM t', []);

        $this->assertSame('SELECT CAST(x AS DOUBLE PRECISION), CAST(y AS DOUBLE PRECISION) FROM t', $sql);
    }

    public function test_identifier_camel_case_dikutip_agar_huruf_besar_bertahan(): void
    {
        [$sql] = SqliteSql::prepare('SELECT SUM(x) AS orderCount, t.minDate, "keepMe" FROM t ORDER BY orderCount, order_at', []);

        $this->assertSame('SELECT SUM(x) AS "orderCount", t."minDate", "keepMe" FROM t ORDER BY "orderCount", order_at', $sql);
    }

    public function test_fungsi_char_jadi_char_codes_karena_char_tipe_data_di_postgres(): void
    {
        [$sql] = SqliteSql::prepare("SELECT trim(x, ' '||char(9)||CHAR (10, 13)), t.char_count, 'char(9)' FROM t", []);

        $this->assertSame("SELECT trim(x, ' '||sqlite_compat.char_codes(9)||sqlite_compat.char_codes(10, 13)), t.char_count, 'char(9)' FROM t", $sql);
    }

    public function test_collate_binary_jadi_collation_c(): void
    {
        [$sql] = SqliteSql::prepare("SELECT name FROM t ORDER BY name collate  binary, 'COLLATE BINARY'", []);

        $this->assertSame("SELECT name FROM t ORDER BY name COLLATE \"C\", 'COLLATE BINARY'", $sql);
    }

    public function test_cast_integer_jadi_fungsi_pemotong_seperti_sqlite(): void
    {
        [$sql] = SqliteSql::prepare("SELECT CAST(strftime('%H', t) AS INTEGER), MAX(0, CAST(julianday(a) - julianday(b) AS int)), CAST(x AS TEXT) FROM t", []);

        $this->assertSame("SELECT sqlite_compat.cast_integer(strftime('%H', t) ), MAX(0, sqlite_compat.cast_integer(julianday(a) - julianday(b) )), CAST(x AS TEXT) FROM t", $sql);
    }

    public function test_alias_di_having_dan_ekspresi_order_by_diganti_ekspresinya(): void
    {
        [$sql, $params] = SqliteSql::prepare(
            "SELECT cs, SUM(CASE WHEN d > \$1 THEN 1 ELSE 0 END) AS warn, COUNT(*) AS n -- jumlah\n"
            ."FROM t GROUP BY cs HAVING warn > 0 OR n > 2 ORDER BY (warn + n) DESC, n, cs",
            [7],
        );

        $this->assertSame(
            "SELECT cs, SUM(CASE WHEN d > ? THEN 1 ELSE 0 END) AS warn, COUNT(*) AS n -- jumlah\n"
            .'FROM t GROUP BY cs HAVING (SUM(CASE WHEN d > ? THEN 1 ELSE 0 END)) > 0 OR (COUNT(*)) > 2 '
            .'ORDER BY ((SUM(CASE WHEN d > ? THEN 1 ELSE 0 END)) + (COUNT(*))) DESC, n, cs',
            $sql,
        );
        $this->assertSame([7, 7, 7], $params);
    }

    public function test_alias_tidak_diganti_di_where_subquery_union_atau_kolom_bertabel(): void
    {
        $raw = 'SELECT a AS x, o.cs AS cs, SUM(tracker) AS tracker FROM (SELECT b AS a FROM u HAVING x > 0) s WHERE x > 1 '
            .'GROUP BY cs HAVING t.x > 0 AND cs > 0 AND SUM(tracker) > 0 UNION SELECT 1 AS x, 2 AS cs ORDER BY (x)';

        [$sql] = SqliteSql::prepare($raw, []);

        $this->assertSame($raw, $sql);
    }

    public function test_daftar_in_kosong_jadi_array_kosong(): void
    {
        [$sql] = SqliteSql::prepare("SELECT 1 FROM c WHERE a IN () OR b NOT IN ( ) OR d = 'x IN ()'", []);

        $this->assertSame("SELECT 1 FROM c WHERE a = ANY ('{}') OR b <> ALL ('{}') OR d = 'x IN ()'", $sql);
    }

    public function test_hanya_select_atau_with(): void
    {
        $this->assertTrue(SqliteSql::isRead("  -- komentar\n  WITH a AS (SELECT 1) SELECT * FROM a"));
        $this->assertTrue(SqliteSql::isRead('(SELECT 1)'));
        $this->assertFalse(SqliteSql::isRead('DELETE FROM orders'));
        $this->assertFalse(SqliteSql::isRead('SELECT 1; DELETE FROM orders'));
        $this->assertFalse(SqliteSql::isRead("SELECT \$\$'\$\$; COMMIT; SELECT \$\$'\$\$"));
        $this->assertFalse(SqliteSql::isRead("SELECT \$tag\$'\$tag\$; COMMIT; SELECT \$tag\$'\$tag\$"));
        $this->assertFalse(SqliteSql::isRead("SELECT E'\\''; COMMIT; SELECT '1'"));
        $this->assertFalse(SqliteSql::isRead("SELECT /* outer /* inner */ ' ; COMMIT; --'"));
        $this->assertFalse(SqliteSql::isRead("SELECT 'unterminated"));
        $this->assertTrue(SqliteSql::isRead("SELECT \$\$a;b\$\$, E'it\\'s;ok'"));
    }

    public function test_kurung_seimbang_diperiksa_di_luar_string_dan_komentar(): void
    {
        $this->assertTrue(SqliteSql::hasBalancedParentheses("SELECT (1 + 2), ')' AS s -- )"));
        $this->assertFalse(SqliteSql::hasBalancedParentheses('SELECT * FROM orders) AS _x WHERE 1=1 --'));
        $this->assertFalse(SqliteSql::hasBalancedParentheses('SELECT (1 + 2'));
    }

    public function test_parameter_kurang_ditolak(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        SqliteSql::prepare('SELECT $3', ['a']);
    }
}
