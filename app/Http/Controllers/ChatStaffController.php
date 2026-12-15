<?php

namespace App\Http\Controllers;

use App\Chat\ChatImage;
use App\Chat\ChatRouter;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** Sisi CS dan Lead. CS hanya melihat percakapan yang ditugaskan kepadanya; admin dan owner semua. */
class ChatStaffController extends Controller
{
    public function heartbeat(Request $request): JsonResponse
    {
        DB::table('chat_cs_presence')->upsert(['user_id' => $request->user()->id, 'seen_at' => now()], ['user_id'], ['seen_at']);

        return response()->json(['ok' => true]);
    }

    public function index(Request $request): JsonResponse
    {
        $status = $request->validate(['status' => 'nullable|in:waiting_cs,waiting_lead,active,ended'])['status'] ?? null;

        $rows = $this->visible($request->user())
            ->leftJoin('users as u', 'u.id', '=', 'c.assigned_cs_id')
            ->when($status, fn ($q) => $q->where('c.status', $status), fn ($q) => $q->where('c.status', '!=', 'ended'))
            ->orderByDesc('c.last_message_at')->limit(200)
            ->get([
                'c.id', 'c.brand', 'c.phone', 'c.customer_name', 'c.customer_id', 'c.assigned_cs_id', 'u.display_name as cs_name',
                'c.status', 'c.route_reason', 'c.last_message_at',
                DB::raw("(SELECT CASE WHEN m.body = '' AND m.image_path IS NOT NULL THEN 'Mengirim foto' ELSE m.body END FROM chat_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_body"),
                DB::raw('(SELECT sender FROM chat_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_sender'),
            ]);

        return response()->json(['conversations' => $rows]);
    }

    /** CS yang bisa ditunjuk Lead untuk satu brand, beserta status online. */
    public function agents(Request $request): JsonResponse
    {
        $brand = $request->validate(['brand' => 'required|in:amura,reglow'])['brand'];
        $agents = User::where('role', 'cs')->orderBy('display_name')->get()
            ->filter(fn (User $u) => ChatRouter::canServe($u, $brand))
            ->map(fn (User $u) => ['id' => $u->id, 'name' => $u->display_name ?: $u->username, 'online' => ChatRouter::isOnline($u)])
            ->values();

        return response()->json(['agents' => $agents]);
    }

    public function messages(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $conversation = $this->find($user, $id);

        // Hanya yang memegang chat (CS yang ditugaskan, atau Lead untuk chat tanpa CS) yang menandai terbaca.
        // Admin yang mengintip chat CS tidak mengubah status baca customer, begitu pula tab yang tersembunyi.
        if ($request->boolean('read') && ($conversation->assigned_cs_id === $user->id || $conversation->assigned_cs_id === null)) {
            DB::table('chat_messages')->where('conversation_id', $id)->where('sender', 'customer')
                ->whereNull('read_at')->update(['read_at' => now()]);
        }

        return response()->json([
            'read_upto' => (int) DB::table('chat_messages')->where('conversation_id', $id)
                ->where('sender', '!=', 'customer')->whereNotNull('read_at')->max('id'),
            'messages' => DB::table('chat_messages')->where('conversation_id', $id)
                ->where('id', '>', max(0, (int) $request->query('after', 0)))
                ->orderBy('id')->limit(500)->get(['id', 'sender', 'user_id', 'body', 'created_at', DB::raw('image_path IS NOT NULL AS has_image')])
                ->map(fn ($m) => [
                    'id' => $m->id, 'sender' => $m->sender, 'user_id' => $m->user_id, 'body' => $m->body,
                    'image' => (bool) $m->has_image, 'created_at' => $m->created_at,
                ]),
        ]);
    }

    public function reply(Request $request, int $id): JsonResponse
    {
        $body = $request->validate(['body' => 'required|string|max:2000'])['body'];
        $user = $request->user();
        $conversation = $this->find($user, $id);
        if ($conversation->status === 'ended') {
            return response()->json(['error' => 'Chat sudah selesai'], 409);
        }

        return response()->json(['id' => $this->record($user, $conversation, $body)]);
    }

    public function image(Request $request, int $id): JsonResponse
    {
        $request->validate(['image' => 'required|file|max:'.ChatImage::MAX_KB]);
        $user = $request->user();
        $conversation = $this->find($user, $id);
        if ($conversation->status === 'ended') {
            return response()->json(['error' => 'Chat sudah selesai'], 409);
        }
        $path = ChatImage::store($request->file('image'), $id);
        if (! $path) {
            return response()->json(['error' => 'Foto tidak bisa dipakai. Pakai JPG, PNG, atau WebP.'], 422);
        }

        return response()->json(['id' => $this->record($user, $conversation, '', $path)]);
    }

    public function showImage(Request $request, int $id)
    {
        $message = DB::table('chat_messages')->where('id', $id)->whereNotNull('image_path')->first(['conversation_id', 'image_path']);
        abort_unless($message, 404);
        $this->find($request->user(), $message->conversation_id);

        return ChatImage::respond($message->image_path);
    }

    private function record(User $user, object $conversation, string $body, ?string $imagePath = null): int
    {
        $messageId = DB::table('chat_messages')->insertGetId([
            'conversation_id' => $conversation->id, 'sender' => $user->role === 'cs' ? 'cs' : 'lead',
            'user_id' => $user->id, 'body' => $body, 'image_path' => $imagePath, 'created_at' => now(),
        ]);
        DB::table('chat_conversations')->where('id', $conversation->id)
            ->update(['status' => 'active', 'escalate_at' => null, 'last_message_at' => now()]);

        return $messageId;
    }

    public function end(Request $request, int $id): JsonResponse
    {
        $this->find($request->user(), $id);
        DB::table('chat_conversations')->where('id', $id)->where('status', '!=', 'ended')->update([
            'status' => 'ended', 'escalate_at' => null, 'ended_at' => now(), 'purge_at' => now()->addDays(config('chat.keep_days')),
        ]);

        return response()->json(['ok' => true]);
    }

    public function assign(Request $request, int $id): JsonResponse
    {
        $csId = $request->validate(['cs_id' => 'required|integer'])['cs_id'];
        $conversation = $this->find($request->user(), $id);
        $cs = User::find($csId);
        if (! $cs || ! ChatRouter::canServe($cs, $conversation->brand)) {
            return response()->json(['error' => 'CS tidak aktif atau bukan untuk brand ini'], 422);
        }
        if ($conversation->status === 'ended') {
            return response()->json(['error' => 'Chat sudah selesai'], 409);
        }
        DB::table('chat_conversations')->where('id', $id)->update([
            'assigned_cs_id' => $cs->id, 'status' => 'waiting_cs',
            'escalate_at' => now()->addMinutes(config('chat.escalate_minutes')),
        ]);

        return response()->json(['ok' => true]);
    }

    private function visible(User $user)
    {
        return DB::table('chat_conversations as c')
            ->when($user->role === 'cs', fn ($q) => $q->where('c.assigned_cs_id', $user->id));
    }

    private function find(User $user, int $id): object
    {
        $conversation = $this->visible($user)->where('c.id', $id)->first(['c.*']);
        abort_unless($conversation, 404);

        return $conversation;
    }
}
