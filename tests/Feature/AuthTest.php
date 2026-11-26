<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class AuthTest extends TestCase
{
    use RefreshDatabase;

    private function makeUser(array $attrs = []): User
    {
        return User::create(array_merge([
            'username' => 'siti',
            'display_name' => 'Siti',
            'role' => 'cs',
            'password_hash' => Hash::make('rahasia123'),
            'is_active' => true,
            'must_change_password' => false,
        ], $attrs));
    }

    public function test_login_sukses_mengembalikan_user_dan_mencatat_last_login(): void
    {
        $this->makeUser();

        $this->postJson('/api/auth/login', ['username' => 'siti', 'password' => 'rahasia123'])
            ->assertOk()
            ->assertJsonPath('user.username', 'siti')
            ->assertJsonMissingPath('user.password_hash');

        $this->assertAuthenticated();
        $this->assertNotNull(User::first()->last_login_at);
    }

    public function test_username_tidak_membedakan_huruf_besar_kecil(): void
    {
        $this->makeUser(['username' => 'Siti']);
        $this->assertSame('siti', User::first()->username);

        $this->postJson('/api/auth/login', ['username' => ' SITI ', 'password' => 'rahasia123'])->assertOk();
    }

    public function test_password_salah_ditolak(): void
    {
        $this->makeUser();

        $this->postJson('/api/auth/login', ['username' => 'siti', 'password' => 'salah'])
            ->assertStatus(422)
            ->assertJsonPath('error', 'Username atau password salah');
        $this->assertGuest();
    }

    public function test_akun_nonaktif_tidak_bisa_login(): void
    {
        $this->makeUser(['is_active' => false]);

        $this->postJson('/api/auth/login', ['username' => 'siti', 'password' => 'rahasia123'])->assertStatus(422);
        $this->assertGuest();
    }

    public function test_login_dibatasi_5_kali_per_menit(): void
    {
        $this->makeUser();
        for ($i = 0; $i < 5; $i++) {
            $this->postJson('/api/auth/login', ['username' => 'siti', 'password' => 'salah'])->assertStatus(422);
        }

        $this->postJson('/api/auth/login', ['username' => 'siti', 'password' => 'rahasia123'])->assertStatus(429);
    }

    public function test_ingat_saya_menerbitkan_cookie_7_hari(): void
    {
        $this->makeUser();

        $response = $this->postJson('/api/auth/login', [
            'username' => 'siti', 'password' => 'rahasia123', 'remember' => true,
        ])->assertOk();

        $cookie = $response->getCookie(Auth::guard('web')->getRecallerName(), false);
        $this->assertNotNull($cookie, 'cookie ingat saya tidak ada');
        $days = ($cookie->getExpiresTime() - time()) / 86400;
        $this->assertEqualsWithDelta(30, $days, 0.01);
        $this->assertNotNull(User::first()->remember_token);
    }

    public function test_me_tanpa_login_401(): void
    {
        $this->getJson('/api/auth/me')->assertStatus(401);
    }

    public function test_logout_memutus_sesi(): void
    {
        $user = $this->makeUser();
        $this->actingAs($user)->getJson('/api/auth/me')->assertOk()->assertJsonPath('user.role', 'cs');

        $this->postJson('/api/auth/logout')->assertOk();
        $this->assertGuest('web');
    }

    public function test_ganti_password_dengan_password_lama_salah_ditolak(): void
    {
        $user = $this->makeUser();

        $this->actingAs($user)->postJson('/api/auth/password', [
            'current_password' => 'salah',
            'password' => 'barubaru123',
            'password_confirmation' => 'barubaru123',
        ])->assertStatus(422)->assertJsonPath('error', 'Password lama salah');
    }

    public function test_ganti_password_menghapus_status_wajib_ganti(): void
    {
        $user = $this->makeUser(['must_change_password' => true]);

        $this->actingAs($user)->postJson('/api/auth/password', [
            'current_password' => 'rahasia123',
            'password' => 'barubaru123',
            'password_confirmation' => 'barubaru123',
        ])->assertOk()->assertJsonPath('user.must_change_password', false);

        $this->assertTrue(Hash::check('barubaru123', $user->fresh()->password_hash));
    }

    public function test_password_diganti_di_tempat_lain_memutus_sesi_apa_pun_drivernya(): void
    {
        // phpunit memakai SESSION_DRIVER=array: hapus baris tabel sessions tidak berpengaruh.
        $user = $this->makeUser();
        $this->postJson('/api/auth/login', ['username' => 'siti', 'password' => 'rahasia123'])->assertOk();
        $this->getJson('/api/auth/me')->assertOk();

        $user->forceFill(['password_hash' => Hash::make('direset-admin')])->save();
        Auth::forgetGuards();

        $this->getJson('/api/auth/me')
            ->assertStatus(401)
            ->assertJsonPath('error', 'Sesi berakhir, silakan login lagi');
    }

    public function test_ganti_password_sendiri_tetap_login_di_perangkat_ini(): void
    {
        $this->makeUser();
        $this->postJson('/api/auth/login', ['username' => 'siti', 'password' => 'rahasia123'])->assertOk();

        $this->postJson('/api/auth/password', [
            'current_password' => 'rahasia123',
            'password' => 'barubaru123',
            'password_confirmation' => 'barubaru123',
        ])->assertOk();
        Auth::forgetGuards();

        $this->getJson('/api/auth/me')->assertOk();
    }

    public function test_password_sementara_hanya_boleh_endpoint_auth(): void
    {
        $admin = $this->makeUser(['username' => 'lead', 'role' => 'admin', 'must_change_password' => true]);

        $this->actingAs($admin)->getJson('/api/users')
            ->assertStatus(403)
            ->assertJsonPath('code', 'must_change_password');
        $this->getJson('/api/auth/me')->assertOk();
    }
}
