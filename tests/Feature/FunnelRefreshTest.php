<?php

namespace Tests\Feature;

use App\Lead\FunnelRefresh;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class FunnelRefreshTest extends TestCase
{
    use RefreshDatabase;

    private const AS_OF = '2026-12-04';

    private function customer(string $brand = 'amura'): int
    {
        return DB::table('customers')->insertGetId(['customer_name' => 'C', 'customer_phone' => '628'.random_int(100000000, 999999999), 'brand' => $brand]);
    }

    /** @param  array<string,mixed>  $extra */
    private function order(int $customer, string $wib, array $extra = [], string $brand = 'amura'): int
    {
        return DB::table('orders')->insertGetId(array_merge([
            'customer_id' => $customer, 'brand' => $brand, 'order_at' => $wib.'+07', 'status_order' => 'completed', 'total' => 100000,
        ], $extra));
    }

    /** @return array<int,object> baris per gerbang */
    private function rows(int $customer): array
    {
        return DB::table('funnel_gate_rows')->where('customer_id', $customer)->orderBy('gate')->get()->keyBy('gate')->all();
    }

    public function test_status_naik_drop_jalan_di_batas_tiap_brand(): void
    {
        $jalanAmura = $this->customer();
        $this->order($jalanAmura, '2026-09-05 09:00:00');
        $dropAmura = $this->customer();
        $this->order($dropAmura, '2026-09-04 09:00:00');
        $naik = $this->customer();
        $this->order($naik, '2026-06-01 09:00:00');
        $this->order($naik, '2026-06-20 09:00:00', ['finance_value' => 250000]);
        $jalanReglow = $this->customer('reglow');
        $this->order($jalanReglow, '2026-08-06 09:00:00', [], 'reglow');
        $dropReglow = $this->customer('reglow');
        $this->order($dropReglow, '2026-08-05 09:00:00', [], 'reglow');

        FunnelRefresh::run(self::AS_OF);

        $this->assertSame('jalan', $this->rows($jalanAmura)[1]->status);
        $this->assertSame('drop', $this->rows($dropAmura)[1]->status);
        $this->assertSame('jalan', $this->rows($jalanReglow)[1]->status);
        $this->assertSame('drop', $this->rows($dropReglow)[1]->status);
        $rows = $this->rows($naik);
        $this->assertSame('naik', $rows[1]->status);
        $this->assertSame('2026-06-20', $rows[1]->target_date);
        $this->assertEquals(250000, $rows[1]->target_value);
        // Gerbang 2: diam sejak 20 Jun, lebih dari 90 hari.
        $this->assertSame('drop', $rows[2]->status);
        $this->assertNull($rows[2]->target_date);
        $this->assertSame(self::AS_OF, $rows[1]->as_of);
    }

    public function test_order_tidak_valid_dan_masa_depan_tidak_dihitung(): void
    {
        $c = $this->customer();
        $this->order($c, '2026-06-01 09:00:00');
        $this->order($c, '2026-06-10 09:00:00', ['status_order' => 'cancelled']);
        $this->order($c, '2026-06-11 09:00:00', ['status_order' => 'returned']);
        $this->order($c, '2026-06-12 09:00:00', ['status_order' => 'request_return']);
        $this->order($c, '2026-12-10 09:00:00');

        FunnelRefresh::run(self::AS_OF);

        $rows = $this->rows($c);
        $this->assertSame([1], array_keys($rows));
        $this->assertSame('drop', $rows[1]->status);
        $this->assertSame('2026-06-01', $rows[1]->first_order_date);
    }

    public function test_atribusi_gerbang_satu_memakai_hari_bisnis_cs_new_list_lalu_fallback(): void
    {
        DB::table('cs_new_list')->insert([
            'cs_new_name' => 'Nabila', 'cs_retention_name' => 'Asiah', 'brand' => 'amura', 'is_active' => true, 'valid_from' => '2026-11-30',
        ]);
        // Sabtu 15.00 WIB lewat jam tutup 14.00 lalu jatuh di Minggu, jadi hari bisnisnya Senin 30 Nov.
        $senin = $this->customer();
        $this->order($senin, '2026-11-28 15:00:00', ['cs_new_name' => ' nabila ', 'cs_retention_name' => 'Putri']);
        // Sabtu 13.00 masih hari bisnis Sabtu, sebelum valid_from: pakai cs_retention_name.
        $sabtu = $this->customer();
        $this->order($sabtu, '2026-11-28 13:00:00', ['cs_new_name' => 'Nabila', 'cs_retention_name' => 'Putri']);
        $kosong = $this->customer();
        $this->order($kosong, '2026-11-28 13:00:00');
        $this->order($kosong, '2026-11-29 13:00:00', ['cs_retention_name' => 'Rina']);

        FunnelRefresh::run(self::AS_OF);

        $this->assertSame('Asiah', $this->rows($senin)[1]->cs);
        $this->assertSame('Putri', $this->rows($sabtu)[1]->cs);
        $this->assertSame('(belum ter-assign)', $this->rows($kosong)[1]->cs);
        $this->assertSame('Rina', $this->rows($kosong)[2]->cs);
    }

    public function test_sku_order_masuk_tanpa_hadiah(): void
    {
        DB::table('sku_prices')->insert(['brand' => 'amura', 'sku' => 'gift-x', 'is_gift' => true, 'valid_from' => '2026-01-01']);
        $c = $this->customer();
        $this->order($c, '2026-06-01 09:00:00', ['product_summary' => '1 am-ts-20, 2  AM-NG-20,1 FREE-POUCH,1 GIFT-X,1 AM-TS-20']);
        $kosong = $this->customer();
        $this->order($kosong, '2026-06-01 09:00:00', ['product_summary' => null]);

        FunnelRefresh::run(self::AS_OF);

        $this->assertSame('{AM-NG-20,AM-TS-20}', $this->rows($c)[1]->entry_skus);
        $this->assertSame('{}', $this->rows($kosong)[1]->entry_skus);
    }

    public function test_status_onboarding_sudah_lebih_dulu_lalu_skip_dikeluarkan(): void
    {
        $skip = ['status' => 'skip', 'skip_reason' => 'Customer sudah repeat order'];
        $cases = [
            'dijalankan' => [['stage' => 0, 'status' => 'sudah'], ['stage' => 15, 'status' => 'belum']],
            'dijalankan_walau_tahap_lain_skip' => [['stage' => 0, 'status' => 'sudah'], ['stage' => 15] + $skip],
            'terjadwal' => [['stage' => 0, 'status' => 'belum'], ['stage' => 15, 'status' => 'belum']],
            'tanpa_jadwal' => [],
            'diabaikan' => [['stage' => 0, 'status' => 'belum'], ['stage' => 15] + $skip],
            'diabaikan_alasan_lain' => [['stage' => 0, 'status' => 'skip', 'skip_reason' => 'Order dibatalkan/retur']],
        ];
        $ids = [];
        foreach ($cases as $expected => $onboarding) {
            $c = $this->customer();
            $order = $this->order($c, '2026-06-01 09:00:00');
            foreach ($onboarding as $row) {
                DB::table('onboarding')->insert($row + ['order_id' => $order, 'customer_id' => $c]);
            }
            $ids[$expected] = $c;
        }

        FunnelRefresh::run(self::AS_OF);

        foreach ($ids as $case => $c) {
            $expected = explode('_walau', str_replace('_alasan_lain', '', $case))[0];
            $this->assertSame($expected, $this->rows($c)[1]->onboarding_state, $case);
        }
    }

    public function test_follow_up_sesudah_order_target_tidak_dihitung(): void
    {
        $sebelum = $this->customer();
        $this->order($sebelum, '2026-06-01 09:00:00');
        $this->order($sebelum, '2026-06-20 09:00:00');
        $sesudah = $this->customer();
        $this->order($sesudah, '2026-06-01 09:00:00');
        $this->order($sesudah, '2026-06-20 09:00:00');
        DB::table('daily_tracker')->insert([
            ['track_date' => '2026-06-10', 'customer_id' => $sebelum, 'customer_name' => 'C', 'status' => 'dihubungi'],
            ['track_date' => '2026-06-25', 'customer_id' => $sesudah, 'customer_name' => 'C', 'status' => 'dihubungi'],
        ]);

        FunnelRefresh::run(self::AS_OF);

        $this->assertTrue($this->rows($sebelum)[1]->has_followup);
        $this->assertFalse($this->rows($sesudah)[1]->has_followup);
        // 25 Jun ada di jendela gerbang 2 (masuk 20 Jun).
        $this->assertTrue($this->rows($sesudah)[2]->has_followup);
    }

    public function test_hitung_ulang_mengganti_isi_lama(): void
    {
        $c = $this->customer();
        $this->order($c, '2026-06-01 09:00:00');
        FunnelRefresh::run(self::AS_OF);
        FunnelRefresh::run(self::AS_OF);

        $this->assertSame(1, DB::table('funnel_gate_rows')->count());
    }

    public function test_batas_at_risk_sama_dengan_rfm_segment_ts(): void
    {
        $ts = file_get_contents(base_path('frontend/src/lib/rfmSegment.ts'));
        preg_match('/DEFAULT_THRESHOLDS: RecencyThresholds = \{ atRiskAfterDays: (\d+)/', $ts, $default);
        preg_match('/reglow: \{ atRiskAfterDays: (\d+)/', $ts, $reglow);
        $this->assertSame(['amura' => (int) $default[1], 'reglow' => (int) $reglow[1]], FunnelRefresh::AT_RISK_DAYS);
    }

    public function test_command_menolak_tanggal_salah_dan_mengisi_tabel(): void
    {
        $c = $this->customer();
        $this->order($c, '2026-06-01 09:00:00');

        $this->artisan('fairtrack:derived-refresh', ['--only' => 'funnel', '--today' => '4-12-2026'])->assertExitCode(1);
        $this->artisan('fairtrack:derived-refresh', ['--only' => 'funnel', '--today' => self::AS_OF])->assertExitCode(0);
        $this->assertSame(1, DB::table('funnel_gate_rows')->count());
    }
}
