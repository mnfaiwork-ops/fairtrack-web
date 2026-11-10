<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class CsAchievementApiTest extends TestCase
{
    use RefreshDatabase;

    private function user(string $username = 'nurul', string $name = 'Nurul Khadijah', string $role = 'cs'): User
    {
        return User::create([
            'username' => $username, 'display_name' => $name, 'role' => $role,
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
    }

    private function today(): string
    {
        return Carbon::now('Asia/Jakarta')->toDateString();
    }

    private function tracker(User $user, string $status, array $fields = []): void
    {
        DB::table('daily_tracker')->insert([
            'track_date' => $this->today(), 'customer_name' => 'Ani', 'customer_phone' => '628111', 'channel' => 'organic_wa',
            'status' => $status, 'user_id' => $user->id, ...$fields,
        ]);
    }

    public function test_tanpa_login_ditolak(): void
    {
        $this->getJson('/api/cs/achievements/context?day='.$this->today())->assertUnauthorized();
        $this->postJson('/api/cs/achievements', ['day' => $this->today(), 'code' => 'fu_1', 'count' => 1, 'message_idx' => 0])->assertUnauthorized();
    }

    public function test_konteks_hanya_kontak_dan_badge_milik_akun(): void
    {
        $me = $this->user();
        $other = $this->user('agita', 'Agita');
        $this->tracker($me, 'closing');
        $this->tracker($me, 'konsultasi', ['customer_phone' => '628222']);
        $this->tracker($other, 'closing', ['customer_phone' => '628333']);
        $day = $this->today();
        DB::table('cs_achievements')->insert([
            ['cs_name' => 'Nurul Khadijah', 'day' => $day, 'code' => 'fu_1', 'count' => 5, 'message_idx' => 2],
            ['cs_name' => 'Agita', 'day' => $day, 'code' => 'fu_2', 'count' => 9, 'message_idx' => 0],
        ]);
        DB::table('cs_achievement_targets')->insert([
            ['cs_name' => 'Nurul Khadijah', 'day' => Carbon::parse($day)->subDay()->toDateString(), 'targets' => '[1,2,3,4,5]', 'record' => 31],
            ['cs_name' => 'Agita', 'day' => Carbon::parse($day)->subDay()->toDateString(), 'targets' => '[1,2,3,4,5]', 'record' => 88],
        ]);
        $this->actingAs($me);

        $ctx = $this->getJson("/api/cs/achievements/context?day={$day}")->assertOk()->json();

        $this->assertEqualsCanonicalizing(['closing', 'konsultasi'], array_column($ctx['events'], 'status'));
        $this->assertSame(['manual'], array_values(array_unique(array_column($ctx['events'], 'src'))));
        $this->assertEqualsCanonicalizing(['p628111', 'p628222'], array_column($ctx['events'], 'k'));
        $this->assertSame([['day' => $day, 'code' => 'fu_1', 'count' => 5, 'message_idx' => 2]], $ctx['badges']);
        $this->assertSame(31, $ctx['previous_record']);
        $this->assertNull($ctx['target']);
        $this->assertSame(0, $ctx['tuntas_done']);
    }

    public function test_konteks_menghitung_jadwal_yang_diselesaikan_akun(): void
    {
        $me = $this->user();
        $other = $this->user('agita', 'Agita');
        $done = now()->format('Y-m-d H:i:sP');
        foreach ([[$me, 'Nurul Khadijah', 35], [$other, 'Agita', 39]] as $i => [$user, $name, $stage]) {
            $customer = DB::table('customers')->insertGetId(['customer_name' => "J{$i}", 'customer_phone' => "0822{$i}", 'brand' => 'amura']);
            $order = DB::table('orders')->insertGetId([
                'order_id' => "J{$i}", 'reference_no' => "JR{$i}", 'customer_id' => $customer, 'brand' => 'amura',
                'order_at' => now()->subDays(40), 'cs_retention_name' => $name,
            ]);
            DB::table('follow_ups')->insert([
                'customer_id' => $customer, 'order_id' => $order, 'stage' => $stage, 'scheduled_date' => $this->today(),
                'status' => 'sudah', 'contact_status' => 'closing', 'completed_at' => $done, 'completed_by' => $user->id,
            ]);
        }
        $this->actingAs($me);

        $ctx = $this->getJson('/api/cs/achievements/context?day='.$this->today())->assertOk()->json();

        $this->assertSame(['follow_up'], array_column($ctx['events'], 'src'));
        $this->assertSame(1, $ctx['tuntas_done']);
    }

    public function test_simpan_badge_tidak_dobel_dan_terpisah_per_cs(): void
    {
        $day = $this->today();
        $badge = ['day' => $day, 'code' => 'fu_1', 'count' => 12, 'message_idx' => 3];
        // Badge yang sama milik CS lain di hari yang sama tidak menghalangi.
        DB::table('cs_achievements')->insert(['cs_name' => 'Agita', 'day' => $day, 'code' => 'fu_1', 'count' => 7, 'message_idx' => 0]);
        $this->actingAs($this->user());

        $this->postJson('/api/cs/achievements', $badge)->assertOk()->assertExactJson(['added' => true]);
        $this->postJson('/api/cs/achievements', [...$badge, 'count' => 40, 'message_idx' => 1])->assertOk()->assertExactJson(['added' => false]);

        $mine = DB::table('cs_achievements')->where('cs_name', 'Nurul Khadijah')->get();
        $this->assertCount(1, $mine);
        $this->assertSame([12, 3], [$mine[0]->count, $mine[0]->message_idx]);
        $this->assertSame(2, DB::table('cs_achievements')->count());
    }

    public function test_target_hari_itu_disimpan_sekali(): void
    {
        $day = $this->today();
        $this->actingAs($this->user());
        $target = ['day' => $day, 'targets' => [10, 15, 20, 25, 30], 'basis' => 'median', 'median' => 14.5, 'record' => 22];

        $this->postJson('/api/cs/achievements/targets', $target)->assertOk();
        $this->postJson('/api/cs/achievements/targets', [...$target, 'targets' => [1, 2, 3, 4, 5]])->assertOk();

        $this->assertSame(1, DB::table('cs_achievement_targets')->count());
        $saved = $this->getJson("/api/cs/achievements/context?day={$day}")->json('target');
        $this->assertSame([10, 15, 20, 25, 30], json_decode($saved['targets'], true));
        $this->assertSame('median', $saved['basis']);
        $this->postJson('/api/cs/achievements/targets', [...$target, 'targets' => [1, 2]])->assertUnprocessable();
    }

    public function test_tanggal_selain_hari_ini_ditolak(): void
    {
        $this->actingAs($this->user());
        $old = Carbon::now('Asia/Jakarta')->subDays(3)->toDateString();

        $this->getJson("/api/cs/achievements/context?day={$old}")->assertUnprocessable();
        $this->postJson('/api/cs/achievements', ['day' => $old, 'code' => 'fu_1', 'count' => 1, 'message_idx' => 0])->assertUnprocessable();
        $this->getJson('/api/cs/achievements/context')->assertUnprocessable();
        $this->assertSame(0, DB::table('cs_achievements')->count());
    }
}
