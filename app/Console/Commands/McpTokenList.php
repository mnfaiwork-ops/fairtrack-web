<?php

namespace App\Console\Commands;

use App\Models\McpToken;
use Illuminate\Console\Command;

class McpTokenList extends Command
{
    protected $signature = 'fairtrack:mcp-token-list {--all : Tampilkan juga token yang sudah dicabut/kedaluwarsa}';

    protected $description = 'Daftar token MCP yang terdaftar';

    public function handle(): int
    {
        $tokens = McpToken::with('user')->orderByDesc('id')->get();
        if (! $this->option('all')) {
            $tokens = $tokens->filter(fn (McpToken $t) => ! $t->isRevoked() && ! $t->isExpired());
        }

        if ($tokens->isEmpty()) {
            $this->info('Belum ada token MCP.');

            return self::SUCCESS;
        }

        $rows = $tokens->map(function (McpToken $t) {
            $status = $t->isRevoked() ? 'revoked' : ($t->isExpired() ? 'expired' : 'active');

            return [
                $t->id,
                $t->user?->username ?? '-',
                $t->user?->role ?? '-',
                $t->name,
                implode(',', $t->abilities ?? []),
                $status,
                $t->last_used_at?->setTimezone('Asia/Jakarta')->format('Y-m-d H:i') ?? '-',
                $t->expires_at?->setTimezone('Asia/Jakarta')->format('Y-m-d') ?? '-',
            ];
        })->all();

        $this->table(['ID', 'User', 'Role', 'Nama', 'Abilities', 'Status', 'Terakhir Dipakai', 'Kedaluwarsa'], $rows);

        return self::SUCCESS;
    }
}
