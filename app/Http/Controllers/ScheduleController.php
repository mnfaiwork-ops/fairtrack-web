<?php

namespace App\Http\Controllers;

use App\Cs\CpScripts;
use App\Cs\CsScope;
use App\Cs\ScheduleGenerator;
use App\Models\User;
use App\TodoProgram\TodoProgramSupport;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Onboarding + Follow Up sisi CS (scheduleQueries.ts FT CS). CS hanya melihat dan mengubah jadwal
 * order miliknya. Baris kembar warisan dibaca sebagai satu (status terjauh menang) dan ditulis bersama.
 */
class ScheduleController extends Controller
{
    private const READONLY_STAGE = ScheduleGenerator::CP3_STAGE;

    /** Batas hari lewat jatuh tempo per tahap; hanya membatasi baris 'belum'. */
    private const OVERDUE_DAYS = [0 => 5, 15 => 10, 30 => 14, 35 => 7, 39 => 7];

    public function index(Request $request, string $table): JsonResponse
    {
        $filters = $this->filters($request);
        [$where, $whereBindings] = $this->outerWhere($table, $filters, $filters['stage'] ?? null);
        [$cte, $bindings] = $this->deduped($request->user(), $table, $filters, $where, $whereBindings);
        $organic = $table === 'follow_ups' ? 't.last_organic_contact' : 'NULL';
        $wib = fn (string $col) => "to_char({$col} AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS')";

        $rows = DB::select(
            "WITH {$cte}
             SELECT t.id, t.order_id, t.customer_id, t.stage, t.scheduled_date, t.status, t.channel, t.note, t.contact_status,
               {$organic} AS last_organic_contact,
               o.awb, {$wib('o.complete_date')} AS complete_date, o.product_summary, o.brand, o.cs_retention_name, o.total AS order_total,
               c.customer_name, c.customer_phone,
               {$wib('c.last_followup_at')} AS global_last_followup_at, c.last_followup_channel AS global_last_followup_channel,
               1 + COALESCE(p.n, 0) AS order_no,
               COALESCE(o.total, 0) + COALESCE(p.spend, 0) AS lifetime_spend,
               extract(epoch FROM o.order_at - p.last_at) / 86400 AS days_since_prev,
               ep.broadcast_name AS everpro_broadcast_name, ep.created_at_wib AS everpro_created_at,
               to_char(cp3.at, 'YYYY-MM-DD HH24:MI:SS') AS broadcast_at, cp3.source AS broadcast_source
             FROM t
             JOIN orders o ON o.id = t.order_id
             LEFT JOIN customers c ON c.id = t.customer_id
             LEFT JOIN LATERAL (
               SELECT count(*) AS n, sum(q.total) AS spend, max(q.order_at) AS last_at FROM orders q
                WHERE q.customer_id = o.customer_id AND lower(q.brand) = lower(o.brand)
                  AND q.id <> o.id AND q.order_at < o.order_at
                  AND COALESCE(q.status_fulfillment, '') NOT IN ('cancelled', 'request_cancel', 'cancelled_return')
                  AND NOT (q.product_summary = o.product_summary AND o.order_at - q.order_at < interval '1 day')
             ) p ON o.customer_id IS NOT NULL
             LEFT JOIN LATERAL (
               SELECT eb.broadcast_name, eb.created_at_wib FROM everpro_blasts eb
                WHERE eb.to_number = c.customer_phone AND eb.blast_status IN ('success','delivered','read')
                  AND everpro_wib(eb.created_at_wib) BETWEEN substr(t.scheduled_date,1,10)::date - 3 AND substr(t.scheduled_date,1,10)::date + 3
                ORDER BY everpro_wib(eb.created_at_wib) ASC NULLS LAST, eb.id ASC LIMIT 1
             ) ep ON true
             LEFT JOIN LATERAL (
               SELECT b.at, b.source FROM {$table} c3 CROSS JOIN LATERAL cp3_broadcast(c3.customer_id, c3.scheduled_date) b
                WHERE c3.order_id = t.order_id AND c3.stage = ".self::READONLY_STAGE."
                ORDER BY b.at DESC LIMIT 1
             ) cp3 ON t.stage >= ".self::READONLY_STAGE."
             WHERE {$where}
             ORDER BY t.scheduled_date DESC",
            [...$bindings, ...$whereBindings]
        );

        return response()->json(['rows' => array_map(function ($r) {
            $r->order_total = $r->order_total === null ? null : (float) $r->order_total;
            $r->lifetime_spend = $r->lifetime_spend === null ? null : (float) $r->lifetime_spend;
            $r->days_since_prev = $r->days_since_prev === null ? null : (float) $r->days_since_prev;

            return $r;
        }, $rows)]);
    }

