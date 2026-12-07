<?php

namespace App\Http\Controllers;

use App\Cs\CsScope;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

/**
 * Laporan issue produk dan pengiriman dari CS ke Lead/Owner.
 * - CS: cari order (nomor order, resi, atau nama/no HP customer) di dalam scope-nya, lalu kirim laporan
 *   berisi kategori, SKU, batch produksi, detail, dan link Google Drive bukti. Hanya melihat laporannya sendiri.
 * - Lead/Owner: semua laporan per brand, rekap per kategori, SKU, batch, dan minggu, lalu ubah status
 *   (baru, ditinjau, selesai) dengan catatan untuk CS.
 */
class IssueReportController extends Controller
{
    public const TYPES = ['produk', 'pengiriman'];

    /** Kategori per jenis. Kunci disimpan di DB, label ditampilkan di frontend (issueReportApi.ts). */
    public const CATEGORIES = [
        'produk' => ['tekstur_warna', 'isi_terpisah', 'kemasan_cacat', 'aroma', 'reaksi_kulit', 'produk_lainnya'],
        'pengiriman' => ['penyok', 'bocor', 'pecah', 'isi_kurang', 'pengiriman_lainnya'],
    ];

    public const STATUSES = ['baru', 'ditinjau', 'selesai'];

    /** Cari order dalam scope CS: nomor order/referensi/resi, atau nama/no HP customer. */
    public function csOrders(Request $request): JsonResponse
    {
        $data = $request->validate(['q' => ['required', 'string', 'min:3', 'max:100']]);
        $q = trim($data['q']);
        $like = '%'.addcslashes($q, '\\%_').'%';
        $prefix = addcslashes($q, '\\%_').'%';

        [$scope, $bindings] = CsScope::orders($request->user(), 'o');
        $orders = DB::table('orders as o')
            ->whereRaw($scope, $bindings)
            ->where(fn (Builder $w) => $w
                ->where('o.order_id', 'ilike', $prefix)
                ->orWhere('o.reference_no', 'ilike', $prefix)
                ->orWhere('o.awb', $q)
                ->orWhere('o.customer_name', 'ilike', $like)
                ->orWhere('o.customer_phone', 'like', $like))
            ->selectRaw($this->orderColumns())
            ->orderByDesc('o.order_at')
            ->limit(20)
            ->get();

        return response()->json(['orders' => $orders]);
    }

    /** Laporan milik CS yang login. */
    public function csIndex(Request $request): JsonResponse
    {
        $filters = $this->validateFilters($request, false);
        $user = $request->user();
        $base = DB::table('issue_reports as r')->where('r.cs_user_id', $user->id);
        $this->applyFilters($base, $filters, $user->role === 'cs' ? $user->brand_scope : null);

        return response()->json([
            'items' => (clone $base)->select($this->selectColumns())
                ->orderByDesc('r.created_at')->orderByDesc('r.id')->limit(300)->get(),
        ]);
    }

