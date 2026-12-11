<?php

namespace App\Mcp\Tools\Write;

use App\Cs\ScheduleGenerator;
use App\Mcp\Support\McpWrite;
use App\TodoProgram\TodoProgramSupport;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;

/**
 * Perbaiki tanda selesai checkpoint Onboarding/Follow Up yang salah tahap, mis. CS menandai CP5
 * secara massal padahal yang dikerjakan CP4. Tanda (channel, status kontak, catatan, jam, CS)
 * dipindah utuh ke tahap tujuan di order yang sama; tahap asal kembali belum dikerjakan.
 */
#[Name('move_schedule_marks')]
#[Description('Pindahkan tanda selesai checkpoint Onboarding/Follow Up (CP1, CP2, CP4, CP5) yang salah tahap untuk customer tertentu. action=move: tanda di from_stage dipindah utuh (channel, status kontak, catatan, jam, CS) ke to_stage di order yang sama, lalu from_stage kembali belum dikerjakan. action=reset: tanda di from_stage dibatalkan saja. Order yang to_stage-nya sudah punya tanda asli dilewati. CP3 (broadcast) tidak bisa diubah. Saring dengan completed_on dan cs supaya tanda yang benar tidak ikut. Tanpa apply=true hanya pratinjau.')]
class MoveScheduleMarksTool extends WriteTool
{
    private const STAGES = ['CP1' => 0, 'CP2' => 15, 'CP4' => 35, 'CP5' => 39];

    private const TABLES = ['onboarding', 'follow_ups'];

    protected function writeScope(): ?string
    {
        return McpWrite::SCOPE_TODO;
    }

    protected function toolName(): string
    {
        return 'move_schedule_marks';
    }

