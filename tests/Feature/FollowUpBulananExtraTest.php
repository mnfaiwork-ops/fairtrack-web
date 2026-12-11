<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class FollowUpBulananExtraTest extends TestCase
{
    use RefreshDatabase;

    private int $seq = 0;

    private function akun(string $name, string $role): User
    {
        return User::create([
            'username' => strtolower(str_replace(' ', '', $name)), 'display_name' => $name, 'role' => $role,
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
    }

    private function pelanggan(string $name, ?string $segment = null): int
    {
        $this->seq++;

        return DB::table('customers')->insertGetId([
            'customer_name' => $name, 'customer_phone' => "0812{$this->seq}", 'brand' => 'amura', 'rfm_segment' => $segment,
        ]);
    }

    private function beli(int $customer, string $at, string $cs = 'Nurul Khadijah', array $extra = []): int
    {
        $this->seq++;

        return DB::table('orders')->insertGetId([
            'order_id' => "O{$this->seq}", 'reference_no' => "R{$this->seq}", 'customer_id' => $customer, 'brand' => 'amura',
            'total' => 100000, 'order_at' => "{$at}+07", 'cs_retention_name' => $cs, ...$extra,
        ]);
    }

    public function test_jatuh_tempo_pakai_siklus_customer_dan_default_30_hari(): void
    {
        // Siklus 45 hari: 1 Sep, 16 Okt, 30 Nov -> jatuh tempo 14 Jan.
        $siklus = $this->pelanggan('Siklus', 'Champions');
        $this->beli($siklus, '2026-09-01 10:00:00');
        $this->beli($siklus, '2026-10-16 10:00:00');
        $this->beli($siklus, '2026-11-30 10:00:00');
        // Satu hari beli (dua order di hari yang sama) -> default 30: 20 Des -> 19 Jan.
        $baru = $this->pelanggan('Baru');
        $this->beli($baru, '2026-12-20 09:00:00');
        $this->beli($baru, '2026-12-20 11:00:00');
        // Jatuh tempo 5 Jan lalu closing 8 Jan.
        $closing = $this->pelanggan('Closing');
        $this->beli($closing, '2026-12-06 10:00:00');
        $this->beli($closing, '2027-01-08 10:00:00');
        // Order batal tidak dihitung: tanpa itu siklusnya 10 hari dan jatuh tempo di Desember.
        $batal = $this->pelanggan('Batal');
        $this->beli($batal, '2026-12-01 10:00:00', extra: ['status_order' => 'cancelled']);
        $this->beli($batal, '2026-12-11 10:00:00');
        // Milik CS lain.
        $this->beli($this->pelanggan('Lain'), '2026-12-10 10:00:00', 'Agita');

        $this->actingAs($this->akun('Nurul Khadijah', 'cs'));
        $res = $this->getJson('/api/follow-up-bulanan?mode=jatuh_tempo&month=2027-01&brand=amura')->assertOk();

        $this->assertSame(4, $res->json('total'));
        $rows = collect($res->json('rows'))->keyBy('customer_name');
        $this->assertSame(['Closing', 'Batal', 'Siklus', 'Baru'], $rows->keys()->all());
        $this->assertEquals(['siklus_hari' => 45, 'siklus_default' => false, 'jatuh_tempo' => '2027-01-14', 'jumlah_beli' => 3, 'segment' => 'Champions'],
            collect($rows['Siklus'])->only(['siklus_hari', 'siklus_default', 'jatuh_tempo', 'jumlah_beli', 'segment'])->all());
        $this->assertSame([30, true, '2027-01-19'], [$rows['Baru']['siklus_hari'], $rows['Baru']['siklus_default'], $rows['Baru']['jatuh_tempo']]);
        $this->assertSame(['2027-01-05', '2027-01-08 10:00:00'], [$rows['Closing']['jatuh_tempo'], $rows['Closing']['closing_date']]);
        $this->assertSame('2027-01-10', $rows['Batal']['jatuh_tempo']);
    }

    public function test_cp_terakhir_ditandai_dan_segmen_di_mode_lama(): void
    {
        $id = $this->pelanggan('Ani', 'Loyal');
        $order = $this->beli($id, '2026-11-05 10:00:00');
        $now = now();
        DB::table('onboarding')->insert([
            ['order_id' => $order, 'customer_id' => $id, 'stage' => 0, 'scheduled_date' => '2026-11-05', 'status' => 'sudah', 'completed_at' => $now->copy()->subDays(9)],
            ['order_id' => $order, 'customer_id' => $id, 'stage' => 15, 'scheduled_date' => '2026-11-20', 'status' => 'sudah', 'completed_at' => $now->copy()->subDays(4)],
            ['order_id' => $order, 'customer_id' => $id, 'stage' => 35, 'scheduled_date' => '2026-12-10', 'status' => 'belum', 'completed_at' => null],
        ]);
        $tanpaCp = $this->pelanggan('Budi');
        $this->beli($tanpaCp, '2026-11-06 10:00:00');

        $this->actingAs($this->akun('Nurul Khadijah', 'cs'));
        $rows = collect($this->getJson('/api/follow-up-bulanan?mode=berjalan&month=2026-12&brand=amura')->assertOk()->json('rows'))
            ->keyBy('customer_name');

        $this->assertSame(['Loyal', 'Onboarding CP2', 4], [$rows['Ani']['segment'], $rows['Ani']['cp_label'], $rows['Ani']['cp_days']]);
        $this->assertNull($rows['Budi']['cp_label']);
        $this->assertNull($rows['Budi']['cp_days']);
    }

    public function test_lead_jatuh_tempo_filter_cs_dan_extra(): void
    {
        $a = $this->pelanggan('Ani', 'Loyal');
        $this->beli($a, '2026-12-10 10:00:00');
        $b = $this->pelanggan('Budi');
        $this->beli($b, '2026-12-12 10:00:00', 'Agita');

        $this->actingAs($this->akun('Nurul Khadijah', 'cs'));
        $this->getJson('/api/lead/follow-up-bulanan/jatuh-tempo?month=2027-01')->assertForbidden();

        $this->flushSession();
        Auth::forgetGuards();
        $this->actingAs($this->akun('Admin Uji', 'admin'));
        $this->assertSame(2, $this->getJson('/api/lead/follow-up-bulanan/jatuh-tempo?month=2027-01&brand=amura')->assertOk()->json('total'));
        $agita = $this->getJson('/api/lead/follow-up-bulanan/jatuh-tempo?month=2027-01&brand=amura&cs=Agita')->assertOk();
        $this->assertSame(['Budi'], array_column($agita->json('rows'), 'customer_name'));

        $extra = $this->postJson('/api/lead/follow-up-bulanan/extra', ['brand' => 'amura', 'ids' => [$a, $b]])->assertOk();
        $this->assertSame('Loyal', $extra->json("extra.{$a}.segment"));
        $this->assertNull($extra->json("extra.{$b}.cp_label"));
    }
}
