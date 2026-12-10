<?php

namespace App\Push;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Minishlink\WebPush\Subscription;
use Minishlink\WebPush\WebPush;

/**
 * Kirim Web Push ke semua perangkat seorang user. Langganan yang sudah tidak berlaku
 * (browser membalas 404/410) dihapus.
 */
class PushSender
{
    private ?WebPush $client = null;

    public static function enabled(): bool
    {
        return filled(config('services.webpush.public_key')) && filled(config('services.webpush.private_key'));
    }

    /**
     * @param  array{title: string, body?: string, url?: string, tag?: string, urgent?: bool}  $message
     * @return int jumlah perangkat yang menerima
     */
    public function toUser(int $userId, array $message): int
    {
        if (! self::enabled()) {
            return 0;
        }
        $subs = DB::table('push_subscriptions')->where('user_id', $userId)->get(['id', 'endpoint', 'p256dh', 'auth']);
        if ($subs->isEmpty()) {
            return 0;
        }

        $payload = json_encode([
            'title' => $message['title'],
            'body' => $message['body'] ?? '',
            'url' => $message['url'] ?? '/',
            'tag' => $message['tag'] ?? null,
            'urgent' => (bool) ($message['urgent'] ?? false),
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        $client = $this->client();
        $byEndpoint = [];
        foreach ($subs as $sub) {
            $byEndpoint[$sub->endpoint] = $sub->id;
            $client->queueNotification(Subscription::create([
                'endpoint' => $sub->endpoint,
                'publicKey' => $sub->p256dh,
                'authToken' => $sub->auth,
                'contentEncoding' => 'aes128gcm',
            ]), $payload, ['TTL' => 6 * 3600, 'urgency' => ($message['urgent'] ?? false) ? 'high' : 'normal']);
        }

        $delivered = 0;
        foreach ($client->flush() as $report) {
            $endpoint = $report->getEndpoint();
            $id = $byEndpoint[$endpoint] ?? null;
            if ($report->isSuccess()) {
                $delivered++;
                if ($id) {
                    DB::table('push_subscriptions')->where('id', $id)->update(['last_success_at' => now()]);
                }
            } elseif ($report->isSubscriptionExpired()) {
                if ($id) {
                    DB::table('push_subscriptions')->where('id', $id)->delete();
                }
            } else {
                Log::warning('Web Push gagal', ['user_id' => $userId, 'reason' => $report->getReason()]);
            }
        }

        return $delivered;
    }

    private function client(): WebPush
    {
        return $this->client ??= new WebPush([
            'VAPID' => [
                'subject' => (string) config('services.webpush.subject'),
                'publicKey' => (string) config('services.webpush.public_key'),
                'privateKey' => (string) config('services.webpush.private_key'),
            ],
        ]);
    }
}
