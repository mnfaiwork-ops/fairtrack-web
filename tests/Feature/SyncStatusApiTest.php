<?php

namespace Tests\Feature;

use App\Models\User;
use App\Soscom\SyncRunner;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Endpoint status sync + tombol "Tarik sekarang" (Task 1.3). */
class SyncStatusApiTest extends TestCase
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
    }

    private function user(string $role): User
    {
        return User::create([
            'username' => $role.'1', 'role' => $role, 'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
    }

    private function payload(): array
    {
        return json_decode(file_get_contents(base_path('tests/fixtures/soscom-orders-export.json')), true);
    }

    public function test_status_terakhir_per_brand_dan_riwayat(): void
    {
        DB::table('sync_runs')->insert([
            ['brand' => 'amura', 'layer' => 'hourly', 'start_date' => '2026-10-18', 'end_date' => '2026-10-21', 'status' => 'success',
                'rows_fetched' => 10, 'rows_upserted' => 2, 'started_at' => '2026-10-21 09:00:00', 'finished_at' => '2026-10-21 09:00:05'],
            ['brand' => 'amura', 'layer' => 'hourly', 'start_date' => '2026-10-18', 'end_date' => '2026-10-21', 'status' => 'failed',
                'rows_fetched' => 0, 'rows_upserted' => 0, 'started_at' => '2026-10-21 09:30:00', 'finished_at' => '2026-10-21 09:30:01'],
        ]);

        $this->actingAs($this->user('cs'))->getJson('/api/sync/status')
            ->assertOk()
            ->assertJsonPath('brands.0.brand', 'amura')
            ->assertJsonPath('brands.0.last_run.status', 'failed')
            ->assertJsonPath('brands.0.last_success_at', '2026-10-21T09:00:05+07:00')
            ->assertJsonPath('brands.1.brand', 'reglow')
            ->assertJsonPath('brands.1.last_run', null)
            ->assertJsonPath('brands.1.last_success_at', null)
            ->assertJsonCount(2, 'runs')
            ->assertJsonPath('runs.0.status', 'failed');
    }

    public function test_status_butuh_login(): void
    {
        $this->getJson('/api/sync/status')->assertUnauthorized();
    }

    public function test_cs_tidak_boleh_tarik_sekarang(): void
    {
        $this->actingAs($this->user('cs'))->postJson('/api/sync/pull-now')->assertForbidden();
    }

    public function test_admin_tarik_sekarang_semua_brand(): void
    {
        Http::fake(['wms.test/*' => Http::response($this->payload())]);

        $this->actingAs($this->user('admin'))->postJson('/api/sync/pull-now')
            ->assertOk()
            ->assertJsonPath('results.0.brand', 'amura')
            ->assertJsonPath('results.0.status', 'success')
            ->assertJsonPath('results.0.fetched', 3)
            ->assertJsonPath('results.1.brand', 'reglow');

        $this->assertSame(['manual', 'manual'], DB::table('sync_runs')->orderBy('id')->pluck('layer')->all());
    }

    public function test_tarik_sekarang_satu_brand(): void
    {
        Http::fake(['wms.test/*' => Http::response($this->payload())]);

        $this->actingAs($this->user('admin'))->postJson('/api/sync/pull-now', ['brand' => 'reglow'])
            ->assertOk()
            ->assertJsonCount(1, 'results');

        $this->assertSame(['reglow'], DB::table('sync_runs')->pluck('brand')->all());
    }

    public function test_brand_tidak_dikenal_ditolak(): void
    {
        $this->actingAs($this->user('admin'))->postJson('/api/sync/pull-now', ['brand' => 'lainnya'])
            ->assertUnprocessable();
    }

    public function test_sync_yang_sedang_berjalan_tidak_diganda(): void
    {
        Http::fake();
        $lock = Cache::lock(SyncRunner::lockKey('amura'), 60);
        $lock->get();

        $this->actingAs($this->user('admin'))->postJson('/api/sync/pull-now', ['brand' => 'amura'])
            ->assertStatus(409)
            ->assertJsonPath('results.0.status', 'busy');

        $this->assertSame(0, DB::table('sync_runs')->count());
        Http::assertNothingSent();
        $lock->release();
    }
}
