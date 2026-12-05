<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/** Retur Harian per CS: docs/superpowers/specs/2026-12-05-retur-harian-per-cs-design.md. */
class ReturnDailyPerCsApiTest extends TestCase
{
    use RefreshDatabase;

    private const D = '2026-10-15';

    private int $seq = 1;

    private function user(string $name, string $role = 'cs', ?string $brandScope = null, bool $active = true): User
    {
        return User::create([
            'username' => strtolower(str_replace(' ', '_', $name)), 'display_name' => $name, 'role' => $role,
            'brand_scope' => $brandScope, 'password_hash' => Hash::make('Secret123!'), 'is_active' => $active,
        ]);
    }

    private ?User $admin = null;

    private function admin(): User
    {
        return $this->admin ??= $this->user('Admin Uji', 'admin');
    }

    private function order(array $attrs = []): int
    {
        $n = $this->seq++;

        return DB::table('orders')->insertGetId(array_merge([
            'order_id' => 'RD-'.$n, 'brand' => 'amura', 'order_at' => '2026-10-01 09:00:00+07',
            'status_order' => 'completed', 'customer_name' => 'Pelanggan '.$n, 'courier' => 'JNE', 'total' => 100000,
        ], $attrs));
    }

    private function alert(int $orderId, string $detectedWib, string $category = 'returned', ?string $reason = null): void
    {
        DB::table('return_alerts')->insert([
            'order_id' => $orderId, 'category' => $category, 'reason_return' => $reason, 'detected_at' => $detectedWib.'+07',
        ]);
    }

    private function pair(string $csNew, string $cs, ?string $from = null, ?string $until = null): void
    {
        DB::table('cs_new_list')->insert([
            'cs_new_name' => $csNew, 'cs_retention_name' => $cs, 'brand' => null, 'is_active' => true,
            'valid_from' => $from, 'valid_until' => $until,
        ]);
    }

    private function as(User $user): static
    {
        $this->flushSession();
        Auth::forgetGuards();

        return $this->actingAs($user);
    }

    private function summary(string $date = self::D, string $brand = 'amura'): array
    {
        return $this->as($this->admin())->getJson("/api/lead/return-daily-per-cs?brand={$brand}&date={$date}")->assertOk()->json();
    }

    private function row(array $summary, string $cs): ?array
    {
        return collect($summary['rows'])->firstWhere('cs', $cs);
    }

    public function test_akses_hanya_owner_dan_admin(): void
    {
        $this->as($this->user('CS Uji X'))->getJson('/api/lead/return-daily-per-cs?brand=amura')->assertForbidden();
        $this->as($this->user('CS Uji X2'))->getJson('/api/lead/return-daily-per-cs/orders?brand=amura&cs=CS%20Uji%20X&part=own')->assertForbidden();
        $this->as($this->user('Admin Uji', 'admin'))->getJson('/api/lead/return-daily-per-cs?brand=amura')->assertOk();
        $this->as($this->user('Owner Uji', 'owner'))->getJson('/api/lead/return-daily-per-cs?brand=amura')->assertOk();
    }

    public function test_validasi_brand_dan_tanggal(): void
    {
        $admin = $this->admin();
        $this->as($admin)->getJson('/api/lead/return-daily-per-cs?brand=lain')->assertStatus(422);
        $this->as($admin)->getJson('/api/lead/return-daily-per-cs')->assertStatus(422);
        $this->as($admin)->getJson('/api/lead/return-daily-per-cs?brand=amura&date=15-10-2026')->assertStatus(422);
        $besok = now('Asia/Jakarta')->addDay()->toDateString();
        $this->as($admin)->getJson("/api/lead/return-daily-per-cs?brand=amura&date={$besok}")->assertStatus(422);
        $this->as($admin)->getJson('/api/lead/return-daily-per-cs/orders?brand=amura&date='.self::D.'&cs=CS%20Uji%20X&part=semua')->assertStatus(422);
    }

    public function test_tanggal_bawaan_kemarin(): void
    {
        $res = $this->as($this->admin())->getJson('/api/lead/return-daily-per-cs?brand=amura')->assertOk()->json();
        $this->assertSame(now('Asia/Jakarta')->subDay()->toDateString(), $res['date']);
    }

