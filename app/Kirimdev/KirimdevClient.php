<?php

namespace App\Kirimdev;

use Generator;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Sleep;
use RuntimeException;

/**
 * Klien baca Kirimdev (kirimdevApi.ts FT Lead): Bearer key, paginasi cursor 100 baris, dan menunggu
 * sesuai x-ratelimit-reset saat 429. Key hanya ada di header; pesan error tidak pernah memuatnya.
 */
class KirimdevClient
{
    private const PAGE = 100;

    private const MAX_RETRY = 3;

    public function __construct(private readonly string $apiKey, private readonly ?string $baseUrl = null) {}

    /** @return array<string, mixed> */
    public function me(): array
    {
        return $this->get('/me')['data'] ?? [];
    }

    /** @return list<array<string, mixed>> */
    public function accounts(): array
    {
        return $this->get('/accounts', ['status' => 'all'])['data'] ?? [];
    }

    /** Semua broadcast organisasi, terbaru dulu. @return Generator<int, list<array<string, mixed>>> */
    public function broadcasts(): Generator
    {
        return $this->paginate('/broadcasts');
    }

    /** @return Generator<int, list<array<string, mixed>>> */
    public function broadcastRecipients(string $broadcastId): Generator
    {
        return $this->paginate('/broadcasts/'.rawurlencode($broadcastId).'/recipients');
    }

    /** @return Generator<int, list<array<string, mixed>>> */
    private function paginate(string $path): Generator
    {
        $cursor = null;
        do {
            $page = $this->get($path, array_filter(['limit' => self::PAGE, 'cursor' => $cursor], fn ($v) => $v !== null));
            yield $page['data'] ?? [];
            $cursor = ($page['has_more'] ?? false) && ! empty($page['next_cursor']) ? $page['next_cursor'] : null;
        } while ($cursor !== null);
    }

    /** @return array<string, mixed> */
    private function get(string $path, array $query = []): array
    {
        $url = rtrim($this->baseUrl ?? (string) config('services.kirimdev.base_url'), '/').$path;
        for ($attempt = 0; ; $attempt++) {
            $response = Http::withToken($this->apiKey)->acceptJson()->timeout(60)->get($url, $query);
            if ($response->status() === 429 && $attempt < self::MAX_RETRY) {
                $reset = (int) $response->header('x-ratelimit-reset');
                Sleep::for($reset > 0 ? max(1, $reset - time()) : 5)->seconds();

                continue;
            }
            if (! $response->successful()) {
                $message = $response->json('error.message');
                throw new RuntimeException(is_string($message) && $message !== '' ? $message : 'Kirimdev HTTP '.$response->status());
            }

            return $response->json() ?? [];
        }
    }
}
