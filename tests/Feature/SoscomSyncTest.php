<?php

namespace Tests\Feature;

use App\Soscom\SyncRunner;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Scheduler 3 lapis + sync_runs (Task 1.2). */
class SoscomSyncTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.soscom.base_url' => 'https://wms.test',
            'services.soscom.keys' => ['amura' => 'key-amura', 'reglow' => 'key-reglow'],
            'services.soscom.retry_sleep_ms' => 0,
        ]);
        $this->travelTo(now('Asia/Jakarta')->setDate(2026, 10, 21)->setTime(10, 0));
    }

    private function payload(): array
    {
        return json_decode(file_get_contents(base_path('tests/fixtures/soscom-orders-export.json')), true);
    }

    public function test_rentang_tiap_lapis(): void
    {
        $runner = app(SyncRunner::class);

        $this->assertSame(['2026-10-18', '2026-10-21'], $runner->range('hourly'));
        $this->assertSame(['2026-09-21', '2026-10-21'], $runner->range('daily'));
        $this->assertSame(['2026-08-21', '2026-09-20'], $runner->range('weekly'));
    }

    public function test_run_sukses_dicatat_di_sync_runs(): void
    {
        Http::fake(['wms.test/*' => Http::response($this->payload())]);

        app(SyncRunner::class)->run('amura', 'hourly');

        $run = DB::table('sync_runs')->first();
        $this->assertSame('amura', $run->brand);
        $this->assertSame('hourly', $run->layer);
        $this->assertSame('2026-10-18', $run->start_date);
        $this->assertSame('2026-10-21', $run->end_date);
        $this->assertSame('success', $run->status);
        $this->assertSame(3, (int) $run->rows_fetched);
        $this->assertSame(3, (int) $run->rows_upserted);
        $this->assertNotNull($run->finished_at);
        $this->assertSame(3, DB::table('orders')->count());
        Http::assertSent(fn (Request $r) => $r['start_date'] === '2026-10-18' && $r['end_date'] === '2026-10-21');
    }

    public function test_run_gagal_dicatat_dan_brand_lain_tetap_jalan(): void
    {
        Http::fake(function (Request $r) {
            return $r->hasHeader('X-Api-Key', 'key-amura')
                ? Http::response(['error' => 'invalid key'], 403)
                : Http::response($this->payload());
        });

        $this->artisan('fairtrack:soscom-sync', ['layer' => 'daily'])
            ->expectsOutputToContain('amura daily gagal: API key amura ditolak (403)')
            ->expectsOutputToContain('reglow daily: diambil 3')
            ->assertFailed();

        $runs = DB::table('sync_runs')->orderBy('brand')->get();
        $this->assertSame(['failed', 'success'], $runs->pluck('status')->all());
        $this->assertSame('API key amura ditolak (403)', $runs[0]->error);
        $this->assertNotNull($runs[0]->finished_at);
        $this->assertSame(3, DB::table('orders')->where('brand', 'reglow')->count());
    }

    public function test_lapis_tidak_dikenal_ditolak(): void
    {
        $this->artisan('fairtrack:soscom-sync', ['layer' => 'monthly'])->assertFailed();
        $this->assertSame(0, DB::table('sync_runs')->count());
    }

    public function test_jadwal_terdaftar(): void
    {
        $events = collect(app(Schedule::class)->events())
            ->mapWithKeys(fn ($e) => [trim(strstr($e->command, 'fairtrack:')) => $e->expression]);

        $this->assertSame('*/30 * * * *', $events['fairtrack:soscom-sync hourly']);
        $this->assertSame('0 8 * * *', $events['fairtrack:soscom-sync daily']);
        $this->assertSame('15 8 * * 1', $events['fairtrack:soscom-sync weekly']);
    }
}
