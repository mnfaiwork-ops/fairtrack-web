<?php

namespace App\Http\Controllers;

use App\Chat\ChatImage;
use App\Chat\ChatRouter;
use App\Soscom\OrderMapper;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Sisi customer Chat Prioritas. Nomor HP tidak diverifikasi (tanpa OTP), jadi jawaban di sini tidak pernah
 * memberi tahu apakah nomor itu pelanggan, siapa CS-nya, atau isi chat lama dari perangkat lain.
 */
class ChatPublicController extends Controller
{
    private const COOKIE = 'chat_token';

    public function start(Request $request): JsonResponse
    {
        abort_unless($request->isJson(), 415);
        $data = $request->validate([
            'name' => 'required|string|max:80',
            'phone' => 'required|string|max:20',
            'website' => 'prohibited',
        ]);
        $brand = $this->brand($request);
        $phone = OrderMapper::normalizePhone($data['phone']);
        if (! preg_match('/^628\d{7,12}$/', $phone)) {
            return response()->json(['error' => 'Nomor WhatsApp belum benar.'], 422);
        }

        $token = (string) $request->cookie(self::COOKIE);
        $visitor = $this->visitor($request);
        // Nomor lain di perangkat yang sama mendapat token baru, supaya chatnya tidak tercampur.
        if (! $visitor || $visitor->phone !== $phone) {
            $token = Str::random(64);
            $visitorId = DB::table('chat_visitors')->insertGetId([
                'brand' => $brand, 'phone' => $phone, 'token_hash' => hash('sha256', $token), 'last_seen_at' => now(),
            ]);
        } else {
            $visitorId = $visitor->id;
        }

        $open = DB::table('chat_conversations')->where('visitor_id', $visitorId)->where('status', '!=', 'ended')->exists();
        if (! $open) {
            $cs = ChatRouter::lastCs($brand, $phone);
            $online = $cs && ChatRouter::isOnline($cs);
            DB::table('chat_conversations')->insert([
                'visitor_id' => $visitorId,
                'brand' => $brand,
                'phone' => $phone,
                'customer_name' => trim($data['name']),
                'customer_id' => DB::table('customers')->where('brand', $brand)->where('customer_phone', $phone)->value('id'),
                'assigned_cs_id' => $cs?->id,
                'status' => $online ? 'waiting_cs' : 'waiting_lead',
                'route_reason' => $cs ? 'last_cs' : 'lead_pool',
                'escalate_at' => null,
                'last_message_at' => now(),
                'created_at' => now(),
            ]);
        }

        return response()->json(['ok' => true])
            ->cookie(self::COOKIE, $token, 60 * 24 * config('chat.keep_days'), '/chat-api', null, $request->isSecure(), true, false, 'strict');
    }

    public function messages(Request $request): JsonResponse
    {
        $conversation = $this->conversation($request);
        $after = max(0, (int) $request->query('after', 0));

        // Pesan staf dianggap terbaca saat halaman chat terlihat dan meminta read=1.
        if ($request->boolean('read')) {
            DB::table('chat_messages')->where('conversation_id', $conversation->id)
                ->where('sender', '!=', 'customer')->whereNull('read_at')->update(['read_at' => now()]);
        }

        $messages = DB::table('chat_messages as m')->leftJoin('users as u', 'u.id', '=', 'm.user_id')
            ->where('m.conversation_id', $conversation->id)->where('m.id', '>', $after)
            ->orderBy('m.id')->limit(200)
            ->get(['m.id', 'm.sender', 'm.body', 'm.created_at', 'u.display_name', DB::raw('m.image_path IS NOT NULL AS has_image')])
            ->map(fn ($m) => [
                'id' => $m->id,
                'from' => $m->sender === 'customer' ? 'customer' : 'staff',
                // Hanya nama depan staf, dan baru terlihat setelah ia membalas.
                'name' => $m->sender === 'customer' ? null : Str::before(trim((string) $m->display_name).' ', ' '),
                'body' => $m->body,
                'image' => (bool) $m->has_image,
                'at' => $m->created_at,
            ]);

        return response()->json([
            'ended' => $conversation->status === 'ended',
            'messages' => $messages,
            // Pesan customer dengan id sampai angka ini sudah dibuka staf.
            'read_upto' => (int) DB::table('chat_messages')->where('conversation_id', $conversation->id)
                ->where('sender', 'customer')->whereNotNull('read_at')->max('id'),
        ]);
    }

    public function send(Request $request): JsonResponse
    {
        abort_unless($request->isJson(), 415);
        $body = $request->validate(['body' => 'required|string|max:2000'])['body'];
        $conversation = $this->conversation($request);
        if ($conversation->status === 'ended') {
            return response()->json(['error' => 'Chat ini sudah selesai. Mulai chat baru, ya.'], 409);
        }

        return response()->json(['id' => $this->record($conversation, $body), 'at' => now()->format('Y-m-d H:i:sP')]);
    }

    public function image(Request $request): JsonResponse
    {
        $request->validate(['image' => 'required|file|max:'.ChatImage::MAX_KB]);
        $conversation = $this->conversation($request);
        if ($conversation->status === 'ended') {
            return response()->json(['error' => 'Chat ini sudah selesai. Mulai chat baru, ya.'], 409);
        }
        $path = ChatImage::store($request->file('image'), $conversation->id);
        if (! $path) {
            return response()->json(['error' => 'Foto tidak bisa dipakai. Kirim JPG, PNG, atau WebP.'], 422);
        }

        return response()->json(['id' => $this->record($conversation, '', $path), 'at' => now()->format('Y-m-d H:i:sP')]);
    }

    public function showImage(Request $request, int $id)
    {
        $conversation = $this->conversation($request);
        $path = DB::table('chat_messages')->where('id', $id)->where('conversation_id', $conversation->id)->value('image_path');
        abort_unless($path, 404);

        return ChatImage::respond($path);
    }

    private function record(object $conversation, string $body, ?string $imagePath = null): int
    {
        $id = DB::table('chat_messages')->insertGetId([
            'conversation_id' => $conversation->id, 'sender' => 'customer', 'body' => $body,
            'image_path' => $imagePath, 'created_at' => now(),
        ]);
        DB::table('chat_conversations')->where('id', $conversation->id)->update([
            'last_message_at' => now(),
            // Hitungan 3 menit mulai dari pesan pertama yang belum dibalas, tidak diulang tiap pesan.
            'escalate_at' => $conversation->status === 'waiting_lead'
                ? null
                : ($conversation->escalate_at ?? now()->addMinutes(config('chat.escalate_minutes'))),
        ]);

        return $id;
    }

    private function brand(Request $request): string
    {
        return config('chat.hosts')[mb_strtolower($request->getHost())];
    }

    private function visitor(Request $request): ?object
    {
        $token = $request->cookie(self::COOKIE);

        return is_string($token) && $token !== ''
            ? DB::table('chat_visitors')->where('token_hash', hash('sha256', $token))->where('brand', $this->brand($request))->first()
            : null;
    }

    private function conversation(Request $request): object
    {
        $visitor = $this->visitor($request);
        abort_unless($visitor, 401);
        $conversation = DB::table('chat_conversations')->where('visitor_id', $visitor->id)->orderByDesc('id')->first();
        abort_unless($conversation, 404);

        return $conversation;
    }
}
