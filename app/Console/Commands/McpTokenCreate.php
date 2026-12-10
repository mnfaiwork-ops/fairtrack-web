<?php

namespace App\Console\Commands;

use App\Models\McpToken;
use App\Models\User;
use Illuminate\Console\Command;

class McpTokenCreate extends Command
{
    protected $signature = 'fairtrack:mcp-token-create
        {username : Username akun owner atau admin}
        {name : Label perangkat/client, mis. "Fai - Antigravity"}
        {--days=90 : Masa berlaku token dalam hari (0 = tanpa batas)}
        {--ability=* : Izin token (default: mcp:read)}';

    protected $description = 'Buat Bearer token MCP baru untuk akun owner/admin';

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
            $this->error("Akun '{$username}' ber-role '{$user->role}'. Token MCP hanya boleh untuk owner atau admin.");

            return self::FAILURE;
        }

        if ($user->must_change_password) {
            $this->error("Akun '{$username}' masih memakai password sementara. Ganti password terlebih dahulu sebelum membuat token MCP.");

            return self::FAILURE;
        }

        $abilities = $this->option('ability');
        if (! is_array($abilities) || count($abilities) === 0) {
            $abilities = [McpToken::ABILITY_READ];
        }
        foreach ($abilities as $ability) {
            if (! in_array($ability, McpToken::VALID_ABILITIES, true)) {
                $this->error("Ability '{$ability}' tidak dikenal. Pilihan: ".implode(', ', McpToken::VALID_ABILITIES));

                return self::FAILURE;
            }
        }

        if (in_array(McpToken::ABILITY_WRITE, $abilities, true) && $user->role !== 'owner') {
            $this->error('Izin mcp:write hanya untuk akun owner.');

            return self::FAILURE;
        }
        if (array_intersect([McpToken::ABILITY_WRITE, McpToken::ABILITY_TODO], $abilities) !== []) {
            $abilities = array_values(array_unique([...$abilities, McpToken::ABILITY_READ]));
        }

        $days = (int) $this->option('days');
        $expiresAt = $days > 0 ? now()->addDays($days) : null;

        [$token, $plain] = McpToken::issue($user, (string) $this->argument('name'), $abilities, $expiresAt);

        $this->info("Token MCP #{$token->id} dibuat untuk {$user->username} ({$user->role}).");
        $this->line('Abilities : '.implode(', ', $token->abilities));
        $this->line('Expires   : '.($token->expires_at?->setTimezone('Asia/Jakarta')->toDateTimeString().' WIB' ?? 'tidak ada'));
        $this->newLine();
        $this->warn('Simpan token ini sekarang — tidak akan ditampilkan lagi:');
        $this->line($plain);

        return self::SUCCESS;
    }
}
