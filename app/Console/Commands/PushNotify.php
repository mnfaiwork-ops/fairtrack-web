<?php

namespace App\Console\Commands;

use App\Models\User;
use App\Push\PushSender;
use App\Support\NotificationFeed;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Kirim notifikasi browser untuk item lonceng yang belum pernah dikirim ke user tersebut.
 * Jalan tiap menit lewat scheduler. Lebih dari 3 item baru sekaligus dikirim sebagai satu ringkasan.
 */
class PushNotify extends Command
{
    protected $signature = 'fairtrack:push-notify';

    protected $description = 'Kirim notifikasi browser (Web Push) untuk notifikasi lonceng yang baru';

    /** Item yang angkanya ikut di key; angkanya dibuang supaya perubahan jumlah tidak memicu notifikasi ulang. */
    private const COUNTED_KINDS = ['cp_reminder', 'target_lag', 'pengajuan_pending', 'issue_new'];

    private const MAX_SEPARATE = 3;

    public function handle(NotificationFeed $feed, PushSender $sender): int
    {
        if (! PushSender::enabled()) {
            $this->line('Web Push belum disetel (WEBPUSH_PUBLIC_KEY/WEBPUSH_PRIVATE_KEY kosong).');

            return self::SUCCESS;
        }

        $userIds = DB::table('push_subscriptions')->distinct()->pluck('user_id');
        $users = User::query()->whereIn('id', $userIds)->where('is_active', true)->where('must_change_password', false)->get();
        $leadCache = [];
        $sent = 0;

        foreach ($users as $user) {
            $items = self::itemsFor($feed, $user, $leadCache);
            $fresh = self::unsent($user->id, $items);
            if ($fresh === []) {
                continue;
            }

            if (count($fresh) > self::MAX_SEPARATE) {
                $first = $fresh[0]['item'];
                $sent += $sender->toUser($user->id, [
                    'title' => count($fresh).' notifikasi baru di FairTrack',
                    'body' => $first['title'].' · dan '.(count($fresh) - 1).' lainnya.',
                    'url' => '/?notif=1',
                    'tag' => 'ringkasan',
                    'urgent' => collect($fresh)->contains(fn ($f) => ($f['item']['sound'] ?? null) === 'urgent'),
                ]) > 0 ? 1 : 0;
            } else {
                foreach ($fresh as $f) {
                    $it = $f['item'];
                    $sent += $sender->toUser($user->id, [
                        'title' => (string) $it['title'],
                        'body' => (string) ($it['body'] ?? ''),
                        'url' => (string) ($it['action_path'] ?? '/'),
                        'tag' => $f['key'],
                        'urgent' => ($it['sound'] ?? null) === 'urgent',
                    ]) > 0 ? 1 : 0;
                }
            }

            self::markSent($user->id, array_column($fresh, 'key'));
        }

        DB::table('push_deliveries')->where('sent_at', '<', now()->subDays(60))->delete();
        $this->line("Notifikasi browser terkirim: {$sent}.");

        return self::SUCCESS;
    }

    /**
     * @param  array<string, list<array<string, mixed>>>  $leadCache
     * @return list<array<string, mixed>>
     */
    public static function itemsFor(NotificationFeed $feed, User $user, array &$leadCache = []): array
    {
        if ($user->role === 'cs') {
            return $feed->items($user, 'cs', null);
        }
        $brand = in_array($user->brand_scope, ['amura', 'reglow'], true) ? $user->brand_scope : null;

        return $leadCache[$brand ?? 'all'] ??= $feed->items($user, 'lead', $brand);
    }

    public static function pushKey(array $item): string
    {
        $key = (string) $item['key'];
        if (in_array($item['kind'] ?? null, self::COUNTED_KINDS, true) && substr_count($key, ':') >= 2) {
            $key = substr($key, 0, (int) strrpos($key, ':'));
        }

        return mb_substr($key, 0, 200);
    }

    /**
     * @param  list<array<string, mixed>>  $items
     * @return list<array{key: string, item: array<string, mixed>}>
     */
    public static function unsent(int $userId, array $items): array
    {
        $byKey = [];
        foreach ($items as $it) {
            $byKey[self::pushKey($it)] ??= $it;
        }
        if ($byKey === []) {
            return [];
        }
        $done = DB::table('push_deliveries')->where('user_id', $userId)->whereIn('key', array_keys($byKey))->pluck('key')->all();
        $out = [];
        foreach ($byKey as $key => $it) {
            if (! in_array($key, $done, true)) {
                $out[] = ['key' => (string) $key, 'item' => $it];
            }
        }

        return $out;
    }

    /** @param  list<string>  $keys */
    public static function markSent(int $userId, array $keys): void
    {
        $now = now();
        DB::table('push_deliveries')->insertOrIgnore(array_map(
            fn ($k) => ['user_id' => $userId, 'key' => $k, 'sent_at' => $now],
            $keys,
        ));
    }
}