    protected function run(Request $request, bool $apply): Response
    {
        $action = (string) ($request->get('action') ?? 'move');
        $v = Validator::make([...$request->all(), 'action' => $action], [
            'brand' => ['required', 'in:'.implode(',', McpWrite::BRANDS)],
            'action' => ['required', 'in:move,reset'],
            'customers' => ['required', 'array', 'min:1', 'max:500'],
            'customers.*' => ['string', 'max:40'],
            'from_stage' => ['required', 'string'],
            'to_stage' => ['nullable', 'string'],
            'completed_on' => ['nullable', 'date_format:Y-m-d'],
            'cs' => ['nullable', 'string', 'max:200'],
        ]);
        if ($v->fails()) {
            return Response::error(implode("\n", $v->errors()->all()));
        }
        $brand = (string) $request->get('brand');
        if ($msg = McpWrite::brandDenied($brand)) {
            return Response::error($msg);
        }

        $from = $this->stage($request->get('from_stage'));
        $to = $action === 'move' ? $this->stage($request->get('to_stage')) : null;
        if ($from === null || ($action === 'move' && $to === null)) {
            return Response::error('from_stage/to_stage harus CP1, CP2, CP4, atau CP5 (CP3 broadcast tidak bisa diubah). action=move wajib to_stage.');
        }
        if ($from === $to) {
            return Response::error('from_stage dan to_stage sama.');
        }

        $csUserId = null;
        if ($cs = trim((string) $request->get('cs'))) {
            $csUser = DB::table('users')
                ->whereRaw('lower(COALESCE(display_name, username)) = ? OR lower(username) = ?', [mb_strtolower($cs), mb_strtolower($cs)])
                ->first(['id']);
            if (! $csUser) {
                return Response::error("Akun CS \"{$cs}\" tidak ditemukan. Cek list_accounts.");
            }
            $csUserId = (int) $csUser->id;
        }

        $warnings = [];
        $keys = [];
        foreach ((array) $request->get('customers') as $raw) {
            $k = TodoProgramSupport::phoneKey((string) $raw);
            if ($k === '') {
                $warnings[] = "\"{$raw}\" bukan nomor HP, dilewati.";
            } else {
                $keys[$k] = (string) $raw;
            }
        }
        $customers = DB::table('customers')
            ->where('brand', $brand)
            ->whereIn(DB::raw("regexp_replace(regexp_replace(customer_phone, '\\D', '', 'g'), '^(62|0)', '')"), array_keys($keys))
            ->get(['id', 'customer_name', 'customer_phone']);
        $byId = $customers->keyBy('id');
        $found = $customers->map(fn ($c) => TodoProgramSupport::phoneKey($c->customer_phone))->all();
        foreach (array_diff(array_keys($keys), $found) as $k) {
            $warnings[] = "Nomor {$keys[$k]} tidak ditemukan di customer {$brand}.";
        }

        $changes = [];
        $plans = [];
        $noMark = [];
        foreach (self::TABLES as $table) {
            if ($customers->isEmpty()) {
                break;
            }
            $q = DB::table("{$table} as s")
                ->join('orders as o', 'o.id', '=', 's.order_id')
                ->where('o.brand', $brand)
                ->whereIn(DB::raw('COALESCE(s.customer_id, o.customer_id)'), $customers->pluck('id')->all())
                ->where('s.stage', $from)
                ->where('s.status', 'sudah')
                ->whereNotNull('s.completed_at');
            if ($day = $request->get('completed_on')) {
                $q->whereRaw("(s.completed_at AT TIME ZONE 'Asia/Jakarta')::date = ?", [$day]);
            }
            if ($csUserId !== null) {
                $q->where('s.completed_by', $csUserId);
            }
            $rows = $q->orderByDesc('s.completed_at')
                ->get(['s.order_id', DB::raw('COALESCE(s.customer_id, o.customer_id) AS customer_id'), 's.channel', 's.contact_status', 's.note',
                    's.completed_by', 's.completed_at', DB::raw("to_char(s.completed_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS completed_wib")])
                ->unique('order_id');

            foreach ($rows as $r) {
                $c = $byId->get((int) $r->customer_id);
                $item = [
                    'customer' => $c->customer_name ?? null, 'phone' => $c->customer_phone ?? null,
                    'tabel' => $table, 'order_id' => (int) $r->order_id,
                    'dari' => $this->label($from), 'ke' => $to === null ? 'batalkan' : $this->label($to),
                    'tanda' => ['status_kontak' => $r->contact_status, 'channel' => $r->channel, 'jam' => $r->completed_wib],
                ];
                if ($to !== null) {
                    $targets = DB::table($table)->where('order_id', $r->order_id)->where('stage', $to)->get(['status', 'completed_at', 'skip_reason']);
                    if ($targets->isEmpty()) {
                        $changes[] = [...$item, 'aksi' => 'lewati', 'alasan' => "Order ini tidak punya jadwal {$this->label($to)}."];

                        continue;
                    }
                    $real = $targets->first(fn ($t) => $t->status === 'sudah' && $t->completed_at !== null);
                    if ($real) {
                        $changes[] = [...$item, 'aksi' => 'lewati', 'alasan' => "{$this->label($to)} order ini sudah punya tanda asli."];

                        continue;
                    }
                    $item['status_tujuan_lama'] = $targets->first()->status;
                }
                $changes[] = [...$item, 'aksi' => $to === null ? 'batalkan' : 'pindah'];
                $plans[] = ['table' => $table, 'row' => $r];
            }
            $noMark = [...$noMark, ...$rows->pluck('customer_id')->map(fn ($v) => (int) $v)->all()];
        }
        $without = array_diff($customers->pluck('id')->map(fn ($v) => (int) $v)->all(), $noMark);
        foreach ($without as $id) {
            $warnings[] = "{$byId[$id]->customer_name} ({$byId[$id]->customer_phone}) tidak punya tanda {$this->label($from)} yang cocok dengan saringan.";
        }

        if ($apply && $plans) {
            $this->write($plans, $from, $to);
        }

        $done = count(array_filter($changes, fn ($c) => $c['aksi'] !== 'lewati'));

        return McpWrite::result($apply, $changes, $warnings, [
            'brand' => $brand, 'action' => $action, 'diproses' => $done, 'dilewati' => count($changes) - $done,
        ]);
    }

