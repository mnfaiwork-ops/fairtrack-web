<?php

namespace App\Console\Commands;

use App\Models\User;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

/**
 * Mapping satu kali cs_name historis (daily_tracker, todos) → akun CS (PRD pertanyaan terbuka #2).
 *
 * Akun dicocokkan lewat display_name = cs_name (abaikan besar-kecil huruf). Nama yang belum punya
 * akun dibuatkan akun role cs: username = nama depan tanpa awalan "CS", display_name = cs_name
 * persis, password sementara yang wajib diganti (keputusan #16). Aman diulang.
 */
class MapCsAccounts extends Command
{
    protected $signature = 'fairtrack:map-cs-accounts {--dry-run : Tampilkan rencana tanpa menyimpan}';

    protected $description = 'Buat akun CS dari cs_name historis lalu isi user_id di daily_tracker & todos';

    private const TABLES = ['daily_tracker', 'todos'];

    public function handle(): int
    {
        $dryRun = (bool) $this->option('dry-run');
        if ($dryRun) {
            $this->warn('DRY RUN — semua perubahan di-rollback.');
        }

        $created = [];
        $filled = [];
        DB::beginTransaction();
        try {
            $names = collect(self::TABLES)
                ->flatMap(fn ($t) => DB::table($t)->whereRaw("trim(coalesce(cs_name, '')) <> ''")
                    ->selectRaw('trim(cs_name) AS name')->distinct()->pluck('name'))
                ->unique(fn ($n) => mb_strtolower($n))
                ->sort()
                ->values();

            $taken = User::pluck('username')->all();
            foreach ($names as $name) {
                if (User::whereRaw('lower(trim(display_name)) = ?', [mb_strtolower($name)])->exists()) {
                    continue;
                }
                $username = $this->usernameFor($name, $taken);
                $taken[] = $username;
                $password = Str::password(12, symbols: false);
                User::create([
                    'username' => $username,
                    'display_name' => $name,
                    'role' => 'cs',
                    'password_hash' => Hash::make($password),
                    'is_active' => true,
                    'must_change_password' => true,
                ]);
                $created[] = [$username, $name, $password];
            }

            foreach (self::TABLES as $table) {
                $filled[$table] = DB::update(
                    "UPDATE {$table} t SET user_id = u.id FROM users u
                     WHERE t.user_id IS NULL AND trim(coalesce(t.cs_name, '')) <> ''
                       AND lower(trim(u.display_name)) = lower(trim(t.cs_name))"
                );
            }

            $dryRun ? DB::rollBack() : DB::commit();
        } catch (\Throwable $e) {
            DB::rollBack();
            throw $e;
        }

        $this->info('Akun baru: '.count($created));
        if ($created) {
            $this->table(['Username', 'Nama tampilan', 'Password sementara'], $dryRun
                ? array_map(fn ($r) => [$r[0], $r[1], '(dry run)'], $created)
                : $created);
        }
        foreach ($filled as $table => $n) {
            $this->info("{$table} diisi: {$n}");
        }

        return self::SUCCESS;
    }

    /** Nama depan tanpa "CS"; kalau sudah dipakai: nama depan.nama kedua, lalu tambah angka. */
    private function usernameFor(string $name, array $taken): string
    {
        $words = collect(preg_split('/\s+/', Str::ascii($name)))
            ->map(fn ($w) => preg_replace('/[^a-z0-9]/', '', mb_strtolower($w)))
            ->filter()
            ->values();
        if ($words->count() > 1 && $words->first() === 'cs') {
            $words->shift();
        }

        $base = $words->first() ?? 'cs';
        if (strlen($base) < 3 || in_array($base, $taken, true)) {
            $base = $words->take(2)->implode('.');
        }
        $base = str_pad($base, 3, '0');
        $username = $base;
        for ($i = 2; in_array($username, $taken, true); $i++) {
            $username = $base.$i;
        }

        return $username;
    }
}
