<?php

namespace App\Http\Controllers;

use App\TodoProgram\CustomerGreetingFormatter;
use App\TodoProgram\OrderAttribution;
use App\TodoProgram\TodoCustomerEditor;
use App\TodoProgram\TodoProgramSupport;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Endpoint Lead (role:admin) untuk membuat & mempratinjau To Do Program dari file xlsx (T14 Fase 1).
 */
class LeadTodoProgramController extends Controller
{
    /** Daftar program untuk Control Room Lead (filter status/brand/q, paging maks 20, satu query agregat). */
    public function index(Request $request): JsonResponse
    {
        $status = (string) $request->query('status', 'aktif');
        if (! in_array($status, ['aktif', 'selesai', 'semua'], true)) {
            $status = 'aktif';
        }
        $brand = $request->query('brand');
        $validBrand = ($brand && in_array($brand, ['amura', 'reglow'], true)) ? $brand : null;
        $q = trim((string) $request->query('q', ''));
        $page = max(1, (int) $request->query('page', 1));
        $perPage = min(20, max(1, (int) $request->query('per_page', 20)));
        $today = TodoProgramSupport::todayWib();

        $where = ['1 = 1'];
        $bindings = [];
        if ($validBrand) {
            $where[] = 'p.brand = ?';
            $bindings[] = $validBrand;
        }
        if ($q !== '') {
            $where[] = 'p.name ILIKE ?';
            $bindings[] = '%'.addcslashes($q, '\\%_').'%';
        }
        $baseWhere = implode(' AND ', $where);

        $countRow = DB::selectOne(
            "SELECT
                count(*) FILTER (WHERE p.status = 'aktif') AS aktif,
                count(*) FILTER (WHERE p.status = 'selesai') AS selesai,
                count(*) AS semua
             FROM todo_programs p
             WHERE {$baseWhere}",
            $bindings
        );

        $counts = [
            'aktif' => (int) ($countRow->aktif ?? 0),
            'selesai' => (int) ($countRow->selesai ?? 0),
            'semua' => (int) ($countRow->semua ?? 0),
        ];

        $statusWhere = $baseWhere;
        $statusBindings = $bindings;
        if ($status !== 'semua') {
            $statusWhere .= ' AND p.status = ?';
            $statusBindings[] = $status;
        }

        $total = $counts[$status];
        $offset = ($page - 1) * $perPage;

        $orderSql = $status === 'selesai'
            ? 'p.closed_at DESC NULLS LAST, p.id DESC'
            : "CASE WHEN p.status = 'aktif' THEN 0 ELSE 1 END,
               CASE WHEN p.starts_on > ?::date THEN 1 ELSE 0 END,
               p.starts_on DESC, p.id DESC";
        $orderBindings = $status === 'selesai' ? [] : [$today];

        // Satu query agregat untuk semua metrik per program di halaman ini (tanpa N+1).
        $rows = DB::select(
            "SELECT p.id, p.brand, p.name, p.description, p.source, p.starts_on, p.deadline, p.status,
                    to_char(p.closed_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS closed_at,
                    to_char(p.created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS created_at,
                    (p.starts_on > ?::date) AS not_started,
                    count(DISTINCT t.id) AS cs_count,
                    count(tc.id) AS total_customers,
                    count(tc.id) FILTER (WHERE COALESCE(tc.flow_status, 'belum') <> 'belum') AS contacted,
                    count(tc.id) FILTER (WHERE tc.flow_status IN ('replied', 'reordered')) AS replied,
                    count(tc.id) FILTER (WHERE tc.flow_status = 'reordered') AS reordered,
                    count(DISTINCT tc.id) FILTER (
                        WHERE COALESCE(tc.flow_status, 'belum') NOT IN ('reordered', 'no_response', 'dead')
                          AND EXISTS (
                              SELECT 1 FROM todo_customer_events e
                               WHERE e.todo_customer_id = tc.id AND e.kind = 'escalate'
                          )
                    ) AS open_escalations
             FROM todo_programs p
             LEFT JOIN todos t ON t.program_id = p.id
             LEFT JOIN todo_customers tc ON tc.todo_id = t.id
             WHERE {$statusWhere}
             GROUP BY p.id
             ORDER BY {$orderSql}
             LIMIT ? OFFSET ?",
            [$today, ...$statusBindings, ...$orderBindings, $perPage, $offset]
        );

        $programs = array_map(fn ($r) => [
            'id' => (int) $r->id,
            'brand' => $r->brand,
            'name' => $r->name,
            'description' => $r->description,
            'source' => $r->source,
            'starts_on' => $r->starts_on,
            'deadline' => $r->deadline,
            'status' => $r->status,
            'closed_at' => $r->closed_at,
            'created_at' => $r->created_at,
            'not_started' => (bool) $r->not_started,
            'cs_count' => (int) $r->cs_count,
            'total_customers' => (int) $r->total_customers,
            'contacted' => (int) $r->contacted,
            'replied' => (int) $r->replied,
            'reordered' => (int) $r->reordered,
            'open_escalations' => (int) $r->open_escalations,
        ], $rows);

        return response()->json([
            'programs' => $programs,
            'total' => $total,
            'page' => $page,
            'per_page' => $perPage,
            'last_page' => max(1, (int) ceil($total / $perPage)),
            'counts' => $counts,
        ]);
    }

    /**
     * Ringkasan Control Room Lead untuk satu program (semua angka dari query agregat).
     */
    public function controlRoom(int $program): JsonResponse
    {
        return response()->json($this->controlRoomData($program));
    }

    /**
     * Data Control Room satu program. $syncAttribution=false dipakai pembaca MCP: omzet atribusi tetap
     * dihitung, tetapi customer yang order lagi tidak ditandai reordered (tidak ada tulisan).
     *
     * @return array<string, mixed>
     */
    public function controlRoomData(int $program, bool $syncAttribution = true): array
    {
        $prog = DB::table('todo_programs')
            ->where('id', $program)
            ->selectRaw("id, brand, name, description, source, starts_on, deadline, status,
                COALESCE(attribution_days, 14) AS attribution_days,
                to_char(created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS created_at")
            ->first();
        abort_unless($prog, 404);

        // Fase 3: sinkronisasi atribusi order sah setelah event sent pertama dalam attribution_days hari
        $attribution = $this->syncOrderAttribution($program, (string) $prog->brand, (int) $prog->attribution_days, $syncAttribution);

        $today = TodoProgramSupport::todayWib();
        $terminalKeys = DB::table('todo_program_statuses')
            ->where('program_id', $program)
            ->where('is_terminal', true)
            ->pluck('key')
            ->all() ?: ['reordered', 'no_response', 'dead'];

        $steps = DB::table('todo_program_steps')
            ->where('program_id', $program)
            ->orderBy('step_no')
            ->get(['step_no', 'label', 'offset_days']);

        // 1. Progres per CS (satu query agregat + subquery event terakhir per todo_id)
        $csRows = DB::select(
            "SELECT t.id AS todo_id, t.user_id,
                    COALESCE(u.display_name, t.cs_name, u.username, 'CS') AS cs_name,
                    count(tc.id) AS total,
                    count(tc.id) FILTER (WHERE COALESCE(tc.flow_status, 'belum') <> 'belum') AS contacted,
                    count(tc.id) FILTER (WHERE tc.flow_status IN ('replied', 'reordered')) AS replied,
                    count(tc.id) FILTER (WHERE tc.flow_status = 'p1_sent' AND tc.next_due_on IS NOT NULL AND tc.next_due_on <= ?) AS due_count,
                    count(tc.id) FILTER (WHERE tc.flow_status = 'p1_sent' AND tc.next_due_on IS NOT NULL AND tc.next_due_on < ?) AS overdue_count,
                    max(CASE WHEN tc.flow_status = 'p1_sent' AND tc.next_due_on IS NOT NULL AND tc.next_due_on < ?
                        THEN (?::date - tc.next_due_on::date) ELSE 0 END) AS max_overdue_days,
                    count(tc.id) FILTER (WHERE tc.flow_status = 'reordered') AS reordered,
                    COALESCE(SUM(CASE WHEN (tc.context->>'nilai_order') ~ '^[0-9]+(\\.[0-9]+)?$'
                        THEN (tc.context->>'nilai_order')::numeric ELSE 0 END), 0) AS initial_order_value,
                    (SELECT to_char(max(e.created_at) AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI')
                       FROM todo_customer_events e
                       JOIN todo_customers tc2 ON tc2.id = e.todo_customer_id
                      WHERE tc2.todo_id = t.id) AS last_active_at,
                    t.deadline AS todo_deadline
             FROM todos t
             LEFT JOIN users u ON u.id = t.user_id
             LEFT JOIN todo_customers tc ON tc.todo_id = t.id
             WHERE t.program_id = ?
             GROUP BY t.id, t.user_id, u.display_name, t.cs_name, u.username, t.deadline
             ORDER BY contacted DESC, cs_name ASC",
            [$today, $today, $today, $today, $program]
        );

        $byCs = [];
        $totalAll = 0;
        $totalContacted = 0;
        $totalReplied = 0;
        $totalDue = 0;
        $totalOverdue = 0;
        $totalReordered = 0;
        $totalInitialValue = 0.0;

        foreach ($csRows as $r) {
            $total = (int) $r->total;
            $contacted = (int) $r->contacted;
            $replied = (int) $r->replied;
            $due = (int) $r->due_count;
            $overdue = (int) $r->overdue_count;
            $reordered = (int) $r->reordered;
            $initVal = (float) $r->initial_order_value;
            $activeToday = $r->last_active_at !== null && str_starts_with((string) $r->last_active_at, $today);

            $byCs[] = [
                'todo_id' => (int) $r->todo_id,
                'user_id' => $r->user_id !== null ? (int) $r->user_id : null,
                'cs_name' => $r->cs_name,
                'total' => $total,
                'contacted' => $contacted,
                'replied' => $replied,
                'replied_pct' => $contacted > 0 ? (int) round(($replied / $contacted) * 100) : 0,
                'due_count' => $due,
                'overdue_count' => $overdue,
                'max_overdue_days' => (int) ($r->max_overdue_days ?? 0),
                'reordered' => $reordered,
                'reorder_revenue' => round((float) ($attribution['revenue_by_todo'][(int) $r->todo_id] ?? 0)),
                'initial_order_value' => round($initVal),
                'last_active_at' => $r->last_active_at,
                'active_today' => $activeToday,
                'deadline' => $r->todo_deadline,
            ];

            $totalAll += $total;
            $totalContacted += $contacted;
            $totalReplied += $replied;
            $totalDue += $due;
            $totalOverdue += $overdue;
            $totalReordered += $reordered;
            $totalInitialValue += $initVal;
        }

        // 2. Posisi customer per status alur (satu query agregat)
        $posAgg = DB::selectOne(
            "SELECT
                count(*) FILTER (WHERE COALESCE(tc.flow_status, 'belum') = 'belum') AS belum,
                count(*) FILTER (WHERE tc.flow_status = 'p1_sent' AND (tc.next_due_on IS NULL OR tc.next_due_on > ?)) AS waiting_p1,
                count(*) FILTER (WHERE tc.flow_status = 'p1_sent' AND tc.next_due_on IS NOT NULL AND tc.next_due_on <= ?) AS due_p2,
                count(*) FILTER (WHERE tc.flow_status = 'p2_sent') AS p2_sent,
                count(*) FILTER (WHERE tc.flow_status = 'replied') AS replied,
                count(*) FILTER (WHERE tc.flow_status = 'reordered') AS reordered,
                count(*) FILTER (WHERE tc.flow_status = 'no_response') AS no_response,
                count(*) FILTER (WHERE tc.flow_status = 'dead') AS dead
             FROM todo_customers tc
             JOIN todos t ON t.id = tc.todo_id
             WHERE t.program_id = ?",
            [$today, $today, $program]
        );

        $positions = [
            ['key' => 'belum', 'label' => 'Belum dichat', 'count' => (int) ($posAgg->belum ?? 0), 'color' => '#94A3B8', 'filter' => 'belum'],
            ['key' => 'waiting_p1', 'label' => 'Menunggu balasan P1', 'count' => (int) ($posAgg->waiting_p1 ?? 0), 'color' => '#6366F1', 'filter' => 'waiting'],
            ['key' => 'due_p2', 'label' => 'Pesan 2 jatuh tempo', 'count' => (int) ($posAgg->due_p2 ?? 0), 'color' => '#F59E0B', 'filter' => 'due'],
            ['key' => 'p2_sent', 'label' => 'Pesan 2 terkirim', 'count' => (int) ($posAgg->p2_sent ?? 0), 'color' => '#6366F1', 'filter' => 'waiting'],
            ['key' => 'replied', 'label' => 'Dibalas - konsultasi', 'count' => (int) ($posAgg->replied ?? 0), 'color' => '#10B981', 'filter' => 'replied'],
            ['key' => 'reordered', 'label' => 'Order lagi', 'count' => (int) ($posAgg->reordered ?? 0), 'color' => '#047857', 'filter' => 'done'],
            ['key' => 'no_response', 'label' => 'Tidak respon', 'count' => (int) ($posAgg->no_response ?? 0), 'color' => '#64748B', 'filter' => 'done'],
            ['key' => 'dead', 'label' => 'Dead / tidak cocok', 'count' => (int) ($posAgg->dead ?? 0), 'color' => '#B91C1C', 'filter' => 'done'],
        ];

        // 3. Perlu perhatian hari ini: eskalasi belum selesai, CS overdue, CS belum aktif hari ini, CS tertinggal jauh
        $termMarks = implode(',', array_fill(0, count($terminalKeys), '?'));
        $escalations = DB::select(
            "SELECT DISTINCT ON (tc.id)
                    tc.id AS todo_customer_id, tc.todo_id, tc.sort_order,
                    COALESCE(u.display_name, t.cs_name, 'CS') AS cs_name,
                    c.customer_name, e.body,
                    to_char(e.created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS created_at
             FROM todo_customer_events e
             JOIN todo_customers tc ON tc.id = e.todo_customer_id
             JOIN todos t ON t.id = tc.todo_id
             JOIN customers c ON c.id = tc.customer_id
             LEFT JOIN users u ON u.id = t.user_id
             WHERE t.program_id = ?
               AND e.kind = 'escalate'
               AND COALESCE(tc.flow_status, 'belum') NOT IN ({$termMarks})
             ORDER BY tc.id, e.created_at DESC
             LIMIT 20",
            [$program, ...$terminalKeys]
        );

        $overdueCs = array_values(array_filter($byCs, fn ($c) => $c['overdue_count'] > 0));
        $inactiveTodayCs = array_values(array_filter($byCs, fn ($c) => ! $c['active_today'] && ($c['total'] - $c['contacted']) > 0));

        $laggingCs = [];
        if (count($byCs) >= 2) {
            foreach ($byCs as $idx => $c) {
                $others = array_filter($byCs, fn ($_, $i) => $i !== $idx, ARRAY_FILTER_USE_BOTH);
                $avgOthers = count($others) > 0 ? array_sum(array_column($others, 'contacted')) / count($others) : 0;
                if ($avgOthers >= 5 && $c['contacted'] < $avgOthers * 0.4) {
                    $laggingCs[] = [
                        'todo_id' => $c['todo_id'],
                        'cs_name' => $c['cs_name'],
                        'contacted' => $c['contacted'],
                        'total' => $c['total'],
                        'avg_others' => (int) round($avgOthers),
                    ];
                }
            }
        }

        // 4. Tabel efektivitas naskah (satu query agregat)
        $scriptRows = DB::select(
            "SELECT COALESCE(tc.script_code, '(Tanpa kode)') AS code,
                    max(s.angle) AS angle,
                    count(tc.id) AS total,
                    count(tc.id) FILTER (WHERE COALESCE(tc.flow_status, 'belum') <> 'belum') AS contacted,
                    count(tc.id) FILTER (WHERE tc.flow_status IN ('replied', 'reordered')) AS replied,
                    count(tc.id) FILTER (WHERE tc.flow_status = 'reordered') AS reordered
             FROM todo_customers tc
             JOIN todos t ON t.id = tc.todo_id
             LEFT JOIN todo_program_scripts s
                    ON s.program_id = t.program_id
                   AND s.code = tc.script_code
                   AND s.step_no = 1
             WHERE t.program_id = ?
             GROUP BY COALESCE(tc.script_code, '(Tanpa kode)')",
            [$program]
        );

        $scripts = array_map(function ($s) {
            $contacted = (int) $s->contacted;
            $replied = (int) $s->replied;

            return [
                'code' => $s->code,
                'angle' => $s->angle,
                'total' => (int) $s->total,
                'contacted' => $contacted,
                'replied' => $replied,
                'replied_pct' => $contacted > 0 ? (int) round(($replied / $contacted) * 100) : 0,
                'reordered' => (int) $s->reordered,
            ];
        }, $scriptRows);

        usort($scripts, fn ($a, $b) => ($b['replied_pct'] <=> $a['replied_pct'])
            ?: ($b['contacted'] <=> $a['contacted'])
            ?: strcmp($a['code'], $b['code']));

        return [
            'program' => [
                'id' => (int) $prog->id,
                'brand' => $prog->brand,
                'name' => $prog->name,
                'description' => $prog->description,
                'source' => $prog->source,
                'starts_on' => $prog->starts_on,
                'deadline' => $prog->deadline,
                'status' => $prog->status,
                'attribution_days' => (int) $prog->attribution_days,
                'created_at' => $prog->created_at,
                'cs_count' => count($byCs),
                'steps' => $steps->map(fn ($st) => [
                    'step_no' => (int) $st->step_no,
                    'label' => $st->label,
                    'offset_days' => (int) $st->offset_days,
                ])->values()->all(),
            ],
            'summary' => [
                'total' => $totalAll,
                'contacted' => $totalContacted,
                'replied' => $totalReplied,
                'replied_pct' => $totalContacted > 0 ? (int) round(($totalReplied / $totalContacted) * 100) : 0,
                'due_count' => $totalDue,
                'overdue_count' => $totalOverdue,
                'reordered' => $totalReordered,
                'reorder_revenue' => round((float) $attribution['total_revenue']),
                'initial_order_value' => round($totalInitialValue),
                'pending_reorder_marks' => $attribution['pending_reorder_marks'],
            ],
            'by_cs' => $byCs,
            'positions' => $positions,
            'attention' => [
                'escalations' => array_map(fn ($e) => [
                    'todo_customer_id' => (int) $e->todo_customer_id,
                    'todo_id' => (int) $e->todo_id,
                    'sort_order' => $e->sort_order !== null ? (int) $e->sort_order : null,
                    'cs_name' => $e->cs_name,
                    'customer_name' => $e->customer_name,
                    'body' => $e->body,
                    'created_at' => $e->created_at,
                ], $escalations),
                'overdue_cs' => $overdueCs,
                'inactive_today_cs' => $inactiveTodayCs,
                'lagging_cs' => $laggingCs,
            ],
            'scripts' => $scripts,
        ];
    }

    /**
     * Daftar customer berpaging maks 50 di Control Room Lead (filter per CS, status, jatuh tempo, eskalasi, naskah).
     */
    public function programCustomers(Request $request, int $program): JsonResponse
    {
        abort_unless(DB::table('todo_programs')->where('id', $program)->exists(), 404);

        $page = max(1, (int) $request->query('page', 1));
        $perPage = min(50, max(1, (int) $request->query('per_page', 50)));
        $todoId = $request->query('todo_id') ? (int) $request->query('todo_id') : null;
        $filter = (string) $request->query('filter', 'all');
        $scriptCode = trim((string) $request->query('script_code', ''));
        $search = trim((string) $request->query('q', ''));
        $today = TodoProgramSupport::todayWib();

        $terminalKeys = DB::table('todo_program_statuses')
            ->where('program_id', $program)
            ->where('is_terminal', true)
            ->pluck('key')
            ->all() ?: ['reordered', 'no_response', 'dead'];

        $base = DB::table('todo_customers as tc')
            ->join('todos as t', 't.id', '=', 'tc.todo_id')
            ->join('customers as c', 'c.id', '=', 'tc.customer_id')
            ->leftJoin('users as u', 'u.id', '=', 't.user_id')
            ->where('t.program_id', $program);

        if ($todoId) {
            $base->where('tc.todo_id', $todoId);
        }
        if ($scriptCode !== '') {
            $base->where('tc.script_code', $scriptCode);
        }
        if ($search !== '') {
            $like = '%'.addcslashes($search, '\\%_').'%';
            $base->where(function ($sub) use ($like) {
                $sub->where('c.customer_name', 'ILIKE', $like)
                    ->orWhere('c.customer_phone', 'LIKE', $like);
            });
        }

        switch ($filter) {
            case 'belum':
                $base->whereRaw("COALESCE(tc.flow_status, 'belum') = 'belum'");
                break;
            case 'due':
                $base->where('tc.flow_status', 'p1_sent')
                    ->whereNotNull('tc.next_due_on')
                    ->where('tc.next_due_on', '<=', $today);
                break;
            case 'overdue':
                $base->where('tc.flow_status', 'p1_sent')
                    ->whereNotNull('tc.next_due_on')
                    ->where('tc.next_due_on', '<', $today);
                break;
            case 'replied':
                $base->where('tc.flow_status', 'replied');
                break;
            case 'waiting':
                $base->where(function ($sub) use ($today) {
                    $sub->where(function ($s1) use ($today) {
                        $s1->where('tc.flow_status', 'p1_sent')
                            ->where(function ($s2) use ($today) {
                                $s2->whereNull('tc.next_due_on')->orWhere('tc.next_due_on', '>', $today);
                            });
                    })->orWhere('tc.flow_status', 'p2_sent');
                });
                break;
            case 'done':
                $base->whereIn('tc.flow_status', $terminalKeys);
                break;
            case 'escalated':
                $base->whereExists(function ($sub) {
                    $sub->selectRaw('1')
                        ->from('todo_customer_events as e')
                        ->whereColumn('e.todo_customer_id', 'tc.id')
                        ->where('e.kind', 'escalate');
                });
                break;
            default:
                break;
        }

        $total = (clone $base)->count();
        $lastPage = max(1, (int) ceil($total / $perPage));
        $offset = ($page - 1) * $perPage;

        $rawRows = $base
            ->selectRaw("tc.id, tc.todo_id, tc.customer_id, tc.sort_order, tc.script_code,
                COALESCE(tc.flow_status, 'belum') AS flow_status, tc.next_step_no, tc.next_due_on,
                tc.customer_reply, tc.cs_note, tc.context,
                COALESCE(u.display_name, t.cs_name, 'CS') AS cs_name,
                c.customer_name, c.customer_phone,
                to_char(tc.contacted_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS contacted_at,
                (SELECT e.body FROM todo_customer_events e
                  WHERE e.todo_customer_id = tc.id AND e.kind = 'escalate'
                  ORDER BY e.created_at DESC LIMIT 1) AS latest_escalation")
            ->orderByRaw('tc.sort_order ASC NULLS LAST, tc.id ASC')
            ->limit($perPage)
            ->offset($offset)
            ->get();

        $rows = $rawRows->map(function ($r) use ($today) {
            $ctx = is_string($r->context) ? (json_decode($r->context, true) ?: []) : (array) ($r->context ?? []);
            $isDue = $r->flow_status === 'p1_sent' && $r->next_due_on !== null && $r->next_due_on <= $today;
            $isOverdue = $r->flow_status === 'p1_sent' && $r->next_due_on !== null && $r->next_due_on < $today;

            return [
                'id' => (int) $r->id,
                'todo_id' => (int) $r->todo_id,
                'customer_id' => (int) $r->customer_id,
                'cs_name' => $r->cs_name,
                'sort_order' => $r->sort_order !== null ? (int) $r->sort_order : null,
                'customer_name' => $r->customer_name,
                'customer_phone' => $r->customer_phone,
                'script_code' => $r->script_code,
                'flow_status' => $r->flow_status,
                'next_step_no' => $r->next_step_no !== null ? (int) $r->next_step_no : null,
                'next_due_on' => $r->next_due_on,
                'is_due' => $isDue,
                'is_overdue' => $isOverdue,
                'customer_reply' => $r->customer_reply,
                'cs_note' => $r->cs_note,
                'contacted_at' => $r->contacted_at,
                'context' => $ctx,
                'latest_escalation' => $r->latest_escalation,
            ];
        })->values()->all();

        return response()->json([
            'rows' => $rows,
            'page' => $page,
            'per_page' => $perPage,
            'total' => $total,
            'last_page' => $lastPage,
        ]);
    }

    /**
     * Pindahkan customer antar CS (pilih baris spesifik atau N terbawah yang belum dichat), dicatat sebagai event.
     */
    public function reassign(Request $request, int $program): JsonResponse
    {
        $prog = DB::table('todo_programs')->where('id', $program)->first(['id', 'brand', 'name', 'description', 'source', 'deadline', 'status']);
        abort_unless($prog, 404);
        abort_unless($prog->status === 'aktif', 422, 'Program sudah ditutup.');

        $data = $request->validate([
            'mode' => ['required', 'in:selected,bottom_uncontacted'],
            'target_user_id' => ['required', 'integer', 'min:1'],
            'todo_customer_ids' => ['required_if:mode,selected', 'array', 'min:1', 'max:500'],
            'todo_customer_ids.*' => ['integer', 'min:1'],
            'source_todo_id' => ['required_if:mode,bottom_uncontacted', 'nullable', 'integer', 'min:1'],
            'count' => ['required_if:mode,bottom_uncontacted', 'nullable', 'integer', 'min:1', 'max:500'],
        ]);

        $targetUser = DB::table('users')
            ->where('id', $data['target_user_id'])
            ->where('is_active', true)
            ->where('role', 'cs')
            ->where(function ($sub) use ($prog) {
                $sub->whereNull('brand_scope')->orWhere('brand_scope', $prog->brand);
            })
            ->first(['id', 'username', 'display_name']);
        abort_unless($targetUser, 422, 'Akun CS tujuan tidak ditemukan atau beda brand.');

        $targetCsName = $targetUser->display_name ?: $targetUser->username;
        $lead = $request->user();
        $now = Carbon::now();

        $moved = DB::transaction(function () use ($prog, $data, $targetUser, $targetCsName, $lead, $now) {
            $targetTodo = DB::table('todos')
                ->where('program_id', $prog->id)
                ->where('user_id', $targetUser->id)
                ->first(['id']);

            $targetTodoId = $targetTodo
                ? (int) $targetTodo->id
                : (int) DB::table('todos')->insertGetId([
                    'program_id' => $prog->id,
                    'user_id' => $targetUser->id,
                    'cs_name' => $targetCsName,
                    'title' => $prog->name,
                    'description' => $prog->description,
                    'source_segment' => $prog->source,
                    'deadline' => $prog->deadline,
                    'priority' => 'tinggi',
                    'status' => $prog->status === 'selesai' ? 'selesai' : 'belum',
                    'brand' => $prog->brand,
                    'updated_by' => $lead->id,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);

            $q = DB::table('todo_customers as tc')
                ->join('todos as t', 't.id', '=', 'tc.todo_id')
                ->where('t.program_id', $prog->id)
                ->where('tc.todo_id', '<>', $targetTodoId);

            if ($data['mode'] === 'selected') {
                $q->whereIn('tc.id', $data['todo_customer_ids']);
            } else {
                $q->where('tc.todo_id', (int) $data['source_todo_id'])
                    ->whereRaw("COALESCE(tc.flow_status, 'belum') = 'belum'")
                    ->orderByRaw('tc.sort_order DESC NULLS LAST, tc.id DESC')
                    ->limit((int) $data['count']);
            }

            $rows = $q->get(['tc.id', 'tc.todo_id', 'tc.flow_status', 't.cs_name AS from_cs']);
            if ($rows->isEmpty()) {
                return 0;
            }

            $maxSort = (int) (DB::table('todo_customers')->where('todo_id', $targetTodoId)->max('sort_order') ?? 0);
            $events = [];
            foreach ($rows as $row) {
                $maxSort++;
                DB::table('todo_customers')->where('id', $row->id)->update([
                    'todo_id' => $targetTodoId,
                    'cs_name' => $targetCsName,
                    'sort_order' => $maxSort,
                    'updated_by' => $lead->id,
                    'updated_at' => $now,
                ]);
                $fromCs = $row->from_cs ?: 'CS lain';
                $events[] = [
                    'todo_customer_id' => (int) $row->id,
                    'step_no' => null,
                    'kind' => 'reassign',
                    'flow_status' => $row->flow_status,
                    'channel' => null,
                    'body' => "Dipindahkan dari {$fromCs} ke {$targetCsName}",
                    'created_by' => $lead->id,
                    'created_at' => $now,
                ];
            }

            foreach (array_chunk($events, 500) as $chunk) {
                DB::table('todo_customer_events')->insert($chunk);
            }

            return count($events);
        });

        return response()->json([
            'moved_count' => $moved,
            'target_cs' => $targetCsName,
        ]);
    }

    /**
     * Tambah batch customer ke program yang sudah ada (melewati customer yang sudah ada di program ini).
     */
    public function appendBatch(Request $request, int $program): JsonResponse
    {
        $prog = DB::table('todo_programs')->where('id', $program)->first(['id', 'brand', 'name', 'description', 'source', 'deadline', 'status']);
        abort_unless($prog, 404);
        abort_unless($prog->status === 'aktif', 422, 'Program sudah ditutup.');

        $data = $request->validate([
            'include_duplicates' => ['nullable', 'boolean'],
            'include_order_problem' => ['nullable', 'boolean'],
            'include_shipping' => ['nullable', 'boolean'],
            'include_repeated' => ['nullable', 'boolean'],
            'include_overlap_cp' => ['nullable', 'boolean'],
            'sheets' => ['required', 'array', 'min:1', 'max:50'],
            'sheets.*.tab_name' => ['required', 'string', 'max:120'],
            'sheets.*.cs_user_id' => ['nullable', 'integer'],
            'sheets.*.rows' => ['required', 'array', 'max:5000'],
            'sheets.*.rows.*.no' => ['nullable', 'integer', 'min:1'],
            'sheets.*.rows.*.nama' => ['nullable', 'string', 'max:255'],
            'sheets.*.rows.*.no_wa' => ['nullable', 'string', 'max:50'],
            'sheets.*.rows.*.kota' => ['nullable', 'string', 'max:500'],
            'sheets.*.rows.*.tgl_order' => ['nullable', 'string', 'max:50'],
            'sheets.*.rows.*.hari_sejak_order' => ['nullable', 'integer'],
            'sheets.*.rows.*.produk' => ['nullable', 'string', 'max:2000'],
            'sheets.*.rows.*.nilai_order' => ['nullable', 'numeric'],
            'sheets.*.rows.*.kode_naskah' => ['nullable', 'string', 'max:50'],
            'sheets.*.rows.*.angle' => ['nullable', 'string', 'max:255'],
            'sheets.*.rows.*.cs_asal' => ['nullable', 'string', 'max:120'],
            'sheets.*.rows.*.segmen_rfm' => ['nullable', 'string', 'max:100'],
            'sheets.*.rows.*.flag' => ['nullable', 'string', 'max:255'],
        ]);

        $analysis = $this->editor()->analyze((string) $prog->brand, $data['sheets'], (int) $prog->id);
        foreach ($analysis['sheets'] as $sheet) {
            if ($sheet['row_count'] > 0 && $sheet['matched_user'] === null) {
                abort(422, "Tab '{$sheet['tab_name']}' belum dipetakan ke akun CS.");
            }
        }

        $result = $this->editor()->add($prog, $analysis, TodoCustomerEditor::allowedStatuses($data), $request->user()->id, true);

        return response()->json([
            'id' => (int) $prog->id,
            'added_customers' => $result['added'],
        ], 201);
    }

    /** Cari customer brand program (nama, HP, atau ID) untuk tombol Tambah customer. */
    public function customerSearch(Request $request, int $program): JsonResponse
    {
        $prog = DB::table('todo_programs')->where('id', $program)->first(['id', 'brand']);
        abort_unless($prog, 404);
        $q = trim((string) $request->query('q', ''));
        if (mb_strlen($q) < 2) {
            return response()->json(['customers' => []]);
        }

        $query = DB::table('customers as c')
            ->where(fn ($s) => $s->whereNull('c.brand')->orWhere('c.brand', $prog->brand))
            ->select(['c.id', 'c.customer_name', 'c.customer_phone', 'c.brand'])
            ->selectRaw('EXISTS (SELECT 1 FROM todo_customers tc JOIN todos t ON t.id = tc.todo_id WHERE t.program_id = ? AND tc.customer_id = c.id) AS in_program', [$prog->id])
            ->limit(20);
        $digits = preg_replace('/\D/', '', $q);
        $query->where(function ($s) use ($q, $digits) {
            $s->where('c.customer_name', 'ILIKE', '%'.addcslashes($q, '\\%_').'%');
            if ($digits !== '' && strlen($digits) >= 4) {
                $s->orWhere('c.customer_phone', 'LIKE', '%'.TodoProgramSupport::phoneKey($digits).'%');
            }
            if ($digits !== '' && $digits === $q && strlen($digits) <= 12) {
                $s->orWhere('c.id', (int) $digits);
            }
        });

        return response()->json(['customers' => $query->orderBy('c.customer_name')->get()->map(fn ($c) => [
            'id' => (int) $c->id,
            'customer_name' => $c->customer_name,
            'customer_phone' => $c->customer_phone,
            'in_program' => (bool) $c->in_program,
        ])]);
    }

    /**
     * Tambah customer ke program per CS (pratinjau bila apply=false). Klasifikasi sama dengan import.
     * items: [{customer_id | customer_phone, user_id}]
     */
    public function addCustomers(Request $request, int $program): JsonResponse
    {
        $prog = DB::table('todo_programs')->where('id', $program)->first(['id', 'brand', 'name', 'description', 'source', 'deadline', 'status']);
        abort_unless($prog, 404);
        abort_unless($prog->status === 'aktif', 422, 'Program sudah ditutup.');

        $data = $request->validate([
            'apply' => ['nullable', 'boolean'],
            'include_duplicates' => ['nullable', 'boolean'],
            'include_order_problem' => ['nullable', 'boolean'],
            'include_shipping' => ['nullable', 'boolean'],
            'include_repeated' => ['nullable', 'boolean'],
            'include_overlap_cp' => ['nullable', 'boolean'],
            'items' => ['required', 'array', 'min:1', 'max:2000'],
            'items.*.customer_id' => ['nullable', 'integer', 'min:1'],
            'items.*.customer_phone' => ['nullable', 'string', 'max:50'],
            'items.*.user_id' => ['required', 'integer'],
        ]);

        $sheets = [];
        foreach ($data['items'] as $it) {
            $uid = (int) $it['user_id'];
            $sheets[$uid] ??= ['tab_name' => "user#{$uid}", 'cs_user_id' => $uid, 'rows' => []];
            $sheets[$uid]['rows'][] = [
                'customer_id' => $it['customer_id'] ?? null,
                'no_wa' => $it['customer_phone'] ?? null,
            ];
        }
        $analysis = $this->editor()->analyze((string) $prog->brand, array_values($sheets), (int) $prog->id);
        $apply = (bool) ($data['apply'] ?? false);
        $result = $this->editor()->add($prog, $analysis, TodoCustomerEditor::allowedStatuses($data), $request->user()->id, $apply);

        return response()->json([
            'applied' => $apply,
            'summary' => $analysis['summary'],
            ...$result,
        ], $apply ? 201 : 200);
    }

    /** Keluarkan baris dari program, atau tandai dead (mode=mark_dead) untuk baris yang sudah dihubungi. */
    public function removeCustomers(Request $request, int $program): JsonResponse
    {
        abort_unless(DB::table('todo_programs')->where('id', $program)->exists(), 404);
        $data = $request->validate([
            'mode' => ['required', 'in:remove,mark_dead'],
            'todo_customer_ids' => ['required', 'array', 'min:1', 'max:2000'],
            'todo_customer_ids.*' => ['integer'],
            'force_contacted' => ['nullable', 'boolean'],
            'note' => ['nullable', 'string', 'max:2000'],
            'apply' => ['nullable', 'boolean'],
        ]);
        $ids = array_map('intval', $data['todo_customer_ids']);

        if ($data['mode'] === 'mark_dead') {
            $count = $this->editor()->markDead($ids, $data['note'] ?? null, $request->user()->id, [$program]);

            return response()->json(['marked_dead' => $count]);
        }

        $apply = (bool) ($data['apply'] ?? true);
        $result = $this->editor()->remove($ids, (bool) ($data['force_contacted'] ?? false), $apply, [$program]);

        return response()->json(['applied' => $apply, ...$result]);
    }

    /** Pindahkan baris program ini ke program aktif lain (brand sama). */
    public function moveCustomers(Request $request, int $program): JsonResponse
    {
        abort_unless(DB::table('todo_programs')->where('id', $program)->exists(), 404);
        $data = $request->validate([
            'todo_customer_ids' => ['required', 'array', 'min:1', 'max:2000'],
            'todo_customer_ids.*' => ['integer'],
            'target_program_id' => ['required', 'integer'],
            'target_user_id' => ['nullable', 'integer'],
            'close_empty_source' => ['nullable', 'boolean'],
            'apply' => ['nullable', 'boolean'],
        ]);
        $ids = DB::table('todo_customers as tc')->join('todos as t', 't.id', '=', 'tc.todo_id')
            ->where('t.program_id', $program)->whereIn('tc.id', array_map('intval', $data['todo_customer_ids']))
            ->pluck('tc.id')->map(fn ($v) => (int) $v)->all();
        abort_if($ids === [], 422, 'Tidak ada baris program ini yang dipilih.');

        $apply = (bool) ($data['apply'] ?? true);
        $result = $this->editor()->move(
            $ids,
            (int) $data['target_program_id'],
            isset($data['target_user_id']) ? (int) $data['target_user_id'] : null,
            (bool) ($data['close_empty_source'] ?? false),
            $request->user()->id,
            $apply
        );
        abort_if(isset($result['error']), 422, $result['error'] ?? '');

        return response()->json(['applied' => $apply, ...$result]);
    }

    /** Daftar naskah program untuk diubah Lead. */
    public function scripts(int $program): JsonResponse
    {
        abort_unless(DB::table('todo_programs')->where('id', $program)->exists(), 404);

        $rows = DB::table('todo_program_scripts')
            ->where('program_id', $program)
            ->orderBy('code')
            ->orderBy('step_no')
            ->get(['id', 'code', 'angle', 'step_no', 'body']);

        return response()->json(['scripts' => $rows]);
    }

    /** Ubah naskah program (berlaku untuk langkah yang belum terkirim karena dirender dinamis). */
    public function updateScripts(Request $request, int $program): JsonResponse
    {
        abort_unless(DB::table('todo_programs')->where('id', $program)->exists(), 404);

        $data = $request->validate([
            'scripts' => ['required', 'array', 'min:1', 'max:200'],
            'scripts.*.code' => ['required', 'string', 'max:50'],
            'scripts.*.angle' => ['nullable', 'string', 'max:255'],
            'scripts.*.step_no' => ['required', 'integer', 'min:1', 'max:20'],
            'scripts.*.body' => ['required', 'string', 'max:5000'],
        ]);

        $now = Carbon::now();
        $lead = $request->user();

        DB::transaction(function () use ($program, $data, $now, $lead) {
            foreach ($data['scripts'] as $sc) {
                $code = trim($sc['code']);
                $stepNo = (int) $sc['step_no'];
                $angle = isset($sc['angle']) ? trim((string) $sc['angle']) : null;

                $updated = DB::table('todo_program_scripts')
                    ->where('program_id', $program)
                    ->where('code', $code)
                    ->where('step_no', $stepNo)
                    ->update(['angle' => $angle, 'body' => $sc['body'], 'updated_at' => $now]);

                if (! $updated) {
                    DB::table('todo_program_scripts')->insert([
                        'program_id' => $program,
                        'code' => $code,
                        'angle' => $angle,
                        'step_no' => $stepNo,
                        'body' => $sc['body'],
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                }
            }
            DB::table('todo_programs')->where('id', $program)->update([
                'updated_by' => $lead->id,
                'updated_at' => $now,
            ]);
        });

        return response()->json(['updated' => count($data['scripts'])]);
    }

    /** Tutup program (status selesai, hilang dari antrian CS, tetap ada di Control Room). */
    public function close(Request $request, int $program): JsonResponse
    {
        abort_unless(DB::table('todo_programs')->where('id', $program)->exists(), 404);

        $now = Carbon::now();
        $lead = $request->user();

        DB::transaction(function () use ($program, $now, $lead) {
            DB::table('todo_programs')->where('id', $program)->update([
                'status' => 'selesai',
                'closed_at' => $now,
                'updated_by' => $lead->id,
                'updated_at' => $now,
            ]);
            DB::table('todos')->where('program_id', $program)->update([
                'status' => 'selesai',
                'updated_by' => $lead->id,
                'updated_at' => $now,
            ]);
        });

        return response()->json(['id' => $program, 'status' => 'selesai']);
    }

    /** Atur jendela atribusi order (hari setelah event sent pertama, default 14). */
    public function updateAttribution(Request $request, int $program): JsonResponse
    {
        abort_unless(DB::table('todo_programs')->where('id', $program)->exists(), 404);

        $data = $request->validate([
            'attribution_days' => ['required', 'integer', 'min:1', 'max:90'],
        ]);

        DB::table('todo_programs')->where('id', $program)->update([
            'attribution_days' => (int) $data['attribution_days'],
            'updated_by' => $request->user()->id,
            'updated_at' => Carbon::now(),
        ]);

        return response()->json(['id' => $program, 'attribution_days' => (int) $data['attribution_days']]);
    }

    /** Data export xlsx di browser (kolom sama seperti file sumber + status & catatan terbaru, batas 100 rb baris). */
    public function exportData(int $program): JsonResponse
    {
        $prog = DB::table('todo_programs')->where('id', $program)->first(['id', 'name', 'brand']);
        abort_unless($prog, 404);

        $statusLabels = DB::table('todo_program_statuses')
            ->where('program_id', $program)
            ->pluck('label', 'key')
            ->all();

        $anglesByCode = DB::table('todo_program_scripts')
            ->where('program_id', $program)
            ->where('step_no', 1)
            ->pluck('angle', 'code')
            ->all();

        $rows = DB::table('todo_customers as tc')
            ->join('todos as t', 't.id', '=', 'tc.todo_id')
            ->join('customers as c', 'c.id', '=', 'tc.customer_id')
            ->leftJoin('users as u', 'u.id', '=', 't.user_id')
            ->where('t.program_id', $program)
            ->selectRaw("tc.sort_order, COALESCE(u.display_name, t.cs_name, 'CS') AS cs_name,
                c.customer_name, c.customer_phone, c.rfm_segment, tc.script_code,
                COALESCE(tc.flow_status, 'belum') AS flow_status, tc.customer_reply, tc.cs_note, tc.context,
                to_char(tc.contacted_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS tgl_chat")
            ->orderBy('cs_name')
            ->orderByRaw('tc.sort_order ASC NULLS LAST, tc.id ASC')
            ->limit(100000)
            ->get();

        $out = $rows->map(function ($r) use ($statusLabels, $anglesByCode) {
            $ctx = is_string($r->context) ? (json_decode($r->context, true) ?: []) : (array) ($r->context ?? []);

            return [
                'cs_name' => $r->cs_name,
                'no' => $r->sort_order,
                'cs_asal' => $ctx['cs_asal'] ?? '',
                'segmen_rfm' => $ctx['segmen_rfm'] ?? ($r->rfm_segment ?? ''),
                'nama' => $r->customer_name ?? '',
                'no_wa' => $r->customer_phone ?? '',
                'kota' => $ctx['kota'] ?? '',
                'tgl_order' => $ctx['tgl_order'] ?? '',
                'hari_sejak_order' => $ctx['hari_sejak_order'] ?? '',
                'produk' => $ctx['produk'] ?? '',
                'nilai_order' => $ctx['nilai_order'] ?? '',
                'kode_naskah' => $r->script_code ?? '',
                'angle' => $r->script_code ? ($anglesByCode[$r->script_code] ?? '') : '',
                'status' => $statusLabels[$r->flow_status] ?? $r->flow_status,
                'tgl_chat' => $r->tgl_chat ?? '',
                'respon_customer' => $r->customer_reply ?? '',
                'catatan_cs' => $r->cs_note ?? '',
            ];
        })->values()->all();

        return response()->json([
            'program_name' => $prog->name,
            'brand' => $prog->brand,
            'rows' => $out,
        ]);
    }

    /**
     * Hitung atribusi order dari tabel orders (tanpa duplikasi data order) dan otomatis tandai reordered
     * untuk customer yang punya order sah dalam $attributionDays hari setelah event sent pertama.
     *
     * @return array{revenue_by_todo: array<int, float>, total_revenue: float, pending_reorder_marks: int}
     */
    private function syncOrderAttribution(int $program, string $brand, int $attributionDays, bool $write = true): array
    {
        $rows = OrderAttribution::rowsForProgram($program, $brand, $attributionDays);

        $revenueByTodo = [];
        $totalRevenue = 0.0;
        $toMarkReordered = [];

        foreach ($rows as $r) {
            $rev = (float) $r->revenue;
            $tid = (int) $r->todo_id;
            $revenueByTodo[$tid] = ($revenueByTodo[$tid] ?? 0.0) + $rev;
            $totalRevenue += $rev;

            if (! in_array($r->flow_status, ['reordered', 'dead'], true)) {
                $toMarkReordered[] = (int) $r->tc_id;
            }
        }

        if ($write && $toMarkReordered !== []) {
            $now = Carbon::now();
            DB::transaction(function () use ($toMarkReordered, $now) {
                DB::table('todo_customers')
                    ->whereIn('id', $toMarkReordered)
                    ->update([
                        'flow_status' => 'reordered',
                        'next_step_no' => null,
                        'next_due_on' => null,
                        'updated_at' => $now,
                    ]);

                $events = array_map(fn ($id) => [
                    'todo_customer_id' => $id,
                    'step_no' => null,
                    'kind' => 'outcome',
                    'flow_status' => 'reordered',
                    'channel' => null,
                    'body' => 'Order lagi terdeteksi otomatis dari data order',
                    'created_by' => null,
                    'created_at' => $now,
                ], $toMarkReordered);

                foreach (array_chunk($events, 500) as $chunk) {
                    DB::table('todo_customer_events')->insert($chunk);
                }
            });
        }

        return [
            'revenue_by_todo' => $revenueByTodo,
            'total_revenue' => $totalRevenue,
            'pending_reorder_marks' => $write ? 0 : count($toMarkReordered),
        ];
    }

    /** Daftar akun CS aktif untuk pemetaan tab xlsx di Buat Program. */
    public function csUsers(Request $request): JsonResponse
    {
        $brand = $request->query('brand');
        $q = DB::table('users')
            ->where('is_active', true)
            ->where('role', 'cs')
            ->orderBy('display_name');

        if ($brand && in_array($brand, ['amura', 'reglow'], true)) {
            $q->where(function ($sub) use ($brand) {
                $sub->whereNull('brand_scope')->orWhere('brand_scope', $brand);
            });
        }

        return response()->json([
            'users' => $q->get(['id', 'username', 'display_name', 'brand_scope']),
        ]);
    }

    /**
     * Pratinjau import xlsx tanpa menulis apa pun ke DB.
     * Termasuk guardrail kualitas data: status order terakhir (problem/batal/retur, shipping, sudah repeat),
     * overlap CP (follow_ups), dan duplikat No WA dalam file yang sama.
     */
    public function importPreview(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['required', 'in:amura,reglow'],
            'source' => ['nullable', 'string', 'max:255'],
            'sheets' => ['required', 'array', 'min:1', 'max:50'],
            'sheets.*.tab_name' => ['required', 'string', 'max:120'],
            'sheets.*.cs_user_id' => ['nullable', 'integer'],
            'sheets.*.rows' => ['required', 'array', 'max:5000'],
            'sheets.*.rows.*.no' => ['nullable', 'integer', 'min:1'],
            'sheets.*.rows.*.nama' => ['nullable', 'string', 'max:255'],
            'sheets.*.rows.*.no_wa' => ['nullable', 'string', 'max:50'],
            'sheets.*.rows.*.kota' => ['nullable', 'string', 'max:500'],
            'sheets.*.rows.*.tgl_order' => ['nullable', 'string', 'max:50'],
            'sheets.*.rows.*.hari_sejak_order' => ['nullable', 'integer'],
            'sheets.*.rows.*.produk' => ['nullable', 'string', 'max:2000'],
            'sheets.*.rows.*.nilai_order' => ['nullable', 'numeric'],
            'sheets.*.rows.*.kode_naskah' => ['nullable', 'string', 'max:50'],
            'sheets.*.rows.*.angle' => ['nullable', 'string', 'max:255'],
            'sheets.*.rows.*.cs_asal' => ['nullable', 'string', 'max:120'],
            'sheets.*.rows.*.segmen_rfm' => ['nullable', 'string', 'max:100'],
            'sheets.*.rows.*.flag' => ['nullable', 'string', 'max:255'],
        ]);

        $analysis = $this->editor()->analyze($data['brand'], $data['sheets']);

        return response()->json([
            'summary' => $analysis['summary'],
            'sheets' => $analysis['sheets'],
            'cs_users' => $analysis['cs_users'],
            'issues' => $analysis['issues'],
        ]);
    }

    /** Buat program baru beserta langkah, naskah, status alur, todo per CS, dan todo_customers. */
    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['required', 'in:amura,reglow'],
            'name' => ['required', 'string', 'max:255'],
            'description' => ['nullable', 'string', 'max:2000'],
            'sop' => ['nullable', 'string', 'max:15000'],
            'source' => ['nullable', 'string', 'max:255'],
            'starts_on' => ['nullable', 'date_format:Y-m-d'],
            'deadline' => ['nullable', 'date_format:Y-m-d'],
            'include_duplicates' => ['nullable', 'boolean'],
            'include_order_problem' => ['nullable', 'boolean'],
            'include_shipping' => ['nullable', 'boolean'],
            'include_repeated' => ['nullable', 'boolean'],
            'include_overlap_cp' => ['nullable', 'boolean'],
            'steps' => ['nullable', 'array', 'min:1', 'max:10'],
            'steps.*.step_no' => ['required', 'integer', 'min:1', 'max:20'],
            'steps.*.label' => ['required', 'string', 'max:100'],
            'steps.*.offset_days' => ['required', 'integer', 'min:0', 'max:365'],
            'scripts' => ['nullable', 'array', 'max:200'],
            'scripts.*.code' => ['required', 'string', 'max:50'],
            'scripts.*.angle' => ['nullable', 'string', 'max:255'],
            'scripts.*.step_no' => ['required', 'integer', 'min:1', 'max:20'],
            'scripts.*.body' => ['required', 'string', 'max:5000'],
            'statuses' => ['nullable', 'array', 'min:1', 'max:20'],
            'statuses.*.key' => ['required', 'string', 'max:40'],
            'statuses.*.label' => ['required', 'string', 'max:100'],
            'statuses.*.sort' => ['required', 'integer', 'min:0', 'max:100'],
            'statuses.*.is_terminal' => ['required', 'boolean'],
            'sheets' => ['required', 'array', 'min:1', 'max:50'],
            'sheets.*.tab_name' => ['required', 'string', 'max:120'],
            'sheets.*.cs_user_id' => ['nullable', 'integer'],
            'sheets.*.rows' => ['required', 'array', 'max:5000'],
            'sheets.*.rows.*.no' => ['nullable', 'integer', 'min:1'],
            'sheets.*.rows.*.nama' => ['nullable', 'string', 'max:255'],
            'sheets.*.rows.*.no_wa' => ['nullable', 'string', 'max:50'],
            'sheets.*.rows.*.kota' => ['nullable', 'string', 'max:500'],
            'sheets.*.rows.*.tgl_order' => ['nullable', 'string', 'max:50'],
            'sheets.*.rows.*.hari_sejak_order' => ['nullable', 'integer'],
            'sheets.*.rows.*.produk' => ['nullable', 'string', 'max:2000'],
            'sheets.*.rows.*.nilai_order' => ['nullable', 'numeric'],
            'sheets.*.rows.*.kode_naskah' => ['nullable', 'string', 'max:50'],
            'sheets.*.rows.*.angle' => ['nullable', 'string', 'max:255'],
            'sheets.*.rows.*.cs_asal' => ['nullable', 'string', 'max:120'],
            'sheets.*.rows.*.segmen_rfm' => ['nullable', 'string', 'max:100'],
            'sheets.*.rows.*.flag' => ['nullable', 'string', 'max:255'],
        ]);

        $includeDuplicates = (bool) ($data['include_duplicates'] ?? false);
        $includeOrderProblem = (bool) ($data['include_order_problem'] ?? false);
        $includeShipping = array_key_exists('include_shipping', $data) ? (bool) $data['include_shipping'] : true;
        $includeRepeated = (bool) ($data['include_repeated'] ?? false);
        $includeOverlapCp = (bool) ($data['include_overlap_cp'] ?? false);

        $analysis = $this->editor()->analyze($data['brand'], $data['sheets']);

        foreach ($analysis['sheets'] as $sheet) {
            if ($sheet['row_count'] > 0 && $sheet['matched_user'] === null) {
                abort(422, "Tab '{$sheet['tab_name']}' belum dipetakan ke akun CS.");
            }
        }

        $steps = ! empty($data['steps']) ? $data['steps'] : TodoProgramSupport::DEFAULT_STEPS;
        usort($steps, fn ($a, $b) => $a['step_no'] <=> $b['step_no']);
        $firstStepNo = (int) $steps[0]['step_no'];

        $statuses = ! empty($data['statuses']) ? $data['statuses'] : TodoProgramSupport::DEFAULT_STATUSES;
        $scripts = $data['scripts'] ?? [];

        $user = $request->user();
        $now = Carbon::now();
        $startsOn = $data['starts_on'] ?? TodoProgramSupport::todayWib();

        $allowedStatuses = ['ready'];
        if ($includeShipping) {
            $allowedStatuses[] = 'order_shipping';
        }
        if ($includeDuplicates) {
            $allowedStatuses[] = 'duplicate_active';
        }
        if ($includeOrderProblem) {
            $allowedStatuses[] = 'order_problem';
        }
        if ($includeRepeated) {
            $allowedStatuses[] = 'already_repeated';
        }
        if ($includeOverlapCp) {
            $allowedStatuses[] = 'overlap_cp';
        }

        $result = DB::transaction(function () use (
            $data, $analysis, $allowedStatuses, $steps, $firstStepNo, $statuses, $scripts, $user, $now, $startsOn
        ) {
            $programId = DB::table('todo_programs')->insertGetId([
                'brand' => $data['brand'],
                'name' => trim($data['name']),
                'description' => $data['description'] ?? null,
                'sop' => $data['sop'] ?? null,
                'source' => $data['source'] ?? null,
                'starts_on' => $startsOn,
                'deadline' => $data['deadline'] ?? null,
                'status' => 'aktif',
                'created_by' => $user->id,
                'updated_by' => $user->id,
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            DB::table('todo_program_steps')->insert(array_map(fn ($s) => [
                'program_id' => $programId,
                'step_no' => (int) $s['step_no'],
                'label' => trim($s['label']),
                'offset_days' => (int) $s['offset_days'],
                'created_at' => $now,
                'updated_at' => $now,
            ], $steps));

            if ($scripts) {
                $dedupScripts = [];
                foreach ($scripts as $sc) {
                    $key = trim($sc['code']).'|'.(int) $sc['step_no'];
                    $dedupScripts[$key] = [
                        'program_id' => $programId,
                        'code' => trim($sc['code']),
                        'angle' => isset($sc['angle']) ? trim((string) $sc['angle']) : null,
                        'step_no' => (int) $sc['step_no'],
                        'body' => $sc['body'],
                        'created_at' => $now,
                        'updated_at' => $now,
                    ];
                }
                DB::table('todo_program_scripts')->insert(array_values($dedupScripts));
            }

            DB::table('todo_program_statuses')->insert(array_map(fn ($st) => [
                'program_id' => $programId,
                'key' => trim($st['key']),
                'label' => trim($st['label']),
                'sort' => (int) $st['sort'],
                'is_terminal' => (bool) $st['is_terminal'],
            ], $statuses));

            $createdTodos = 0;
            $createdCustomers = 0;

            foreach ($analysis['resolved_sheets'] as $sheet) {
                $csUser = $sheet['matched_user'];
                if (! $csUser) {
                    continue;
                }
                $eligible = array_values(array_filter(
                    $sheet['classified_rows'],
                    fn ($r) => in_array($r['status'], $allowedStatuses, true)
                ));
                if (! $eligible) {
                    continue;
                }

                $todoId = DB::table('todos')->insertGetId([
                    'program_id' => $programId,
                    'user_id' => $csUser['id'],
                    'cs_name' => $csUser['display_name'],
                    'title' => trim($data['name']),
                    'description' => $data['description'] ?? null,
                    'source_segment' => $data['source'] ?? null,
                    'deadline' => $data['deadline'] ?? null,
                    'priority' => 'tinggi',
                    'status' => 'belum',
                    'brand' => $data['brand'],
                    'updated_by' => $user->id,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
                $createdTodos++;

                $inserts = [];
                foreach ($eligible as $idx => $item) {
                    $row = $item['raw'];
                    $flag = $row['flag'] ?? null;
                    if (! $flag) {
                        $flag = CustomerGreetingFormatter::format($item['customer_name'] ?? ($row['nama'] ?? ''))['flag'];
                    }

                    $context = array_filter([
                        'tgl_order' => $row['tgl_order'] ?? null,
                        'hari_sejak_order' => isset($row['hari_sejak_order']) ? (int) $row['hari_sejak_order'] : null,
                        'produk' => $row['produk'] ?? null,
                        'nilai_order' => isset($row['nilai_order']) ? (float) $row['nilai_order'] : null,
                        'kota' => $row['kota'] ?? null,
                        'cs_asal' => $row['cs_asal'] ?? null,
                        'segmen_rfm' => $row['segmen_rfm'] ?? null,
                        'flag' => $flag,
                    ], fn ($v) => $v !== null && $v !== '');

                    $inserts[] = [
                        'todo_id' => $todoId,
                        'customer_id' => $item['customer_id'],
                        'cs_name' => $csUser['display_name'],
                        'sort_order' => isset($row['no']) ? (int) $row['no'] : ($idx + 1),
                        'context' => json_encode($context, JSON_UNESCAPED_UNICODE),
                        'script_code' => ! empty($row['kode_naskah']) ? trim((string) $row['kode_naskah']) : null,
                        'flow_status' => 'belum',
                        'next_step_no' => $firstStepNo,
                        'next_due_on' => null,
                        'updated_by' => $user->id,
                        'updated_at' => $now,
                    ];
                }

                foreach (array_chunk($inserts, 500) as $chunk) {
                    DB::table('todo_customers')->insert($chunk);
                }
                $createdCustomers += count($inserts);
            }

            return [
                'id' => $programId,
                'created_todos' => $createdTodos,
                'created_customers' => $createdCustomers,
            ];
        });

        return response()->json([
            'id' => (int) $result['id'],
            'name' => trim($data['name']),
            'summary' => [
                'created_todos' => $result['created_todos'],
                'created_customers' => $result['created_customers'],
                'skipped_not_found' => $analysis['summary']['not_found'],
                'skipped_dead' => $analysis['summary']['dead'],
                'skipped_wrong_brand' => $analysis['summary']['wrong_brand'],
                'skipped_duplicate' => $includeDuplicates
                    ? $analysis['summary']['duplicate_in_file']
                    : ($analysis['summary']['duplicate_active'] + $analysis['summary']['duplicate_in_file']),
                'skipped_order_problem' => $includeOrderProblem ? 0 : $analysis['summary']['order_problem'],
                'skipped_shipping' => $includeShipping ? 0 : $analysis['summary']['order_shipping'],
                'skipped_repeated' => $includeRepeated ? 0 : $analysis['summary']['already_repeated'],
                'skipped_overlap_cp' => $includeOverlapCp ? 0 : $analysis['summary']['overlap_cp'],
            ],
        ], 201);
    }

    private function editor(): TodoCustomerEditor
    {
        return app(TodoCustomerEditor::class);
    }
}