    public function test_partisi_sendiri_csnew_total(): void
    {
        $this->user('CS Uji X');
        $this->pair('New Uji Y', 'CS Uji X');
        $own = $this->order(['cs_retention_name' => 'CS Uji X']);
        $fromNew = $this->order(['cs_retention_name' => 'CS Uji X', 'cs_new_name' => 'New Uji Y']);
        $this->alert($own, self::D.' 10:00:00');
        $this->alert($fromNew, self::D.' 11:00:00');

        $r = $this->row($this->summary(), 'CS Uji X');
        $this->assertSame(1, $r['own']['count']);
        $this->assertSame(1, $r['csNew']['count']);
        $this->assertSame(2, $r['total']['count']);
        $this->assertEquals(100000, $r['own']['value']);
        $this->assertEquals(200000, $r['total']['value']);
    }

    public function test_alias_dan_huruf_besar(): void
    {
        $this->user('CS Uji X');
        DB::table('cs_alias')->insert(['cs_name' => 'CS Uji X', 'alias' => 'Uji Xx']);
        $a = $this->order(['cs_retention_name' => ' cs uji x ']);
        $b = $this->order(['cs_retention_name' => 'UJI XX']);
        $this->alert($a, self::D.' 10:00:00');
        $this->alert($b, self::D.' 10:00:00');

        $this->assertSame(2, $this->row($this->summary(), 'CS Uji X')['own']['count']);
    }

    public function test_pasangan_bertanggal(): void
    {
        $this->user('CS Uji X');
        $this->user('CS Uji Z');
        $this->pair('New Uji Y', 'CS Uji Z', null, '2026-09-30');
        $this->pair('New Uji Y', 'CS Uji X', '2026-10-01', null);
        $lama = $this->order(['cs_new_name' => 'New Uji Y', 'order_at' => '2026-09-29 09:00:00+07']);
        $baru = $this->order(['cs_new_name' => 'New Uji Y', 'order_at' => '2026-10-02 09:00:00+07']);
        $this->alert($lama, self::D.' 10:00:00');
        $this->alert($baru, self::D.' 10:00:00');

        $s = $this->summary();
        $this->assertSame(1, $this->row($s, 'CS Uji Z')['csNew']['count']);
        $this->assertSame(1, $this->row($s, 'CS Uji X')['csNew']['count']);
    }

    public function test_alert_pertama_dihitung_sekali(): void
    {
        $this->user('CS Uji X');
        $o = $this->order(['cs_retention_name' => 'CS Uji X']);
        $this->alert($o, '2026-10-14 10:00:00', 'problem');
        $this->alert($o, self::D.' 10:00:00', 'returned');

        $r = $this->row($this->summary(), 'CS Uji X');
        $this->assertSame(0, $r['own']['count']);
        $this->assertEqualsWithDelta(1 / 30, $r['own']['baseline'], 0.0001);
        $this->assertSame(1, $this->row($this->summary('2026-10-14'), 'CS Uji X')['own']['count']);
    }

    public function test_cancelled_dan_brand_lain_diabaikan(): void
    {
        $this->user('CS Uji X');
        $batal = $this->order(['cs_retention_name' => 'CS Uji X', 'status_order' => 'cancelled']);
        $reglow = $this->order(['cs_retention_name' => 'CS Uji X', 'brand' => 'reglow']);
        $this->alert($batal, self::D.' 10:00:00');
        $this->alert($reglow, self::D.' 10:00:00');

        $this->assertSame(0, $this->row($this->summary(), 'CS Uji X')['total']['count']);
        $this->assertSame(1, $this->row($this->summary(self::D, 'reglow'), 'CS Uji X')['total']['count']);
    }

    public function test_tanda_naik(): void
    {
        $this->user('CS Uji X');
        $this->user('CS Uji W');
        $this->user('CS Uji V');
        for ($i = 0; $i < 3; $i++) {
            $this->alert($this->order(['cs_retention_name' => 'CS Uji X']), self::D.' 10:00:00');
            $this->alert($this->order(['cs_retention_name' => 'CS Uji V']), self::D.' 10:00:00');
        }
        for ($i = 0; $i < 2; $i++) {
            $this->alert($this->order(['cs_retention_name' => 'CS Uji W']), self::D.' 10:00:00');
        }
        // V: 60 retur dalam 30 hari sebelumnya = baseline 2/hari, jadi 3 belum dianggap naik.
        for ($i = 0; $i < 60; $i++) {
            $this->alert($this->order(['cs_retention_name' => 'CS Uji V']), '2026-10-'.str_pad((string) (1 + $i % 14), 2, '0', STR_PAD_LEFT).' 10:00:00');
        }

        $s = $this->summary();
        $this->assertTrue($this->row($s, 'CS Uji X')['own']['rising']);
        $this->assertTrue($this->row($s, 'CS Uji X')['total']['rising']);
        $this->assertFalse($this->row($s, 'CS Uji W')['own']['rising']);
        $this->assertFalse($this->row($s, 'CS Uji V')['own']['rising']);
        $this->assertEqualsWithDelta(2.0, $this->row($s, 'CS Uji V')['own']['baseline'], 0.0001);
        $this->assertSame('CS Uji X', $s['rows'][0]['cs']);
    }

