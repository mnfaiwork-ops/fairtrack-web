<?php

namespace App\Cs;

use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Entri manual Daily Report yang sebenarnya pekerjaan checkpoint: kalau customer punya CP1/CP2/CP4/CP5
 * yang jatuh tempo dan belum dikerjakan, entri itu menjadi tanda CP tersebut (channel, status kontak,
 * catatan, jam, CS). Dipakai saat CS menyimpan entri (TrackerController::store) dan saat merapikan
 * entri lama lewat MCP (link_manual_tracker_entries).
 */
class ManualEntryLinker
{
    public const TABLES = ['onboarding', 'follow_ups'];

    /** Batas hari lewat jatuh tempo per tahap, sama dengan daftar Onboarding/Follow Up. CP3 broadcast tidak ikut. */
    private const OVERDUE_DAYS = [0 => 5, 15 => 10, 35 => 7, 39 => 7];

    public const LABELS = [0 => 'CP1', 15 => 'CP2', 35 => 'CP4', 39 => 'CP5'];

    /**
     * CP paling awal yang jatuh tempo pada $day (YYYY-MM-DD WIB) untuk customer ini, di order milik CS.
     * Satu (order, tahap) yang sudah punya baris sudah/skip tidak dipilih.
     *
     * @param  list<string>  $exclude  kunci "tabel:order:tahap" yang sudah dipakai entri lain
     * @return object{table: string, order_id: int, stage: int, customer_id: int, due: string}|null
     */
    public function findTarget(User $user, int $customerId, string $day, array $exclude = []): ?object
    {
        [$scope, $scopeBindings] = CsScope::orders($user);
        $cases = '';
        $caseBindings = [];
        foreach (self::OVERDUE_DAYS as $stage => $days) {
            $cases .= " WHEN {$stage} THEN ?::date - substr(s.scheduled_date, 1, 10)::date <= {$days}";
            $caseBindings[] = $day;
        }
        $stages = implode(',', array_keys(self::OVERDUE_DAYS));

        $best = null;
        foreach (self::TABLES as $table) {
            $rows = DB::select(
                "SELECT DISTINCT s.order_id, s.stage, substr(s.scheduled_date, 1, 10) AS due
                   FROM {$table} s JOIN orders o ON o.id = s.order_id
                  WHERE o.customer_id = ? AND {$scope}
                    AND s.stage IN ({$stages}) AND s.status = 'belum'
                    AND substr(s.scheduled_date, 1, 10) <= ?
                    AND CASE s.stage{$cases} ELSE false END
                    AND NOT EXISTS (SELECT 1 FROM {$table} x
                      WHERE x.order_id = s.order_id AND x.stage = s.stage AND x.status <> 'belum')
                  ORDER BY due, s.stage, s.order_id",
                [$customerId, ...$scopeBindings, $day, ...$caseBindings]
            );
            foreach ($rows as $r) {
                if (in_array("{$table}:{$r->order_id}:{$r->stage}", $exclude, true)) {
                    continue;
                }
                if ($best === null || [$r->due, (int) $r->stage] < [$best->due, $best->stage]) {
                    $best = (object) ['table' => $table, 'order_id' => (int) $r->order_id, 'stage' => (int) $r->stage,
                        'customer_id' => $customerId, 'due' => $r->due];
                }
                break;
            }
        }

        return $best;
    }

    /** Tandai CP target dengan isi entri. Dipanggil di dalam transaksi. */
    public function mark(object $target, int $userId, string $channel, string $status, ?string $note, Carbon $at, ?int $actorId = null): void
    {
        $now = Carbon::now();
        DB::table($target->table)->where('order_id', $target->order_id)->where('stage', $target->stage)->update([
            'status' => 'sudah', 'channel' => $channel, 'contact_status' => $status,
            'note' => $note ?: null, 'completed_at' => $at, 'completed_by' => $userId, 'skip_reason' => null,
            'updated_at' => $now, 'updated_by' => $actorId ?? $userId,
            ...($target->table === 'follow_ups' && $channel === 'organic_wa'
                ? ['last_organic_contact' => $at->copy()->setTimezone('Asia/Jakarta')->format('Y-m-d H:i:s')] : []),
        ]);

        DB::table('customers')->where('id', $target->customer_id)
            ->where(fn ($q) => $q->whereNull('last_followup_at')->orWhere('last_followup_at', '<', $at))
            ->update(['last_followup_at' => $at, 'last_followup_channel' => $channel]);
        if ($status === 'closing') {
            DB::table('customers')->where('id', $target->customer_id)
                ->where(fn ($q) => $q->whereNull('last_closing_at')->orWhere('last_closing_at', '<', $at))
                ->update(['last_closing_at' => $at]);
        }

        $generator = app(ScheduleGenerator::class);
        if ($target->stage === 35 && $status === 'closing') {
            $generator->skipCp5AfterCp4Closing($target->table);
        }
        if ($target->stage === 39) {
            $generator->closeCp4WhenCp5Done($target->table);
        }
    }

    public static function label(object $target): string
    {
        return ($target->table === 'onboarding' ? 'Onboarding ' : 'Follow Up ').self::LABELS[$target->stage];
    }
}
