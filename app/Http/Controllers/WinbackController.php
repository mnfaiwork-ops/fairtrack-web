<?php

namespace App\Http\Controllers;

use App\Cs\CsScope;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Winback CP6 sisi CS (winbackSql.ts FT CS): customer yang order valid terakhirnya di brand aktif
 * sudah 90 hari atau lebih, dan order itu milik CS ini. Status terikat ke order tersebut, jadi customer
 * yang beli lalu berhenti lagi mulai dari belum.
 */
class WinbackController extends Controller
{
    private const WINBACK_DAYS = 90;

    public function index(Request $request): JsonResponse
    {
        $data = $request->validate(['brand' => ['required', 'in:amura,reglow']]);
        [$scope, $bindings] = CsScope::orders($request->user());
        $today = now('Asia/Jakarta')->toDateString();
        $day = "(o.order_at AT TIME ZONE 'Asia/Jakarta')::date";

        $rows = DB::select(
            "WITH mine AS (
               SELECT DISTINCT o.customer_id FROM orders o
                WHERE o.customer_id IS NOT NULL AND o.brand = ? AND {$scope}
             ), ranked AS (
               SELECT o.*, row_number() OVER (PARTITION BY o.customer_id ORDER BY o.order_at DESC, o.id DESC) AS rn
                 FROM orders o JOIN mine m ON m.customer_id = o.customer_id
                WHERE o.brand = ? AND o.order_at IS NOT NULL
                  AND COALESCE(o.status_order, '') NOT IN ('cancelled','returned')
                  AND COALESCE(o.status_fulfillment, '') NOT IN ('cancelled','request_cancel','request_return')
             )
             SELECT o.id AS last_order_id, o.customer_id, to_char(o.order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS last_order_at,
               o.brand, o.product_summary, ?::date - {$day} AS days_since_order,
               c.customer_name, c.customer_phone, c.total_orders, c.total_spend, c.rfm_segment,
               COALESCE(w.status, 'belum') AS status, w.channel, w.contact_status, w.note
             FROM ranked o
             JOIN customers c ON c.id = o.customer_id
             LEFT JOIN winback_contacts w ON w.customer_id = o.customer_id AND w.last_order_id = o.id
             WHERE o.rn = 1 AND ?::date - {$day} >= ".self::WINBACK_DAYS." AND {$scope}
             ORDER BY days_since_order ASC, o.id DESC",
            [$data['brand'], ...$bindings, $data['brand'], $today, $today, ...$bindings]
        );

        return response()->json(['rows' => array_map(function ($r) {
            $r->total_spend = (float) $r->total_spend;
            $r->days_since_order = (int) $r->days_since_order;

            return $r;
        }, $rows)]);
    }

    public function markDone(Request $request): JsonResponse
    {
        $data = $request->validate([
            ...$this->keyRules(),
            'channel' => ['required', Rule::in(TrackerController::CHANNELS)],
            'status' => ['required', Rule::in(TrackerController::STATUSES)],
            'note' => ['present', 'nullable', 'string', 'max:5000'],
        ]);
        $user = $request->user();
        $this->assertOwned($request, $data['keys']);

        DB::transaction(function () use ($data, $user) {
            $now = now();
            foreach ($data['keys'] as $k) {
                DB::table('winback_contacts')->updateOrInsert(
                    ['customer_id' => $k['customer_id'], 'last_order_id' => $k['last_order_id']],
                    [
                        'status' => 'sudah', 'channel' => $data['channel'], 'contact_status' => $data['status'],
                        'note' => $data['note'] ?: null, 'skip_reason' => null, 'completed_at' => $now, 'updated_at' => $now,
                        'completed_by' => $user->id, 'updated_by' => $user->id,
                    ]
                );
                DB::table('customers')->where('id', $k['customer_id'])->update([
                    'last_followup_at' => $now, 'last_followup_channel' => $data['channel'],
                    ...($data['status'] === 'closing' ? ['last_closing_at' => $now] : []),
                ]);
            }
        });

        return response()->json(['updated' => count($data['keys'])]);
    }

    public function skip(Request $request): JsonResponse
    {
        $data = $request->validate([...$this->keyRules(), 'reason' => ['required', 'string', 'max:1000']]);
        $user = $request->user();
        $this->assertOwned($request, $data['keys']);

        DB::transaction(function () use ($data, $user) {
            foreach ($data['keys'] as $k) {
                DB::table('winback_contacts')->updateOrInsert(
                    ['customer_id' => $k['customer_id'], 'last_order_id' => $k['last_order_id']],
                    ['status' => 'skip', 'skip_reason' => $data['reason'], 'updated_at' => now(), 'updated_by' => $user->id]
                );
            }
        });

        return response()->json(['updated' => count($data['keys'])]);
    }

    private function keyRules(): array
    {
        return [
            'keys' => ['required', 'array', 'min:1', 'max:500'],
            'keys.*.customer_id' => ['required', 'integer'],
            'keys.*.last_order_id' => ['required', 'integer'],
        ];
    }

    private function assertOwned(Request $request, array $keys): void
    {
        $user = $request->user();
        abort_unless(CsScope::ownsAllCustomers($user, array_column($keys, 'customer_id')), 404);

        $pairs = [];
        foreach ($keys as $k) {
            $cid = (int) $k['customer_id'];
            $oid = (int) $k['last_order_id'];
            $pairs["{$cid}:{$oid}"] = [$cid, $oid];
        }
        [$orderScope, $orderBindings] = CsScope::orders($user, 'o');
        $tupleSql = implode(',', array_fill(0, count($pairs), '(?, ?)'));
        $tupleBindings = array_merge(...array_values($pairs));
        $ownedCount = (int) DB::selectOne(
            "SELECT count(*) AS n FROM orders o WHERE (o.customer_id, o.id) IN ({$tupleSql}) AND {$orderScope}",
            [...$tupleBindings, ...$orderBindings]
        )->n;

        abort_unless($ownedCount === count($pairs), 404);
    }
}
