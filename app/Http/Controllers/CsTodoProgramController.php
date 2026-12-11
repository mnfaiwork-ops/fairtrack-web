<?php

namespace App\Http\Controllers;

use App\Cs\CsScope;
use App\TodoProgram\CustomerGreetingFormatter;
use App\TodoProgram\OrderAttribution;
use App\TodoProgram\TodoProgramSupport;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Endpoint CS untuk To Do Program (khusus web, T14 + T15).
 * Seluruh query dibatasi ke todo milik user yang login (t.user_id = $user->id) dan brand_scope CS.
 */
class CsTodoProgramController extends Controller
{
    private const MAX_PER_PAGE = 50;

    private const MAX_HISTORY_PER_PAGE = 20;

    private const ACTIVE_TABS = ['hari', 'belum', 'due', 'replied', 'waiting', 'done'];

    private const DEAD_CATEGORIES = [
        'produk_nggak_cocok', 'purging_parah', 'pindah_brand',
        'nggak_ada_respon', 'pindah_marketplace', 'lainnya',
    ];

    /** Predikat SQL tunggal untuk "perlu hari ini" (belum + Pesan 2 jatuh tempo + dibalas). */
    private static function needsTodayPredicate(string $alias = ''): string
    {
        $p = $alias !== '' ? "{$alias}." : '';

        return "(COALESCE({$p}flow_status, 'belum') = 'belum'
            OR ({$p}flow_status = 'p1_sent' AND {$p}next_due_on IS NOT NULL AND {$p}next_due_on <= ?)
            OR {$p}flow_status = 'replied')";
    }

    /** Daftar program aktif milik CS + needs_today, not_started, dan history_total. */
    public function index(Request $request): JsonResponse
    {
        $user = $request->user();
        $brand = $user->role === 'cs' && $user->brand_scope
            ? $user->brand_scope
            : $request->query('brand');
        $validBrand = ($brand && in_array($brand, ['amura', 'reglow'], true)) ? $brand : null;

        $historyQuery = DB::table('todo_programs as p')
            ->join('todos as t', function ($join) use ($user) {
                $join->on('t.program_id', '=', 'p.id')
                    ->where('t.user_id', '=', $user->id);
            })
            ->where('p.status', 'selesai');
        if ($validBrand) {
            $historyQuery->where('p.brand', $validBrand);
        }
        $historyTotal = (int) $historyQuery->count();

        $query = DB::table('todo_programs as p')
            ->join('todos as t', function ($join) use ($user) {
                $join->on('t.program_id', '=', 'p.id')
                    ->where('t.user_id', '=', $user->id);
            })
            ->where('p.status', 'aktif');
        if ($validBrand) {
            $query->where('p.brand', $validBrand);
        }

        $programs = $query
            ->selectRaw("p.id, p.brand, p.name, p.description, p.sop, p.source,
                p.starts_on, COALESCE(NULLIF(t.deadline, ''), p.deadline::text) AS deadline, p.status,
                to_char(p.closed_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS closed_at,
                to_char(p.created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS created_at,
                t.id AS todo_id")
            ->get();

        if ($programs->isEmpty()) {
            return response()->json(['programs' => [], 'history_total' => $historyTotal]);
        }

        $programIds = $programs->pluck('id')->all();
        $todoIds = $programs->pluck('todo_id')->all();
        $today = TodoProgramSupport::todayWib();

        $stepsByProgram = DB::table('todo_program_steps')
            ->whereIn('program_id', $programIds)
            ->orderBy('step_no')
            ->get(['program_id', 'step_no', 'label', 'offset_days'])
            ->groupBy('program_id');

        $statusesByProgram = DB::table('todo_program_statuses')
            ->whereIn('program_id', $programIds)
            ->orderBy('sort')
            ->get(['program_id', 'key', 'label', 'sort', 'is_terminal'])
            ->groupBy('program_id');

        $needsTodaySql = self::needsTodayPredicate();

        // Satu query agregat untuk progres semua program aktif CS ini.
        $statsRows = DB::table('todo_customers')
            ->whereIn('todo_id', $todoIds)
            ->selectRaw("todo_id,
                count(*) AS total,
                count(*) FILTER (WHERE COALESCE(flow_status, 'belum') <> 'belum') AS contacted,
                count(*) FILTER (WHERE flow_status = 'replied') AS replied,
                count(*) FILTER (WHERE flow_status IN ('replied', 'reordered')) AS replied_any,
                count(*) FILTER (WHERE flow_status = 'reordered') AS reordered,
                count(*) FILTER (WHERE COALESCE(flow_status, 'belum') = 'belum') AS needs_unsent,
                count(*) FILTER (WHERE flow_status = 'p1_sent' AND next_due_on IS NOT NULL AND next_due_on <= ?) AS due_today,
                count(*) FILTER (WHERE {$needsTodaySql}) AS needs_today", [$today, $today])
            ->groupBy('todo_id')
            ->get()
            ->keyBy('todo_id');

        $result = $programs->map(function ($p) use ($stepsByProgram, $statusesByProgram, $statsRows, $today) {
            $s = $statsRows->get($p->todo_id);
            $needsToday = (int) ($s->needs_today ?? 0);
            $notStarted = $p->starts_on !== null && (string) $p->starts_on > $today;

            return [
                'id' => (int) $p->id,
                'todo_id' => (int) $p->todo_id,
                'brand' => $p->brand,
                'name' => $p->name,
                'description' => $p->description,
                'sop' => $p->sop,
                'source' => $p->source,
                'starts_on' => $p->starts_on,
                'deadline' => $p->deadline,
                'status' => $p->status,
                'closed_at' => $p->closed_at,
                'created_at' => $p->created_at,
                'needs_today' => $needsToday,
                'needs_unsent' => (int) ($s->needs_unsent ?? 0),
                'needs_due' => (int) ($s->due_today ?? 0),
                'needs_replied' => (int) ($s->replied ?? 0),
                'not_started' => $notStarted,
                'steps' => ($stepsByProgram->get($p->id) ?? collect())->map(fn ($st) => [
                    'step_no' => (int) $st->step_no,
                    'label' => $st->label,
                    'offset_days' => (int) $st->offset_days,
                ])->values()->all(),
                'statuses' => ($statusesByProgram->get($p->id) ?? collect())->map(fn ($st) => [
                    'key' => $st->key,
                    'label' => $st->label,
                    'sort' => (int) $st->sort,
                    'is_terminal' => (bool) $st->is_terminal,
                ])->values()->all(),
                'progress' => [
                    'total' => (int) ($s->total ?? 0),
                    'contacted' => (int) ($s->contacted ?? 0),
                    'replied' => (int) ($s->replied ?? 0),
                    'replied_any' => (int) ($s->replied_any ?? 0),
                    'reordered' => (int) ($s->reordered ?? 0),
                    'due_today' => (int) ($s->due_today ?? 0),
                ],
            ];
        })->values()->all();

        // Urutan: not_started di bawah; sisanya needs_today terbanyak, deadline terdekat (NULL di akhir), id ASC.
        usort($result, function (array $a, array $b): int {
            if ($a['not_started'] !== $b['not_started']) {
                return $a['not_started'] ? 1 : -1;
            }
            if ($a['needs_today'] !== $b['needs_today']) {
                return $b['needs_today'] <=> $a['needs_today'];
            }
            $da = $a['deadline'];
            $db = $b['deadline'];
            if ($da !== $db) {
                if ($da === null) {
                    return 1;
                }
                if ($db === null) {
                    return -1;
                }

                return strcmp($da, $db);
            }

            return $a['id'] <=> $b['id'];
        });

        return response()->json([
            'programs' => $result,
            'history_total' => $historyTotal,
        ]);
    }

    /**
     * Ringkasan hub To Do CS: jumlah customer yang dichat hari ini, order lagi periode berjalan
     * dibanding periode yang sama bulan lalu, dan patokan persen balasan dari program selesai.
     * Order dihitung dengan aturan atribusi yang sama dengan Riwayat (OrderAttribution), dibatasi todo milik CS ini.
     */
    public function insights(Request $request): JsonResponse
    {
        $user = $request->user();
        $brand = $user->role === 'cs' && $user->brand_scope
            ? $user->brand_scope
            : $request->query('brand');
        $validBrand = ($brand && in_array($brand, ['amura', 'reglow'], true)) ? $brand : null;
        $brandSql = $validBrand ? 'AND p.brand = ?' : '';
        $brandArgs = $validBrand ? [$validBrand] : [];

        $now = Carbon::now('Asia/Jakarta');
        $today = $now->toDateString();
        $curFrom = $now->copy()->startOfMonth();
        $prevFrom = $curFrom->copy()->subMonthNoOverflow();
        $prevEndFull = $prevFrom->copy()->endOfMonth();
        $prevTo = $prevFrom->copy()->addDays($now->day - 1);
        if ($prevTo->greaterThan($prevEndFull)) {
            $prevTo = $prevEndFull->copy()->startOfDay();
        }
        // Batas atas eksklusif (hari berikutnya 00:00 WIB), dibandingkan dengan order_at WIB.
        $curEnd = $now->copy()->startOfDay()->addDay()->format('Y-m-d H:i:s');
        $prevEnd = $prevTo->copy()->startOfDay()->addDay()->format('Y-m-d H:i:s');
        $prevFullEnd = $prevEndFull->copy()->startOfDay()->addDay()->format('Y-m-d H:i:s');
        $curStart = $curFrom->format('Y-m-d H:i:s');
        $prevStart = $prevFrom->format('Y-m-d H:i:s');

        $chatted = DB::selectOne(
            "SELECT count(DISTINCT e.todo_customer_id) AS n
            FROM todo_customer_events e
            JOIN todo_customers tc ON tc.id = e.todo_customer_id
            JOIN todos t ON t.id = tc.todo_id
            JOIN todo_programs p ON p.id = t.program_id
            WHERE t.user_id = ? AND e.kind = 'sent'
              AND (e.created_at AT TIME ZONE 'Asia/Jakarta')::date = ?::date {$brandSql}",
            [$user->id, $today, ...$brandArgs]
        );

        $rev = OrderAttribution::REVENUE_EXPR;
        $valid = OrderAttribution::VALID_ORDER_WHERE;
        $orderAtWib = "(o.order_at AT TIME ZONE 'Asia/Jakarta')";
        $win = fn (string $a, string $b) => "{$orderAtWib} >= '{$a}'::timestamp AND {$orderAtWib} < '{$b}'::timestamp";
        $cur = $win($curStart, $curEnd);
        $prev = $win($prevStart, $prevEnd);
        $prevFull = $win($prevStart, $prevFullEnd);

        $orders = DB::selectOne(
            "WITH first_sent AS (
                SELECT tc.id AS tc_id, tc.customer_id, p.brand,
                       LEAST(90, GREATEST(1, COALESCE(p.attribution_days, 14))) AS attr_days,
                       min(e.created_at) AS sent_at
                FROM todo_customers tc
                JOIN todos t ON t.id = tc.todo_id
                JOIN todo_programs p ON p.id = t.program_id
                JOIN todo_customer_events e ON e.todo_customer_id = tc.id AND e.kind = 'sent'
                WHERE t.user_id = ? {$brandSql}
                GROUP BY tc.id, tc.customer_id, p.brand, p.attribution_days
            ), hits AS (
                SELECT DISTINCT o.id, fs.customer_id, o.order_at, {$rev} AS revenue
                FROM first_sent fs
                JOIN orders o ON o.customer_id = fs.customer_id AND o.brand = fs.brand
                WHERE {$valid}
                  AND o.order_at > fs.sent_at
                  AND o.order_at <= fs.sent_at + (fs.attr_days * interval '1 day')
                  AND {$orderAtWib} >= '{$prevStart}'::timestamp
            )
            SELECT
                count(DISTINCT customer_id) FILTER (WHERE {$cur}) AS cur_customers,
                COALESCE(sum(revenue) FILTER (WHERE {$cur}), 0) AS cur_gmv,
                count(DISTINCT customer_id) FILTER (WHERE {$prev}) AS prev_customers,
                COALESCE(sum(revenue) FILTER (WHERE {$prev}), 0) AS prev_gmv,
                count(DISTINCT customer_id) FILTER (WHERE {$prevFull}) AS prev_full_customers,
                COALESCE(sum(revenue) FILTER (WHERE {$prevFull}), 0) AS prev_full_gmv
            FROM hits o",
            [$user->id, ...$brandArgs]
        );

        $bench = DB::select(
            "SELECT p.id,
                count(*) FILTER (WHERE COALESCE(tc.flow_status, 'belum') <> 'belum') AS contacted,
                count(*) FILTER (WHERE tc.flow_status IN ('replied', 'reordered')) AS replied
            FROM todo_programs p
            JOIN todos t ON t.program_id = p.id AND t.user_id = ?
            JOIN todo_customers tc ON tc.todo_id = t.id
            WHERE p.status = 'selesai' {$brandSql}
            GROUP BY p.id",
            [$user->id, ...$brandArgs]
        );
        $pcts = [];
        foreach ($bench as $b) {
            if ((int) $b->contacted > 0) {
                $pcts[] = (int) round(((int) $b->replied / (int) $b->contacted) * 100);
            }
        }

        return response()->json([
            'today' => $today,
            'chatted_today' => (int) ($chatted->n ?? 0),
            'reorder' => [
                'current' => [
                    'from' => $curFrom->toDateString(), 'to' => $today,
                    'customers' => (int) $orders->cur_customers, 'gmv' => round((float) $orders->cur_gmv),
                ],
                'previous' => [
                    'from' => $prevFrom->toDateString(), 'to' => $prevTo->toDateString(),
                    'customers' => (int) $orders->prev_customers, 'gmv' => round((float) $orders->prev_gmv),
                ],
                'previous_full' => [
                    'from' => $prevFrom->toDateString(), 'to' => $prevEndFull->toDateString(),
                    'customers' => (int) $orders->prev_full_customers, 'gmv' => round((float) $orders->prev_full_gmv),
                ],
            ],
            'reply_benchmark' => $pcts === [] ? null : [
                'programs' => count($pcts),
                'avg_pct' => (int) round(array_sum($pcts) / count($pcts)),
                'min_pct' => min($pcts),
                'max_pct' => max($pcts),
            ],
        ]);
    }

    /** Daftar program riwayat (status selesai) milik CS, berpaging maks 20, read-only. */
    public function history(Request $request): JsonResponse
    {
        $user = $request->user();
        $brand = $user->role === 'cs' && $user->brand_scope
            ? $user->brand_scope
            : $request->query('brand');
        $validBrand = ($brand && in_array($brand, ['amura', 'reglow'], true)) ? $brand : null;

        $page = max(1, (int) $request->query('page', 1));
        $perPage = min(self::MAX_HISTORY_PER_PAGE, max(1, (int) $request->query('per_page', self::MAX_HISTORY_PER_PAGE)));
        $q = trim((string) $request->query('q', ''));

        $base = DB::table('todo_programs as p')
            ->join('todos as t', function ($join) use ($user) {
                $join->on('t.program_id', '=', 'p.id')
                    ->where('t.user_id', '=', $user->id);
            })
            ->where('p.status', 'selesai');

        if ($validBrand) {
            $base->where('p.brand', $validBrand);
        }
        if ($q !== '') {
            $like = '%'.addcslashes($q, '\\%_').'%';
            $base->where('p.name', 'ILIKE', $like);
        }

        $total = (int) (clone $base)->count();
        $lastPage = max(1, (int) ceil($total / $perPage));
        $offset = ($page - 1) * $perPage;

        $programs = $base
            ->selectRaw("p.id, p.name, p.brand, p.description, p.sop, p.starts_on, COALESCE(NULLIF(t.deadline, ''), p.deadline::text) AS deadline, p.status,
                to_char(p.closed_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS closed_at,
                t.id AS todo_id")
            ->orderByRaw('p.closed_at DESC NULLS LAST, p.id DESC')
            ->limit($perPage)
            ->offset($offset)
            ->get();

        if ($programs->isEmpty()) {
            return response()->json([
                'programs' => [],
                'page' => $page,
                'per_page' => $perPage,
                'total' => $total,
                'last_page' => $lastPage,
            ]);
        }

        $todoIds = $programs->pluck('todo_id')->map(fn ($v) => (int) $v)->all();

        // Satu query agregat untuk hitungan per todo + satu query agregat read-only untuk reorder_gmv.
        $statsRows = DB::table('todo_customers')
            ->whereIn('todo_id', $todoIds)
            ->selectRaw("todo_id,
                count(*) AS total,
                count(*) FILTER (WHERE COALESCE(flow_status, 'belum') <> 'belum') AS contacted,
                count(*) FILTER (WHERE flow_status IN ('replied', 'reordered')) AS replied,
                count(*) FILTER (WHERE flow_status = 'reordered') AS reordered")
            ->groupBy('todo_id')
            ->get()
            ->keyBy('todo_id');

        $gmvByTodo = OrderAttribution::statsByTodoIds($todoIds);

        $rows = $programs->map(function ($p) use ($statsRows, $gmvByTodo) {
            $s = $statsRows->get($p->todo_id);
            $tid = (int) $p->todo_id;

            return [
                'id' => (int) $p->id,
                'todo_id' => $tid,
                'name' => $p->name,
                'brand' => $p->brand,
                'description' => $p->description,
                'sop' => $p->sop,
                'starts_on' => $p->starts_on,
                'deadline' => $p->deadline,
                'status' => $p->status,
                'closed_at' => $p->closed_at,
                'total' => (int) ($s->total ?? 0),
                'contacted' => (int) ($s->contacted ?? 0),
                'replied' => (int) ($s->replied ?? 0),
                'reordered' => (int) ($s->reordered ?? 0),
                'reorder_gmv' => (float) ($gmvByTodo[$tid]['revenue'] ?? 0),
                // Customer yang order dalam masa atribusi (sumber sama dengan reorder_gmv).
                'reorder_customers' => (int) ($gmvByTodo[$tid]['customers'] ?? 0),
            ];
        })->values()->all();

        return response()->json([
            'programs' => $rows,
            'page' => $page,
            'per_page' => $perPage,
            'total' => $total,
            'last_page' => $lastPage,
        ]);
    }

    /** Antrian berpaging (maks 50 per halaman) + hitungan per tab dalam satu query agregat. */
    public function queue(Request $request, int $program): JsonResponse
    {
        $todo = $this->ownedProgramTodo($request, $program);

        $page = max(1, (int) $request->query('page', 1));
        $perPage = min(self::MAX_PER_PAGE, max(1, (int) $request->query('per_page', self::MAX_PER_PAGE)));
        $today = TodoProgramSupport::todayWib();

        $statuses = DB::table('todo_program_statuses')
            ->where('program_id', $program)
            ->orderBy('sort')
            ->get(['key', 'label', 'sort', 'is_terminal']);
        $terminalKeys = $statuses->where('is_terminal', true)->pluck('key')->values()->all()
            ?: ['reordered', 'no_response', 'dead'];

        if ($todo->status === 'selesai') {
            return $this->closedProgramQueue($request, $todo, $statuses, $terminalKeys, $page, $perPage);
        }

        $tab = (string) $request->query('tab', 'hari');
        if (! in_array($tab, self::ACTIVE_TABS, true)) {
            $tab = 'hari';
        }

        $termMarks = implode(',', array_fill(0, count($terminalKeys), '?'));
        $needsTodaySql = self::needsTodayPredicate();

        // Hitungan semua tab dalam satu query agregat.
        $aggSql = "SELECT
                count(*) AS total_all,
                count(*) FILTER (WHERE COALESCE(flow_status, 'belum') = 'belum') AS belum,
                count(*) FILTER (WHERE flow_status = 'p1_sent' AND next_due_on IS NOT NULL AND next_due_on <= ?) AS due,
                count(*) FILTER (WHERE flow_status = 'replied') AS replied,
                count(*) FILTER (WHERE (flow_status = 'p1_sent' AND (next_due_on IS NULL OR next_due_on > ?)) OR flow_status = 'p2_sent') AS waiting,
                count(*) FILTER (WHERE flow_status IN ({$termMarks})) AS done,
                count(*) FILTER (WHERE COALESCE(flow_status, 'belum') <> 'belum') AS contacted,
                count(*) FILTER (WHERE flow_status = 'reordered') AS reordered,
                count(*) FILTER (WHERE {$needsTodaySql}) AS hari
            FROM todo_customers
            WHERE todo_id = ?";

        $agg = DB::selectOne($aggSql, [$today, $today, ...$terminalKeys, $today, $todo->id]);

        $counts = [
            'hari' => (int) $agg->hari,
            'belum' => (int) $agg->belum,
            'due' => (int) $agg->due,
            'replied' => (int) $agg->replied,
            'waiting' => (int) $agg->waiting,
            'done' => (int) $agg->done,
            'total' => (int) $agg->total_all,
            'contacted' => (int) $agg->contacted,
            'reordered' => (int) $agg->reordered,
        ];

        $total = $counts[$tab];
        $lastPage = max(1, (int) ceil($total / $perPage));
        $offset = ($page - 1) * $perPage;

        $search = trim((string) $request->query('q', ''));

        $q = DB::table('todo_customers as tc')
            ->join('customers as c', 'c.id', '=', 'tc.customer_id')
            ->where('tc.todo_id', $todo->id);

        if ($search !== '') {
            $escaped = str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $search);
            $like = '%'.$escaped.'%';
            $digits = preg_replace('/\D+/', '', $search);
            $q->where(function ($sub) use ($like, $digits) {
                $sub->where('c.customer_name', 'ILIKE', $like)
                    ->orWhere('c.customer_phone', 'ILIKE', $like);
                if ($digits !== '' && strlen($digits) <= 6) {
                    $sub->orWhere('tc.sort_order', (int) $digits);
                }
            });
        }

        switch ($tab) {
            case 'belum':
                $q->whereRaw("COALESCE(tc.flow_status, 'belum') = 'belum'");
                $q->orderByRaw('tc.sort_order ASC NULLS LAST, tc.id ASC');
                break;
            case 'due':
                $q->where('tc.flow_status', 'p1_sent')
                    ->whereNotNull('tc.next_due_on')
                    ->where('tc.next_due_on', '<=', $today);
                $q->orderByRaw('tc.sort_order ASC NULLS LAST, tc.id ASC');
                break;
            case 'replied':
                $q->where('tc.flow_status', 'replied');
                $q->orderByRaw('tc.sort_order ASC NULLS LAST, tc.id ASC');
                break;
            case 'waiting':
                $q->where(function ($sub) use ($today) {
                    $sub->where(function ($s1) use ($today) {
                        $s1->where('tc.flow_status', 'p1_sent')
                            ->where(function ($s2) use ($today) {
                                $s2->whereNull('tc.next_due_on')->orWhere('tc.next_due_on', '>', $today);
                            });
                    })->orWhere('tc.flow_status', 'p2_sent');
                });
                $q->orderByRaw('tc.sort_order ASC NULLS LAST, tc.id ASC');
                break;
            case 'done':
                $q->whereIn('tc.flow_status', $terminalKeys);
                $q->orderByRaw('tc.sort_order ASC NULLS LAST, tc.id ASC');
                break;
            case 'hari':
            default:
                $q->whereRaw(self::needsTodayPredicate('tc'), [$today]);
                $q->orderByRaw(
                    "CASE
                        WHEN tc.flow_status = 'p1_sent' AND tc.next_due_on IS NOT NULL AND tc.next_due_on <= ? THEN 1
                        WHEN tc.flow_status = 'replied' THEN 2
                        ELSE 3
                    END ASC, tc.sort_order ASC NULLS LAST, tc.id ASC",
                    [$today]
                );
                break;
        }

        $total = $search !== '' ? (clone $q)->count() : ($counts[$tab] ?? 0);
        $lastPage = max(1, (int) ceil($total / $perPage));
        $offset = ($page - 1) * $perPage;

        $rawRows = $q
            ->selectRaw("tc.id, tc.todo_id, tc.customer_id, tc.sort_order, tc.context,
                tc.script_code, COALESCE(tc.flow_status, 'belum') AS flow_status,
                tc.next_step_no, tc.next_due_on, tc.customer_reply, tc.cs_note,
                to_char(tc.contacted_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS contacted_at,
                c.customer_name, c.customer_phone, c.rfm_segment")
            ->limit($perPage)
            ->offset($offset)
            ->get();

        $rows = $rawRows->map(function ($r) use ($today) {
            $ctx = is_string($r->context) ? (json_decode($r->context, true) ?: []) : (array) ($r->context ?? []);
            if (empty($ctx['flag'])) {
                $fmt = CustomerGreetingFormatter::format($r->customer_name);
                if ($fmt['flag']) {
                    $ctx['flag'] = $fmt['flag'];
                }
            }
            $isDue = $r->flow_status === 'p1_sent' && $r->next_due_on !== null && $r->next_due_on <= $today;
            $isOverdue = $r->flow_status === 'p1_sent' && $r->next_due_on !== null && $r->next_due_on < $today;

            return [
                'id' => (int) $r->id,
                'todo_id' => (int) $r->todo_id,
                'customer_id' => (int) $r->customer_id,
                'sort_order' => $r->sort_order !== null ? (int) $r->sort_order : null,
                'customer_name' => $r->customer_name,
                'customer_phone' => $r->customer_phone,
                'rfm_segment' => $r->rfm_segment,
                'context' => $ctx,
                'script_code' => $r->script_code,
                'flow_status' => $r->flow_status,
                'next_step_no' => $r->next_step_no !== null ? (int) $r->next_step_no : null,
                'next_due_on' => $r->next_due_on,
                'customer_reply' => $r->customer_reply,
                'cs_note' => $r->cs_note,
                'contacted_at' => $r->contacted_at,
                'is_due' => $isDue,
                'is_overdue' => $isOverdue,
            ];
        })->values()->all();

        return response()->json([
            'program_status' => $todo->status,
            'rows' => $rows,
            'page' => $page,
            'per_page' => $perPage,
            'total' => $total,
            'last_page' => $lastPage,
            'counts' => $counts,
        ]);
    }

    /** Antrian khusus program riwayat (status selesai): tab riwayat, kolom pesan terakhir & omzet order lagi. */
    private function closedProgramQueue(Request $request, object $todo, $statuses, array $terminalKeys, int $page, int $perPage): JsonResponse
    {
        $tab = (string) $request->query('tab', 'semua');
        if (in_array($tab, ['hari', 'due', 'waiting'], true)) {
            abort(422, 'Tab ini tidak tersedia untuk program yang sudah selesai.');
        }

        $allowedTabs = ['semua', 'replied', 'belum', ...array_map(fn ($k) => "final:{$k}", $terminalKeys)];
        if (! in_array($tab, $allowedTabs, true)) {
            $tab = 'semua';
        }

        // Satu query agregat untuk counts semua tab riwayat.
        $filterParts = [
            "count(*) AS semua",
            "count(*) FILTER (WHERE flow_status = 'replied') AS replied",
            "count(*) FILTER (WHERE COALESCE(flow_status, 'belum') = 'belum') AS belum",
            "count(*) FILTER (WHERE COALESCE(flow_status, 'belum') <> 'belum') AS contacted",
            "count(*) FILTER (WHERE flow_status = 'reordered') AS reordered",
        ];
        $bindings = [];
        foreach ($terminalKeys as $i => $key) {
            $filterParts[] = "count(*) FILTER (WHERE flow_status = ?) AS term_{$i}";
            $bindings[] = $key;
        }
        $bindings[] = $todo->id;

        $agg = DB::selectOne('SELECT '.implode(', ', $filterParts).' FROM todo_customers WHERE todo_id = ?', $bindings);

        $counts = [
            'semua' => (int) $agg->semua,
            'replied' => (int) $agg->replied,
            'belum' => (int) $agg->belum,
            'total' => (int) $agg->semua,
            'contacted' => (int) $agg->contacted,
            'reordered' => (int) $agg->reordered,
        ];
        foreach ($terminalKeys as $i => $key) {
            $col = "term_{$i}";
            $counts["final:{$key}"] = (int) $agg->{$col};
        }

        $total = $counts[$tab] ?? 0;
        $lastPage = max(1, (int) ceil($total / $perPage));
        $offset = ($page - 1) * $perPage;

        $search = trim((string) $request->query('q', ''));

        $q = DB::table('todo_customers as tc')
            ->join('customers as c', 'c.id', '=', 'tc.customer_id')
            ->where('tc.todo_id', $todo->id);

        if ($search !== '') {
            $escaped = str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $search);
            $like = '%'.$escaped.'%';
            $digits = preg_replace('/\D+/', '', $search);
            $q->where(function ($sub) use ($like, $digits) {
                $sub->where('c.customer_name', 'ILIKE', $like)
                    ->orWhere('c.customer_phone', 'ILIKE', $like);
                if ($digits !== '' && strlen($digits) <= 6) {
                    $sub->orWhere('tc.sort_order', (int) $digits);
                }
            });
        }

        if ($tab === 'replied') {
            $q->where('tc.flow_status', 'replied');
        } elseif ($tab === 'belum') {
            $q->whereRaw("COALESCE(tc.flow_status, 'belum') = 'belum'");
        } elseif (str_starts_with($tab, 'final:')) {
            $q->where('tc.flow_status', substr($tab, 6));
        }

        $total = $search !== '' ? (clone $q)->count() : ($counts[$tab] ?? 0);
        $lastPage = max(1, (int) ceil($total / $perPage));
        $offset = ($page - 1) * $perPage;

        $rawRows = $q
            ->selectRaw("tc.id, tc.todo_id, tc.customer_id, tc.sort_order, tc.context,
                tc.script_code, COALESCE(tc.flow_status, 'belum') AS flow_status,
                tc.next_step_no, tc.next_due_on, tc.customer_reply, tc.cs_note,
                to_char(tc.contacted_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS contacted_at,
                c.customer_name, c.customer_phone, c.rfm_segment")
            ->orderByRaw('tc.sort_order ASC NULLS LAST, tc.id ASC')
            ->limit($perPage)
            ->offset($offset)
            ->get();

        $tcIds = $rawRows->pluck('id')->map(fn ($v) => (int) $v)->all();

        // Batch query pesan terakhir (sent event) & omzet order lagi untuk maks 50 baris di halaman ini.
        $lastSentByTc = [];
        if ($tcIds !== []) {
            $marks = implode(',', array_fill(0, count($tcIds), '?'));
            $sentRows = DB::select(
                "SELECT DISTINCT ON (e.todo_customer_id)
                        e.todo_customer_id, e.step_no,
                        COALESCE(s.label, CASE WHEN e.step_no IS NOT NULL THEN 'Pesan ' || e.step_no ELSE 'Pesan' END) AS step_label,
                        to_char(e.created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS sent_at
                 FROM todo_customer_events e
                 LEFT JOIN todo_program_steps s ON s.program_id = ? AND s.step_no = e.step_no
                 WHERE e.todo_customer_id IN ({$marks}) AND e.kind = 'sent'
                 ORDER BY e.todo_customer_id, e.created_at DESC, e.id DESC",
                [$todo->program_id, ...$tcIds]
            );
            foreach ($sentRows as $sr) {
                $lastSentByTc[(int) $sr->todo_customer_id] = [
                    'label' => $sr->step_label,
                    'sent_at' => $sr->sent_at,
                ];
            }
        }

        $gmvByTc = OrderAttribution::revenueByTodoCustomerIds($tcIds);
        $programGmv = OrderAttribution::revenueByTodoIds([(int) $todo->id]);

        $rows = $rawRows->map(function ($r) use ($lastSentByTc, $gmvByTc) {
            $id = (int) $r->id;
            $ctx = is_string($r->context) ? (json_decode($r->context, true) ?: []) : (array) ($r->context ?? []);
            $sent = $lastSentByTc[$id] ?? null;

            return [
                'id' => $id,
                'todo_id' => (int) $r->todo_id,
                'customer_id' => (int) $r->customer_id,
                'sort_order' => $r->sort_order !== null ? (int) $r->sort_order : null,
                'customer_name' => $r->customer_name,
                'customer_phone' => $r->customer_phone,
                'rfm_segment' => $r->rfm_segment,
                'context' => $ctx,
                'script_code' => $r->script_code,
                'flow_status' => $r->flow_status,
                'next_step_no' => null,
                'next_due_on' => null,
                'customer_reply' => $r->customer_reply,
                'cs_note' => $r->cs_note,
                'contacted_at' => $r->contacted_at,
                'is_due' => false,
                'is_overdue' => false,
                'last_step_label' => $sent['label'] ?? null,
                'last_sent_at' => $sent['sent_at'] ?? null,
                'reorder_gmv' => $gmvByTc[$id] ?? null,
            ];
        })->values()->all();

        $programMeta = DB::table('todo_programs')
            ->where('id', $todo->program_id)
            ->selectRaw("id, brand, name, description, sop, starts_on, deadline, status,
                to_char(closed_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS closed_at")
            ->first();

        return response()->json([
            'program_status' => 'selesai',
            'program' => $programMeta ? [
                'id' => (int) $programMeta->id,
                'brand' => $programMeta->brand,
                'name' => $programMeta->name,
                'description' => $programMeta->description,
                'sop' => $programMeta->sop,
                'starts_on' => $programMeta->starts_on,
                'deadline' => $todo->deadline ?? $programMeta->deadline,
                'status' => $programMeta->status,
                'closed_at' => $programMeta->closed_at,
                'statuses' => $statuses->map(fn ($st) => [
                    'key' => $st->key,
                    'label' => $st->label,
                    'sort' => (int) $st->sort,
                    'is_terminal' => (bool) $st->is_terminal,
                ])->values()->all(),
                'reorder_gmv' => (float) ($programGmv[(int) $todo->id] ?? 0),
            ] : null,
            'rows' => $rows,
            'page' => $page,
            'per_page' => $perPage,
            'total' => $total,
            'last_page' => $lastPage,
            'counts' => $counts,
        ]);
    }

    /** Detail satu customer: konteks order, naskah terisi nama, dan riwayat event. */
    public function showCustomer(Request $request, int $program, int $todoCustomer): JsonResponse
    {
        $todo = $this->ownedProgramTodo($request, $program);
        $row = DB::table('todo_customers as tc')
            ->join('customers as c', 'c.id', '=', 'tc.customer_id')
            ->where('tc.id', $todoCustomer)
            ->where('tc.todo_id', $todo->id)
            ->selectRaw("tc.id, tc.todo_id, tc.customer_id, tc.sort_order, tc.context, tc.note,
                tc.script_code, COALESCE(tc.flow_status, 'belum') AS flow_status,
                tc.next_step_no, tc.next_due_on, tc.customer_reply, tc.cs_note,
                to_char(tc.contacted_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS contacted_at,
                c.customer_name, c.customer_phone, c.customer_address, c.customer_district, c.rfm_segment, c.total_orders")
            ->first();

        abort_unless($row, 404);

        $today = TodoProgramSupport::todayWib();
        $csName = CsScope::name($request->user());
        $ctx = is_string($row->context) ? (json_decode($row->context, true) ?: []) : (array) ($row->context ?? []);
        if (empty($ctx['flag'])) {
            $fmt = CustomerGreetingFormatter::format($row->customer_name);
            if ($fmt['flag']) {
                $ctx['flag'] = $fmt['flag'];
            }
        }

        $programSteps = DB::table('todo_program_steps')
            ->where('program_id', $program)
            ->orderBy('step_no')
            ->get(['step_no', 'label', 'offset_days']);

        $scriptsByStep = [];
        if ($row->script_code) {
            $scriptsByStep = DB::table('todo_program_scripts')
                ->where('program_id', $program)
                ->where('code', $row->script_code)
                ->get(['step_no', 'angle', 'body'])
                ->keyBy('step_no')
                ->all();
        }

        $events = DB::table('todo_customer_events as e')
            ->leftJoin('users as u', 'u.id', '=', 'e.created_by')
            ->where('e.todo_customer_id', $row->id)
            ->selectRaw("e.id, e.step_no, e.kind, e.flow_status, e.channel, e.body,
                COALESCE(u.display_name, u.username) AS created_by_name,
                to_char(e.created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS created_at")
            ->orderByDesc('e.created_at')
            ->orderByDesc('e.id')
            ->get();

        $sentAtByStep = [];
        foreach ($events as $ev) {
            if ($ev->kind === 'sent' && $ev->step_no !== null && ! isset($sentAtByStep[$ev->step_no])) {
                $sentAtByStep[$ev->step_no] = $ev->created_at;
            }
        }

        $steps = $programSteps->map(function ($st) use ($scriptsByStep, $row, $csName, $sentAtByStep) {
            $script = $scriptsByStep[$st->step_no] ?? null;
            if ($script) {
                $body = TodoProgramSupport::renderScript($script->body, $row->customer_name, $csName);
            } else {
                $body = TodoProgramSupport::messageFromNote($row->note, (int) $st->step_no);
            }

            return [
                'step_no' => (int) $st->step_no,
                'label' => $st->label,
                'offset_days' => (int) $st->offset_days,
                'script_code' => $row->script_code,
                'angle' => $script->angle ?? null,
                'body' => $body,
                'sent_at' => $sentAtByStep[$st->step_no] ?? null,
            ];
        })->values()->all();

        $isDue = $todo->status === 'aktif'
            && $row->flow_status === 'p1_sent'
            && $row->next_due_on !== null
            && $row->next_due_on <= $today;

        return response()->json([
            'customer' => [
                'id' => (int) $row->id,
                'todo_id' => (int) $row->todo_id,
                'customer_id' => (int) $row->customer_id,
                'sort_order' => $row->sort_order !== null ? (int) $row->sort_order : null,
                'customer_name' => $row->customer_name,
                'customer_phone' => $row->customer_phone,
                'customer_address' => $row->customer_address,
                'customer_district' => $row->customer_district,
                'rfm_segment' => $row->rfm_segment,
                'total_orders' => $row->total_orders !== null ? (int) $row->total_orders : null,
                'context' => $ctx,
                'script_code' => $row->script_code,
                'flow_status' => $row->flow_status,
                'next_step_no' => $row->next_step_no !== null ? (int) $row->next_step_no : null,
                'next_due_on' => $row->next_due_on,
                'customer_reply' => $row->customer_reply,
                'cs_note' => $row->cs_note,
                'contacted_at' => $row->contacted_at,
                'is_due' => $isDue,
            ],
            'steps' => $steps,
            'events' => $events->map(fn ($e) => [
                'id' => (int) $e->id,
                'step_no' => $e->step_no !== null ? (int) $e->step_no : null,
                'kind' => $e->kind,
                'flow_status' => $e->flow_status,
                'channel' => $e->channel,
                'body' => $e->body,
                'created_by_name' => $e->created_by_name,
                'created_at' => $e->created_at,
            ])->values()->all(),
        ]);
    }

    /** Catat langkah pesan terkirim, hitung next_step_no dan next_due_on (kalender WIB). */
    public function markSent(Request $request, int $program, int $todoCustomer): JsonResponse
    {
        $data = $request->validate([
            'step_no' => ['required', 'integer', 'min:1'],
            'channel' => ['nullable', 'string', 'max:40'],
        ]);

        $todo = $this->ownedProgramTodo($request, $program);
        abort_unless($todo->status === 'aktif', 422, 'Program sudah ditutup');
        $row = DB::table('todo_customers')
            ->where('id', $todoCustomer)
            ->where('todo_id', $todo->id)
            ->first(['id', 'customer_id', 'flow_status']);
        abort_unless($row, 404);

        $steps = DB::table('todo_program_steps')
            ->where('program_id', $program)
            ->orderBy('step_no')
            ->get(['step_no', 'offset_days']);

        $currentStep = $steps->firstWhere('step_no', (int) $data['step_no']);
        abort_unless($currentStep, 422, 'Langkah tidak ditemukan di program ini');

        $nextStep = $steps->first(fn ($s) => (int) $s->step_no > (int) $data['step_no']);
        $terminalKeys = $this->terminalKeys($program);
        $isAlreadyTerminal = in_array($row->flow_status, $terminalKeys, true);

        $newStatus = $row->flow_status;
        if (! $isAlreadyTerminal && $row->flow_status !== 'replied') {
            $newStatus = (int) $data['step_no'] === 1
                ? 'p1_sent'
                : ((int) $data['step_no'] === 2 ? 'p2_sent' : 'p'.$data['step_no'].'_sent');
        }

        $nextStepNo = null;
        $nextDueOn = null;
        if ($nextStep && ! $isAlreadyTerminal && $newStatus !== 'replied') {
            $nextStepNo = (int) $nextStep->step_no;
            $deltaDays = max(0, (int) $nextStep->offset_days - (int) $currentStep->offset_days);
            $nextDueOn = Carbon::now('Asia/Jakarta')->addDays($deltaDays)->toDateString();
        }

        $user = $request->user();
        $now = Carbon::now();
        $channel = $data['channel'] ?? 'wa_cs';

        DB::transaction(function () use ($row, $newStatus, $nextStepNo, $nextDueOn, $now, $user, $channel, $data) {
            DB::table('todo_customers')->where('id', $row->id)->update([
                'flow_status' => $newStatus,
                'next_step_no' => $nextStepNo,
                'next_due_on' => $nextDueOn,
                'contacted_at' => $now,
                'contacted_by' => $user->id,
                'channel' => $channel,
                'updated_by' => $user->id,
                'updated_at' => $now,
            ]);

            DB::table('todo_customer_events')->insert([
                'todo_customer_id' => $row->id,
                'step_no' => (int) $data['step_no'],
                'kind' => 'sent',
                'flow_status' => $newStatus,
                'channel' => $channel,
                'body' => null,
                'created_by' => $user->id,
                'created_at' => $now,
            ]);

            DB::table('customers')->where('id', $row->customer_id)->update([
                'last_followup_at' => $now,
                'last_followup_channel' => $channel,
            ]);
        });

        return response()->json([
            'id' => (int) $row->id,
            'flow_status' => $newStatus,
            'next_step_no' => $nextStepNo,
            'next_due_on' => $nextDueOn,
            'contacted_at' => $now->copy()->setTimezone('Asia/Jakarta')->format('Y-m-d H:i:s'),
        ]);
    }

    /** Batalkan tanda terkirim pada langkah terakhir (jika CS tidak sengaja menekan Tandai terkirim). */
    public function undoSent(Request $request, int $program, int $todoCustomer): JsonResponse
    {
        $data = $request->validate([
            'step_no' => ['required', 'integer', 'min:1'],
        ]);
        $stepNo = (int) $data['step_no'];

        $todo = $this->ownedProgramTodo($request, $program);
        abort_unless($todo->status === 'aktif', 422, 'Program sudah ditutup');
        $row = DB::table('todo_customers')
            ->where('id', $todoCustomer)
            ->where('todo_id', $todo->id)
            ->first(['id', 'customer_id', 'flow_status']);
        abort_unless($row, 404);

        $terminalKeys = $this->terminalKeys($program);
        if (in_array($row->flow_status, $terminalKeys, true)) {
            abort(422, 'Hasil akhir sudah dicatat, tidak bisa membatalkan tanda terkirim.');
        }
        if ($row->flow_status === 'replied') {
            abort(422, 'Customer sudah berstatus Dibalas, tidak bisa membatalkan tanda terkirim.');
        }

        $sentEvents = DB::table('todo_customer_events')
            ->where('todo_customer_id', $row->id)
            ->where('kind', 'sent')
            ->orderByDesc('step_no')
            ->orderByDesc('created_at')
            ->orderByDesc('id')
            ->get(['id', 'step_no', 'created_at']);

        $hasTarget = $sentEvents->contains(fn ($e) => (int) $e->step_no === $stepNo);
        if (! $hasTarget) {
            abort(422, "Pesan {$stepNo} belum ditandai terkirim.");
        }

        $higherStep = $sentEvents->first(fn ($e) => (int) $e->step_no > $stepNo);
        if ($higherStep) {
            abort(422, "Batalkan Pesan {$higherStep->step_no} lebih dulu sebelum membatalkan Pesan {$stepNo}.");
        }

        $steps = DB::table('todo_program_steps')
            ->where('program_id', $program)
            ->orderBy('step_no')
            ->get(['step_no', 'offset_days']);

        $prevEvent = $sentEvents->first(fn ($e) => (int) $e->step_no < $stepNo);
        $newStatus = 'belum';
        $nextStepNo = null;
        $nextDueOn = null;
        $contactedAt = null;
        $contactedBy = null;

        if ($prevEvent) {
            $prevStepNo = (int) $prevEvent->step_no;
            $newStatus = $prevStepNo === 1 ? 'p1_sent' : ($prevStepNo === 2 ? 'p2_sent' : 'p'.$prevStepNo.'_sent');
            $prevStepDef = $steps->firstWhere('step_no', $prevStepNo);
            $nextStepDef = $steps->first(fn ($s) => (int) $s->step_no > $prevStepNo);
            if ($prevStepDef && $nextStepDef) {
                $nextStepNo = (int) $nextStepDef->step_no;
                $deltaDays = max(0, (int) $nextStepDef->offset_days - (int) $prevStepDef->offset_days);
                $nextDueOn = Carbon::parse($prevEvent->created_at)->setTimezone('Asia/Jakarta')->addDays($deltaDays)->toDateString();
            }
            $contactedAt = $prevEvent->created_at;
            $contactedBy = $request->user()->id;
        }

        $user = $request->user();
        $now = Carbon::now();

        DB::transaction(function () use ($row, $stepNo, $newStatus, $nextStepNo, $nextDueOn, $contactedAt, $contactedBy, $user, $now) {
            DB::table('todo_customer_events')
                ->where('todo_customer_id', $row->id)
                ->where('kind', 'sent')
                ->where('step_no', $stepNo)
                ->delete();

            DB::table('todo_customers')->where('id', $row->id)->update([
                'flow_status' => $newStatus,
                'next_step_no' => $nextStepNo,
                'next_due_on' => $nextDueOn,
                'contacted_at' => $contactedAt,
                'contacted_by' => $contactedBy,
                'updated_by' => $user->id,
                'updated_at' => $now,
            ]);
        });

        return response()->json([
            'id' => (int) $row->id,
            'flow_status' => $newStatus,
            'next_step_no' => $nextStepNo,
            'next_due_on' => $nextDueOn,
            'contacted_at' => $contactedAt ? Carbon::parse($contactedAt)->setTimezone('Asia/Jakarta')->format('Y-m-d H:i:s') : null,
        ]);
    }

    /** Simpan hasil chat (flow_status, customer_reply, cs_note). Status terminal menutup sequence; dead masuk dead_customers. */
    public function saveOutcome(Request $request, int $program, int $todoCustomer): JsonResponse
    {
        $data = $request->validate([
            'flow_status' => ['nullable', 'string', 'max:40'],
            'customer_reply' => ['nullable', 'string', 'max:5000'],
            'cs_note' => ['nullable', 'string', 'max:5000'],
            'dead_category' => ['nullable', Rule::in(self::DEAD_CATEGORIES)],
        ]);

        $todo = $this->ownedProgramTodo($request, $program);
        abort_unless($todo->status === 'aktif', 422, 'Program sudah ditutup');
        $row = DB::table('todo_customers')
            ->where('id', $todoCustomer)
            ->where('todo_id', $todo->id)
            ->first(['id', 'customer_id', 'flow_status', 'next_step_no', 'next_due_on', 'customer_reply', 'cs_note']);
        abort_unless($row, 404);

        $statuses = DB::table('todo_program_statuses')
            ->where('program_id', $program)
            ->get(['key', 'is_terminal'])
            ->keyBy('key');

        $effectiveStatus = $data['flow_status'] ?? ($row->flow_status ?: 'belum');
        if (! empty($data['flow_status'])) {
            abort_unless($statuses->has($data['flow_status']), 422, 'Status alur tidak dikenal di program ini');
        }

        $isTerminal = (bool) ($statuses->get($effectiveStatus)->is_terminal ?? false);
        $nextStepNo = $isTerminal ? null : $row->next_step_no;
        $nextDueOn = $isTerminal ? null : $row->next_due_on;
        if ($effectiveStatus === 'replied') {
            $nextDueOn = null;
        }

        $reply = array_key_exists('customer_reply', $data) ? $data['customer_reply'] : $row->customer_reply;
        $csNote = array_key_exists('cs_note', $data) ? $data['cs_note'] : $row->cs_note;

        $user = $request->user();
        $now = Carbon::now();
        $statusChanged = ! empty($data['flow_status']) && $data['flow_status'] !== $row->flow_status;

        $eventBodyParts = array_filter([
            $reply ? "Respon: {$reply}" : null,
            $csNote ? "Catatan: {$csNote}" : null,
        ]);
        $eventBody = $eventBodyParts ? implode("\n", $eventBodyParts) : null;

        DB::transaction(function () use (
            $row, $effectiveStatus, $nextStepNo, $nextDueOn, $reply, $csNote,
            $user, $now, $statusChanged, $eventBody, $data
        ) {
            DB::table('todo_customers')->where('id', $row->id)->update([
                'flow_status' => $effectiveStatus,
                'next_step_no' => $nextStepNo,
                'next_due_on' => $nextDueOn,
                'customer_reply' => $reply,
                'cs_note' => $csNote,
                'updated_by' => $user->id,
                'updated_at' => $now,
            ]);

            DB::table('todo_customer_events')->insert([
                'todo_customer_id' => $row->id,
                'step_no' => null,
                'kind' => $statusChanged ? 'outcome' : 'note',
                'flow_status' => $effectiveStatus,
                'channel' => 'wa_cs',
                'body' => $eventBody,
                'created_by' => $user->id,
                'created_at' => $now,
            ]);

            if ($effectiveStatus === 'dead') {
                $reason = trim((string) ($csNote ?: ($reply ?: 'Ditandai dead dari To Do Program')));
                $fields = [
                    'category' => $data['dead_category'] ?? 'produk_nggak_cocok',
                    'custom_reason' => mb_substr($reason, 0, 1000),
                    'note' => $csNote,
                    'flagged_by' => CsScope::name($user),
                    'updated_at' => $now,
                    'updated_by' => $user->id,
                ];
                if (! DB::table('dead_customers')->where('customer_id', $row->customer_id)->update($fields)) {
                    DB::table('dead_customers')->insert([
                        ...$fields,
                        'customer_id' => $row->customer_id,
                        'status' => 'belum_ditindak',
                        'flagged_at' => $now,
                    ]);
                }
            }
        });

        return response()->json([
            'id' => (int) $row->id,
            'flow_status' => $effectiveStatus,
            'next_step_no' => $nextStepNo,
            'next_due_on' => $nextDueOn,
            'is_terminal' => $isTerminal,
        ]);
    }

    /** Eskalasi customer ke Lead (muncul di Control Room). */
    public function escalate(Request $request, int $program, int $todoCustomer): JsonResponse
    {
        $data = $request->validate([
            'note' => ['required', 'string', 'min:2', 'max:5000'],
        ]);

        $todo = $this->ownedProgramTodo($request, $program);
        abort_unless($todo->status === 'aktif', 422, 'Program sudah ditutup');
        $row = DB::table('todo_customers')
            ->where('id', $todoCustomer)
            ->where('todo_id', $todo->id)
            ->first(['id', 'flow_status']);
        abort_unless($row, 404);

        $user = $request->user();
        $now = Carbon::now();

        $eventId = DB::transaction(function () use ($row, $data, $user, $now) {
            DB::table('todo_customers')->where('id', $row->id)->update([
                'updated_by' => $user->id,
                'updated_at' => $now,
            ]);

            return DB::table('todo_customer_events')->insertGetId([
                'todo_customer_id' => $row->id,
                'step_no' => null,
                'kind' => 'escalate',
                'flow_status' => $row->flow_status,
                'channel' => 'wa_cs',
                'body' => trim($data['note']),
                'created_by' => $user->id,
                'created_at' => $now,
            ]);
        });

        return response()->json([
            'id' => (int) $row->id,
            'event_id' => (int) $eventId,
        ], 201);
    }

    /** Pastikan program ada dan milik user CS yang login (serta sesuai brand_scope CS). */
    private function ownedProgramTodo(Request $request, int $program): object
    {
        $user = $request->user();
        $q = DB::table('todos as t')
            ->join('todo_programs as p', 'p.id', '=', 't.program_id')
            ->where('t.program_id', $program)
            ->where('t.user_id', $user->id);

        if ($user->role === 'cs' && $user->brand_scope) {
            $q->where('p.brand', $user->brand_scope);
        }

        $todo = $q->first(['t.id', 't.program_id', 'p.brand', 'p.status', 't.deadline']);
        abort_unless($todo, 404);

        return $todo;
    }

    /** @return list<string> */
    private function terminalKeys(int $program): array
    {
        $keys = DB::table('todo_program_statuses')
            ->where('program_id', $program)
            ->where('is_terminal', true)
            ->pluck('key')
            ->all();

        return $keys ?: ['reordered', 'no_response', 'dead'];
    }
}
