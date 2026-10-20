<?php

namespace App\Console\Commands;

use App\Http\Controllers\UserController;
use App\Models\User;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

/**
 * Akun owner hanya dibuat dari server (keputusan #13): tidak ada password di repo/seeder,
 * dan API tidak bisa membuat owner.
 */
class CreateOwner extends Command
{
    protected $signature = 'fairtrack:create-owner';

    protected $description = 'Buat akun owner FairTrack Web (username & password diketik saat itu)';

    public function handle(): int
    {
        $username = mb_strtolower(trim((string) $this->ask('Username (huruf kecil, mis. fai)')));
        $displayName = $this->ask('Nama tampilan', $username);
        $password = (string) $this->secret('Password (min. 8 karakter)');
        $confirm = (string) $this->secret('Ulangi password');

        $validator = Validator::make(
            ['username' => $username, 'password' => $password, 'password_confirmation' => $confirm],
            [
                'username' => ['required', UserController::USERNAME_RULE, Rule::unique('users', 'username')],
                'password' => ['required', 'min:8', 'confirmed'],
            ],
            [
                'username.regex' => 'Username 3–30 karakter: huruf kecil, angka, titik, strip, garis bawah.',
                'username.unique' => 'Username sudah dipakai.',
                'password.min' => 'Password minimal 8 karakter.',
                'password.confirmed' => 'Password dan ulangannya tidak sama.',
            ],
        );
        if ($validator->fails()) {
            foreach ($validator->errors()->all() as $message) {
                $this->error($message);
            }

            return self::FAILURE;
        }

        User::create([
            'username' => $username,
            'display_name' => $displayName,
            'role' => 'owner',
            'password_hash' => Hash::make($password),
            'is_active' => true,
            'must_change_password' => false,
        ]);
        $this->info("Akun owner '{$username}' dibuat.");

        return self::SUCCESS;
    }
}
