<?php

namespace App\Http\Controllers;

use App\Cs\CsScope;
use App\Cs\ManualEntryLinker;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Daily Tracker sisi CS, penulisan pertama ke server (Fase 3). Tiap akun hanya melihat dan mengubah
 * barisnya sendiri. Penulis dan tanggal ditentukan server, tidak pernah dari isi request.
 * cs_name tetap diisi karena Monitor CS dan Laporan Lead masih memfilter kolom itu.
 */
class TrackerController extends Controller
{
    public const CHANNELS = ['organic_wa', 'everpro'];

    public const STATUSES = [
        'closing', 'konsultasi', 'follow_up_resi', 'follow_up_promo', 'janji_transfer',
        'tidak_respon', 'komplain_retur', 'lain_lain',
    ];

    /**
     * Daftar aktivitas satu hari (date) atau satu rentang (date_from/date_to, dipakai Laporan:
     * getEntriesInRange FT CS). Rentang tanpa batas = semua aktivitas akun ini.
     */
    public function index(Request $request): JsonResponse
    {
        $data = $request->validate([
            'date' => ['required_without_all:date_from,date_to,range', 'nullable', 'date_format:Y-m-d'],
            'date_from' => ['nullable', 'date_format:Y-m-d'],
            'date_to' => ['nullable', 'date_format:Y-m-d'],
            'range' => ['nullable', 'in:1'],
        ]);
        $from = $data['date'] ?? $data['date_from'] ?? null;
        $to = $data['date'] ?? $data['date_to'] ?? null;

        $user = $request->user()->id;
        $wib = fn (string $col) => "to_char({$col} AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS')";
        $day = fn (string $col) => "to_char({$col} AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD')";
        $bindings = [];
        // Tanggal aktivitas (hari WIB kolom waktunya) dibatasi rentang; binding ditambahkan berurutan.
        $within = function (string $expr) use ($from, $to, &$bindings): string {
            $parts = [];
            if ($from !== null) {
                $parts[] = "{$expr} >= ?";
                $bindings[] = $from;
            }
            if ($to !== null) {
                $parts[] = "{$expr} <= ?";
                $bindings[] = $to;
            }

            return $parts ? implode(' AND ', $parts) : 'TRUE';
        };
        $owner = function () use ($user, &$bindings): string {
            $bindings[] = $user;

            return '?';
        };
        $schedule = fn (string $table, string $source) => "SELECT t.id, '{$source}' AS source, {$day('t.completed_at')} AS track_date, t.customer_id,
                c.customer_name, c.customer_phone, t.channel, t.contact_status AS status, t.note,
                {$wib('t.completed_at')} AS created_at, c.rfm_segment, t.completed_at AS sort_at
              FROM (SELECT DISTINCT ON (order_id, stage) * FROM {$table}
                     WHERE completed_by = {$owner()} AND contact_status IS NOT NULL
                       AND {$within($day('completed_at'))}
                     ORDER BY order_id, stage, id DESC) t
              JOIN customers c ON c.id = t.customer_id";

        $sql = "SELECT dt.id, 'manual' AS source, dt.track_date, dt.customer_id, dt.customer_name, dt.customer_phone,
                dt.channel, dt.status, dt.note, {$wib('dt.created_at')} AS created_at, c.rfm_segment, dt.created_at AS sort_at
              FROM daily_tracker dt LEFT JOIN customers c ON c.id = dt.customer_id
              WHERE dt.user_id = {$owner()} AND {$within('dt.track_date')}
             UNION ALL {$schedule('onboarding', 'onboarding')}
             UNION ALL {$schedule('follow_ups', 'follow_up')}
             UNION ALL SELECT tc.id, 'todo', {$day('tc.contacted_at')}, tc.customer_id, c.customer_name, c.customer_phone, tc.channel, tc.status, tc.note,
                {$wib('tc.contacted_at')}, c.rfm_segment, tc.contacted_at
              FROM todo_customers tc JOIN customers c ON c.id = tc.customer_id
              WHERE tc.contacted_by = {$owner()} AND tc.status IS NOT NULL
                AND {$within($day('tc.contacted_at'))}
             UNION ALL SELECT ra.id, 'return_alert', {$day('ra.handled_at')}, ra.customer_id, c.customer_name, c.customer_phone, NULL, 'komplain_retur', ra.handling_note,
                {$wib('ra.handled_at')}, c.rfm_segment, ra.handled_at
              FROM (SELECT DISTINCT ON (order_id) * FROM return_alerts
                     WHERE handled_by = {$owner()} AND handled_at IS NOT NULL AND {$within($day('handled_at'))}
                     ORDER BY order_id, id DESC) ra
              JOIN customers c ON c.id = ra.customer_id
             UNION ALL SELECT w.id, 'winback', {$day('w.completed_at')}, w.customer_id, c.customer_name, c.customer_phone, w.channel, w.contact_status, w.note,
                {$wib('w.completed_at')}, c.rfm_segment, w.completed_at
              FROM winback_contacts w JOIN customers c ON c.id = w.customer_id
              WHERE w.completed_by = {$owner()} AND w.contact_status IS NOT NULL
                AND {$within($day('w.completed_at'))}
             UNION ALL SELECT cc.id, 'cltv', {$day('cc.completed_at')}, cc.customer_id, c.customer_name, c.customer_phone, cc.channel, cc.contact_status, cc.note,
                {$wib('cc.completed_at')}, c.rfm_segment, cc.completed_at
              FROM cltv_contacts cc JOIN customers c ON c.id = cc.customer_id
              WHERE cc.completed_by = {$owner()} AND cc.contact_status IS NOT NULL
                AND {$within($day('cc.completed_at'))}
             ORDER BY sort_at DESC, id DESC";
        $rows = DB::select($sql, $bindings);

        return response()->json(['entries' => $rows]);
    }