    public function csStore(Request $request): JsonResponse
    {
        $validator = validator($request->all(), [
            'order_id' => ['required', 'integer'],
            'issue_type' => ['required', Rule::in(self::TYPES)],
            'category' => ['required', 'string'],
            'sku' => ['nullable', 'string', 'max:100'],
            'batch_code' => ['nullable', 'string', 'max:100'],
            'batch_unknown' => ['boolean'],
            'detail' => ['required', 'string', 'min:10', 'max:3000'],
            'evidence_url' => ['required', 'string', 'max:500', 'url:https'],
        ], [
            'detail.required' => 'Tulis detail keluhannya.',
            'detail.min' => 'Detail minimal 10 karakter, ceritakan kondisi barangnya.',
            'evidence_url.required' => 'Tempel link Google Drive foto atau videonya.',
            'category.required' => 'Pilih kategori issue.',
            'evidence_url.url' => 'Link bukti harus link https, misalnya link Google Drive.',
        ]);
        $validator->after(function (Validator $v) use ($request) {
            $type = $request->input('issue_type');
            if (isset(self::CATEGORIES[$type]) && ! in_array($request->input('category'), self::CATEGORIES[$type], true)) {
                $v->errors()->add('category', 'Kategori tidak cocok dengan jenis issue.');
            }
            $batch = trim((string) $request->input('batch_code', ''));
            if ($batch === '' && ! $request->boolean('batch_unknown')) {
                $v->errors()->add('batch_code', 'Isi nomor batch produksi, atau tandai customer belum tahu batch-nya.');
            }
            if ($type === 'produk' && trim((string) $request->input('sku', '')) === '') {
                $v->errors()->add('sku', 'Pilih produk yang bermasalah.');
            }
        });
        $data = $validator->validate();

        $user = $request->user();
        [$scope, $bindings] = CsScope::orders($user, 'o');
        $order = DB::table('orders as o')
            ->where('o.id', $data['order_id'])
            ->whereRaw($scope, $bindings)
            ->first(['o.id', 'o.brand', 'o.order_id', 'o.reference_no', 'o.order_at', 'o.customer_id',
                'o.customer_name', 'o.customer_phone', 'o.courier', 'o.awb', 'o.product_summary']);
        if (! $order) {
            return response()->json(['message' => 'Order tidak ditemukan dalam data Anda.'], 422);
        }

        $batchUnknown = (bool) ($data['batch_unknown'] ?? false);
        $batch = $batchUnknown ? null : trim((string) ($data['batch_code'] ?? ''));
        $sku = trim((string) ($data['sku'] ?? ''));
        $now = now();
        $id = DB::table('issue_reports')->insertGetId([
            'brand' => $order->brand ?: ($user->brand_scope ?: 'amura'),
            'cs_user_id' => $user->id,
            'cs_name' => CsScope::name($user),
            'customer_id' => $order->customer_id,
            'customer_name' => $order->customer_name ?: 'Tanpa Nama',
            'customer_phone' => $order->customer_phone,
            'order_id' => $order->id,
            'order_no' => $order->order_id ?: ($order->reference_no ?: '#'.$order->id),
            'order_date' => $order->order_at ? Carbon::parse($order->order_at)->timezone('Asia/Jakarta')->toDateString() : null,
            'courier' => $order->courier,
            'awb' => $order->awb,
            'product_summary' => $order->product_summary,
            'issue_type' => $data['issue_type'],
            'category' => $data['category'],
            'sku' => $sku !== '' ? $sku : null,
            'batch_code' => $batch !== '' ? $batch : null,
            'batch_unknown' => $batchUnknown,
            'detail' => trim($data['detail']),
            'evidence_url' => trim($data['evidence_url']),
            'status' => 'baru',
            'updated_by' => $user->id,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        return response()->json([
            'item' => DB::table('issue_reports as r')->where('r.id', $id)->select($this->selectColumns())->first(),
        ], 201);
    }

    /** CS boleh menghapus laporannya sendiri selama Lead belum menyentuhnya (status baru). */
    public function csDestroy(Request $request, int $issue): JsonResponse
    {
        $user = $request->user();
        $deleted = DB::table('issue_reports')
            ->where('id', $issue)->where('cs_user_id', $user->id)->where('status', 'baru')
            ->delete();
        if ($deleted > 0) {
            return response()->json(['deleted' => true]);
        }
        $exists = DB::table('issue_reports')->where('id', $issue)->where('cs_user_id', $user->id)->exists();

        return $exists
            ? response()->json(['message' => 'Laporan yang sudah ditinjau Lead tidak bisa dihapus.'], 422)
            : response()->json(['message' => 'Laporan tidak ditemukan.'], 404);
    }

    /** Daftar dan rekap untuk Lead/Owner. Rekap mengikuti semua filter kecuali status. */
    public function leadIndex(Request $request): JsonResponse
    {
        $filters = $this->validateFilters($request, true);
        $base = DB::table('issue_reports as r');
        $this->applyFilters($base, $filters, null, false);

        $byCategory = (clone $base)
            ->selectRaw('r.issue_type, r.category, COUNT(*)::int AS cnt')
            ->groupBy('r.issue_type', 'r.category')->orderByDesc('cnt')->get();
        $bySku = (clone $base)->whereNotNull('r.sku')
            ->selectRaw("r.sku, COUNT(*)::int AS cnt,
                SUM(CASE WHEN r.issue_type = 'produk' THEN 1 ELSE 0 END)::int AS produk_cnt,
                SUM(CASE WHEN r.issue_type = 'pengiriman' THEN 1 ELSE 0 END)::int AS pengiriman_cnt")
            ->groupBy('r.sku')->orderByDesc('cnt')->limit(15)->get();
        $byBatch = (clone $base)->whereNotNull('r.batch_code')
            ->selectRaw("r.sku, upper(trim(r.batch_code)) AS batch_code, COUNT(*)::int AS cnt,
                string_agg(DISTINCT r.category, ',') AS categories,
                to_char(MAX(r.created_at) AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS last_at")
            ->groupByRaw('r.sku, upper(trim(r.batch_code))')->orderByDesc('cnt')->limit(20)->get();
        $byWeek = (clone $base)
            ->selectRaw("to_char(date_trunc('week', r.created_at AT TIME ZONE 'Asia/Jakarta'), 'YYYY-MM-DD') AS week,
                SUM(CASE WHEN r.issue_type = 'produk' THEN 1 ELSE 0 END)::int AS produk,
                SUM(CASE WHEN r.issue_type = 'pengiriman' THEN 1 ELSE 0 END)::int AS pengiriman")
            ->groupBy('week')->orderBy('week')->get();
        $byCourier = (clone $base)->where('r.issue_type', 'pengiriman')
            ->selectRaw("COALESCE(NULLIF(trim(r.courier), ''), 'Tanpa kurir') AS courier, COUNT(*)::int AS cnt")
            ->groupBy('courier')->orderByDesc('cnt')->limit(10)->get();
        $summary = (clone $base)->selectRaw("COUNT(*)::int AS total,
                SUM(CASE WHEN r.status = 'baru' THEN 1 ELSE 0 END)::int AS baru,
                SUM(CASE WHEN r.status = 'ditinjau' THEN 1 ELSE 0 END)::int AS ditinjau,
                SUM(CASE WHEN r.status = 'selesai' THEN 1 ELSE 0 END)::int AS selesai,
                SUM(CASE WHEN r.issue_type = 'produk' THEN 1 ELSE 0 END)::int AS produk,
                SUM(CASE WHEN r.issue_type = 'pengiriman' THEN 1 ELSE 0 END)::int AS pengiriman,
                SUM(CASE WHEN r.batch_unknown THEN 1 ELSE 0 END)::int AS batch_unknown")->first();

        $csOptions = DB::table('issue_reports as r')
            ->when($filters['brand'] ?? null, fn (Builder $q, string $b) => $q->where('r.brand', $b))
            ->select('r.cs_user_id as id', 'r.cs_name as name')->distinct()->orderBy('r.cs_name')->get();

        $items = (clone $base)
            ->when($filters['status'] ?? null, fn (Builder $q, string $s) => $q->where('r.status', $s))
            ->select($this->selectColumns())
            ->orderByRaw("CASE r.status WHEN 'baru' THEN 0 WHEN 'ditinjau' THEN 1 ELSE 2 END")
            ->orderByDesc('r.created_at')->orderByDesc('r.id')
            ->limit(500)->get();

        return response()->json([
            'items' => $items,
            'summary' => $summary,
            'by_category' => $byCategory,
            'by_sku' => $bySku,
            'by_batch' => $byBatch,
            'by_week' => $byWeek,
            'by_courier' => $byCourier,
            'cs_options' => $csOptions,
        ]);
    }

    public function leadUpdate(Request $request, int $issue): JsonResponse
    {
        $data = $request->validate([
            'status' => ['required', Rule::in(self::STATUSES)],
            'lead_note' => ['nullable', 'string', 'max:2000'],
        ]);
        if (! DB::table('issue_reports')->where('id', $issue)->exists()) {
            return response()->json(['message' => 'Laporan tidak ditemukan.'], 404);
        }
        $user = $request->user();
        $note = trim((string) ($data['lead_note'] ?? ''));
        DB::table('issue_reports')->where('id', $issue)->update([
            'status' => $data['status'],
            'lead_note' => $note !== '' ? $note : null,
            'handled_by' => $user->id,
            'handled_by_name' => $user->display_name ?: $user->username,
            'handled_at' => now(),
            'updated_by' => $user->id,
            'updated_at' => now(),
        ]);

        return response()->json([
            'item' => DB::table('issue_reports as r')->where('r.id', $issue)->select($this->selectColumns())->first(),
        ]);
    }

    /** @return array<string, mixed> */
    private function validateFilters(Request $request, bool $lead): array
    {
        $rules = [
            'brand' => ['nullable', 'in:amura,reglow'],
            'period' => ['nullable', Rule::in(['this_month', 'last_month', '90d', 'custom', 'all'])],
            'date_from' => ['nullable', 'date_format:Y-m-d'],
            'date_to' => ['nullable', 'date_format:Y-m-d'],
            'issue_type' => ['nullable', Rule::in(self::TYPES)],
            'category' => ['nullable', 'string', 'max:32'],
            'status' => ['nullable', Rule::in(self::STATUSES)],
            'q' => ['nullable', 'string', 'max:100'],
        ];
        if ($lead) {
            $rules['cs_user_id'] = ['nullable', 'integer'];
            $rules['sku'] = ['nullable', 'string', 'max:100'];
        }

        return $request->validate($rules);
    }

    /** @param array<string, mixed> $f */
    private function applyFilters(Builder $q, array $f, ?string $brandLock, bool $withStatus = true): void
    {
        $brand = $brandLock ?: ($f['brand'] ?? null);
        $q->when($brand, fn (Builder $b) => $b->where('r.brand', $brand))
            ->when($f['issue_type'] ?? null, fn (Builder $b, string $t) => $b->where('r.issue_type', $t))
            ->when($f['category'] ?? null, fn (Builder $b, string $c) => $b->where('r.category', $c))
            ->when($f['cs_user_id'] ?? null, fn (Builder $b, $id) => $b->where('r.cs_user_id', (int) $id))
            ->when($f['sku'] ?? null, fn (Builder $b, string $s) => $b->where('r.sku', $s));
        if ($withStatus) {
            $q->when($f['status'] ?? null, fn (Builder $b, string $s) => $b->where('r.status', $s));
        }

        $today = Carbon::now('Asia/Jakarta');
        $period = $f['period'] ?? 'this_month';
        $col = DB::raw("(r.created_at AT TIME ZONE 'Asia/Jakarta')::date");
        if ($period === 'this_month') {
            $q->where($col, '>=', $today->copy()->startOfMonth()->toDateString());
        } elseif ($period === 'last_month') {
            $prev = $today->copy()->subMonthNoOverflow();
            $q->whereBetween($col, [$prev->copy()->startOfMonth()->toDateString(), $prev->copy()->endOfMonth()->toDateString()]);
        } elseif ($period === '90d') {
            $q->where($col, '>=', $today->copy()->subDays(89)->toDateString());
        } elseif ($period === 'custom') {
            $q->when($f['date_from'] ?? null, fn (Builder $b, string $d) => $b->where($col, '>=', $d))
                ->when($f['date_to'] ?? null, fn (Builder $b, string $d) => $b->where($col, '<=', $d));
        }

        $search = trim((string) ($f['q'] ?? ''));
        if ($search !== '') {
            $like = '%'.addcslashes($search, '\\%_').'%';
            $q->where(fn (Builder $w) => $w->where('r.customer_name', 'ilike', $like)
                ->orWhere('r.order_no', 'ilike', $like)
                ->orWhere('r.batch_code', 'ilike', $like)
                ->orWhere('r.sku', 'ilike', $like)
                ->orWhere('r.detail', 'ilike', $like)
                ->orWhere('r.cs_name', 'ilike', $like));
        }
    }

    private function orderColumns(): string
    {
        return "o.id, COALESCE(NULLIF(o.order_id, ''), o.reference_no, '#' || o.id::text) AS order_no,
            to_char(o.order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS order_date,
            o.customer_name, o.customer_phone, o.courier, o.awb, o.product_summary, o.total,
            o.status_order, o.status_fulfillment";
    }

    /** @return list<\Illuminate\Contracts\Database\Query\Expression|string> */
    private function selectColumns(): array
    {
        return [
            'r.id', 'r.brand', 'r.cs_user_id', 'r.cs_name', 'r.customer_id', 'r.customer_name', 'r.customer_phone',
            'r.order_id', 'r.order_no',
            DB::raw("to_char(r.order_date, 'YYYY-MM-DD') AS order_date"),
            'r.courier', 'r.awb', 'r.product_summary', 'r.issue_type', 'r.category', 'r.sku', 'r.batch_code',
            'r.batch_unknown', 'r.detail', 'r.evidence_url', 'r.status', 'r.lead_note', 'r.handled_by_name',
            DB::raw("to_char(r.handled_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS handled_at"),
            DB::raw("to_char(r.created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS created_at"),
        ];
    }
}
