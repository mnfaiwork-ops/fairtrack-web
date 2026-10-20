<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class CreateOwnerCommandTest extends TestCase
{
    use RefreshDatabase;

    public function test_membuat_akun_owner(): void
    {
        $this->artisan('fairtrack:create-owner')
            ->expectsQuestion('Username (huruf kecil, mis. fai)', 'Fai')
            ->expectsQuestion('Nama tampilan', 'Fai Ramadhan')
            ->expectsQuestion('Password (min. 8 karakter)', 'rahasia123')
            ->expectsQuestion('Ulangi password', 'rahasia123')
            ->expectsOutput("Akun owner 'fai' dibuat.")
            ->assertSuccessful();

        $owner = User::where('username', 'fai')->firstOrFail();
        $this->assertSame('owner', $owner->role);
        $this->assertFalse($owner->must_change_password);
        $this->assertTrue(Hash::check('rahasia123', $owner->password_hash));
    }

    public function test_password_tidak_sama_gagal(): void
    {
        $this->artisan('fairtrack:create-owner')
            ->expectsQuestion('Username (huruf kecil, mis. fai)', 'fai')
            ->expectsQuestion('Nama tampilan', 'Fai')
            ->expectsQuestion('Password (min. 8 karakter)', 'rahasia123')
            ->expectsQuestion('Ulangi password', 'beda12345')
            ->expectsOutput('Password dan ulangannya tidak sama.')
            ->assertFailed();

        $this->assertSame(0, User::count());
    }
}
