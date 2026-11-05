<?php

namespace App\Http\Controllers;

use App\Cs\CsScope;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Achievement harian CS (achievements.ts FT CS). Aturan badge tetap di frontend; server memberi data milik
 * akun dan menyimpan hasil. Satu badge satu baris per hari, jadi membuka banyak tab tidak mengulangnya.
 */
class CsAchievementController extends Controller
{
    private const HISTORY_DAYS = 45;

    private const BADGE_HISTORY_DAYS = 400;

    /** Klien hanya boleh mencatat hari ini; selisih sehari menampung pergantian tanggal. */
    private function validDay(Request $request): string
    {
        $data = $request->validate(['day' => ['required', 'date_format:Y-m-d']]);
        $today = Carbon::now('Asia/Jakarta')->startOfDay();
        abort_if(abs($today->diffInDays(Carbon::parse($data['day'], 'Asia/Jakarta'))) > 1, 422, 'Tanggal tidak valid');

        return $data['day'];
    }

    public function context(Request $request): JsonResponse
    {
        $day = $this->validDay($request);
        $user = $request->user();
        $name = CsScope::name($user);
        $from = Carbon::parse($day)->subDays(self::HISTORY_DAYS)->toDateString();

        $target = DB::table('cs_achievement_targets')->where('cs_name', $name)->where('day', $day)->first(['targets', 'basis', 'median', 'record']);
        $record = DB::table('cs_achievement_targets')->where('cs_name', $name)->where('day', '<', $day)->max('record');
        $badges = DB::table('cs_achievements')->where('cs_name', $name)
            ->where('day', '>=', Carbon::parse($day)->subDays(self::BADGE_HISTORY_DAYS)->toDateString())
            ->orderByDesc('day')->get(['day', 'code', 'count', 'message_idx']);

        return response()->json([
            'events' => $this->events($request, $from, $day),
            'target' => $target,
            'previous_record' => $record === null ? null : (int) $record,
            'badges' => $badges,
            'tuntas_done' => $this->tuntasDone($request, $day),
        ]);
    }

