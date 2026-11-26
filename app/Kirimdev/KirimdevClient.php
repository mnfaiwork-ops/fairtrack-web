<?php

namespace App\Kirimdev;

use Generator;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Sleep;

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

    /** Template satu nomor (semua bahasa dan status). @return Generator<int, list<array<string, mixed>>> */
    public function templates(string $phoneNumberId): Generator
    {
        return $this->paginate('/'.rawurlencode($phoneNumberId).'/templates');
    }

    /**
     * Ajukan satu template ke Meta lewat Kirimdev (createTemplate di kirimdevApi.ts Lead 1.23.0); kembali
     * dengan status "pending". Idempotency key yang sama mengembalikan hasil pertama, bukan template kedua.
     *
     * @param  array<string, mixed>  $payload
     * @return array<string, mixed>
     */
    public function createTemplate(string $phoneNumberId, array $payload, string $idempotencyKey): array
    {
        $url = $this->url('/'.rawurlencode($phoneNumberId).'/templates');
        for ($attempt = 0; ; $attempt++) {
            try {
                $response = Http::withToken($this->apiKey)->acceptJson()->timeout(60)
                    ->withHeaders(['Idempotency-Key' => $idempotencyKey])
                    ->post($url, [...$payload, 'language' => 'id']);
            } catch (ConnectionException $e) {
                throw new KirimdevException('Tidak ada jawaban dari Kirimdev', 0);
            }
            if ($response->status() === 429 && $attempt < self::MAX_RETRY) {
                $this->waitForRateLimit($response);

                continue;
            }
            if (! $response->successful()) {
                throw $this->toException($response);
            }
            $body = $response->json() ?? [];

            return is_array($body['data'] ?? null) ? $body['data'] : $body;
        }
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
        $url = $this->url($path);
        for ($attempt = 0; ; $attempt++) {
            $response = Http::withToken($this->apiKey)->acceptJson()->timeout(60)->get($url, $query);
            if ($response->status() === 429 && $attempt < self::MAX_RETRY) {
                $this->waitForRateLimit($response);

                continue;
            }
            if (! $response->successful()) {
                throw $this->toException($response);
            }

            return $response->json() ?? [];
        }
    }

    private function url(string $path): string
    {
        return rtrim($this->baseUrl ?? (string) config('services.kirimdev.base_url'), '/').$path;
    }

    private function waitForRateLimit(Response $response): void
    {
        $reset = (int) $response->header('x-ratelimit-reset');
        Sleep::for($reset > 0 ? max(1, $reset - time()) : 5)->seconds();
    }

    private function toException(Response $response): KirimdevException
    {
        $message = $response->json('error.message');
        $code = $response->json('error.code');

        return new KirimdevException(
            is_string($message) && $message !== '' ? $message : 'Kirimdev HTTP '.$response->status(),
            $response->status(),
            is_string($code) ? $code : null,
        );
    }
}
