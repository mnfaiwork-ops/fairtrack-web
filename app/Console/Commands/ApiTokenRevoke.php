<?php

namespace App\Console\Commands;

use App\Models\ApiToken;
use Illuminate\Console\Command;

class ApiTokenRevoke extends Command
{
    protected $signature = 'fairtrack:api-token-revoke {id : ID numerik token dari fairtrack:api-token-list}';

    protected $description = 'Cabut Bearer token REST API (/api/v1) berdasarkan ID';

    public function handle(): int
    {
        $rawId = trim((string) $this->argument('id'));
        if (! ctype_digit($rawId)) {
            $this->error("ID token '{$rawId}' harus berupa angka positif.");

            return self::FAILURE;
        }

        $token = ApiToken::find((int) $rawId);
        if (! $token) {
            $this->error("API Token #{$rawId} tidak ditemukan.");

            return self::FAILURE;
        }

        if ($token->isRevoked()) {
            $this->warn("API Token #{$token->id} ({$token->name}) sudah dicabut sebelumnya.");

            return self::SUCCESS;
        }

        $token->revoke();
        $this->info("API Token #{$token->id} ({$token->name}) berhasil dicabut.");

        return self::SUCCESS;
    }
}
