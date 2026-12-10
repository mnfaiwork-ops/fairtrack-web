<?php

namespace App\Http\Controllers;

use App\Console\Commands\PushNotify;
use App\Push\PushSender;
use App\Support\NotificationFeed;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** Langganan notifikasi browser (Web Push) per perangkat untuk akun yang sedang login. */
class PushSubscriptionController extends Controller
{
    public function config(Request $request): JsonResponse
    {
        return response()->json([
            'enabled' => PushSender::enabled(),
            'public_key' => PushSender::enabled() ? config('services.webpush.public_key') : null,
            'devices' => DB::table('push_subscriptions')->where('user_id', $request->user()->id)->count(),
        ]);
    }

    public function subscribe(Request $request, NotificationFeed $feed): JsonResponse
    {
        abort_unless(PushSender::enabled(), 503, 'Notifikasi browser belum disetel di server.');
        $data = $request->validate([
            'endpoint' => ['required', 'string', 'url', 'max:2000', 'starts_with:https://'],
            'keys.p256dh' => ['required', 'string', 'max:255'],
            'keys.auth' => ['required', 'string', 'max:255'],
        ]);
        $user = $request->user();
        $hash = hash('sha256', $data['endpoint']);
        $isNew = ! DB::table('push_subscriptions')->where('user_id', $user->id)->exists();

        DB::table('push_subscriptions')->updateOrInsert(['endpoint_hash' => $hash], [
            'user_id' => $user->id,
            'endpoint' => $data['endpoint'],
            'p256dh' => $data['keys']['p256dh'],
            'auth' => $data['keys']['auth'],
            'user_agent' => mb_substr((string) $request->userAgent(), 0, 255),
            'updated_at' => now(),
            'created_at' => now(),
        ]);

        // Perangkat pertama: notifikasi yang sudah ada di lonceng tidak dikirim ulang sebagai push.
        if ($isNew) {
            $items = PushNotify::itemsFor($feed, $user);
            PushNotify::markSent($user->id, array_map(fn ($it) => PushNotify::pushKey($it), $items));
        }

        return response()->json(['ok' => true]);
    }

    public function unsubscribe(Request $request): JsonResponse
    {
        $data = $request->validate(['endpoint' => ['required', 'string', 'max:2000']]);
        DB::table('push_subscriptions')
            ->where('user_id', $request->user()->id)
            ->where('endpoint_hash', hash('sha256', $data['endpoint']))
            ->delete();

        return response()->json(['ok' => true]);
    }

    public function test(Request $request, PushSender $sender): JsonResponse
    {
        abort_unless(PushSender::enabled(), 503, 'Notifikasi browser belum disetel di server.');
        $n = $sender->toUser($request->user()->id, [
            'title' => 'Notifikasi FairTrack sudah aktif',
            'body' => 'Kamu akan dapat kabar di sini setiap ada notifikasi baru.',
            'url' => '/',
            'tag' => 'tes',
        ]);

        return response()->json(['ok' => $n > 0, 'devices' => $n]);
    }
}
