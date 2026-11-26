<?php

namespace App\Console\Commands;

use App\Models\ApiToken;
use App\Models\User;
use Illuminate\Console\Command;

class ApiTokenCreate extends Command
{
    protected $signature = 'fairtrack:api-token-create
        {username : Username akun owner atau admin}
        {name : Label integrasi, mis. "n8n Production" atau "Looker Reglow"}
        {--brand= : Batasi token ke satu brand (amura atau reglow; kosong = semua brand)}
        {--scope=* : Izin scope (default: api:read; pilihan: api:read, kpi:read, cs:read, orders:read, customers:read, stock:read, sync:read)}
        {--rate=120 : Batas request per menit untuk token ini (1-5000)}
        {--days=90 : Masa berlaku token dalam hari (0 = tanpa batas)}
        {--ip=* : Opsional daftar IP yang diizinkan (kosong = semua IP)}';

    protected $description = 'Buat Bearer token REST API (/api/v1) baru untuk akun owner/admin';

    public function handle(): int
    {
        $username = mb_strtolower(trim((string) $this->argument('username')));
        $user = User::where('username', $username)->first();

        if (! $user) {
            $this->error("Akun '{$username}' tidak ditemukan.");

            return self::FAILURE;
        }

        if (! $user->is_active) {
            $this->error("Akun '{$username}' tidak aktif.");

            return self::FAILURE;
        }

        if (! in_array($user->role, ['owner', 'admin'], true)) {
            $this->error("Akun '{$username}' ber-role '{$user->role}'. Token REST API hanya boleh untuk owner atau admin.");

            return self::FAILURE;
        }

        if ($user->must_change_password) {
            $this->error("Akun '{$username}' masih memakai password sementara. Ganti password terlebih dahulu.");

            return self::FAILURE;
        }

        $brandOption = trim((string) ($this->option('brand') ?? ''));
        $brandScope = $brandOption !== '' ? mb_strtolower($brandOption) : null;
        if ($brandScope !== null && ! in_array($brandScope, ApiToken::VALID_BRANDS, true)) {
            $this->error("Brand '{$brandScope}' tidak valid. Pilihan: amura, reglow (atau kosongkan untuk semua brand).");

            return self::FAILURE;
        }

        $scopes = $this->option('scope');
        if (! is_array($scopes) || count($scopes) === 0) {
            $scopes = [ApiToken::SCOPE_ALL_READ];
        }
        foreach ($scopes as $scope) {
            if (! in_array($scope, ApiToken::VALID_SCOPES, true)) {
                $this->error("Scope '{$scope}' tidak dikenal. Pilihan: ".implode(', ', ApiToken::VALID_SCOPES));

                return self::FAILURE;
            }
        }

        $ips = array_values(array_filter(array_map('trim', (array) $this->option('ip')), fn ($ip) => $ip !== ''));
        foreach ($ips as $ip) {
            if (filter_var($ip, FILTER_VALIDATE_IP) === false) {
                $this->error("Alamat IP '{$ip}' tidak valid.");

                return self::FAILURE;
            }
        }

        $rateLimit = max(1, min(5000, (int) $this->option('rate')));
        $days = (int) $this->option('days');
        $expiresAt = $days > 0 ? now()->addDays($days) : null;

        [$token, $plain] = ApiToken::issue(
            $user,
            (string) $this->argument('name'),
            $scopes,
            $brandScope,
            $rateLimit,
            $expiresAt,
            $ips !== [] ? $ips : null,
        );

        $this->info("API Token #{$token->id} dibuat untuk {$user->username} ({$user->role}).");
        $this->line('Scopes     : '.implode(', ', $token->scopes));
        $this->line('Brand      : '.($token->brand_scope ?? 'semua (amura & reglow)'));
        $this->line("Rate limit : {$token->rate_limit} req/menit");
        $this->line('Allowed IP : '.($token->allowed_ips ? implode(', ', $token->allowed_ips) : 'semua IP'));
        $this->line('Expires    : '.($token->expires_at ? $token->expires_at->setTimezone('Asia/Jakarta')->toDateTimeString().' WIB' : 'tidak ada'));
        $this->newLine();
        $this->warn('Simpan token ini sekarang — tidak akan ditampilkan lagi:');
        $this->line($plain);

        return self::SUCCESS;
    }
}
