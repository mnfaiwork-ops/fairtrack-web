<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class CsDashboardApiTest extends TestCase
{
    use RefreshDatabase;

    private const ME = 'Nurul Khadijah';

    private function user(string $role = 'cs', string $username = 'nurul', string $name = self::ME): User
    {
        return User::create([
            'username' => $username, 'display_name' => $name, 'role' => $role,
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
    }

    private function customer(array $fields = []): int
    {
        static $n = 0;
        $n++;

        return DB::table('customers')->insertGetId(['customer_name' => "C{$n}", 'customer_phone' => "0811{$n}", 'brand' => 'amura', ...$fields]);
    }

    /** Order sah Selasa 3 Nov 2026 10.00 WIB kecuali ditimpa; hari bisnisnya sama dengan tanggalnya. */
    private function order(array $fields = []): int
    {
        static $n = 0;
        $n++;

        return DB::table('orders')->insertGetId([
            'order_id' => "D{$n}", 'reference_no' => "DR{$n}", 'customer_id' => $fields['customer_id'] ?? $this->customer(),
            'brand' => 'amura', 'total' => 120000, 'shipping_fee' => 20000, 'cod_fee' => 0,
            'status_order' => 'completed', 'status_fulfillment' => 'delivered',
            'order_at' => '2026-11-03 10:00:00+07', 'cs_retention_name' => self::ME, ...$fields,
        ]);
    }

    public function test_tanpa_login_ditolak(): void
    {
        $this->getJson('/api/cs/dashboard/summary')->assertUnauthorized();
        $this->getJson('/api/cs/dashboard/cltv?brand=amura')->assertUnauthorized();
    }

    public function test_ringkasan_hanya_order_milik_cs_dan_order_batal_bernilai_nol(): void
    {
        $this->order();
        $this->order(['finance_value' => 250000]);
        $this->order(['status_order' => 'cancelled']);
        $this->order(['status_fulfillment' => 'request_cancel', 'finance_value' => 500000]);
        $this->order(['status_order' => 'returned']); // retur tetap GMV, bukan closing
        $this->order(['cs_retention_name' => 'Agita', 'total' => 9000000]);
        $this->order(['brand' => 'reglow']);
        $this->actingAs($this->user());

        // Order batal bernilai 0 sejak FT CS 1.0.47: GMV = 100 rb + 250 rb + retur 100 rb.
        $this->getJson('/api/cs/dashboard/summary?brand=amura')->assertOk()->assertExactJson([
            'closing_count' => 2, 'gmv' => 450000, 'gmv_valid' => 350000,
        ]);
        $this->assertSame(3, $this->getJson('/api/cs/dashboard/summary')->json('closing_count'));
    }

    public function test_ringkasan_memakai_hari_bisnis_dan_alias_cs(): void
    {
        $this->order(['order_at' => '2026-11-03 13:59:00+07']);
        $this->order(['order_at' => '2026-11-03 14:00:00+07']); // lewat 14.00: masuk 4 Nov
        $this->order(['cs_retention_name' => 'Nurul K']);
        $this->order(['cs_retention_name' => 'Agita']);
        DB::table('cs_alias')->insert(['cs_name' => self::ME, 'alias' => 'Nurul K']);
        $this->actingAs($this->user());

        $this->assertSame(2, $this->getJson('/api/cs/dashboard/summary?from=2026-11-03&to=2026-11-03')->assertOk()->json('closing_count'));
        $this->assertSame(1, $this->getJson('/api/cs/dashboard/summary?from=2026-11-04&to=2026-11-04')->json('closing_count'));
        $this->getJson('/api/cs/dashboard/summary?from=3-11-2026')->assertUnprocessable();
        $this->getJson('/api/cs/dashboard/summary?brand=lain')->assertUnprocessable();
    }

    public function test_nama_cs_retensi_cocok_tanpa_peduli_huruf_dan_spasi(): void
    {
        // FT CS 1.0.50 (CS_RETENTION_SCOPE): "Identitas CS" bisa diketik beda huruf atau berspasi.
        $this->order(['cs_retention_name' => 'nurul khadijah']);
        $this->order(['cs_retention_name' => ' NURUL KHADIJAH ']);
        $this->order(['cs_retention_name' => 'nurul k']);
        $this->order(['cs_retention_name' => 'Nurul Khadijah Lain']);
        DB::table('cs_alias')->insert(['cs_name' => self::ME, 'alias' => 'Nurul K']);
        $user = $this->user();
        $this->actingAs($user);

        $this->assertSame(3, $this->getJson('/api/cs/dashboard/summary')->assertOk()->json('closing_count'));
        [$sql, $bindings] = \App\Cs\CsScope::orders($user);
        $this->assertSame(3, DB::table('orders as o')->whereRaw($sql, $bindings)->count());
    }

    public function test_harian_dikelompokkan_per_hari_bisnis_milik_cs(): void
    {
        $this->order();
        $this->order();
        $this->order(['order_at' => '2026-11-05 09:00:00+07']);
        $this->order(['order_at' => '2026-11-05 09:00:00+07', 'cs_retention_name' => 'Agita']);
        $this->actingAs($this->user());

        $rows = collect($this->getJson('/api/cs/dashboard/daily?from=2026-11-01&to=2026-11-30')->assertOk()->json('rows'))->sortBy('day')->values();

        $this->assertSame([['2026-11', 3, 2], ['2026-11', 5, 1]], $rows->map(fn ($r) => [$r['ym'], $r['day'], $r['c']])->all());
        $this->assertEquals(200000, $rows[0]['gmv_valid']);
    }

    public function test_terancam_hanya_retur_di_order_milik_cs(): void
    {
        $mine = $this->order(['total' => 150000]);
        $handled = $this->order(['total' => 70000]);
        $other = $this->order(['total' => 900000, 'cs_retention_name' => 'Agita']);
        DB::table('return_alerts')->insert([
            ['order_id' => $mine, 'is_handled' => false],
            ['order_id' => $handled, 'is_handled' => true],
            ['order_id' => $other, 'is_handled' => false],
        ]);
        $this->actingAs($this->user());

        $this->assertEquals(150000, $this->getJson('/api/cs/dashboard/terancam')->assertOk()->json('value'));
    }

    public function test_target_hanya_milik_cs_dan_null_kalau_belum_diisi(): void
    {
        // Bulan di luar seed migrasi (target November 2026 sudah terisi).
        DB::table('cs_targets')->insert([
            ['brand' => 'amura', 'month' => '2027-03', 'cs_name' => ' nurul khadijah ', 'amount' => 50000000],
            ['brand' => 'reglow', 'month' => '2027-03', 'cs_name' => self::ME, 'amount' => 10000000],
            ['brand' => 'amura', 'month' => '2027-03', 'cs_name' => 'Agita', 'amount' => 99000000],
        ]);
        $this->actingAs($this->user());

        $this->assertEquals(60000000, $this->getJson('/api/cs/dashboard/target?month=2027-03')->assertOk()->json('amount'));
        $this->assertEquals(50000000, $this->getJson('/api/cs/dashboard/target?month=2027-03&brand=amura')->json('amount'));
        $this->assertNull($this->getJson('/api/cs/dashboard/target?month=2027-04')->assertOk()->json('amount'));
        $this->getJson('/api/cs/dashboard/target')->assertUnprocessable();
    }

    public function test_konversi_kosong_tanpa_cs_new_dan_menghitung_cohort_cs_new_sendiri(): void
    {
        $this->actingAs($this->user());
        $query = '/api/cs/dashboard/conversion?cohort_month=2026-10&conversion_month=2026-11&brand=amura';
        $this->getJson($query)->assertOk()->assertExactJson(['cohort_size' => 0, 'rows' => []]);

        DB::table('cs_new_list')->insert(['cs_new_name' => 'Dina', 'cs_retention_name' => self::ME, 'is_active' => true]);
        $repeat = $this->customer();
        $this->order(['customer_id' => $repeat, 'order_at' => '2026-10-06 10:00:00+07', 'cs_new_name' => 'dina', 'cs_retention_name' => null]);
        $this->order(['customer_id' => $repeat, 'order_at' => '2026-11-07 10:00:00+07']);
        $this->order(['order_at' => '2026-10-08 10:00:00+07', 'cs_new_name' => 'Dina', 'cs_retention_name' => null]);
        $this->order(['order_at' => '2026-10-08 10:00:00+07', 'cs_new_name' => 'Rani', 'cs_retention_name' => null]);

        $this->getJson($query)->assertOk()->assertExactJson(['cohort_size' => 2, 'rows' => [['day' => 7, 'c' => 1]]]);
    }

    public function test_kartu_cltv_hanya_pelanggan_cs_dan_brand_wajib(): void
    {
        $mine = $this->customer();
        $other = $this->customer();
        $this->order(['customer_id' => $mine, 'finance_source' => 'fallback']);
        $this->order(['customer_id' => $other, 'cs_retention_name' => 'Agita']);
        foreach ([[$mine, 300000], [$other, 9000000]] as [$customer, $cltv]) {
            DB::table('customer_cltv')->insert([
                'customer_id' => $customer, 'brand' => 'amura', 'as_of' => '2026-11-09 23:59:59',
                'first_order_at' => '2026-08-03 10:00:00+07', 'last_order_at' => '2026-11-03 10:00:00+07', 'status' => 'aktif',
                'purchase_count' => 2, 'cltv_to_date' => $cltv, 'first_order_value' => 100000, 'days_since_last' => 6,
                'cltv_3m' => $cltv, 'purchases_3m' => 2,
            ]);
        }
        DB::table('app_config')->updateOrInsert(['key' => 'cltv_as_of'], ['value' => '2026-11-09 23:59:59+07']);
        $this->actingAs($this->user());

        $card = $this->getJson('/api/cs/dashboard/cltv?brand=amura')->assertOk()->json();

        $this->assertCount(1, $card['trend']);
        $this->assertSame(['2026-08', 1], [$card['trend'][0]['month'], $card['trend'][0]['customers']]);
        $this->assertEquals(300000, $card['trend'][0]['cltv_3m']);
        $this->assertEquals(1, $card['trend'][0]['repeat_3m']);
        $this->assertIsNotString($card['trend'][0]['repeat_3m']); // numeric Postgres keluar sebagai teks kalau tidak di-cast
        $this->assertNull($card['trend'][0]['cltv_12m']);
        $this->assertSame([1, 1, 0], [$card['quality']['valid_orders'], $card['quality']['fallback_orders'], $card['quality']['future_orders']]);
        $this->getJson('/api/cs/dashboard/cltv')->assertUnprocessable();
    }

    public function test_segmen_hanya_pelanggan_milik_cs(): void
    {
        $this->order(['customer_id' => $this->customer(['rfm_segment' => 'champion', 'total_spend' => 400000, 'total_orders' => 4])]);
        $this->order(['customer_id' => $this->customer(['rfm_segment' => 'champion', 'total_spend' => 200000, 'total_orders' => 2])]);
        $this->order(['customer_id' => $this->customer(['rfm_segment' => 'at_risk']), 'cs_retention_name' => 'Agita']);
        $this->actingAs($this->user());

        $this->getJson('/api/cs/dashboard/segments?brand=amura')->assertOk()->assertExactJson([
            'rows' => [['rfm_segment' => 'champion', 'c' => 2, 'avg_spend' => 300000, 'avg_orders' => 3]],
        ]);
    }

    /** Admin lolos role:cs, tetapi angkanya tetap dibatasi ke namanya sendiri, bukan seluruh tim. */
    public function test_admin_tidak_melihat_angka_cs_lain(): void
    {
        $this->order();
        $this->actingAs($this->user('admin', 'fai', 'Fai'));

        $this->getJson('/api/cs/dashboard/summary')->assertOk()->assertExactJson(['closing_count' => 0, 'gmv' => 0, 'gmv_valid' => 0]);
        $this->assertSame([], $this->getJson('/api/cs/dashboard/segments')->json('rows'));
    }

    public function test_daily_revenue_mengembalikan_breakdown_produk_ongkir_dan_biaya_lainnya(): void
    {
        $this->travelTo(\Carbon\Carbon::parse('2026-12-07 10:00:00', 'Asia/Jakarta'));

        $this->order([
            'order_at' => '2026-12-07 09:30:00+07',
            'product_price' => 200000,
            'discount' => 15000,
            'shipping_fee' => 25000,
            'discount_shipping_fee' => 5000,
            'cod_fee' => 6000,
            'other_fee' => 4000,
            'total' => 215000,
            'finance_value' => 185000,
        ]);
        $this->order([
            'order_at' => '2026-12-07 11:00:00+07',
            'product_price' => 100000,
            'discount' => 0,
            'shipping_fee' => 15000,
            'discount_shipping_fee' => 0,
            'cod_fee' => 0,
            'other_fee' => 2000,
            'total' => 117000,
            'finance_value' => 100000,
        ]);
        // Order batal tidak boleh masuk breakdown
        $this->order([
            'order_at' => '2026-12-07 11:30:00+07',
            'status_order' => 'cancelled',
            'product_price' => 500000,
            'shipping_fee' => 50000,
            'other_fee' => 10000,
            'total' => 560000,
        ]);
        // Order CS lain tidak boleh ikut
        $this->order([
            'order_at' => '2026-12-07 11:45:00+07',
            'cs_retention_name' => 'Agita',
            'product_price' => 900000,
            'shipping_fee' => 30000,
            'other_fee' => 9000,
            'total' => 939000,
        ]);

        $this->actingAs($this->user());
        $res = $this->getJson('/api/cs/dashboard/daily-revenue?brand=amura')->assertOk()->json();

        $this->assertSame('2026-12-07', $res['today_iso']);
        $this->assertSame(2, $res['today_orders']);
        $this->assertEquals(285000, $res['today_gmv']);
        $this->assertEquals(285000, $res['today_net_product']);
        $this->assertEquals(40000, $res['today_shipping']);
        $this->assertEquals(5000, $res['today_disc_shipping']);
        $this->assertEquals(35000, $res['today_net_shipping']);
        $this->assertEquals(6000, $res['today_cod_fee']);
        $this->assertEquals(6000, $res['today_other_fee']);
        $this->assertEquals(332000, $res['today_total_bill']);
    }
}
