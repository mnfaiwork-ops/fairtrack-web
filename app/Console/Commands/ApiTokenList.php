<?php

namespace App\Console\Commands;

use App\Models\ApiToken;
use Illuminate\Console\Command;

class ApiTokenList extends Command
{
    protected $signature = 'fairtrack:api-token-list {--all : Tampilkan juga token yang sudah dicabut/kedaluwarsa}';

    protected $description = 'Tampilkan daftar Bearer token REST API (/api/v1)';

    public function handle(): int
    {
        $query = ApiToken::with('user')->orderByDesc('id');
        if (! $this->option('all')) {
            $query->whereNull('revoked_at')
                ->where(function ($q) {
                    $q->whereNull('expires_at')->orWhere('expires_at', '>', now());
                });
        }

        $rows = $query->get()->map(function (ApiToken $t) {
            $status = $t->isRevoked() ? 'revoked' : ($t->isExpired() ? 'expired' : 'active');

            return [
                $t->id,
                $t->user?->username ?? '-',
                $t->name,
                implode(',', $t->scopes ?? []),
                $t->brand_scope ?? 'all',
                $t->rate_limit.'/m',
                $status,
                $t->last_used_at?->setTimezone('Asia/Jakarta')->format('Y-m-d H:i') ?? '-',
                $t->expires_at?->setTimezone('Asia/Jakarta')->format('Y-m-d H:i') ?? 'never',
            ];
        })->all();

        $this->table(
            ['ID', 'User', 'Name', 'Scopes', 'Brand', 'Rate', 'Status', 'Last Used (WIB)', 'Expires (WIB)'],
            $rows
        );

        return self::SUCCESS;
    }
}
