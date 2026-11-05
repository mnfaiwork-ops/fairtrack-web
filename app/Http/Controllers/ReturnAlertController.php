<?php

namespace App\Http\Controllers;

use App\Cs\CsScope;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Return Alert sisi CS (returnAlertQueries.ts FT CS). CS hanya melihat dan menangani alert order
 * miliknya. Penanganan berlaku untuk semua alert satu order, karena satu paket punya satu alert per
 * tahap; di desktop aturan ini baru diterapkan Lead saat menggabungkan file CS.
 */
class ReturnAlertController extends Controller
{
    /** Order sebelum tanggal ini backlog: dihitung, tidak pernah dieskalasi. Sama dengan Lead. */
    private const ESCALATION_START = '2026-09-14';

    private const ESCALATION_WARN = 3;

    private const ESCALATION_OVERDUE = 7;

    public function index(Request $request): JsonResponse
    {
        [$where, $bindings] = $this->conditions($request);
        $data = $request->validate([
            'page' => ['nullable', 'integer', 'min:0'],
            'page_size' => ['nullable', 'integer', 'min:1', 'max:50000'],
        ]);
        $size = $data['page_size'] ?? 50;
        $wib = fn (string $col) => "to_char({$col} AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS')";
        $month = now('Asia/Jakarta')->format('Y-m');

        $rows = DB::select(
            "SELECT ra.id, ra.order_id, ra.customer_id, ra.category, ra.reason_return, ra.note,
               {$wib('ra.detected_at')} AS detected_at, CASE WHEN ra.is_handled THEN 1 ELSE 0 END AS is_handled,
               ra.handling_note, {$wib('ra.handled_at')} AS handled_at, ra.resolution,
               o.customer_name, o.customer_phone, o.customer_address, o.product_summary, o.total,
               o.awb, o.courier, o.courier_services, {$wib('o.order_at')} AS order_at, o.note AS order_note, o.brand, o.cs_retention_name,
               (SELECT count(*) FROM return_handling_events e WHERE e.order_id = ra.order_id AND e.resolution = 'delivery_attempt') AS attempts
             FROM return_alerts ra JOIN orders o ON o.id = ra.order_id
             WHERE {$where}
             ORDER BY CASE WHEN {$wib('o.order_at')} LIKE ? THEN 0 ELSE 1 END, o.order_at DESC NULLS LAST, ra.id DESC
             LIMIT ? OFFSET ?",
            [...$bindings, "{$month}%", $size, ($data['page'] ?? 0) * $size]
        );

        return response()->json(['rows' => array_map(function ($r) {
            $r->total = $r->total === null ? null : (float) $r->total;

            return $r;
        }, $rows)]);
    }

    public function count(Request $request): JsonResponse
    {
        [$where, $bindings] = $this->conditions($request);
        $row = DB::selectOne("SELECT count(*) AS c FROM return_alerts ra JOIN orders o ON o.id = ra.order_id WHERE {$where}", $bindings);

        return response()->json(['count' => (int) $row->c]);
    }

    /** Alert `problem` yang masih terbuka: jendela eskalasi vs backlog beku. */
    public function escalation(Request $request): JsonResponse
    {
        [$scope, $bindings] = CsScope::orders($request->user());
        $today = now('Asia/Jakarta')->toDateString();
        $orderDay = "(o.order_at AT TIME ZONE 'Asia/Jakarta')::date";
        $isNew = "{$orderDay} >= ?::date";

        $row = DB::selectOne(
            "SELECT count(*) FILTER (WHERE {$isNew} AND ?::date - {$orderDay} > ?) AS warn,
                    count(*) FILTER (WHERE {$isNew} AND ?::date - {$orderDay} > ?) AS overdue,
                    count(*) FILTER (WHERE NOT ({$isNew})) AS backlog,
                    COALESCE(sum(o.total) FILTER (WHERE NOT ({$isNew})), 0) AS backlog_value
             FROM return_alerts ra JOIN orders o ON o.id = ra.order_id
             WHERE ra.category = 'problem' AND NOT ra.is_handled AND o.order_at IS NOT NULL AND {$scope}",
            [
                self::ESCALATION_START, $today, self::ESCALATION_WARN,
                self::ESCALATION_START, $today, self::ESCALATION_OVERDUE,
                self::ESCALATION_START, self::ESCALATION_START,
                ...$bindings,
            ]
        );

        return response()->json([
            'warn' => (int) $row->warn, 'overdue' => (int) $row->overdue,
            'backlog' => (int) $row->backlog, 'backlogValue' => (float) $row->backlog_value,
        ]);
    }

