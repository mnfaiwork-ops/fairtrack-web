<?php

namespace Tests\Feature;

use App\Lead\QueryCache;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/**
 * Gateway SQL baca halaman Lead. Pakai DatabaseTruncation, bukan RefreshDatabase: query berjalan
 * di koneksi baca-saja terpisah, jadi data uji harus benar-benar di-commit agar terlihat.
 */
class LeadQueryApiTest extends TestCase
{
    use DatabaseTruncation;

    private function user(string $role = 'admin'): User
    {
        return User::firstOrCreate(['username' => $role.'1'], [
            'role' => $role, 'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
    }

    private function query(string $sql, array $params = [], string $role = 'admin')
    {
        return $this->actingAs($this->user($role))->postJson('/api/lead/query', ['sql' => $sql, 'params' => $params]);
    }

    public function test_operator_is_dan_placeholder_tanda_tanya_dialek_sqlite(): void
    {
        DB::table('orders')->insert([
            ['order_id' => 'A', 'customer_name' => 'Ani', 'note' => null],
            ['order_id' => 'B', 'customer_name' => 'Budi', 'note' => 'x'],
        ]);

        $this->query("SELECT order_id FROM orders WHERE note IS NOT 'x' ORDER BY order_id")->assertOk()->assertJsonPath('rows', [['order_id' => 'A']]);
        $this->query("SELECT order_id FROM orders WHERE note IS 'x'")->assertOk()->assertJsonPath('rows', [['order_id' => 'B']]);
        $this->query('SELECT order_id FROM orders WHERE note IS NULL')->assertOk()->assertJsonPath('rows', [['order_id' => 'A']]);
        $this->query('SELECT order_id FROM orders WHERE customer_name = ? ORDER BY order_id LIMIT ?', ['Budi', 5])->assertOk()->assertJsonPath('rows', [['order_id' => 'B']]);
        $this->query('SELECT o.order_id FROM orders o ORDER BY o.rowid DESC LIMIT 1')->assertOk()->assertJsonPath('rows', [['order_id' => 'B']]);
    }

    public function test_tanggal_everpro_dua_format_terbaca_lewat_gateway(): void
    {
        DB::table('everpro_blasts')->insert([
            ['to_number' => '1', 'broadcast_name' => 'A', 'created_at_wib' => '07-10-2026 8:00:10'],
            ['to_number' => '2', 'broadcast_name' => 'B', 'created_at_wib' => '2026-10-08 09:00:00'],
            ['to_number' => '3', 'broadcast_name' => 'C', 'created_at_wib' => ''],
        ]);
        $norm = "to_char(everpro_wib(created_at_wib), 'YYYY-MM-DD HH24:MI:SS')";

        $this->query("SELECT broadcast_name FROM everpro_blasts WHERE date({$norm}) >= $1 AND {$norm} >= $1 ORDER BY {$norm} DESC NULLS LAST", ['2026-10-07'])
            ->assertOk()->assertJsonPath('rows', [['broadcast_name' => 'B'], ['broadcast_name' => 'A']]);
        $this->query("SELECT COALESCE(to_char(everpro_wib(created_at_wib), 'DD-MM-YYYY HH24:MI:SS'), created_at_wib) AS t FROM everpro_blasts WHERE broadcast_name = $1", ['B'])
            ->assertOk()->assertJsonPath('rows', [['t' => '08-10-2026 09:00:00']]);
    }

    public function test_hasil_berbentuk_seperti_sqlite(): void
    {
        $id = DB::table('orders')->insertGetId([
            'order_id' => 'A', 'order_at' => '2026-10-20 05:31:08', 'total' => 155000, 'qty' => 2, 'dup_checked' => true, 'brand' => 'amura',
        ]);

        $this->query('SELECT id, order_at, total, qty, dup_checked, date(order_at) AS d, NULL AS kosong FROM orders WHERE id = $1', [$id])
            ->assertOk()
            ->assertExactJson(['rows' => [[
                'id' => $id, 'order_at' => '2026-10-20 05:31:08', 'total' => 155000, 'qty' => 2, 'dup_checked' => 1,
                'd' => '2026-10-20', 'kosong' => null,
            ]]]);
    }

    public function test_timestamp_selalu_wib_tanpa_pecahan_detik(): void
    {
        $this->query("SELECT CAST('2026-10-19 22:31:08.75+00' AS timestamptz) AS utc,
                CAST('2026-10-20 05:31:08+07' AS timestamptz) AS wib,
                CAST('2026-10-20 05:31:08.123' AS timestamp) AS polos,
                CAST('2026-10-20 05:31:08' AS timestamptz) AS tanpa_zona")
            ->assertOk()
            ->assertExactJson(['rows' => [[
                'utc' => '2026-10-20 05:31:08', 'wib' => '2026-10-20 05:31:08',
                'polos' => '2026-10-20 05:31:08', 'tanpa_zona' => '2026-10-20 05:31:08',
            ]]]);
    }

    public function test_dialek_sqlite_jalan(): void
    {
        DB::table('orders')->insert([
            ['order_id' => 'A', 'customer_name' => 'Ani Dummy', 'order_at' => '2026-10-20 05:31:08', 'dup_checked' => false],
            ['order_id' => 'B', 'customer_name' => 'Budi', 'order_at' => '2026-09-01 10:00:00', 'dup_checked' => true],
        ]);

        $this->query(
            "SELECT COUNT(*) AS c, SUM(dup_checked) AS s FROM orders
             WHERE customer_name LIKE \$1 AND dup_checked = 0 AND order_at >= date(\$2, '-1 day')",
            ['%ani%', '2026-10-20'],
        )->assertOk()->assertExactJson(['rows' => [['c' => 1, 's' => 0]]]);
    }

    public function test_max_tipe_campuran_dan_substr_tanggal(): void
    {
        DB::table('orders')->insert(['order_id' => 'A', 'order_at' => '2026-10-20 05:31:08', 'total' => 100000, 'shipping_fee' => 9000]);

        $this->query("SELECT MAX(0, total - shipping_fee * 1.5) AS sisaBersih, MIN(1, NULL) AS n, substr(order_at, 1, 7) AS bulan FROM orders")
            ->assertOk()
            ->assertExactJson(['rows' => [['sisaBersih' => 86500, 'n' => null, 'bulan' => '2026-10']]]);
    }

    public function test_trim_dengan_char_seperti_sqlite(): void
    {
        $this->query("SELECT trim(\$1, ' '||char(9)||char(10)||char(13)) AS isi, char(72, 105) AS hi", ["\t  halo\r\n"])
            ->assertOk()
            ->assertExactJson(['rows' => [['isi' => 'halo', 'hi' => 'Hi']]]);
    }

    public function test_hari_bisnis_native_sama_dengan_versi_sqlite_compat(): void
    {
        // Batas 14:00 WIB (Jumat sore ke Sabtu), Sabtu sore ke Senin, Minggu ke Senin, pergantian bulan, dan NULL.
        $times = ['2026-10-02 13:59:59', '2026-10-02 14:00:00', '2026-10-03 15:30:00', '2026-10-04 09:00:00',
            '2026-10-04 23:59:59', '2026-10-31 14:00:00', '2026-12-31 20:00:00', null];
        foreach ($times as $i => $t) {
            DB::table('orders')->insert(['order_id' => 'BD'.$i, 'order_at' => $t, 'brand' => 'amura']);
        }
        $shifted = "date(o.order_at, CASE WHEN CAST(strftime('%H', o.order_at) AS INTEGER) >= 14 THEN '+1 day' ELSE '+0 days' END)";
        $day = "date({$shifted}, CASE WHEN strftime('%w', {$shifted}) = '0' THEN '+1 day' ELSE '+0 days' END)";
        // DATE( huruf besar tidak dikenali penerjemah, jadi tetap memakai fungsi sqlite_compat.
        $compat = str_replace('date(', 'DATE(', $day);

        $rows = $this->query("SELECT o.order_id, {$day} AS native, {$compat} AS compat FROM orders o ORDER BY o.order_id")->assertOk()->json('rows');

        $this->assertCount(8, $rows);
        foreach ($rows as $r) {
            $this->assertSame($r['compat'], $r['native'], $r['order_id']);
        }
        $this->assertSame(['2026-10-02', '2026-10-03', '2026-10-05', '2026-10-05', '2026-10-05', '2026-11-02', '2027-01-01', null], array_column($rows, 'native'));
    }

    public function test_hasil_di_cache_dan_dibuang_setelah_request_tulis(): void
    {
        DB::table('orders')->insert(['order_id' => 'C1', 'brand' => 'amura']);
        $count = fn () => $this->query('SELECT COUNT(*) AS n FROM orders WHERE brand = $1', ['amura'])->assertOk()->json('rows.0.n');

        $this->assertSame(1, $count());
        DB::table('orders')->insert(['order_id' => 'C2', 'brand' => 'amura']);
        $this->assertSame(1, $count(), 'hasil kedua harus dari cache');

        $this->actingAs($this->user('admin'))->postJson('/api/lead/cs-new-mappings', ['cs_new_name' => 'Rina', 'cs_retention_name' => 'Dilla', 'brand' => 'amura'])->assertCreated();
        $this->assertSame(2, $count(), 'request tulis membuang cache');

        DB::table('orders')->insert(['order_id' => 'C3', 'brand' => 'amura']);
        QueryCache::invalidate();
        $this->assertSame(3, $count());
    }

    public function test_tabel_akun_tidak_bisa_dibaca(): void
    {
        $this->query('SELECT username, password_hash FROM users')
            ->assertStatus(422)
            ->assertJsonPath('error', fn ($e) => str_contains($e, 'permission denied'));
    }

    public function test_penulisan_ditolak(): void
    {
        DB::table('orders')->insert(['order_id' => 'A']);

        $this->query('DELETE FROM orders')->assertStatus(422);
        $this->query('WITH x AS (DELETE FROM orders RETURNING id) SELECT * FROM x')
            ->assertStatus(422)
            ->assertJsonPath('error', fn ($e) => str_contains($e, 'read-only'));
        $this->assertSame(1, DB::table('orders')->count());
    }

    public function test_cs_ditolak(): void
    {
        $this->query('SELECT 1 AS x', [], 'cs')->assertForbidden();
    }

    public function test_butuh_login(): void
    {
        $this->postJson('/api/lead/query', ['sql' => 'SELECT 1'])->assertUnauthorized();
    }
}
