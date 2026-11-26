<?php

namespace App\Http\Controllers;

use App\Cs\CsScope;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/** To Do sisi CS (todosQueries.ts + todoImport.ts FT CS). Tiap akun hanya To Do miliknya. */
class TodoController extends Controller
{
    private const STATUSES = ['belum', 'dalam_proses', 'selesai'];

    private const PRIORITIES = ['rendah', 'sedang', 'tinggi'];

    public function index(Request $request): JsonResponse
    {
        $data = $request->validate([
            'status' => ['nullable', Rule::in(self::STATUSES)],
            'priority' => ['nullable', Rule::in(self::PRIORITIES)],
            'brand' => ['nullable', 'in:amura,reglow'],
            'deadline_from' => ['nullable', 'date_format:Y-m-d'],
            'deadline_to' => ['nullable', 'date_format:Y-m-d'],
            'page' => ['nullable', 'integer', 'min:0'],
            'page_size' => ['nullable', 'integer', 'min:1', 'max:5000'],
        ]);
        $query = DB::table('todos as t')->where('t.user_id', $request->user()->id);
        foreach (['status', 'priority', 'brand'] as $col) {
            if (! empty($data[$col])) {
                $query->where("t.{$col}", $data[$col]);
            }
        }
        // Filter Laporan (todosQueries.ts FT CS): To Do tanpa deadline ikut tersaring keluar.
        if (! empty($data['deadline_from'])) {
            $query->where('t.deadline', '>=', $data['deadline_from']);
        }
        if (! empty($data['deadline_to'])) {
            $query->where('t.deadline', '<=', $data['deadline_to']);
        }
        $total = (clone $query)->count();
        $size = $data['page_size'] ?? 50;

        $rows = $query
            ->selectRaw("t.id, t.title, t.description, t.source_segment, t.deadline, t.priority, t.status, t.brand,
                to_char(t.created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS created_at,
                (SELECT count(*) FROM todo_customers tc WHERE tc.todo_id = t.id) AS customer_count")
            ->orderByRaw('t.deadline IS NULL, t.deadline ASC, t.created_at DESC, t.id DESC')
            ->limit($size)->offset(($data['page'] ?? 0) * $size)
            ->get();

        return response()->json(['rows' => $rows, 'total' => $total]);
    }

    public function customers(Request $request, int $todo): JsonResponse
    {
        $this->ownedTodo($request, $todo);

        $rows = DB::table('todo_customers as tc')->join('customers as c', 'c.id', '=', 'tc.customer_id')
            ->where('tc.todo_id', $todo)
            ->selectRaw("tc.id, tc.todo_id, tc.customer_id, tc.note, tc.status, tc.channel,
                to_char(tc.contacted_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS contacted_at,
                c.customer_name, c.customer_phone, c.rfm_segment, c.total_orders,
                to_char(c.last_followup_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS global_last_followup_at,
                c.last_followup_channel AS global_last_followup_channel")
            ->orderBy('c.customer_name')->orderBy('tc.id')->get();

        $history = $this->productHistory($request->user(), $rows->pluck('customer_id')->unique()->all());
        foreach ($rows as $row) {
            $row->product_history = $history[$row->customer_id] ?? null;
        }

        return response()->json(['rows' => $rows]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'title' => ['required', 'string', 'max:500'],
            'description' => ['present', 'nullable', 'string', 'max:5000'],
            'deadline' => ['present', 'nullable', 'date_format:Y-m-d'],
            'priority' => ['required', Rule::in(self::PRIORITIES)],
            'brand' => ['present', 'nullable', 'in:amura,reglow'],
            'source_segment' => ['present', 'nullable', 'string', 'max:500'],
            'customer_ids' => ['required', 'array', 'min:1', 'max:5000'],
            'customer_ids.*' => ['integer'],
        ]);
        $ids = array_values(array_unique($data['customer_ids']));
        abort_unless(CsScope::ownsAllCustomers($request->user(), $ids), 422, 'Ada customer yang tidak ditemukan');
        unset($data['customer_ids']);

        return response()->json(['id' => $this->createTodo($request, $data, $ids)], 201);
    }

    public function updateStatus(Request $request, int $todo): JsonResponse
    {
        $data = $request->validate(['status' => ['required', Rule::in(self::STATUSES)]]);
        $this->ownedTodo($request, $todo);
        DB::table('todos')->where('id', $todo)->update([
            'status' => $data['status'], 'updated_at' => Carbon::now(), 'updated_by' => $request->user()->id,
        ]);

        return response()->json(['id' => $todo]);
    }

    public function addContact(Request $request, int $todoCustomer): JsonResponse
    {
        $data = $request->validate([
            'channel' => ['required', Rule::in(TrackerController::CHANNELS)],
            'status' => ['required', Rule::in(TrackerController::STATUSES)],
            'note' => ['present', 'nullable', 'string', 'max:5000'],
        ]);
        $row = DB::table('todo_customers as tc')->join('todos as t', 't.id', '=', 'tc.todo_id')
            ->where('tc.id', $todoCustomer)->where('t.user_id', $request->user()->id)
            ->first(['tc.id', 'tc.customer_id']);
        abort_unless($row, 404);
        $now = Carbon::now();

        DB::transaction(function () use ($row, $data, $now, $request) {
            DB::table('todo_customers')->where('id', $row->id)->update([
                ...$data, 'contacted_at' => $now, 'contacted_by' => $request->user()->id,
            ]);
            DB::table('customers')->where('id', $row->customer_id)->update([
                'last_followup_at' => $now, 'last_followup_channel' => $data['channel'],
                ...($data['status'] === 'closing' ? ['last_closing_at' => $now] : []),
            ]);
        });

        return response()->json(['id' => $row->id]);
    }

    /**
     * File To Do dari Lead. Harga SKU, target CS, dan blast Kirimdev di file itu tidak dipakai: di web
     * datanya sudah satu DB. File tanpa daftar pelanggan ditolak, karena mesin segmen ada di klien Lead.
     */
    public function import(Request $request): JsonResponse
    {
        $data = $request->validate([
            'export_id' => ['required', 'string', 'max:200'],
            'title' => ['required', 'string', 'max:500'],
            'description' => ['present', 'nullable', 'string'],
            'deadline' => ['required', 'string', 'max:30'],
            'priority' => ['required', Rule::in(self::PRIORITIES)],
            'brand' => ['required', 'in:amura,reglow'],
            'customers' => ['required', 'array', 'min:1', 'max:50000'],
            'customers.*.customer_phone' => ['nullable', 'string', 'max:50'],
            'customers.*.customer_name' => ['nullable', 'string', 'max:255'],
            'customers.*.customer_address' => ['nullable', 'string', 'max:1000'],
            'customers.*.customer_district' => ['nullable', 'string', 'max:255'],
            'customers.*.rfm_segment' => ['nullable', 'string', 'max:100'],
        ]);
        $user = $request->user();
        abort_if(
            DB::table('todos')->where('user_id', $user->id)->where('import_uid', $data['export_id'])->exists(),
            422, 'File ini sudah pernah diimport'
        );

        $ids = DB::transaction(function () use ($user, $data) {
            return $this->customerIds($user, $data['customers'], $data['brand']);
        });
        abort_if(! $ids, 422, 'Tidak ada pelanggan bernomor HP di file ini');

        $todoId = $this->createTodo($request, [
            'title' => $data['title'], 'description' => $data['description'], 'deadline' => $data['deadline'],
            'priority' => $data['priority'], 'brand' => $data['brand'], 'source_segment' => $data['title'],
            'import_uid' => $data['export_id'],
        ], $ids);

        return response()->json(['todoId' => $todoId, 'matchedCount' => count($ids)], 201);
    }

    private function createTodo(Request $request, array $fields, array $customerIds): int
    {
        $user = $request->user();

        return DB::transaction(function () use ($fields, $customerIds, $user) {
            $id = DB::table('todos')->insertGetId([...$fields, 'user_id' => $user->id, 'cs_name' => CsScope::name($user)]);
            foreach (array_chunk($customerIds, 500) as $chunk) {
                DB::table('todo_customers')->insert(array_map(fn ($c) => ['todo_id' => $id, 'customer_id' => $c], $chunk));
            }

            return $id;
        });
    }

    /**
     * Customer per nomor HP (format bebas), yang belum ada dibuat. Satu id per nomor.
     * Untuk akun CS, pelanggan lama hanya boleh ditautkan jika sudah milik CS tersebut atau belum
     * dimiliki CS/brand lain (mencegah pengambilalihan pelanggan lintas CS/brand lewat todo_customers).
     */
    private function customerIds(\App\Models\User $user, array $customers, string $brand): array
    {
        $byKey = [];
        foreach ($customers as $c) {
            if (! is_array($c)) {
                continue;
            }
            $key = self::phoneKey((string) ($c['customer_phone'] ?? ''));
            if ($key !== '' && ! isset($byKey[$key])) {
                $byKey[$key] = $c;
            }
        }
        $found = [];
        [$csScope, $csBindings] = CsScope::customers($user, 'c');
        foreach (array_chunk(array_keys($byKey), 500) as $keys) {
            $variants = array_merge(...array_map(fn ($k) => ["0{$k}", "62{$k}", "+62{$k}", $k], $keys));
            $marks = implode(',', array_fill(0, count($variants), '?'));
            $rows = DB::select(
                "SELECT c.id, c.customer_phone,
                    CASE WHEN ({$csScope}) THEN 1 ELSE 0 END AS is_mine,
                    CASE WHEN c.created_by IS NULL
                        AND (c.brand IS NULL OR c.brand = ?)
                        AND NOT EXISTS (
                            SELECT 1 FROM orders o
                             WHERE o.customer_id = c.id
                               AND (o.cs_retention_name IS NOT NULL OR o.cs_new_name IS NOT NULL)
                        )
                        AND NOT EXISTS (
                            SELECT 1 FROM todo_customers tc
                              JOIN todos t ON t.id = tc.todo_id
                             WHERE tc.customer_id = c.id
                        )
                    THEN 1 ELSE 0 END AS is_unassigned
                   FROM customers c
                  WHERE c.customer_phone IN ({$marks})
                  ORDER BY c.id DESC",
                [...$csBindings, $brand, ...$variants]
            );
            foreach ($rows as $row) {
                if ($user->role === 'cs' && ! (int) $row->is_mine && ! (int) $row->is_unassigned) {
                    abort(422, 'Ada pelanggan di file ini yang dimiliki CS atau brand lain');
                }
                $found[self::phoneKey($row->customer_phone)] = (int) $row->id;
            }
        }
        foreach ($byKey as $key => $c) {
            $found[$key] ??= DB::table('customers')->insertGetId([
                'customer_name' => $c['customer_name'] ?? null, 'customer_phone' => $c['customer_phone'],
                'customer_address' => $c['customer_address'] ?? null, 'customer_district' => $c['customer_district'] ?? null,
                'brand' => $brand, 'rfm_segment' => $c['rfm_segment'] ?? null,
                'created_by' => $user->id,
            ]);
        }

        return array_values(array_unique(array_map(fn ($k) => $found[$k], array_keys($byKey))));
    }

    /** Nomor tanpa awalan 0, 62, atau +62. */
    private static function phoneKey(string $phone): string
    {
        $digits = preg_replace('/\D/', '', $phone);

        return preg_replace('/^(62|0)/', '', $digits);
    }

    /** @return array<int, string> SKU unik per customer, terbaru dulu */
    private function productHistory(\App\Models\User $user, array $customerIds): array
    {
        // Hanya order milik CS ini: customer yang dipegang beberapa CS tidak boleh menampilkan SKU order CS lain.
        [$scope, $bindings] = CsScope::orders($user);
        $result = [];
        foreach (array_chunk($customerIds, 1000) as $chunk) {
            $rows = DB::table('orders as o')->whereIn('o.customer_id', $chunk)->whereNotNull('o.product_summary')
                ->whereRaw($scope, $bindings)
                ->whereRaw("COALESCE(o.status_order, '') NOT IN ('cancelled','returned')")
                ->whereRaw("COALESCE(o.status_fulfillment, '') NOT IN ('cancelled','request_cancel','request_return')")
                ->orderByDesc('o.order_at')->get(['o.customer_id', 'o.product_summary']);
            $seen = [];
            foreach ($rows as $row) {
                foreach (explode(',', $row->product_summary) as $item) {
                    $parts = preg_split('/\s+/', trim($item));
                    $sku = trim(implode(' ', array_slice($parts, 1)));
                    if ($sku !== '') {
                        $seen[$row->customer_id][$sku] = true;
                    }
                }
            }
            foreach ($seen as $customer => $skus) {
                $result[$customer] = implode(', ', array_keys($skus));
            }
        }

        return $result;
    }

    private function ownedTodo(Request $request, int $todo): void
    {
        abort_unless(DB::table('todos')->where('id', $todo)->where('user_id', $request->user()->id)->exists(), 404);
    }
}
