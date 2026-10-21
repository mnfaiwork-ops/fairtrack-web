<?php

namespace Tests\Feature;

use App\Soscom\SoscomClient;
use App\Soscom\SoscomException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Adapter Soscom /orders/export + command fairtrack:soscom-pull. */
class SoscomPullCommandTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.soscom.base_url' => 'https://wms.test',
            'services.soscom.keys' => ['amura' => 'key-amura', 'reglow' => null],
            'services.soscom.retry_sleep_ms' => 0,
        ]);
    }

    private function payload(): array
    {
        return json_decode(file_get_contents(base_path('tests/fixtures/soscom-orders-export.json')), true);
    }

    public function test_client_mengirim_key_dan_parameter(): void
    {
        Http::fake(['wms.test/*' => Http::response($this->payload())]);

        $rows = app(SoscomClient::class)->exportOrders('amura', '2026-10-20', '2026-10-20');

        $this->assertCount(3, $rows);
        Http::assertSent(fn (Request $r) => $r->hasHeader('X-Api-Key', 'key-amura')
            && str_starts_with($r->url(), 'https://wms.test/v1/open/social-commerce/orders/export?')
            && $r['start_date'] === '2026-10-20' && $r['end_date'] === '2026-10-20'
            && $r['date_type'] === 'order_at');
    }

    public function test_client_mengulang_saat_5xx(): void
    {
        Http::fake(['wms.test/*' => Http::sequence()->push('err', 502)->push($this->payload())]);

        $this->assertCount(3, app(SoscomClient::class)->exportOrders('amura', '2026-10-20', '2026-10-20'));
        Http::assertSentCount(2);
    }

    public function test_client_gagal_jelas_saat_key_ditolak(): void
    {
        Http::fake(['wms.test/*' => Http::response(['error' => 'invalid key'], 403)]);

        $this->expectException(SoscomException::class);
        $this->expectExceptionMessage('API key amura ditolak (403)');
        app(SoscomClient::class)->exportOrders('amura', '2026-10-20', '2026-10-20');
    }

    public function test_client_menolak_range_lebih_dari_31_hari(): void
    {
        Http::fake();

        $this->expectException(SoscomException::class);
        app(SoscomClient::class)->exportOrders('amura', '2026-09-01', '2026-10-02');
    }

    public function test_command_dry_run_tidak_menyimpan(): void
    {
        Http::fake(['wms.test/*' => Http::response($this->payload())]);

        $this->artisan('fairtrack:soscom-pull', ['brand' => 'amura', '--from' => '2026-10-20', '--to' => '2026-10-20', '--dry-run' => true])
            ->expectsOutputToContain('DRY RUN')
            ->expectsOutputToContain('Diambil: 3 · baru: 3 · berubah: 0 · tetap: 0 · alert retur baru: 1')
            ->assertSuccessful();

        $this->assertSame(0, DB::table('orders')->count());
    }

    public function test_command_menyimpan(): void
    {
        Http::fake(['wms.test/*' => Http::response($this->payload())]);

        $this->artisan('fairtrack:soscom-pull', ['brand' => 'amura', '--from' => '2026-10-20', '--to' => '2026-10-20'])
            ->assertSuccessful();

        $this->assertSame(3, DB::table('orders')->count());
    }

    public function test_command_ditolak_saat_sync_lain_berjalan(): void
    {
        Http::fake(['wms.test/*' => Http::response($this->payload())]);
        $lock = \Illuminate\Support\Facades\Cache::lock(\App\Soscom\SyncRunner::lockKey('amura'), 60);
        $lock->get();

        $this->artisan('fairtrack:soscom-pull', ['brand' => 'amura', '--from' => '2026-10-20'])
            ->expectsOutputToContain('Sync lain untuk brand ini sedang berjalan')
            ->assertFailed();

        $this->assertSame(0, DB::table('orders')->count());
        $lock->release();
    }

    public function test_command_tanpa_key_gagal(): void
    {
        $this->artisan('fairtrack:soscom-pull', ['brand' => 'reglow'])
            ->expectsOutputToContain('SOSCOM_KEY_REGLOW belum diisi')
            ->assertFailed();
    }
}
