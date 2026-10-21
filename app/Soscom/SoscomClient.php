<?php

namespace App\Soscom;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\RequestException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;

/**
 * GET {base_url}/v1/open/social-commerce/orders/export (dokumen: loyalty-new/docs/api/soscom-open-api.md).
 *
 * Tanpa pagination, maks 31 hari per request. 5xx/timeout diulang dengan backoff; 401/403
 * langsung gagal karena mengulang dengan key yang sama tidak akan berhasil.
 */
class SoscomClient
{
    public const MAX_RANGE_DAYS = 31;

    /** @return list<array<string, mixed>> */
    public function exportOrders(string $brand, string $startDate, string $endDate, string $dateType = 'order_at'): array
    {
        $key = config("services.soscom.keys.{$brand}");
        if (! $key) {
            throw new SoscomException('SOSCOM_KEY_'.strtoupper($brand).' belum diisi di .env');
        }

        $start = Carbon::parse($startDate);
        $end = Carbon::parse($endDate);
        if ($end->lt($start) || $start->diffInDays($end) + 1 > self::MAX_RANGE_DAYS) {
            throw new SoscomException("Range {$startDate} s.d. {$endDate} tidak valid (maks ".self::MAX_RANGE_DAYS.' hari)');
        }

        $sleep = (int) config('services.soscom.retry_sleep_ms');
        try {
            $response = Http::timeout((int) config('services.soscom.timeout'))
                ->acceptJson()
                ->withHeaders(['X-Api-Key' => $key])
                ->retry(3, fn (int $attempt) => $sleep * 2 ** ($attempt - 1), function (\Throwable $e) {
                    return $e instanceof ConnectionException
                        || ($e instanceof RequestException && $e->response->serverError());
                })
                ->get(rtrim((string) config('services.soscom.base_url'), '/').'/v1/open/social-commerce/orders/export', [
                    'start_date' => $start->toDateString(),
                    'end_date' => $end->toDateString(),
                    'date_type' => $dateType,
                ]);
        } catch (RequestException $e) {
            $response = $e->response;
        } catch (ConnectionException $e) {
            throw new SoscomException("Soscom tidak terjangkau ({$brand}): {$e->getMessage()}", previous: $e);
        }

        if (in_array($response->status(), [401, 403], true)) {
            throw new SoscomException("API key {$brand} ditolak ({$response->status()})");
        }
        if (! $response->successful() || ! is_array($response->json('data'))) {
            throw new SoscomException("Respons Soscom tak terduga ({$brand}, HTTP {$response->status()})");
        }

        return array_values($response->json('data'));
    }
}