    public function handle(Request $request, int $alert): JsonResponse
    {
        $data = $request->validate([
            'note' => ['present', 'nullable', 'string', 'max:5000'],
            'resolution' => ['required', Rule::in(['delivered', 'returned_warehouse', 'delivery_attempt'])],
        ]);
        $user = $request->user();
        [$scope, $bindings] = $user->role === 'cs' ? CsScope::orders($user) : ['TRUE', []];
        $row = DB::selectOne(
            "SELECT ra.id, ra.order_id, ra.customer_id FROM return_alerts ra JOIN orders o ON o.id = ra.order_id WHERE ra.id = ? AND {$scope}",
            [$alert, ...$bindings]
        );
        abort_unless($row, 404);
        $now = now();

        DB::transaction(function () use ($row, $data, $user, $now) {
            // Percobaan kirim sifatnya sementara: alert tetap terbuka untuk percobaan berikutnya.
            DB::table('return_alerts')->where('order_id', $row->order_id)->update([
                'is_handled' => $data['resolution'] !== 'delivery_attempt',
                'handling_note' => $data['note'] ?: null, 'handled_at' => $now,
                'resolution' => $data['resolution'], 'handled_by' => $user->id,
            ]);
            // Unik per (order, detik, resolusi): klik dobel tidak menambah hitungan percobaan.
            DB::table('return_handling_events')->insertOrIgnore([
                'alert_id' => $row->id, 'order_id' => $row->order_id, 'customer_id' => $row->customer_id,
                'resolution' => $data['resolution'], 'note' => $data['note'] ?: null,
                'handled_at' => $now, 'handled_by' => $user->id,
            ]);
        });

        return response()->json(['id' => $row->id]);
    }

    /** @return array{0:string, 1:list<mixed>} */
    private function conditions(Request $request): array
    {
        $data = $request->validate([
            'category' => ['nullable', 'in:problem,return_process,returned'],
            'is_handled' => ['nullable', 'in:0,1'],
            'brand' => ['nullable', 'in:amura,reglow'],
            'date_from' => ['nullable', 'date_format:Y-m-d'],
            'date_to' => ['nullable', 'date_format:Y-m-d'],
            'search' => ['nullable', 'string', 'max:200'],
        ]);
        [$scope, $bindings] = CsScope::orders($request->user());
        $where = [$scope];
        if (! empty($data['category'])) {
            $where[] = 'ra.category = ?';
            $bindings[] = $data['category'];
        }
        if (isset($data['is_handled'])) {
            $where[] = $data['is_handled'] ? 'ra.is_handled' : 'NOT ra.is_handled';
        }
        if (! empty($data['brand'])) {
            $where[] = 'o.brand = ?';
            $bindings[] = $data['brand'];
        }
        if (! empty($data['date_from'])) {
            $where[] = "(ra.detected_at AT TIME ZONE 'Asia/Jakarta')::date >= ?::date";
            $bindings[] = $data['date_from'];
        }
        if (! empty($data['date_to'])) {
            $where[] = "(ra.detected_at AT TIME ZONE 'Asia/Jakarta')::date <= ?::date";
            $bindings[] = $data['date_to'];
        }
        if (! empty(trim($data['search'] ?? ''))) {
            $like = '%'.addcslashes(trim($data['search']), '\\%_').'%';
            $where[] = '(o.customer_name ILIKE ? OR o.customer_phone LIKE ? OR o.customer_address ILIKE ?)';
            array_push($bindings, $like, $like, $like);
        }

        return [implode(' AND ', $where), $bindings];
    }
}