    public function counts(Request $request, string $table): JsonResponse
    {
        $filters = $this->filters($request);
        [$where, $whereBindings] = $this->outerWhere($table, $filters, self::READONLY_STAGE, forCounts: true);
        [$cte, $bindings] = $this->deduped($request->user(), $table, $filters, $where, $whereBindings);

        $rows = DB::select(
            "WITH {$cte} SELECT t.stage, count(*) AS n FROM t JOIN orders o ON o.id = t.order_id WHERE {$where} GROUP BY t.stage",
            [...$bindings, ...$whereBindings]
        );
        $byStage = collect($rows)->pluck('n', 'stage')->map(fn ($n) => (int) $n);
        // "Semua" tanpa CP3 'belum': itu tugas broadcast. Tab CP3 tetap menghitungnya.
        $waitingCp3 = in_array('belum', $filters['statuses'] ?? [], true) || empty($filters['statuses'])
            ? (int) collect(DB::select(
                "WITH {$cte} SELECT count(*) AS n FROM t JOIN orders o ON o.id = t.order_id WHERE {$where} AND t.stage = ? AND t.status = 'belum'",
                [...$bindings, ...$whereBindings, self::READONLY_STAGE]
            ))->first()->n
            : 0;

        return response()->json([
            'all' => $byStage->sum() - $waitingCp3,
            'day0' => $byStage->get(0, 0),
            'day15' => $byStage->get(15, 0),
            'day30' => $byStage->get(30, 0),
            'cp4' => $byStage->get(35, 0),
            'cp5' => $byStage->get(39, 0),
        ]);
    }

    /**
     * Completion rate Laporan (getCompletionRate FT CS): semua jadwal milik CS di semua brand, satu baris
     * per (order, tahap). CP3 yang masih menunggu adalah tugas broadcast, jadi tidak dihitung.
     */
    public function completion(Request $request, string $table): JsonResponse
    {
        [$scope, $bindings] = CsScope::orders($request->user());
        $row = DB::selectOne(
            "WITH t AS (
               SELECT DISTINCT ON (s.order_id, s.stage) s.stage, s.status FROM {$table} s JOIN orders o ON o.id = s.order_id
                WHERE {$scope}
                ORDER BY s.order_id, s.stage, CASE s.status WHEN 'sudah' THEN 0 WHEN 'skip' THEN 1 ELSE 2 END, s.id DESC)
             SELECT count(*) FILTER (WHERE NOT (stage = ".self::READONLY_STAGE." AND status = 'belum')) AS total,
                    count(*) FILTER (WHERE status = 'sudah') AS done FROM t",
            $bindings
        );
        $total = (int) $row->total;
        $done = (int) $row->done;

