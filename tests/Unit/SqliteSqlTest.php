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

    public function test_hanya_select_atau_with(): void
    {
        $this->assertTrue(SqliteSql::isRead("  -- komentar\n  WITH a AS (SELECT 1) SELECT * FROM a"));
        $this->assertTrue(SqliteSql::isRead('(SELECT 1)'));
        $this->assertFalse(SqliteSql::isRead('DELETE FROM orders'));
        $this->assertFalse(SqliteSql::isRead('SELECT 1; DELETE FROM orders'));
    }

    public function test_parameter_kurang_ditolak(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        SqliteSql::prepare('SELECT $3', ['a']);
    }
}
