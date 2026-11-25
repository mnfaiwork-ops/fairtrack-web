<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/** Analisis Produk dan Laporan sisi CS (T10c, T10d). */
class CsLaporanApiTest extends TestCase
{
    use RefreshDatabase;

    private function user(string $username, string $name): User
    {
        return User::create([
            'username' => $username, 'display_name' => $name, 'role' => 'cs',
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
    }

    private function switchTo(User $user): void
    {
        $this->flushSession();
        Auth::forgetGuards();
        $this->actingAs($user);
    }

    private function order(string $cs, array $o = []): int
    {
        static $n = 0;
        $n++;
        $customer = DB::table('customers')->insertGetId(['customer_name' => "C{$n}", 'customer_phone' => "0813{$n}", 'brand' => 'amura', 'rfm_segment' => 'loyal']);

        return DB::table('orders')->insertGetId([
            'order_id' => "L{$n}", 'reference_no' => "LR{$n}", 'customer_id' => $customer, 'brand' => 'amura',
            'order_at' => now('Asia/Jakarta')->subDays(2)->toDateTimeString().'+07', 'total' => 100000,
            'status_order' => 'completed', 'status_fulfillment' => 'complete', 'product_summary' => '2 Serum Amura',
            'cs_retention_name' => $cs, ...$o,
        ]);
    }

    public function test_order_analisis_produk_hanya_order_sah_milik_cs(): void
    {
        $this->order('Nurul');
        $this->order('Nurul', ['brand' => 'reglow']);
        $this->order('Nurul', ['order_at' => now('Asia/Jakarta')->subDays(40)->toDateTimeString().'+07']);
        $this->order('Nurul', ['status_order' => 'cancelled']);
        $this->order('Nurul', ['status_fulfillment' => 'request_return']);
        $this->order('Nurul', ['status_fulfillment' => null]); // NULL NOT IN (...) bukan TRUE, sama seperti SQLite
        $this->order('Nurul', ['product_summary' => null]);
        $this->order('Agita');
        $this->actingAs($this->user('nurul', 'Nurul'));

        $rows = $this->getJson('/api/cs/products/orders')->assertOk()->json('rows');
        $this->assertCount(3, $rows);
        $this->assertSame(['2 Serum Amura', 100000, 'loyal'], [$rows[0]['product_summary'], (int) $rows[0]['total'], $rows[0]['rfm_segment']]);
        $this->assertMatchesRegularExpression('/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/', $rows[0]['order_at']);
        $this->assertCount(2, $this->getJson('/api/cs/products/orders?brand=amura')->json('rows'));
        $this->assertCount(2, $this->getJson('/api/cs/products/orders?period_days=30')->json('rows'));
        $this->getJson('/api/cs/products/orders?period_days=0')->assertUnprocessable();
    }

    public function test_completion_rate_jadwal_milik_cs_tanpa_cp3_menunggu(): void
    {
        $mine = $this->order('Nurul');
        $other = $this->order('Agita');
        $reglow = $this->order('Nurul', ['brand' => 'reglow']);
        $customer = fn (int $o) => DB::table('orders')->where('id', $o)->value('customer_id');
        $row = fn (int $o, int $stage, string $status) => ['order_id' => $o, 'customer_id' => $customer($o), 'stage' => $stage, 'status' => $status, 'scheduled_date' => '2026-11-01'];
        DB::table('follow_ups')->insert([
            $row($mine, 15, 'sudah'), $row($mine, 15, 'belum'), // kembar: dibaca satu, sudah menang
            $row($mine, 30, 'belum'), // CP3 menunggu broadcast: tidak dihitung
            $row($mine, 35, 'belum'), $row($reglow, 0, 'sudah'), $row($other, 15, 'sudah'),
        ]);
        $this->actingAs($this->user('nurul', 'Nurul'));

        $this->getJson('/api/schedules/follow_ups/completion')->assertOk()->assertExactJson(['total' => 3, 'done' => 2, 'rate' => 66.7]);
        $this->getJson('/api/schedules/onboarding/completion')->assertOk()->assertExactJson(['total' => 0, 'done' => 0, 'rate' => 0]);
    }

    public function test_tracker_rentang_tanggal_untuk_laporan(): void
    {
        $nurul = $this->user('nurul', 'Nurul');
        $agita = $this->user('agita', 'Agita');
        $entry = fn (User $u, string $day) => [
            'user_id' => $u->id, 'cs_name' => $u->display_name, 'track_date' => $day, 'customer_name' => 'Ani',
            'channel' => 'organic_wa', 'status' => 'closing', 'created_at' => "{$day} 10:00:00+07",
        ];
        DB::table('daily_tracker')->insert([$entry($nurul, '2026-11-01'), $entry($nurul, '2026-11-05'), $entry($nurul, '2026-11-09'), $entry($agita, '2026-11-05')]);
        $mine = $this->order('Nurul');
        DB::table('follow_ups')->insert([
            'order_id' => $mine, 'customer_id' => DB::table('orders')->where('id', $mine)->value('customer_id'), 'stage' => 15,
            'status' => 'sudah', 'scheduled_date' => '2026-11-04', 'contact_status' => 'konsultasi', 'channel' => 'organic_wa',
            'completed_by' => $nurul->id, 'completed_at' => '2026-11-04 20:00:00+00', // 5 Nov 03.00 WIB
        ]);
        $this->actingAs($nurul);

        $days = fn (string $q) => collect($this->getJson("/api/tracker/entries?{$q}")->assertOk()->json('entries'))
            ->map(fn ($e) => $e['source'].':'.$e['track_date'])->sort()->values()->all();
        $this->assertSame(['follow_up:2026-11-05', 'manual:2026-11-05', 'manual:2026-11-09'], $days('range=1&date_from=2026-11-02'));
        $this->assertSame(['follow_up:2026-11-05', 'manual:2026-11-01', 'manual:2026-11-05'], $days('range=1&date_to=2026-11-05'));
        $this->assertCount(4, $days('range=1'));
        $this->assertSame(['follow_up:2026-11-05', 'manual:2026-11-05'], $days('date=2026-11-05'));
        $this->getJson('/api/tracker/entries')->assertUnprocessable();
    }

    public function test_todo_disaring_deadline(): void
    {
        $nurul = $this->user('nurul', 'Nurul');
        foreach (['2026-11-01', '2026-11-10', null] as $i => $deadline) {
            DB::table('todos')->insert(['user_id' => $nurul->id, 'title' => "T{$i}", 'deadline' => $deadline, 'priority' => 'sedang', 'status' => 'belum']);
        }
        $this->actingAs($nurul);

        $titles = fn (string $q) => collect($this->getJson("/api/todos?{$q}")->assertOk()->json('rows'))->pluck('title')->sort()->values()->all();
        $this->assertSame(['T1'], $titles('deadline_from=2026-11-05'));
        $this->assertSame(['T0', 'T1'], $titles('deadline_from=2026-11-01&deadline_to=2026-11-10'));
        $this->assertSame(['T0', 'T1', 'T2'], $titles(''));

        $this->switchTo($this->user('agita', 'Agita'));
        $this->assertSame([], $titles(''));
    }
}