    public function test_cs_tidak_aktif_dan_brand_lock(): void
    {
        $this->user('CS Uji X');
        $this->user('CS Uji Mati', 'cs', null, false);
        $this->user('CS Uji Reglow', 'cs', 'reglow');

        $names = collect($this->summary()['rows'])->pluck('cs')->all();
        $this->assertContains('CS Uji X', $names);
        $this->assertNotContains('CS Uji Mati', $names);
        $this->assertNotContains('CS Uji Reglow', $names);
        $this->assertContains('CS Uji Reglow', collect($this->summary(self::D, 'reglow')['rows'])->pluck('cs')->all());
    }

    public function test_daftar_order_cocok_dengan_angka(): void
    {
        $this->user('CS Uji X');
        $this->pair('New Uji Y', 'CS Uji X');
        $this->alert($this->order(['cs_retention_name' => 'CS Uji X']), self::D.' 10:00:00', 'returned', 'Alamat tidak ditemukan');
        $this->alert($this->order(['cs_retention_name' => 'CS Uji X']), self::D.' 12:00:00', 'returned', 'Alamat tidak ditemukan');
        $this->alert($this->order(['cs_new_name' => 'new uji y', 'courier' => 'J&T']), self::D.' 13:00:00', 'problem', 'Ditolak');
        $this->alert($this->order(['cs_retention_name' => 'CS Uji X']), '2026-10-14 10:00:00');

        $r = $this->row($this->summary(), 'CS Uji X');
        $admin = $this->admin();
        foreach (['total' => 'total', 'own' => 'own', 'csnew' => 'csNew'] as $part => $key) {
            $res = $this->as($admin)->getJson('/api/lead/return-daily-per-cs/orders?brand=amura&date='.self::D."&cs=CS%20Uji%20X&part={$part}")->assertOk()->json();
            $this->assertCount($r[$key]['count'], $res['orders'], $part);
        }
        $res = $this->as($admin)->getJson('/api/lead/return-daily-per-cs/orders?brand=amura&date='.self::D.'&cs=CS%20Uji%20X&part=total')->json();
        $this->assertSame(['label' => 'Alamat tidak ditemukan', 'count' => 2], $res['top_reasons'][0]);
        $this->assertSame(['label' => 'JNE', 'count' => 2], $res['top_couriers'][0]);
        $this->assertSame(['own', 'own', 'csnew'], array_column($res['orders'], 'part'));
    }

    public function test_cs_tidak_dikenal_di_daftar_order(): void
    {
        $this->as($this->admin())->getJson('/api/lead/return-daily-per-cs/orders?brand=amura&date='.self::D.'&cs=Tidak%20Ada&part=own')->assertStatus(404);
    }

    public function test_rasio_30_hari(): void
    {
        $this->user('CS Uji X');
        $retur = $this->order(['cs_retention_name' => 'CS Uji X', 'order_at' => '2026-09-25 09:00:00+07']);
        $this->order(['cs_retention_name' => 'CS Uji X', 'order_at' => '2026-09-25 09:00:00+07']);
        $terlalu_baru = $this->order(['cs_retention_name' => 'CS Uji X', 'order_at' => '2026-10-10 09:00:00+07']);
        $this->alert($retur, '2026-10-05 10:00:00');
        $this->alert($terlalu_baru, '2026-10-12 10:00:00');

        $ratio = $this->row($this->summary(), 'CS Uji X')['ratio30'];
        $this->assertSame(2, $ratio['orders']);
        $this->assertSame(1, $ratio['returns']);
        $this->assertEqualsWithDelta(50.0, $ratio['pct'], 0.001);
    }
}