    /** @param list<array{table: string, row: object}> $plans */
    private function write(array $plans, int $from, ?int $to): void
    {
        $userId = McpWrite::user()?->id;
        DB::transaction(function () use ($plans, $from, $to, $userId) {
            $now = Carbon::now();
            $touched = [];
            foreach ($plans as $p) {
                $r = $p['row'];
                $table = $p['table'];
                if ($to !== null) {
                    DB::table($table)->where('order_id', $r->order_id)->where('stage', $to)->update([
                        'status' => 'sudah', 'channel' => $r->channel, 'contact_status' => $r->contact_status,
                        'note' => $r->note, 'completed_at' => $r->completed_at, 'completed_by' => $r->completed_by,
                        'skip_reason' => null, 'updated_at' => $now, 'updated_by' => $userId,
                    ]);
                }
                DB::table($table)->where('order_id', $r->order_id)->where('stage', $from)->update([
                    'status' => 'belum', 'channel' => null, 'contact_status' => null, 'note' => null,
                    'completed_at' => null, 'completed_by' => null, 'skip_reason' => null,
                    'updated_at' => $now, 'updated_by' => $userId,
                ]);
                $touched[$table][] = (int) $r->order_id;
            }

            foreach ($touched as $table => $orderIds) {
                // Tutupan otomatis dari tanda yang baru saja dicabut dibuka lagi.
                if ($from === 39) {
                    DB::table($table)->whereIn('order_id', $orderIds)->where('stage', 35)->where('status', 'sudah')
                        ->whereNull('completed_at')->where('skip_reason', 'Sudah dihubungi saat CP5')
                        ->update(['status' => 'belum', 'skip_reason' => null, 'updated_at' => $now, 'updated_by' => $userId]);
                }
                if ($from === 35) {
                    DB::table($table)->whereIn('order_id', $orderIds)->where('stage', 39)->where('status', 'skip')
                        ->where('skip_reason', 'Closing di CP4')
                        ->update(['status' => 'belum', 'skip_reason' => null, 'updated_at' => $now, 'updated_by' => $userId]);
                }
                $generator = app(ScheduleGenerator::class);
                $generator->closeCp4WhenCp5Done($table);
                $generator->skipCp5AfterCp4Closing($table);
            }
        });
    }

    private function stage(mixed $value): ?int
    {
        $v = strtoupper(trim((string) $value));
        if (isset(self::STAGES[$v])) {
            return self::STAGES[$v];
        }

        return is_numeric($v) && in_array((int) $v, self::STAGES, true) ? (int) $v : null;
    }

    private function label(int $stage): string
    {
        return (string) array_search($stage, self::STAGES, true);
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'brand' => $schema->string()->enum(McpWrite::BRANDS)->required(),
            'action' => $schema->string()->enum(['move', 'reset'])->description('move (default): pindah tanda ke to_stage. reset: batalkan tanda di from_stage.'),
            'customers' => $schema->array()->items($schema->string())->max(500)->required()->description('Nomor HP customer (format 08/62/+62 bebas).'),
            'from_stage' => $schema->string()->enum(array_keys(self::STAGES))->required()->description('Tahap yang salah ditandai.'),
            'to_stage' => $schema->string()->enum(array_keys(self::STAGES))->description('action=move: tahap yang benar.'),
            'completed_on' => $schema->string()->description('Opsional YYYY-MM-DD (WIB): hanya tanda yang dibuat hari itu.'),
            'cs' => $schema->string()->description('Opsional: hanya tanda yang dibuat akun CS ini (nama tampilan atau username).'),
            'apply' => $schema->boolean()->description('true = simpan. Default pratinjau.'),
        ];
    }
}
