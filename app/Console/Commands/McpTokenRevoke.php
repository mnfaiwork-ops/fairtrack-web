<?php

namespace App\Console\Commands;

use App\Models\McpToken;
use Illuminate\Console\Command;

class McpTokenRevoke extends Command
{
    protected $signature = 'fairtrack:mcp-token-revoke {id : ID token MCP yang akan dicabut}';

    protected $description = 'Cabut token MCP sehingga tidak bisa digunakan lagi';

    public function handle(): int
    {
        $token = McpToken::find($this->argument('id'));
        if (! $token) {
            $this->error('Token tidak ditemukan.');

            return self::FAILURE;
        }

        if ($token->isRevoked()) {
            $this->warn("Token #{$token->id} sudah dicabut sebelumnya.");

            return self::SUCCESS;
        }

        $token->revoke();
        $this->info("Token #{$token->id} ({$token->name}) berhasil dicabut.");

        return self::SUCCESS;
    }
}
