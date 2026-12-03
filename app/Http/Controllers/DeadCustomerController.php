<?php

namespace App\Http\Controllers;

use App\Cs\CsScope;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/** Dead Customer sisi CS (deadCustomerQueries.ts FT CS). Hanya pelanggan milik akun yang login. */
class DeadCustomerController extends Controller
{
    private const CATEGORIES = ['produk_nggak_cocok', 'purging_parah', 'pindah_brand', 'nggak_ada_respon', 'pindah_marketplace', 'lainnya'];

    private const STATUSES = ['belum_ditindak', 'sedang_diselamatkan', 'terselamatkan', 'lost'];

    private const COLUMNS = "dc.id, dc.customer_id, c.customer_name, c.customer_phone, c.rfm_segment,
        to_char(c.last_order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS last_order_at,
        dc.category, dc.custom_reason, dc.note, dc.status, dc.flagged_by,
        to_char(dc.flagged_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS flagged_at,
        to_char(dc.updated_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS updated_at";

    public function index(Request $request): JsonResponse
    {
        $data = $request->validate([
            'q' => ['nullable', 'string', 'max:200'],
            'status' => ['nullable', Rule::in(self::STATUSES)],
            'category' => ['nullable', Rule::in(self::CATEGORIES)],
            'page' => ['nullable', 'integer', 'min:0'],
            'page_size' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);
        [$scope, $bindings] = CsScope::customers($request->user());
        $where = [$scope];
        if (! empty(trim($data['q'] ?? ''))) {
            $like = '%'.addcslashes(trim($data['q']), '\\%_').'%';
            $where[] = '(c.customer_name ILIKE ? OR c.customer_phone LIKE ?)';
            array_push($bindings, $like, $like);
        }
        foreach (['status', 'category'] as $col) {
            if (! empty($data[$col])) {
                $where[] = "dc.{$col} = ?";
                $bindings[] = $data[$col];
            }
        }
        $clause = implode(' AND ', $where);
        $size = $data['page_size'] ?? 50;
        $from = 'FROM dead_customers dc JOIN customers c ON c.id = dc.customer_id';

        return response()->json([
            'total' => (int) DB::selectOne("SELECT count(*) AS n {$from} WHERE {$clause}", $bindings)->n,
            'rows' => DB::select(
                'SELECT '.self::COLUMNS." {$from} WHERE {$clause} ORDER BY dc.updated_at DESC, dc.id DESC LIMIT ? OFFSET ?",
                [...$bindings, $size, ($data['page'] ?? 0) * $size]
            ),
        ]);
    }

    public function byCustomer(Request $request, int $customer): JsonResponse
    {
        abort_unless(CsScope::ownsCustomer($request->user(), $customer), 404);

        return response()->json(['row' => DB::selectOne(
            'SELECT '.self::COLUMNS.' FROM dead_customers dc JOIN customers c ON c.id = dc.customer_id WHERE dc.customer_id = ?',
            [$customer]
        )]);
    }

    public function upsert(Request $request): JsonResponse
    {
        $data = $request->validate([
            'customer_id' => ['required', 'integer'],
            'category' => ['required', Rule::in(self::CATEGORIES)],
            'custom_reason' => ['present', 'nullable', 'string', 'max:1000'],
            'note' => ['present', 'nullable', 'string', 'max:5000'],
        ]);
        $user = $request->user();
        abort_unless(CsScope::ownsCustomer($user, $data['customer_id']), 404);
        $now = now();
        $fields = [
            'category' => $data['category'], 'custom_reason' => $data['custom_reason'], 'note' => $data['note'],
            'flagged_by' => CsScope::name($user), 'updated_at' => $now, 'updated_by' => $user->id,
        ];

        // Baris yang sudah ada tetap menyimpan statusnya; hanya baris baru mulai dari belum ditindak.
        if (! DB::table('dead_customers')->where('customer_id', $data['customer_id'])->update($fields)) {
            DB::table('dead_customers')->insert([...$fields, 'customer_id' => $data['customer_id'], 'status' => 'belum_ditindak', 'flagged_at' => $now]);
        }

        return response()->json(['customer_id' => $data['customer_id']]);
    }

    public function updateStatus(Request $request, int $dead): JsonResponse
    {
        $data = $request->validate(['status' => ['required', Rule::in(self::STATUSES)]]);
        $user = $request->user();
        $customer = DB::table('dead_customers')->where('id', $dead)->value('customer_id');
        abort_unless($customer && CsScope::ownsCustomer($user, $customer), 404);
        $now = now();

        DB::table('dead_customers')->where('id', $dead)->update([
            'status' => $data['status'], 'updated_at' => $now, 'updated_by' => $user->id,
            'resolved_at' => in_array($data['status'], ['terselamatkan', 'lost'], true) ? $now : null,
        ]);

        return response()->json(['id' => $dead]);
    }

    /** Ubah status / catatan dead customer dari sisi Lead (owner/admin). */
    public function leadUpdateStatus(Request $request, int $dead): JsonResponse
    {
        $data = $request->validate([
            'status' => ['required', Rule::in(self::STATUSES)],
            'note' => ['sometimes', 'nullable', 'string', 'max:5000'],
        ]);

        $exists = DB::table('dead_customers')->where('id', $dead)->exists();
        abort_unless($exists, 404);

        $now = now();
        $fields = [
            'status' => $data['status'],
            'updated_at' => $now,
            'updated_by' => $request->user()->id,
            'resolved_at' => in_array($data['status'], ['terselamatkan', 'lost'], true) ? $now : null,
        ];
        if (array_key_exists('note', $data)) {
            $fields['note'] = $data['note'];
        }

        DB::table('dead_customers')->where('id', $dead)->update($fields);

        return response()->json(['id' => $dead, 'status' => $data['status']]);
    }

    /** Cabut tanda dead customer dari sisi Lead (owner/admin) jika salah tandai. */
    public function leadDestroy(int $dead): JsonResponse
    {
        $deleted = DB::table('dead_customers')->where('id', $dead)->delete();
        abort_unless($deleted > 0, 404);

        return response()->json(['deleted' => $dead]);
    }
}
