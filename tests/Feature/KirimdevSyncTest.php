<?php

namespace Tests\Feature;

use App\Jobs\RunKirimdevSync;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Sleep;
use Tests\TestCase;

class KirimdevSyncTest extends TestCase
{
    use RefreshDatabase;

    private const KEY = 'kdv_live_palsuPalsuPalsuPalsu1234';

    private const BASE = 'https://api.kirimdev.com/v1';

    protected function setUp(): void
    {
        parent::setUp();
        config(['services.kirimdev.base_url' => self::BASE, 'services.kirimdev.amura' => self::KEY, 'services.kirimdev.reglow' => null]);
        Sleep::fake();
    }

    private function broadcast(string $id, array $fields = []): array
    {
        return [
            'id' => $id, 'name' => "Promo {$id}", 'status' => 'completed',
            'template' => ['id' => 't1', 'name' => 'promo_1111', 'language' => 'id'],
            'whatsapp_account' => ['phone_number' => '+62 811-1000-200', 'phone_number_id' => 'pn-1'],
            'scheduled_at' => null, 'failure_reason' => null, 'total_count' => 2, 'sent_count' => 2, 'failed_count' => 0,
            'created_at' => now()->subDay()->utc()->format('Y-m-d\TH:i:s.v\Z'), 'updated_at' => '2026-11-09T03:00:00.000Z', ...$fields,
        ];
    }

    private function recipient(string $contact, string $phone, string $status = 'delivered'): array
    {
        return [
            'contact_id' => $contact, 'contact_name' => "Kontak {$contact}", 'phone_number' => $phone, 'bsuid' => null, 'status' => $status,
            'wamid' => "wamid.{$contact}", 'error' => null, 'sent_at' => '2026-11-09T02:00:00.000Z', 'delivered_at' => '2026-11-09T02:00:05.000Z',
            'read_at' => null, 'failed_at' => null, 'created_at' => '2026-11-09T01:59:00.000Z',
        ];
    }

    /** Dua halaman broadcast lewat cursor; penerima b1 dua halaman, b2 satu. */
    private function fakeApi(array $overrides = []): void
    {
        Http::fake([
            self::BASE.'/accounts*' => Http::response(['data' => [
                ['phone_number_id' => 'pn-1', 'phone_number' => '628111000200', 'name' => 'Cs Amura Tia', 'status' => 'connected'],
                ['phone_number_id' => null, 'phone_number' => null, 'name' => 'Belum tersambung', 'status' => 'pending'],
            ]]),
            self::BASE.'/broadcasts/b1/recipients*' => fn (Request $r) => str_contains($r->url(), 'cursor=r2')
                ? Http::response(['data' => [$this->recipient('c2', '081200000002', 'read')], 'has_more' => false, 'next_cursor' => null])
                : Http::response(['data' => [$this->recipient('c1', '+62 812-0000-0001')], 'has_more' => true, 'next_cursor' => 'r2']),
            self::BASE.'/broadcasts/b2/recipients*' => Http::response(['data' => [$this->recipient('c3', '6281200000003', 'failed')], 'has_more' => false, 'next_cursor' => null]),
            self::BASE.'/broadcasts?*' => fn (Request $r) => str_contains($r->url(), 'cursor=p2')
                ? Http::response(['data' => [$this->broadcast('b2', ['created_at' => '2026-10-01T02:00:00.000Z'])], 'has_more' => false, 'next_cursor' => null])
                : Http::response(['data' => [$this->broadcast('b1')], 'has_more' => true, 'next_cursor' => 'p2']),
            ...$overrides,
        ]);
    }

    public function test_dua_halaman_cursor_masuk_dan_customer_dicocokkan(): void
    {
        $mine = DB::table('customers')->insertGetId(['customer_name' => 'Ani', 'customer_phone' => '081200000001', 'brand' => 'amura']);
        DB::table('customers')->insert(['customer_name' => 'Ani Reglow', 'customer_phone' => '6281200000001', 'brand' => 'reglow']);
        $this->fakeApi();

        $this->artisan('fairtrack:kirimdev-sync')
            ->expectsOutputToContain('amura: nomor 1, broadcast 2, penerima ditarik 3.')
            ->expectsOutputToContain('reglow: dilewati')
            ->assertSuccessful();

        $this->assertSame(['Tia'], DB::table('kirimdev_accounts')->pluck('cs_name')->all());
        $b1 = DB::table('kirimdev_broadcasts')->find('b1');
        $this->assertSame(['amura', 'Promo b1', 'pn-1', '628111000200', 'promo_1111', 2], [$b1->brand, $b1->name, $b1->phone_number_id, $b1->phone_number, $b1->template_name, $b1->total_count]);
        $this->assertNotNull($b1->recipients_synced_at);
        $rows = DB::table('kirimdev_broadcast_recipients')->orderBy('id')->get();
        $this->assertSame(['b1:c1', 'b1:c2', 'b2:c3'], $rows->pluck('id')->all());
        $this->assertSame(['6281200000001', '6281200000002', '6281200000003'], $rows->pluck('phone_number')->all());
        $this->assertSame([$mine, null, null], $rows->pluck('customer_id')->all());
        $this->assertSame(['delivered', 'read', 'failed'], $rows->pluck('status')->all());

        Http::assertSent(fn (Request $r) => $r->hasHeader('Authorization', 'Bearer '.self::KEY) && str_contains($r->url(), 'limit=100'));
        $last = json_decode(DB::table('app_config')->where('key', 'kirimdev_sync_last:amura')->value('value'), true);
        $this->assertSame([2, 3, null], [$last['broadcasts'], $last['recipients'], $last['error']]);
        $this->assertNull(DB::table('app_config')->where('key', 'kirimdev_sync_last:reglow')->value('value'));
    }

