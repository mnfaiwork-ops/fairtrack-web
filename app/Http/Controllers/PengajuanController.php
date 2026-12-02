<?php

namespace App\Http\Controllers;

use App\Cs\CsScope;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Pengajuan diskon/gratis ongkir & produk dari CS ke Lead/Admin.
 * - Sisi CS: hanya melihat dan mengelola pengajuannya sendiri, dan hanya bisa menautkan
 *   customer yang berada dalam scope-nya (CsScope::customers).
 * - Sisi Lead/Admin: melihat seluruh pengajuan per brand, rekap nilai disetujui vs tidak disetujui
 *   per kategori, serta menyetujui/menolak disertai catatan info untuk CS.
 */
class PengajuanController extends Controller
{
    public const CATEGORIES = [
        'diskon_ongkir',
        'diskon_produk',
        'gratis_ongkir',
        'gratis_produk',
    ];

    public const STATUSES = ['pending', 'approved', 'rejected'];

    /** Daftar pengajuan milik CS yang sedang login + ringkasan status & kategori. */
    public function csIndex(Request $request): JsonResponse
    {
        $filters = $this->validateFilters($request, false);
        $user = $request->user();
        $brand = $user->role === 'cs' && $user->brand_scope
            ? $user->brand_scope
            : ($filters['brand'] ?? null);

        $base = DB::table('pengajuans as p')
            ->where('p.cs_user_id', $user->id)
            ->when($brand, fn (Builder $q) => $q->where('p.brand', $brand));

        $this->applyDateFilters($base, $filters);
        $this->applySearchFilter($base, $filters['q'] ?? null);

        [$summary, $byCategory] = $this->buildAggregates(clone $base);

        $itemsQuery = (clone $base)
            ->when($filters['status'] ?? null, fn (Builder $q, string $s) => $q->where('p.status', $s))
            ->when($filters['category'] ?? null, fn (Builder $q, string $c) => $q->where('p.category', $c))
            ->select($this->selectColumns())
            ->orderByDesc('p.created_at')
            ->orderByDesc('p.id')
            ->limit(500);

        return response()->json([
            'items' => $itemsQuery->get(),
            'summary' => $summary,
            'by_category' => $byCategory,
        ]);
    }

    /** Cari customer dalam scope CS untuk form pengajuan. */
    public function csCustomers(Request $request): JsonResponse
    {
        $data = $request->validate([
            'q' => ['required', 'string', 'max:100'],
            'brand' => ['nullable', 'in:amura,reglow'],
        ]);

        $like = '%'.addcslashes(trim($data['q']), '\\%_').'%';
        [$scope, $bindings] = CsScope::customers($request->user());

        $rows = DB::table('customers as c')
            ->whereRaw($scope, $bindings)
            ->when($data['brand'] ?? null, fn (Builder $q, string $brand) => $q->where('c.brand', $brand))
            ->where(fn (Builder $q) => $q->where('c.customer_name', 'ilike', $like)->orWhere('c.customer_phone', 'like', $like))
            ->orderBy('c.customer_name')
            ->limit(15)
            ->get(['c.id', 'c.customer_name', 'c.customer_phone', 'c.brand']);

        return response()->json(['customers' => $rows]);
    }