        return response()->json(['total' => $total, 'done' => $done, 'rate' => $total > 0 ? round($done / $total * 100, 1) : 0]);
    }

    public function markDone(Request $request, string $table): JsonResponse
    {
        $data = $request->validate([
            'ids' => ['required', 'array', 'min:1', 'max:500'],
            'ids.*' => ['integer'],
            'channel' => ['required', Rule::in(TrackerController::CHANNELS)],
            'status' => ['required', Rule::in(TrackerController::STATUSES)],
            'note' => ['present', 'nullable', 'string', 'max:5000'],
            // khusus web (T16): naskah CP1/CP2 yang terakhir disalin CS, per id jadwal.
            'script_codes' => ['nullable', 'array'],
            'script_codes.*' => ['nullable', 'string', 'max:20'],
        ]);
        $user = $request->user();
        $targets = $this->ownedTargets($user, $table, $data['ids']);
        $codes = $data['script_codes'] ?? [];

        $generator = app(ScheduleGenerator::class);
        DB::transaction(function () use ($table, $targets, $data, $user, $generator, $codes) {
            $now = now();
            foreach ($targets as $t) {
                $this->pairQuery($table, $t)->update([
                    'status' => 'sudah', 'channel' => $data['channel'], 'contact_status' => $data['status'],
                    'note' => $data['note'] ?: null, 'completed_at' => $now, 'completed_by' => $user->id,
                    'updated_at' => $now, 'updated_by' => $user->id,
                    'script_code' => in_array((int) $t->stage, CpScripts::STAGES, true) ? (($codes[$t->id] ?? null) ?: null) : null,
                    ...($table === 'follow_ups' && $data['channel'] === 'organic_wa' ? ['last_organic_contact' => $now->copy()->setTimezone('Asia/Jakarta')->format('Y-m-d H:i:s')] : []),
                ]);
                if ($t->customer_id) {
                    DB::table('customers')->where('id', $t->customer_id)->update([
                        'last_followup_at' => $now, 'last_followup_channel' => $data['channel'],
                        ...($data['status'] === 'closing' ? ['last_closing_at' => $now] : []),
                    ]);
                }
            }
            if ($data['status'] === 'closing' && collect($targets)->contains(fn ($t) => (int) $t->stage === 35)) {
                $generator->skipCp5AfterCp4Closing($table);
            }
        });

        return response()->json(['updated' => count($targets)]);
    }

    /** Naskah aktif CP1/CP2 satu jalur untuk panel Naskah CS (khusus web, T16). */
    public function scripts(Request $request, string $table): JsonResponse
    {
        $data = $request->validate(['brand' => ['required', Rule::in(CpScripts::BRANDS)]]);
        $user = $request->user();
        $rows = array_values(array_filter(CpScripts::forBrand($data['brand'], true), fn ($r) => $r->jalur === $table));

        return response()->json([
            'cs_name' => TodoProgramSupport::shortCsName((string) ($user->display_name ?: $user->username)),
            'scripts' => array_map(fn ($r) => [
                'stage' => $r->stage, 'code' => $r->code, 'angle' => $r->angle, 'body' => $r->body,
            ], $rows),
            'products' => (object) CpScripts::productNames($data['brand']),
        ]);
    }

    public function skip(Request $request, string $table): JsonResponse
    {
        $data = $request->validate([
            'ids' => ['required', 'array', 'min:1', 'max:500'],
            'ids.*' => ['integer'],
            'reason' => ['required', 'string', 'max:1000'],
        ]);
        $user = $request->user();
        $targets = $this->ownedTargets($user, $table, $data['ids']);

        DB::transaction(function () use ($table, $targets, $data, $user) {
            foreach ($targets as $t) {
                $this->pairQuery($table, $t)->update([
                    'status' => 'skip', 'skip_reason' => $data['reason'], 'updated_at' => now(), 'updated_by' => $user->id,
                ]);
            }
        });

        return response()->json(['updated' => count($targets)]);
    }

    /** @return array<string, mixed> */
    private function filters(Request $request): array
    {
        return $request->validate([
            'stage' => ['nullable', 'integer', Rule::in(array_keys(self::OVERDUE_DAYS))],
            'statuses' => ['nullable', 'array'],
            'statuses.*' => ['in:belum,sudah,skip'],
            'brand' => ['required', 'in:amura,reglow'],
            'date_from' => ['nullable', 'date_format:Y-m-d'],
            'date_to' => ['nullable', 'date_format:Y-m-d'],
        ]);
    }

    /** CTE `t`: satu baris per (order_id, stage) milik CS, sudah > skip > belum. */
    private function deduped(User $user, string $table, array $filters, string $where, array $whereBindings): array
    {
        [$scope, $scopeBindings] = CsScope::orders($user);
        // Prefilter: hanya pasangan (order, tahap) yang punya minimal satu baris lolos filter luar. Baris yang
        // terpilih DISTINCT ON selalu salah satu baris pasangannya, jadi pasangan tanpa baris lolos tidak mungkin
        // muncul di hasil. Hasil sama, tetapi dedupe tidak lagi mengurutkan seluruh riwayat jadwal CS
        // (Onboarding Nurul: 63 rb baris jadi ratusan; uji beban 15 CS, 25 Nov 2026). Filter luar hanya
        // memakai kolom t.*, jadi bisa dipakai ulang di subquery beralias t.
        $cte = "t AS (
          SELECT DISTINCT ON (s.order_id, s.stage) s.* FROM {$table} s JOIN orders o ON o.id = s.order_id
           WHERE {$scope} AND o.brand = ?
             AND (s.order_id, s.stage) IN (SELECT t.order_id, t.stage FROM {$table} t WHERE {$where})
           ORDER BY s.order_id, s.stage, CASE s.status WHEN 'sudah' THEN 0 WHEN 'skip' THEN 1 ELSE 2 END, s.id DESC
        )";

        return [$cte, [...$scopeBindings, $filters['brand'], ...$whereBindings]];
    }

    /** @return array{0:string, 1:list<mixed>} */
    private function outerWhere(string $table, array $filters, ?int $stage, bool $forCounts = false): array
    {
        $where = [];
        $bindings = [];
        if (! $forCounts && $stage !== null) {
            $where[] = 't.stage = ?';
            $bindings[] = $stage;
        }
        if (! $forCounts && $stage !== self::READONLY_STAGE) {
            $where[] = "NOT (t.stage = ".self::READONLY_STAGE." AND t.status = 'belum')";
        }
        if (! empty($filters['statuses'])) {
            $where[] = 't.status IN ('.implode(',', array_fill(0, count($filters['statuses']), '?')).')';
            array_push($bindings, ...$filters['statuses']);
        }
        if (! empty($filters['date_from'])) {
            $where[] = 't.scheduled_date >= ?';
            $bindings[] = $filters['date_from'];
        }
        if (! empty($filters['date_to'])) {
            // Tahap 0 menyimpan jam, jadi tanggal saja dibandingkan per 10 karakter.
            $where[] = 'substr(t.scheduled_date, 1, 10) <= ?';
            $bindings[] = $filters['date_to'];
        }
        $cases = '';
        foreach (self::OVERDUE_DAYS as $s => $days) {
            $cases .= " WHEN {$s} THEN ?::date - substr(t.scheduled_date, 1, 10)::date <= {$days}";
            $bindings[] = now('Asia/Jakarta')->toDateString();
        }
        $where[] = "(t.status <> 'belum' OR CASE t.stage{$cases} ELSE true END)";
        // CP4 dan CP5 dibuat bersamaan tapi berupa dua langkah (Fai, 3 Nov): tampil saat jatuh tempo,
        // dan CP5 baru setelah CP4 order yang sama selesai, di-skip, atau lewat batas 7 hari.
        $today = now('Asia/Jakarta')->toDateString();
        $where[] = "(t.status <> 'belum' OR t.stage NOT IN (35, 39) OR (
            substr(t.scheduled_date, 1, 10) <= ?
            AND (t.stage = 35 OR NOT EXISTS (SELECT 1 FROM {$table} c4
              WHERE c4.order_id = t.order_id AND c4.stage = 35 AND c4.status = 'belum'
                AND ?::date - substr(c4.scheduled_date, 1, 10)::date <= 7))))";
        array_push($bindings, $today, $today);

        return [implode(' AND ', $where), $bindings];
    }

    /** Pemilik diperiksa per id; satu saja di luar haknya atau CP3 menggagalkan semua. */
    private function ownedTargets(User $user, string $table, array $ids): array
    {
        [$scope, $bindings] = CsScope::orders($user);
        $marks = implode(',', array_fill(0, count($ids), '?'));
        $rows = DB::select(
            "SELECT DISTINCT s.id, s.order_id, s.stage, s.customer_id FROM {$table} s JOIN orders o ON o.id = s.order_id
              WHERE s.id IN ({$marks}) AND {$scope}",
            [...$ids, ...$bindings]
        );
        abort_if(count($rows) !== count(array_unique($ids)), 404, 'Jadwal tidak ditemukan');
        abort_if(collect($rows)->contains(fn ($r) => (int) $r->stage === self::READONLY_STAGE), 422, 'CP3 dikirim lewat broadcast, tidak bisa diubah');

        return $rows;
    }

    private function pairQuery(string $table, object $target)
    {
        return DB::table($table)->where('order_id', $target->order_id)->where('stage', $target->stage);
    }
}