    /**
     * Kontak yang dikerjakan CS ini. Baris tanpa penanda penulis berasal dari desktop, jadi dianggap milik
     * CS pemegang ordernya. Follow Up EverPro belum ikut: halamannya belum ada di web.
     */
    private function events(Request $request, string $from, string $to): array
    {
        $user = $request->user();
        [$orders, $scope] = CsScope::orders($user);
        $local = fn (string $col, string $fmt) => "to_char({$col} AT TIME ZONE 'Asia/Jakarta', '{$fmt}')";
        $inRange = fn (string $col) => "{$col} >= ?::timestamp AT TIME ZONE 'Asia/Jakarta' AND {$col} < (?::date + 1)::timestamp AT TIME ZONE 'Asia/Jakarta'";
        $ts = 'YYYY-MM-DD HH24:MI:SS';
        $range = [$from, $to];
        $rows = [];

        $rows[] = DB::select(
            "SELECT 'manual' AS src, track_date AS day, {$local('created_at', $ts)} AS ts,
                    COALESCE('c' || customer_id, 'p' || NULLIF(customer_phone, ''), 'n' || lower(trim(customer_name))) AS k, status
               FROM daily_tracker WHERE user_id = ? AND track_date BETWEEN ? AND ?",
            [$user->id, ...$range]
        );
        foreach (['onboarding' => 'onboarding', 'follow_ups' => 'follow_up'] as $table => $src) {
            $rows[] = DB::select(
                "SELECT '{$src}' AS src, {$local('t.completed_at', 'YYYY-MM-DD')} AS day, {$local('t.completed_at', $ts)} AS ts,
                        'c' || t.customer_id AS k, t.contact_status AS status
                   FROM {$table} t JOIN orders o ON o.id = t.order_id
                  WHERE t.contact_status IS NOT NULL AND t.customer_id IS NOT NULL AND {$inRange('t.completed_at')}
                    AND (t.completed_by = ? OR (t.completed_by IS NULL AND {$orders}))",
                [...$range, $user->id, ...$scope]
            );
        }
        $rows[] = DB::select(
            "SELECT 'todo' AS src, {$local('tc.contacted_at', 'YYYY-MM-DD')} AS day, {$local('tc.contacted_at', $ts)} AS ts,
                    'c' || tc.customer_id AS k, tc.status
               FROM todo_customers tc JOIN todos td ON td.id = tc.todo_id
              WHERE tc.status IS NOT NULL AND tc.customer_id IS NOT NULL AND {$inRange('tc.contacted_at')}
                AND (tc.contacted_by = ? OR (tc.contacted_by IS NULL AND td.user_id = ?))",
            [...$range, $user->id, $user->id]
        );
        $rows[] = DB::select(
            "SELECT 'return_alert' AS src, {$local('ra.handled_at', 'YYYY-MM-DD')} AS day, {$local('ra.handled_at', $ts)} AS ts,
                    'c' || ra.customer_id AS k, 'komplain_retur' AS status
               FROM return_alerts ra JOIN orders o ON o.id = ra.order_id
              WHERE ra.customer_id IS NOT NULL AND {$inRange('ra.handled_at')}
                AND (ra.handled_by = ? OR (ra.handled_by IS NULL AND {$orders}))",
            [...$range, $user->id, ...$scope]
        );
        foreach (['cltv_contacts' => 'cltv', 'winback_contacts' => 'winback'] as $table => $src) {
            $rows[] = DB::select(
                "SELECT '{$src}' AS src, {$local('completed_at', 'YYYY-MM-DD')} AS day, {$local('completed_at', $ts)} AS ts,
                        'c' || customer_id AS k, contact_status AS status
                   FROM {$table}
                  WHERE status = 'sudah' AND contact_status IS NOT NULL AND completed_by = ? AND {$inRange('completed_at')}",
                [$user->id, ...$range]
            );
        }

        return array_merge(...$rows);
    }

    private function tuntasDone(Request $request, string $day): int
    {
        $user = $request->user();
        $total = 0;
        foreach (['onboarding', 'follow_ups'] as $table) {
            $total += DB::table($table)->whereIn('stage', [35, 39])->where('status', 'sudah')->where('completed_by', $user->id)
                ->whereRaw("to_char(completed_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') = ?", [$day])->count();
        }

        return $total;
    }

    public function saveTarget(Request $request): JsonResponse
    {
        $day = $this->validDay($request);
        $data = $request->validate([
            'targets' => ['required', 'array', 'size:5'], 'targets.*' => ['integer', 'min:0'],
            'basis' => ['required', 'string', 'max:30'], 'median' => ['nullable', 'numeric'], 'record' => ['nullable', 'integer'],
        ]);
        DB::table('cs_achievement_targets')->insertOrIgnore([
            'cs_name' => CsScope::name($request->user()), 'day' => $day, 'targets' => json_encode($data['targets']),
            'basis' => $data['basis'], 'median' => $data['median'] ?? null, 'record' => $data['record'] ?? null,
        ]);

        return response()->json(['ok' => true]);
    }

    public function store(Request $request): JsonResponse
    {
        $day = $this->validDay($request);
        $data = $request->validate([
            'code' => ['required', 'string', 'max:30'], 'count' => ['required', 'integer', 'min:0'], 'message_idx' => ['required', 'integer', 'min:0'],
        ]);
        $added = DB::table('cs_achievements')->insertOrIgnore([
            'cs_name' => CsScope::name($request->user()), 'day' => $day, 'code' => $data['code'], 'count' => $data['count'],
            'message_idx' => $data['message_idx'], 'reached_at' => now()->format('Y-m-d H:i:s'),
        ]);

        return response()->json(['added' => $added > 0]);
    }
}
