<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class TrackerApiTest extends TestCase
{
    use RefreshDatabase;

    private function cs(string $username = 'nurul', string $displayName = 'Nurul Khadijah', array $extra = []): User
    {
        return User::create([
            'username' => $username, 'display_name' => $displayName, 'role' => 'cs',
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true, ...$extra,
        ]);
    }

    private function entry(array $overrides = []): array
    {
        return [
            'customer_id' => null, 'customer_name' => 'Ani', 'customer_phone' => '0812',
            'channel' => 'organic_wa', 'status' => 'konsultasi', 'note' => null, ...$overrides,
        ];
    }

    public function test_tambah_mencap_penulis_dan_tanggal_wib_dari_server(): void
    {
        // 23:30 UTC = sudah tanggal 5 di WIB; tanggal UTC desktop akan salah hari.
        Carbon::setTestNow('2026-11-04 23:30:00 UTC');
        $cs = $this->cs();

        $id = $this->actingAs($cs)->postJson('/api/tracker/entries', $this->entry([
            'user_id' => 999, 'cs_name' => 'Palsu', 'track_date' => '2020-01-01',
        ]))->assertCreated()->json('id');

        $row = DB::table('daily_tracker')->find($id);
        $this->assertSame($cs->id, $row->user_id);
        $this->assertSame('Nurul Khadijah', $row->cs_name);
        $this->assertSame('2026-11-05', $row->track_date);
    }

    public function test_closing_memperbarui_last_closing_at_customer(): void
    {
        $cs = $this->cs();
        $customer = DB::table('customers')->insertGetId(['customer_name' => 'Ani', 'brand' => 'amura', 'created_by' => $cs->id]);

        $this->actingAs($cs)->postJson('/api/tracker/entries', $this->entry(['customer_id' => $customer]))->assertCreated();
        $this->assertNull(DB::table('customers')->where('id', $customer)->value('last_closing_at'));

        $this->actingAs($cs)->postJson('/api/tracker/entries', $this->entry(['customer_id' => $customer, 'status' => 'closing']))->assertCreated();
        $this->assertNotNull(DB::table('customers')->where('id', $customer)->value('last_closing_at'));
    }

    public function test_daftar_hanya_baris_sendiri_berbentuk_wib_terbaru_dulu(): void
    {
        $me = $this->cs();
        $other = $this->cs('agita', 'Agita');
        $customer = DB::table('customers')->insertGetId(['customer_name' => 'Ani', 'brand' => 'amura', 'rfm_segment' => 'Champion']);
        $base = ['track_date' => '2026-11-04', 'customer_name' => 'Ani', 'status' => 'closing'];
        DB::table('daily_tracker')->insert([
            [...$base, 'user_id' => $me->id, 'customer_id' => $customer, 'created_at' => '2026-11-04 02:00:00+00'],
            [...$base, 'user_id' => $me->id, 'customer_id' => null, 'created_at' => '2026-11-04 03:00:00+00'],
            [...$base, 'user_id' => $other->id, 'customer_id' => null, 'created_at' => '2026-11-04 04:00:00+00'],
            [...$base, 'user_id' => $me->id, 'customer_id' => null, 'track_date' => '2026-11-03', 'created_at' => '2026-11-03 04:00:00+00'],
        ]);

        $rows = $this->actingAs($me)->getJson('/api/tracker/entries?date=2026-11-04')->assertOk()->json('entries');

        $this->assertCount(2, $rows);
        $this->assertSame('2026-11-04 10:00:00', $rows[0]['created_at']);
        $this->assertSame('Champion', $rows[1]['rfm_segment']);
    }

    public function test_ubah_mencatat_updated_by_dan_hanya_kolom_yang_boleh(): void
    {
        $cs = $this->cs();
        $id = DB::table('daily_tracker')->insertGetId([
            'track_date' => '2026-11-04', 'customer_name' => 'Ani', 'status' => 'closing', 'user_id' => $cs->id,
        ]);

        $this->actingAs($cs)->putJson("/api/tracker/entries/{$id}", [
            'channel' => 'everpro', 'status' => 'lain_lain', 'note' => 'x', 'customer_name' => 'Ganti', 'user_id' => 999,
        ])->assertOk();

        $row = DB::table('daily_tracker')->find($id);
        $this->assertSame('lain_lain', $row->status);
        $this->assertSame('Ani', $row->customer_name);
        $this->assertSame($cs->id, $row->user_id);
        $this->assertSame($cs->id, $row->updated_by);
        $this->assertNotNull($row->updated_at);
    }

    public function test_baris_cs_lain_tidak_bisa_diubah_atau_dihapus(): void
    {
        $owner = $this->cs('agita', 'Agita');
        $id = DB::table('daily_tracker')->insertGetId([
            'track_date' => '2026-11-04', 'customer_name' => 'Ani', 'status' => 'closing', 'user_id' => $owner->id,
        ]);
        $me = $this->cs();

        $this->actingAs($me)->putJson("/api/tracker/entries/{$id}", ['channel' => 'everpro', 'status' => 'lain_lain', 'note' => null])->assertNotFound();
        $this->actingAs($me)->deleteJson("/api/tracker/entries/{$id}")->assertNotFound();
        $this->assertSame('closing', DB::table('daily_tracker')->where('id', $id)->value('status'));

        // AuthenticateSession menolak sesi yang dicap hash password akun sebelumnya.
        $this->flushSession();
        $this->actingAs($owner)->deleteJson("/api/tracker/entries/{$id}")->assertNoContent();
        $this->assertNull(DB::table('daily_tracker')->find($id));
    }

    public function test_status_dan_channel_di_luar_daftar_ditolak(): void
    {
        $cs = $this->cs();
        $this->actingAs($cs)->postJson('/api/tracker/entries', $this->entry(['status' => 'ngawur']))->assertUnprocessable();
        $this->actingAs($cs)->postJson('/api/tracker/entries', $this->entry(['channel' => 'sms']))->assertUnprocessable();
        $this->actingAs($cs)->postJson('/api/tracker/entries', $this->entry(['customer_id' => 999]))->assertUnprocessable();
    }

    public function test_cari_customer_per_brand_tanpa_beda_huruf_dan_wildcard_literal(): void
    {
        $cs = $this->cs();
        DB::table('customers')->insert([
            ['customer_name' => 'Ani Dummy', 'customer_phone' => '0811', 'brand' => 'amura', 'created_by' => $cs->id],
            ['customer_name' => 'ANI Reglow', 'customer_phone' => '0812', 'brand' => 'reglow', 'created_by' => $cs->id],
            ['customer_name' => 'Budi', 'customer_phone' => '0899', 'brand' => 'amura', 'created_by' => $cs->id],
        ]);

        $names = fn (string $q) => array_column($this->actingAs($cs)->getJson('/api/tracker/customers?brand=amura&q='.urlencode($q))->assertOk()->json('customers'), 'customer_name');

        $this->assertSame(['Ani Dummy'], $names('aNi'));
        $this->assertSame(['Budi'], $names('0899'));
        $this->assertSame([], $names('%'));
    }

    public function test_butuh_login_dan_password_sudah_diganti(): void
    {
        $this->getJson('/api/tracker/entries?date=2026-11-04')->assertUnauthorized();

        $this->actingAs($this->cs(extra: ['must_change_password' => true]))
            ->postJson('/api/tracker/entries', $this->entry())->assertForbidden();
    }

    public function test_cs_tetap_tidak_bisa_memakai_gateway_sql(): void
    {
        $this->actingAs($this->cs())->postJson('/api/lead/query', ['sql' => 'SELECT 1'])->assertForbidden();
    }
}
