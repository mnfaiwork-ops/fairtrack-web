<?php

namespace Database\Seeders;

use Illuminate\Database\Console\Seeds\WithoutModelEvents;
use Illuminate\Database\Seeder;

class DatabaseSeeder extends Seeder
{
    use WithoutModelEvents;

    /**
     * Seed the application's database.
     */
    public function run(): void
    {
        // Sengaja kosong: tidak ada akun/password di seeder (keputusan #13).
        // Akun owner dibuat lewat `php artisan fairtrack:create-owner`.
    }
}
