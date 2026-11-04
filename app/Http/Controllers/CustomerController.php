<?php

namespace App\Http\Controllers;

use App\Cs\CsScope;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** Data Pelanggan sisi CS (customersQueries.ts FT CS). Hanya pelanggan milik akun yang login. */
class CustomerController extends Controller
{
    private const READONLY_STAGE = 30;

    public function index(Request $request): JsonResponse
    {
        $data = $request->validate([
            'q' => ['nullable', 'string', 'max:200'],
            'brand' => ['nullable', 'in:amura,reglow'],
            'rfm_segment' => ['nullable', 'string', 'max:100'],
            'has_return_alert' => ['nullable', 'in:0,1'],
            'has_open_onboarding' => ['nullable', 'in:0,1'],
            'has_open_todo' => ['nullable', 'in:0,1'],
            'page' => ['nullable', 'integer', 'min:0'],
            'page_size' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);
        $user = $request->user();
        [$scope, $bindings] = CsScope::customers($user);
        $where = [$scope];
        if (! empty(trim($data['q'] ?? ''))) {
            $like = '%'.addcslashes(trim($data['q']), '\\%_').'%';
            $where[] = '(c.customer_name ILIKE ? OR c.customer_phone LIKE ? OR c.customer_address ILIKE ?)';
            array_push($bindings, $like, $like, $like);
        }
        if (! empty($data['brand'])) {
            $where[] = 'c.brand = ?';
            $bindings[] = $data['brand'];
        }
        if (! empty($data['rfm_segment'])) {
            $where[] = 'c.rfm_segment = ?';
            $bindings[] = $data['rfm_segment'];
        }
        if (! empty($data['has_return_alert'])) {
            $where[] = 'EXISTS (SELECT 1 FROM return_alerts ra WHERE ra.customer_id = c.id AND NOT ra.is_handled)';
        }
        if (! empty($data['has_open_onboarding'])) {
            $where[] = "EXISTS (SELECT 1 FROM onboarding ob WHERE ob.customer_id = c.id AND ob.status = 'belum' AND ob.stage <> ".self::READONLY_STAGE.')';
        }
        if (! empty($data['has_open_todo'])) {
            $where[] = "EXISTS (SELECT 1 FROM todo_customers tc JOIN todos t ON t.id = tc.todo_id
                WHERE tc.customer_id = c.id AND t.status <> 'selesai' AND t.user_id = ?)";
            $bindings[] = $user->id;
        }
        $clause = implode(' AND ', $where);
        $size = $data['page_size'] ?? 50;

        $total = DB::selectOne("SELECT count(*) AS n FROM customers c WHERE {$clause}", $bindings)->n;
        $rows = DB::select(
            "SELECT c.id, c.customer_name, c.customer_phone, c.customer_district, c.brand,
               c.rfm_r, c.rfm_f, c.rfm_m, c.rfm_segment, c.total_orders, c.total_spend,
               to_char(c.last_order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS last_order_at,
               CASE WHEN EXISTS (SELECT 1 FROM return_alerts ra WHERE ra.customer_id = c.id AND NOT ra.is_handled) THEN 1 ELSE 0 END AS has_return_alert,
               CASE WHEN EXISTS (SELECT 1 FROM onboarding ob WHERE ob.customer_id = c.id AND ob.status = 'belum') THEN 1 ELSE 0 END AS has_open_onboarding
             FROM customers c WHERE {$clause}
             ORDER BY c.total_spend DESC, c.id DESC LIMIT ? OFFSET ?",
            [...$bindings, $size, ($data['page'] ?? 0) * $size]
        );

        return response()->json(['rows' => array_map([$this, 'numbers'], $rows), 'total' => (int) $total]);
    }

    /** Cek nomor kembar saat menambah pelanggan: nomor bisa milik pelanggan CS lain. */
    public function byPhone(Request $request): JsonResponse
    {
        $data = $request->validate(['phone' => ['required', 'string', 'max:50']]);
        $row = DB::table('customers')->where('customer_phone', trim($data['phone']))->orderBy('id')->first(['id', 'customer_name']);

        return response()->json(['customer' => $row]);
    }

    public function show(Request $request, int $customer): JsonResponse
    {
        abort_unless(CsScope::ownsCustomer($request->user(), $customer), 404);
        $wib = fn (string $col) => "to_char({$col} AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS')";

        $row = DB::selectOne(
            "SELECT id, customer_name, customer_phone, customer_address, customer_district, brand,
               rfm_r, rfm_f, rfm_m, rfm_segment, total_orders, total_spend,
               {$wib('first_order_at')} AS first_order_at, {$wib('last_order_at')} AS last_order_at,
               {$wib('last_followup_at')} AS last_followup_at, {$wib('last_closing_at')} AS last_closing_at,
               0 AS has_return_alert, 0 AS has_open_onboarding
             FROM customers WHERE id = ?", [$customer]
        );
        // Baris jadwal bisa kembar warisan merge: tampil satu per (order, tahap), status terjauh menang.
        $schedule = fn (string $table, string $extra = '') => DB::select(
            "SELECT stage, status, scheduled_date, channel{$extra} FROM (
               SELECT DISTINCT ON (order_id, stage) * FROM {$table} WHERE customer_id = ?
               ORDER BY order_id, stage, CASE status WHEN 'sudah' THEN 0 WHEN 'skip' THEN 1 ELSE 2 END, id DESC
             ) s ORDER BY stage", [$customer]
        );
        $onboarding = $schedule('onboarding');
        $followUps = $schedule('follow_ups', ', last_organic_contact');
        $orders = DB::select(
            "SELECT order_id, {$wib('order_at')} AS order_at, product_summary, total, status_order, status_fulfillment
             FROM orders WHERE customer_id = ? ORDER BY order_at DESC", [$customer]
        );
        $returnAlerts = DB::select(
            "SELECT id, category, reason_return, CASE WHEN is_handled THEN 1 ELSE 0 END AS is_handled
             FROM return_alerts WHERE customer_id = ? AND NOT is_handled ORDER BY detected_at DESC", [$customer]
        );
        $todos = DB::select(
            "SELECT t.id, t.title, t.deadline, t.priority, t.status FROM todos t JOIN todo_customers tc ON tc.todo_id = t.id
             WHERE tc.customer_id = ? AND t.status <> 'selesai' AND t.user_id = ? ORDER BY t.deadline",
            [$customer, $request->user()->id]
        );

        $history = [];
        foreach ([['Onboarding', $onboarding], ['Follow Up', $followUps]] as [$label, $list]) {
            foreach ($list as $s) {
                if ($s->status === 'sudah') {
                    $history[] = ['date' => $s->scheduled_date, 'channel' => $s->channel, 'broadcast_name' => null, 'stage' => "{$label} Day {$s->stage}", 'note' => null];
                }
            }
        }
        foreach (DB::select("SELECT created_at_wib, broadcast_name FROM everpro_blasts WHERE customer_id = ? AND blast_status IN ('success','delivered','read')", [$customer]) as $b) {
            $at = DB::selectOne('SELECT to_char(everpro_wib(?), \'YYYY-MM-DD HH24:MI:SS\') AS at', [$b->created_at_wib])->at;
            $history[] = ['date' => $at ?? (string) $b->created_at_wib, 'channel' => 'everpro', 'broadcast_name' => $b->broadcast_name, 'stage' => 'Everpro Blast', 'note' => null];
        }
        foreach (DB::select("SELECT {$wib('created_at')} AS created_at, channel, status, note FROM daily_tracker WHERE customer_id = ?", [$customer]) as $t) {
            $history[] = ['date' => $t->created_at, 'channel' => $t->channel, 'broadcast_name' => null, 'stage' => "Tracker: {$t->status}", 'note' => $t->note];
        }
        usort($history, fn ($a, $b) => strcmp($b['date'], $a['date']));

        return response()->json([
            'customer' => $this->numbers($row),
            'contactHistory' => $history,
            'onboarding' => $onboarding,
            'followUps' => $followUps,
            'orders' => array_map(function ($o) {
                $o->total = $o->total === null ? null : (float) $o->total;

                return $o;
            }, $orders),
            'returnAlerts' => $returnAlerts,
            'todos' => $todos,
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $this->validated($request);
        $id = DB::table('customers')->insertGetId([...$data, 'created_by' => $request->user()->id]);

        return response()->json(['id' => $id], 201);
    }

    public function update(Request $request, int $customer): JsonResponse
    {
        abort_unless(CsScope::ownsCustomer($request->user(), $customer), 404);
        DB::table('customers')->where('id', $customer)->update([...$this->validated($request), 'updated_by' => $request->user()->id]);

        return response()->json(['id' => $customer]);
    }

    /** @return array<string, mixed> */
    private function validated(Request $request): array
    {
        $data = $request->validate([
            'customer_name' => ['required', 'string', 'max:255'],
            'customer_phone' => ['required', 'string', 'max:50'],
            'customer_address' => ['nullable', 'string', 'max:1000'],
            'customer_district' => ['nullable', 'string', 'max:255'],
            'brand' => ['required', 'in:amura,reglow'],
        ]);

        return [
            'customer_name' => trim($data['customer_name']), 'customer_phone' => trim($data['customer_phone']),
            'customer_address' => trim($data['customer_address'] ?? '') ?: null,
            'customer_district' => trim($data['customer_district'] ?? '') ?: null,
            'brand' => $data['brand'],
        ];
    }

    private function numbers(object $row): object
    {
        $row->total_spend = (float) $row->total_spend;

        return $row;
    }
}