    /** Daftar order terbaru milik customer tertentu dalam scope CS, agar mudah ditautkan ke pengajuan. */
    public function csCustomerOrders(Request $request, int $customer): JsonResponse
    {
        $user = $request->user();
        [$custScope, $custBindings] = CsScope::customers($user);
        $exists = DB::table('customers as c')
            ->where('c.id', $customer)
            ->whereRaw($custScope, $custBindings)
            ->exists();

        if (! $exists) {
            return response()->json(['message' => 'Customer tidak ditemukan.'], 404);
        }

        [$orderScope, $orderBindings] = CsScope::orders($user);
        $orders = DB::table('orders as o')
            ->where('o.customer_id', $customer)
            ->whereRaw($orderScope, $orderBindings)
            ->selectRaw("o.id, COALESCE(NULLIF(o.order_id, ''), o.reference_no, '#' || o.id::text) AS order_no,
                to_char(o.order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS purchase_date,
                o.product_summary, o.total, o.shipping_fee, o.status_order, o.status_fulfillment")
            ->orderByDesc('o.order_at')
            ->limit(20)
            ->get();

        return response()->json(['orders' => $orders]);
    }

    /** Buat pengajuan baru dari CS. */
    public function csStore(Request $request): JsonResponse
    {
        $data = $request->validate([
            'customer_id' => ['required', 'integer'],
            'order_id' => ['nullable', 'integer'],
            'purchase_date' => ['required', 'date_format:Y-m-d'],
            'category' => ['required', Rule::in(self::CATEGORIES)],
            'amount' => ['required', 'integer', 'min:0', 'max:1000000000'],
            'product_detail' => ['nullable', 'string', 'max:255'],
            'reason' => ['required', 'string', 'max:2000'],
            'brand' => ['nullable', 'in:amura,reglow'],
        ]);

        $user = $request->user();
        [$custScope, $custBindings] = CsScope::customers($user);
        $customer = DB::table('customers as c')
            ->where('c.id', $data['customer_id'])
            ->whereRaw($custScope, $custBindings)
            ->first(['c.id', 'c.customer_name', 'c.customer_phone', 'c.brand']);

        if (! $customer) {
            return response()->json(['message' => 'Customer tidak ditemukan dalam scope Anda.'], 422);
        }

        $brand = ($user->role === 'cs' && $user->brand_scope)
            ? $user->brand_scope
            : ($customer->brand ?: ($data['brand'] ?? 'amura'));

        $orderId = null;
        $orderNo = null;
        if (! empty($data['order_id'])) {
            [$orderScope, $orderBindings] = CsScope::orders($user, 'o');
            $order = DB::table('orders as o')
                ->where('o.id', $data['order_id'])
                ->where('o.customer_id', $customer->id)
                ->whereRaw($orderScope, $orderBindings)
                ->first(['o.id', 'o.order_id', 'o.reference_no']);
            if (! $order) {
                return response()->json(['message' => 'Order tidak sesuai dengan customer terpilih.'], 422);
            }
            $orderId = (int) $order->id;
            $orderNo = $order->order_id ?: ($order->reference_no ?: '#'.$order->id);
        }

        $now = now();
        $id = DB::table('pengajuans')->insertGetId([
            'brand' => $brand,
            'cs_user_id' => $user->id,
            'cs_name' => CsScope::name($user),
            'customer_id' => $customer->id,
            'customer_name' => $customer->customer_name ?: 'Tanpa Nama',
            'customer_phone' => $customer->customer_phone,
            'order_id' => $orderId,
            'order_no' => $orderNo,
            'purchase_date' => $data['purchase_date'],
            'category' => $data['category'],
            'amount' => (int) $data['amount'],
            'product_detail' => isset($data['product_detail']) && trim($data['product_detail']) !== ''
                ? trim($data['product_detail'])
                : null,
            'reason' => trim($data['reason']),
            'status' => 'pending',
            'updated_by' => $user->id,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $row = DB::table('pengajuans as p')->where('p.id', $id)->select($this->selectColumns())->first();

        return response()->json(['item' => $row], 201);
    }

    /** Hapus/batalkan pengajuan milik CS sendiri selama masih pending (atomik). */
    public function csDestroy(Request $request, int $pengajuan): JsonResponse
    {
        $user = $request->user();
        $brandLock = $user->role === 'cs' ? $user->brand_scope : null;

        $deleted = DB::table('pengajuans')
            ->where('id', $pengajuan)
            ->where('cs_user_id', $user->id)
            ->when($brandLock, fn (Builder $q) => $q->where('brand', $brandLock))
            ->where('status', 'pending')
            ->delete();

        if ($deleted > 0) {
            return response()->json(['deleted' => true]);
        }

        $exists = DB::table('pengajuans')
            ->where('id', $pengajuan)
            ->where('cs_user_id', $user->id)
            ->when($brandLock, fn (Builder $q) => $q->where('brand', $brandLock))
            ->exists();

        if (! $exists) {
            return response()->json(['message' => 'Pengajuan tidak ditemukan.'], 404);
        }

        return response()->json(['message' => 'Pengajuan yang sudah direview tidak dapat dibatalkan.'], 422);
    }

    /** Dashboard & daftar pengajuan untuk Lead/Admin. */
    public function leadIndex(Request $request): JsonResponse
    {
        $filters = $this->validateFilters($request, true);

        $brandScope = DB::table('pengajuans as p')
            ->when($filters['brand'] ?? null, fn (Builder $q, string $b) => $q->where('p.brand', $b));

        $csOptions = (clone $brandScope)
            ->select('p.cs_user_id as id', 'p.cs_name as name')
            ->distinct()
            ->orderBy('p.cs_name')
            ->get();

        $base = (clone $brandScope)
            ->when($filters['cs_user_id'] ?? null, fn (Builder $q, int $csId) => $q->where('p.cs_user_id', $csId));

        $this->applyDateFilters($base, $filters);
        $this->applySearchFilter($base, $filters['q'] ?? null);

        // Ringkasan & breakdown per kategori mengikuti filter brand, tanggal/periode, CS, dan pencarian.
        [$summary, $byCategory] = $this->buildAggregates(clone $base);

        $itemsQuery = (clone $base)
            ->when($filters['status'] ?? null, fn (Builder $q, string $s) => $q->where('p.status', $s))
            ->when($filters['category'] ?? null, fn (Builder $q, string $c) => $q->where('p.category', $c))
            ->select($this->selectColumns())
            ->orderByRaw("CASE WHEN p.status = 'pending' THEN 0 ELSE 1 END")
            ->orderByDesc('p.created_at')
            ->orderByDesc('p.id')
            ->limit(500);

        return response()->json([
            'items' => $itemsQuery->get(),
            'summary' => $summary,
            'by_category' => $byCategory,
            'cs_options' => $csOptions,
        ]);
    }

    /** Lead/Admin menyetujui atau menolak pengajuan disertai catatan/info untuk CS. */
    public function leadReview(Request $request, int $pengajuan): JsonResponse
    {
        $data = $request->validate([
            'decision' => ['required', Rule::in(['approved', 'rejected'])],
            'review_note' => ['nullable', 'string', 'max:2000'],
        ]);

        $exists = DB::table('pengajuans')->where('id', $pengajuan)->exists();
        if (! $exists) {
            return response()->json(['message' => 'Pengajuan tidak ditemukan.'], 404);
        }

        $user = $request->user();
        $now = now();
        $note = isset($data['review_note']) && trim($data['review_note']) !== ''
            ? trim($data['review_note'])
            : null;

        DB::table('pengajuans')->where('id', $pengajuan)->update([
            'status' => $data['decision'],
            'reviewed_by' => $user->id,
            'reviewed_by_name' => $user->display_name ?: $user->username,
            'reviewed_at' => $now,
            'review_note' => $note,
            'updated_by' => $user->id,
            'updated_at' => $now,
        ]);

        $row = DB::table('pengajuans as p')->where('p.id', $pengajuan)->select($this->selectColumns())->first();

        return response()->json(['item' => $row]);
    }

    /** @return array<string, mixed> */
    private function validateFilters(Request $request, bool $allowCsFilter): array
    {
        $rules = [
            'brand' => ['nullable', 'in:amura,reglow'],
            'period' => ['nullable', Rule::in(['this_month', 'last_month', 'date', 'custom', 'all'])],
            'date' => ['nullable', 'date_format:Y-m-d'],
            'date_from' => ['nullable', 'date_format:Y-m-d'],
            'date_to' => ['nullable', 'date_format:Y-m-d'],
            'status' => ['nullable', Rule::in(self::STATUSES)],
            'category' => ['nullable', Rule::in(self::CATEGORIES)],
            'q' => ['nullable', 'string', 'max:100'],
        ];
        if ($allowCsFilter) {
            $rules['cs_user_id'] = ['nullable', 'integer'];
        }

        $validated = $request->validate($rules);
        if (isset($validated['cs_user_id'])) {
            $validated['cs_user_id'] = (int) $validated['cs_user_id'];
        }

        return $validated;
    }

    /** @param array<string, mixed> $filters */
    private function applyDateFilters(Builder $query, array $filters): void
    {
        $period = $filters['period'] ?? 'this_month';
        $today = Carbon::now('Asia/Jakarta');

        if ($period === 'date' && ! empty($filters['date'])) {
            $query->whereDate('p.purchase_date', $filters['date']);
        } elseif ($period === 'this_month') {
            $query->whereBetween('p.purchase_date', [
                $today->copy()->startOfMonth()->toDateString(),
                $today->copy()->endOfMonth()->toDateString(),
            ]);
        } elseif ($period === 'last_month') {
            $prev = $today->copy()->subMonthNoOverflow();
            $query->whereBetween('p.purchase_date', [
                $prev->copy()->startOfMonth()->toDateString(),
                $prev->copy()->endOfMonth()->toDateString(),
            ]);
        } elseif ($period === 'custom') {
            if (! empty($filters['date_from'])) {
                $query->where('p.purchase_date', '>=', $filters['date_from']);
            }
            if (! empty($filters['date_to'])) {
                $query->where('p.purchase_date', '<=', $filters['date_to']);
            }
        }
        // 'all' = tanpa batas tanggal
    }

    private function applySearchFilter(Builder $query, ?string $search): void
    {
        if ($search === null || trim($search) === '') {
            return;
        }
        $like = '%'.addcslashes(trim($search), '\\%_').'%';
        $query->where(function (Builder $q) use ($like) {
            $q->where('p.customer_name', 'ilike', $like)
                ->orWhere('p.customer_phone', 'like', $like)
                ->orWhere('p.cs_name', 'ilike', $like)
                ->orWhere('p.reason', 'ilike', $like)
                ->orWhere('p.product_detail', 'ilike', $like)
                ->orWhere('p.order_no', 'ilike', $like);
        });
    }

    /**
     * @return array{0: array<string, int>, 1: list<array<string, int|string>>}
     */
    private function buildAggregates(Builder $base): array
    {
        $rows = $base
            ->selectRaw('p.category, p.status, COUNT(*)::bigint AS cnt, COALESCE(SUM(p.amount), 0)::bigint AS total_amount')
            ->groupBy('p.category', 'p.status')
            ->get();

        $summary = [
            'total_count' => 0,
            'total_amount' => 0,
            'pending_count' => 0,
            'pending_amount' => 0,
            'approved_count' => 0,
            'approved_amount' => 0,
            'rejected_count' => 0,
            'rejected_amount' => 0,
            'not_approved_count' => 0,
            'not_approved_amount' => 0,
        ];

        $byCatMap = [];
        foreach (self::CATEGORIES as $cat) {
            $byCatMap[$cat] = [
                'category' => $cat,
                'total_count' => 0,
                'total_amount' => 0,
                'pending_count' => 0,
                'pending_amount' => 0,
                'approved_count' => 0,
                'approved_amount' => 0,
                'rejected_count' => 0,
                'rejected_amount' => 0,
                'not_approved_count' => 0,
                'not_approved_amount' => 0,
            ];
        }

        foreach ($rows as $r) {
            $cat = (string) $r->category;
            $st = (string) $r->status;
            $cnt = (int) $r->cnt;
            $amt = (int) $r->total_amount;

            $summary['total_count'] += $cnt;
            $summary['total_amount'] += $amt;
            if (isset($byCatMap[$cat])) {
                $byCatMap[$cat]['total_count'] += $cnt;
                $byCatMap[$cat]['total_amount'] += $amt;
            }

            if ($st === 'approved') {
                $summary['approved_count'] += $cnt;
                $summary['approved_amount'] += $amt;
                if (isset($byCatMap[$cat])) {
                    $byCatMap[$cat]['approved_count'] += $cnt;
                    $byCatMap[$cat]['approved_amount'] += $amt;
                }
            } elseif ($st === 'rejected') {
                $summary['rejected_count'] += $cnt;
                $summary['rejected_amount'] += $amt;
                $summary['not_approved_count'] += $cnt;
                $summary['not_approved_amount'] += $amt;
                if (isset($byCatMap[$cat])) {
                    $byCatMap[$cat]['rejected_count'] += $cnt;
                    $byCatMap[$cat]['rejected_amount'] += $amt;
                    $byCatMap[$cat]['not_approved_count'] += $cnt;
                    $byCatMap[$cat]['not_approved_amount'] += $amt;
                }
            } else {
                $summary['pending_count'] += $cnt;
                $summary['pending_amount'] += $amt;
                $summary['not_approved_count'] += $cnt;
                $summary['not_approved_amount'] += $amt;
                if (isset($byCatMap[$cat])) {
                    $byCatMap[$cat]['pending_count'] += $cnt;
                    $byCatMap[$cat]['pending_amount'] += $amt;
                    $byCatMap[$cat]['not_approved_count'] += $cnt;
                    $byCatMap[$cat]['not_approved_amount'] += $amt;
                }
            }
        }

        return [$summary, array_values($byCatMap)];
    }

    /** @return list<\Illuminate\Contracts\Database\Query\Expression|string> */
    private function selectColumns(): array
    {
        return [
            'p.id',
            'p.brand',
            'p.cs_user_id',
            'p.cs_name',
            'p.customer_id',
            'p.customer_name',
            'p.customer_phone',
            'p.order_id',
            'p.order_no',
            DB::raw("to_char(p.purchase_date, 'YYYY-MM-DD') AS purchase_date"),
            'p.category',
            'p.amount',
            'p.product_detail',
            'p.reason',
            'p.status',
            'p.reviewed_by',
            'p.reviewed_by_name',
            DB::raw("CASE WHEN p.reviewed_at IS NOT NULL THEN to_char(p.reviewed_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') ELSE NULL END AS reviewed_at"),
            'p.review_note',
            DB::raw("to_char(p.created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS created_at"),
        ];
    }
}