    public function test_dijalankan_dua_kali_tidak_dobel_dan_broadcast_lama_tidak_ditarik_ulang(): void
    {
        $this->fakeApi();
        Artisan::call('fairtrack:kirimdev-sync');
        DB::table('kirimdev_accounts')->where('phone_number_id', 'pn-1')->update(['cs_name' => 'Tia (koreksi)']);
        Http::fake(); // hitungan request mulai dari nol; aturan fake pertama tetap berlaku
        Artisan::call('fairtrack:kirimdev-sync');

        $this->assertSame(2, DB::table('kirimdev_broadcasts')->count());
        $this->assertSame(3, DB::table('kirimdev_broadcast_recipients')->count());
        $this->assertSame('Tia (koreksi)', DB::table('kirimdev_accounts')->value('cs_name'));
        // b1 masih dalam 7 hari: status penerima ditarik lagi. b2 sudah lama dan tidak berubah: dilewati.
        $recipientCalls = collect(Http::recorded())->map(fn ($pair) => $pair[0]->url())->filter(fn ($u) => str_contains($u, '/recipients'));
        $this->assertTrue($recipientCalls->contains(fn ($u) => str_contains($u, '/broadcasts/b1/')));
        $this->assertFalse($recipientCalls->contains(fn ($u) => str_contains($u, '/broadcasts/b2/')));
    }

    public function test_since_melewati_broadcast_lebih_tua(): void
    {
        $this->fakeApi();

        $this->artisan('fairtrack:kirimdev-sync --brand=amura --since='.now()->subDays(3)->toDateString())->assertSuccessful();

        $this->assertSame(['b1'], DB::table('kirimdev_broadcasts')->pluck('id')->all());
        $this->artisan('fairtrack:kirimdev-sync --since=kemarin')->assertFailed();
        $this->artisan('fairtrack:kirimdev-sync --brand=lain')->assertFailed();
    }

    public function test_brand_tanpa_key_dilewati_tanpa_gagal_dan_tanpa_request(): void
    {
        config(['services.kirimdev.amura' => '']);
        Http::fake();

        $this->artisan('fairtrack:kirimdev-sync')->expectsOutputToContain('amura: dilewati')->assertSuccessful();

        Http::assertNothingSent();
    }

    public function test_429_ditunggu_lalu_sukses(): void
    {
        $this->fakeApi([self::BASE.'/accounts*' => Http::sequence()
            ->push(['error' => ['message' => 'Rate limit']], 429, ['x-ratelimit-reset' => (string) (time() + 3)])
            ->push(['data' => [['phone_number_id' => 'pn-1', 'phone_number' => '628111000200', 'name' => 'Cs Amura Tia', 'status' => 'connected']]]),
        ]);

        $this->artisan('fairtrack:kirimdev-sync --brand=amura')->assertSuccessful();

        Sleep::assertSleptTimes(1);
        $this->assertSame(1, DB::table('kirimdev_accounts')->count());
    }

    public function test_error_api_dicatat_dan_key_tidak_bocor_ke_output_log_atau_db(): void
    {
        $logged = [];
        Log::listen(function ($m) use (&$logged) {
            $logged[] = $m->message.json_encode($m->context);
        });
        Http::fake([self::BASE.'/*' => Http::response(['error' => ['code' => 'unauthorized', 'message' => 'Invalid API key']], 401)]);

        $exit = Artisan::call('fairtrack:kirimdev-sync --brand=amura');
        $output = Artisan::output();

        $this->assertSame(1, $exit);
        $this->assertStringContainsString('amura: gagal (Invalid API key)', $output);
        $status = DB::table('app_config')->where('key', 'kirimdev_sync_last:amura')->value('value');
        $this->assertSame('Invalid API key', json_decode($status, true)['error']);
        foreach ([$output, $status, implode("\n", $logged)] as $text) {
            $this->assertStringNotContainsString('kdv_live_', $text);
        }
    }

    private function user(string $role): User
    {
        return User::create(['username' => $role, 'display_name' => $role, 'role' => $role, 'password_hash' => Hash::make('rahasia123'), 'is_active' => true]);
    }

    public function test_status_dan_tombol_sinkron_ditolak_untuk_cs(): void
    {
        Queue::fake();
        $this->actingAs($this->user('cs'));

        $this->getJson('/api/lead/kirimdev/status')->assertForbidden();
        $this->postJson('/api/lead/kirimdev/sync')->assertForbidden();
        Queue::assertNothingPushed();
    }

    public function test_status_untuk_admin_tidak_mengirim_key(): void
    {
        $this->fakeApi();
        Artisan::call('fairtrack:kirimdev-sync');
        Queue::fake();
        $this->actingAs($this->user('admin'));

        $response = $this->getJson('/api/lead/kirimdev/status')->assertOk();

        $this->assertSame([true, false], array_column($response->json('brands'), 'has_key'));
        $this->assertSame([2, 3], [$response->json('brands.0.broadcasts'), $response->json('brands.0.recipients')]);
        $this->assertStringNotContainsString('kdv_live_', $response->getContent());
        $this->postJson('/api/lead/kirimdev/sync')->assertStatus(202);
        Queue::assertPushed(RunKirimdevSync::class);
    }
}
