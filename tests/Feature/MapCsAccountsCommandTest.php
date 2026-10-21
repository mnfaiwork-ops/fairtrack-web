<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/** Mapping satu kali cs_name historis → akun CS (PRD pertanyaan terbuka #2). */
class MapCsAccountsCommandTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        DB::table('daily_tracker')->insert(array_map(
            fn ($r) => ['track_date' => $r[0], 'cs_name' => $r[1], 'customer_name' => 'Ani', 'status' => 'chat'],
            [
                ['2026-10-01', 'Nurul Khadijah'],
                ['2026-10-02', 'Nurul Khadijah'],
                ['2026-10-01', 'CS Indah'],
                ['2026-10-01', 'Siti Asiah'],
                ['2026-10-01', null],
            ],
        ));
        DB::table('todos')->insert([
            ['title' => 'Follow up', 'cs_name' => 'CS Indah'],
            ['title' => 'Tanpa CS', 'cs_name' => ''],
        ]);
    }

    public function test_membuat_akun_dan_mengisi_user_id(): void
    {
        $this->artisan('fairtrack:map-cs-accounts')
            ->expectsOutputToContain('Akun baru: 3')
            ->expectsOutputToContain('daily_tracker diisi: 4')
            ->expectsOutputToContain('todos diisi: 1')
            ->assertSuccessful();

        $indah = User::where('username', 'indah')->firstOrFail();
        $this->assertSame('CS Indah', $indah->display_name);
        $this->assertSame('cs', $indah->role);
        $this->assertTrue($indah->must_change_password);
        $this->assertTrue($indah->is_active);

        $nurul = User::where('username', 'nurul')->firstOrFail();
        $this->assertSame(2, DB::table('daily_tracker')->where('user_id', $nurul->id)->count());
        $this->assertSame($indah->id, DB::table('todos')->where('title', 'Follow up')->value('user_id'));
        $this->assertNull(DB::table('todos')->where('title', 'Tanpa CS')->value('user_id'));
        $this->assertNull(DB::table('daily_tracker')->whereNull('cs_name')->value('user_id'));
    }

    public function test_akun_yang_sudah_ada_dipakai_dan_username_bentrok_diberi_nama_kedua(): void
    {
        $siti = User::create([
            'username' => 'siti', 'display_name' => 'Siti Lain', 'role' => 'cs',
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
        $indah = User::create([
            'username' => 'indah.cs', 'display_name' => 'cs indah', 'role' => 'cs',
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);

        $this->artisan('fairtrack:map-cs-accounts')
            ->expectsOutputToContain('Akun baru: 2')
            ->assertSuccessful();

        // display_name sama (abaikan besar-kecil huruf) → akun lama dipakai, tidak dibuat ulang.
        $this->assertSame(1, User::where('display_name', 'ilike', 'cs indah')->count());
        $this->assertSame($indah->id, DB::table('todos')->where('title', 'Follow up')->value('user_id'));
        // 'siti' sudah dipakai orang lain → nama depan + nama kedua.
        $this->assertSame('Siti Asiah', User::where('username', 'siti.asiah')->value('display_name'));
        $this->assertSame('Siti Lain', $siti->fresh()->display_name);
    }

    public function test_dry_run_tidak_menyimpan_apa_pun(): void
    {
        $this->artisan('fairtrack:map-cs-accounts', ['--dry-run' => true])
            ->expectsOutputToContain('DRY RUN')
            ->expectsOutputToContain('Akun baru: 3')
            ->assertSuccessful();

        $this->assertSame(0, User::count());
        $this->assertSame(0, DB::table('daily_tracker')->whereNotNull('user_id')->count());
    }

    public function test_dijalankan_ulang_tidak_membuat_akun_lagi(): void
    {
        $this->artisan('fairtrack:map-cs-accounts')->assertSuccessful();
        $this->artisan('fairtrack:map-cs-accounts')
            ->expectsOutputToContain('Akun baru: 0')
            ->expectsOutputToContain('daily_tracker diisi: 0')
            ->assertSuccessful();

        $this->assertSame(3, User::count());
    }
}