    public function searchCustomers(Request $request): JsonResponse
    {
        $data = $request->validate([
            'q' => ['required', 'string', 'max:100'],
            'brand' => ['nullable', 'in:amura,reglow'],
        ]);
        $like = '%'.addcslashes(trim($data['q']), '\\%_').'%';

        [$scope, $bindings] = CsScope::customers($request->user());
        $rows = DB::table('customers as c')
            ->whereRaw($scope, $bindings)
            ->when($data['brand'] ?? null, fn ($q, $brand) => $q->where('c.brand', $brand))
            ->where(fn ($q) => $q->where('c.customer_name', 'ilike', $like)->orWhere('c.customer_phone', 'like', $like))
            ->orderBy('c.customer_name')
            ->limit(10)
            ->get(['c.id', 'c.customer_name', 'c.customer_phone', 'c.rfm_segment', 'c.brand', 'c.total_orders', 'c.total_spend']);

        return response()->json(['customers' => $rows]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'customer_id' => ['present', 'nullable', 'integer', 'exists:customers,id'],
            'customer_name' => ['required', 'string', 'max:255'],
            'customer_phone' => ['present', 'nullable', 'string', 'max:50'],
            'channel' => ['required', Rule::in(self::CHANNELS)],
            'status' => ['required', Rule::in(self::STATUSES)],
            'note' => ['present', 'nullable', 'string', 'max:5000'],
        ]);
        $user = $request->user();
        $now = Carbon::now();
        abort_if($data['customer_id'] && ! CsScope::ownsCustomer($user, $data['customer_id']), 422, 'Customer bukan milik akun ini');

        $linker = app(ManualEntryLinker::class);
        $result = DB::transaction(function () use ($data, $user, $now, $linker) {
            // Customer dengan CP jatuh tempo: entri jadi tanda CP itu, tidak disimpan dobel sebagai manual.
            $day = $now->copy()->setTimezone('Asia/Jakarta')->toDateString();
            if ($data['customer_id'] && $target = $linker->findTarget($user, (int) $data['customer_id'], $day)) {
                $linker->mark($target, $user->id, $data['channel'], $data['status'], $data['note'], $now);

                return ['id' => null, 'linked' => ManualEntryLinker::label($target), 'order_id' => $target->order_id];
            }
            $id = DB::table('daily_tracker')->insertGetId([
                ...$data,
                'track_date' => $now->copy()->setTimezone('Asia/Jakarta')->toDateString(),
                'user_id' => $user->id,
                'cs_name' => CsScope::name($user),
                'created_at' => $now,
            ]);
            if ($data['status'] === 'closing' && $data['customer_id']) {
                DB::table('customers')->where('id', $data['customer_id'])->update(['last_closing_at' => $now]);
            }

            return ['id' => $id, 'linked' => null];
        });

        return response()->json($result, 201);
    }

    public function update(Request $request, int $entry): JsonResponse
    {
        $data = $request->validate([
            'channel' => ['required', Rule::in(self::CHANNELS)],
            'status' => ['required', Rule::in(self::STATUSES)],
            'note' => ['present', 'nullable', 'string', 'max:5000'],
        ]);

        $updated = DB::table('daily_tracker')
            ->where('id', $entry)
            ->where('user_id', $request->user()->id)
            ->update([...$data, 'updated_by' => $request->user()->id, 'updated_at' => Carbon::now()]);
        abort_unless($updated, 404);

        return response()->json(['id' => $entry]);
    }

    public function destroy(Request $request, int $entry): JsonResponse
    {
        $deleted = DB::table('daily_tracker')
            ->where('id', $entry)
            ->where('user_id', $request->user()->id)
            ->delete();
        abort_unless($deleted, 404);

        return response()->json(null, 204);
    }
}
