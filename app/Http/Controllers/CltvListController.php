<?php

namespace App\Http\Controllers;

use App\Cs\CsScope;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Daftar halaman CLTV sisi CS (cltvListsSql.ts + cltvLists.ts FT CS), hanya pelanggan milik CS. Di
 * desktop customer_cltv berisi data CS itu saja, jadi peringkat nilainya relatif ke pelanggannya
 * sendiri; di sini peringkat itu dihitung ulang atas pelanggan CS.
 */
class CltvListController extends Controller
{
    /** kind => [predikat atas cl, kolom urut, arah] */
    private const LISTS = [
        'bernilai_melambat' => ["cl.own_rank < 0.2 AND cl.status <> 'berhenti' AND cl.median_gap_days IS NOT NULL AND cl.days_since_last > 1.5 * cl.median_gap_days", 'cltv_to_date', 'DESC'],
        'telat_repeat' => ["cl.status = 'telat'", 'cltv_to_date', 'DESC'],
        'siap_order_3' => ["cl.purchase_count = 2 AND cl.status = 'aktif' AND cl.expected_gap_days IS NOT NULL AND cl.days_since_last >= 0.8 * cl.expected_gap_days", 'cltv_to_date', 'DESC'],
        'kandidat_order_2' => ["cl.status = 'baru' AND NOT cl.is_pre_data AND cl.as_of::timestamp - (cl.first_order_at AT TIME ZONE 'Asia/Jakarta') BETWEEN interval '14 days' AND interval '90 days 23:59:59'", 'first_order_value', 'DESC'],
        'berhenti_bernilai' => ["cl.status = 'berhenti' AND cl.own_rank < 0.2 AND cl.days_since_last <= 365", 'cltv_to_date', 'DESC'],
        'pelanggan_setia' => ["cl.own_rank < 0.1 AND cl.status = 'aktif'", 'cltv_to_date', 'DESC'],
        'bawah_kelompok' => ['cl.purchases_12m >= 2 AND cl.peer_gap_pct < -50', 'peer_gap', 'ASC'],
    ];

    private const RETUR = 'order_pertama_retur';

    private const CONTACT_WINDOW_DAYS = 14;

    public function index(Request $request): JsonResponse
    {
        $data = $request->validate(['brand' => ['required', 'in:amura,reglow']]);
        $user = $request->user();
        $lists = array_fill_keys(array_keys(self::LISTS), []);
        foreach ($this->customerLists($user, $data['brand']) as $row) {
            $lists[$row->kind][] = $row;
        }
        $lists[self::RETUR] = $this->returList($user, $data['brand']);

        return response()->json(['lists' => $lists]);
    }

    /** 0 berarti CLTV belum pernah dihitung untuk brand ini. */
    public function count(Request $request): JsonResponse
    {
        $data = $request->validate(['brand' => ['required', 'in:amura,reglow']]);

        return response()->json(['count' => DB::table('customer_cltv')->where('brand', $data['brand'])->count()]);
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
        abort_unless(CsScope::ownsAllCustomers($user, array_column($data['keys'], 'customer_id')), 404);

        DB::transaction(function () use ($data, $user) {
            $now = now();
            foreach ($data['keys'] as $k) {
                $this->upsert($k, [
                    'status' => 'sudah', 'channel' => $data['channel'], 'contact_status' => $data['status'],
                    'note' => $data['note'] ?: null, 'skip_reason' => null, 'completed_at' => $now,
                    'updated_at' => $now, 'completed_by' => $user->id, 'updated_by' => $user->id,
                ]);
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
        abort_unless(CsScope::ownsAllCustomers($user, array_column($data['keys'], 'customer_id')), 404);

        DB::transaction(function () use ($data, $user) {
            foreach ($data['keys'] as $k) {
                $this->upsert($k, ['status' => 'skip', 'skip_reason' => $data['reason'], 'updated_at' => now(), 'updated_by' => $user->id]);
            }
        });

        return response()->json(['updated' => count($data['keys'])]);
    }

    /** Tujuh daftar dalam satu query: pelanggan CS dan peringkatnya cukup dihitung sekali. */
    private function customerLists(User $user, string $brand): array
    {
        [$scope, $bindings] = CsScope::customers($user);
        $branches = [];
        $kinds = [];
        foreach (self::LISTS as $kind => [$predicate, $sort, $dir]) {
            $sign = $dir === 'DESC' ? '-' : '';
            $kinds[] = $kind;
            $kinds[] = $kind;
            $branches[] = "SELECT ?::text AS kind, cl.customer_id, cl.brand, c.customer_name, c.customer_phone,
                 {$this->wib('cl.last_order_at')} AS anchor_at, {$this->wib('cl.last_order_at')} AS last_order_at,
                 cl.days_since_last, cl.purchase_count, cl.cltv_to_date, cl.first_order_value,
                 cl.median_gap_days, cl.expected_gap_days, cl.own_rank AS value_rank_pct, cl.peer_gap_pct,
                 {$this->wib('GREATEST(c.last_followup_at, t.last_at)')} AS last_contact_at,
                 COALESCE(cc.status, 'belum') AS status, cc.channel, cc.contact_status, cc.note,
                 {$sign}cl.{$sort} AS sort_value
               FROM cl
               JOIN customers c ON c.id = cl.customer_id
               LEFT JOIN last_tracker t ON t.customer_id = cl.customer_id
               LEFT JOIN cltv_contacts cc ON cc.customer_id = cl.customer_id AND cc.brand = cl.brand
                 AND cc.list_kind = ? AND cc.anchor_at = cl.last_order_at
               WHERE ({$predicate}) AND {$this->notLost('cl.customer_id')}";
        }

        return $this->finish(DB::select(
            'WITH cl AS MATERIALIZED (
               SELECT x.*, percent_rank() OVER (ORDER BY x.cltv_to_date DESC) AS own_rank
                 FROM customer_cltv x JOIN customers c ON c.id = x.customer_id
                WHERE x.brand = ? AND '.$scope.'
             ), last_tracker AS MATERIALIZED (
               SELECT dt.customer_id, max(dt.created_at) AS last_at FROM daily_tracker dt
                WHERE dt.customer_id IN (SELECT customer_id FROM cl) GROUP BY dt.customer_id
             )
             '.implode("\n UNION ALL \n", $branches).'
             ORDER BY kind, sort_value NULLS LAST, customer_id',
            [$brand, ...$bindings, ...$kinds]
        ));
    }

    private function returList(User $user, string $brand): array
    {
        [$scope, $bindings] = CsScope::customers($user);
        $today = now('Asia/Jakarta')->toDateString();
        $day = "(fa.order_at AT TIME ZONE 'Asia/Jakarta')::date";

        return $this->finish(DB::select(
            "WITH first_attempt AS (
               SELECT * FROM (
                 SELECT o.id, o.customer_id, o.brand, o.order_at, o.total, o.status_order, o.status_fulfillment,
                   row_number() OVER (PARTITION BY o.customer_id, o.brand ORDER BY o.order_at, o.id) AS r
                 FROM orders o JOIN customers c ON c.id = o.customer_id
                 WHERE o.brand = ? AND o.order_at IS NOT NULL AND {$scope}
                   AND COALESCE(o.status_order, '') <> 'cancelled'
                   AND COALESCE(o.status_fulfillment, '') NOT IN ('cancelled', 'request_cancel')
               ) f WHERE r = 1
             )
             SELECT fa.customer_id, fa.brand, c.customer_name, c.customer_phone,
               {$this->wib('fa.order_at')} AS anchor_at, {$this->wib('fa.order_at')} AS last_order_at,
               ?::date - {$day} AS days_since_last, 0 AS purchase_count, NULL::float8 AS cltv_to_date,
               fa.total AS first_order_value, NULL::float8 AS median_gap_days, NULL::float8 AS expected_gap_days,
               NULL::float8 AS value_rank_pct, NULL::float8 AS peer_gap_pct,
               {$this->lastContact()} AS last_contact_at,
               COALESCE(cc.status, 'belum') AS status, cc.channel, cc.contact_status, cc.note
             FROM first_attempt fa
             JOIN customers c ON c.id = fa.customer_id
             LEFT JOIN cltv_contacts cc ON cc.customer_id = fa.customer_id AND cc.brand = fa.brand
               AND cc.list_kind = '".self::RETUR."' AND cc.anchor_at = fa.order_at
             WHERE (COALESCE(fa.status_order, '') IN ('returned', 'request_return')
                 OR COALESCE(fa.status_fulfillment, '') IN ('returned', 'request_return'))
               AND {$day} >= ?::date - 180
               AND NOT EXISTS (SELECT 1 FROM orders v WHERE v.customer_id = fa.customer_id AND v.brand = fa.brand AND v.id <> fa.id
                 AND COALESCE(v.status_order, '') NOT IN ('cancelled','returned')
                 AND COALESCE(v.status_fulfillment, '') NOT IN ('cancelled','request_cancel','request_return'))
               AND NOT EXISTS (SELECT 1 FROM return_alerts ra WHERE ra.order_id = fa.id AND NOT ra.is_handled)
               AND {$this->notLost('fa.customer_id')}
             ORDER BY fa.total DESC NULLS LAST, fa.customer_id",
            [$brand, ...$bindings, $today, $today]
        ));
    }

    /** Bentuk akhir baris: angka bertipe angka, dan tanda sudah dikontak dalam 14 hari. */
    private function finish(array $rows): array
    {
        $since = now('Asia/Jakarta')->subDays(self::CONTACT_WINDOW_DAYS - 1)->toDateString();

        return array_map(function ($r) use ($since) {
            unset($r->sort_value);
            foreach (['cltv_to_date', 'first_order_value', 'median_gap_days', 'expected_gap_days', 'value_rank_pct', 'peer_gap_pct'] as $col) {
                $r->{$col} = $r->{$col} === null ? null : (float) $r->{$col};
            }
            $r->days_since_last = $r->days_since_last === null ? null : (int) $r->days_since_last;
            $r->contacted_recently = $r->last_contact_at !== null && $r->last_contact_at >= $since ? 1 : 0;

            return $r;
        }, $rows);
    }

    private function wib(string $col): string
    {
        return "to_char({$col} AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS')";
    }

    private function lastContact(): string
    {
        return $this->wib('GREATEST(c.last_followup_at, (SELECT max(dt.created_at) FROM daily_tracker dt WHERE dt.customer_id = c.id))');
    }

    private function notLost(string $col): string
    {
        return "NOT EXISTS (SELECT 1 FROM dead_customers dc WHERE dc.customer_id = {$col} AND dc.status = 'lost')";
    }

    private function keyRules(): array
    {
        return [
            'keys' => ['required', 'array', 'min:1', 'max:500'],
            'keys.*.customer_id' => ['required', 'integer'],
            'keys.*.brand' => ['required', 'in:amura,reglow'],
            'keys.*.list_kind' => ['required', Rule::in([...array_keys(self::LISTS), self::RETUR])],
            'keys.*.anchor_at' => ['required', 'date_format:Y-m-d H:i:s'],
        ];
    }

    private function upsert(array $key, array $fields): void
    {
        // anchor_at dari klien adalah teks WIB.
        DB::table('cltv_contacts')->updateOrInsert([
            'customer_id' => $key['customer_id'], 'brand' => $key['brand'], 'list_kind' => $key['list_kind'],
            'anchor_at' => $key['anchor_at'].'+07',
        ], $fields);
    }
}
