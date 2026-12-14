<?php

namespace App\Mcp\Tools\Write;

use App\Cs\CsScope;
use App\Cs\ScheduleGenerator;
use App\Http\Controllers\TrackerController;
use App\Mcp\Support\McpWrite;
use App\Models\User;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;

/**
 * Catat hasil kerja CS yang dikerjakan di luar FT (mis. sheet manual saat FT down) atas nama CS-nya,
 * dengan jam kerja aslinya. CP ditulis seperti tombol Selesai/Skip di Onboarding/Follow Up; To Do seperti
 * "Tandai terkirim" lalu simpan hasil, jadi jadwal Pesan berikutnya, riwayat, dan last_followup_at ikut benar.
 */
#[Name('record_cs_work')]
#[Description('Catat hasil kerja CS yang dikerjakan di luar FT (sheet manual) atas nama CS-nya dan dengan jam aslinya. cp: tandai checkpoint Onboarding/Follow Up selesai atau skip lewat key "onboarding:<order_id>:<stage>" / "follow_ups:<order_id>:<stage>" (stage 0=CP1, 15=CP2, 35=CP4, 39=CP5; CP3 broadcast ditolak); CP yang sudah selesai/skip dilewati. todo: per todo_customers.id, sent_steps = langkah pesan yang terkirim (sama dengan Tandai terkirim: flow_status, jadwal Pesan berikutnya dari sent_at, riwayat, last_followup_at), lalu flow_status/customer_reply/cs_note (sama dengan Simpan hasil; dead masuk Dead Customer). Langkah yang sudah tercatat dilewati. Tanpa apply=true hanya pratinjau.')]
class RecordCsWorkTool extends WriteTool
{
    private const STAGES = [0 => 'CP1', 15 => 'CP2', 35 => 'CP4', 39 => 'CP5'];

    private const TABLES = ['onboarding', 'follow_ups'];

    private const DEAD_CATEGORIES = ['produk_nggak_cocok', 'purging_parah', 'pindah_brand', 'nggak_ada_respon', 'pindah_marketplace', 'lainnya'];

    /** @var array<string, ?User> */
    private array $csCache = [];

    protected function writeScope(): ?string
    {
        return McpWrite::SCOPE_TODO;
    }

    protected function toolName(): string
    {
        return 'record_cs_work';
    }

    protected function run(Request $request, bool $apply): Response
    {
        $v = Validator::make($request->all(), [
            'brand' => ['required', 'in:'.implode(',', McpWrite::BRANDS)],
            'cp' => ['nullable', 'array', 'max:1000'],
            'cp.*.key' => ['required', 'string', 'max:60'],
            'cp.*.cs' => ['required', 'string', 'max:200'],
            'cp.*.status' => ['nullable', 'in:sudah,skip'],
            'cp.*.contact_status' => ['nullable', 'in:'.implode(',', TrackerController::STATUSES)],
            'cp.*.channel' => ['nullable', 'in:'.implode(',', TrackerController::CHANNELS)],
            'cp.*.note' => ['nullable', 'string', 'max:5000'],
            'cp.*.skip_reason' => ['nullable', 'string', 'max:1000'],
            'cp.*.done_at' => ['required', 'string', 'max:20'],
            'todo' => ['nullable', 'array', 'max:1000'],
            'todo.*.id' => ['required', 'integer'],
            'todo.*.sent_steps' => ['nullable', 'array', 'max:5'],
            'todo.*.sent_steps.*' => ['integer', 'min:1'],
            'todo.*.sent_at' => ['nullable', 'string', 'max:20'],
            'todo.*.flow_status' => ['nullable', 'string', 'max:40'],
            'todo.*.customer_reply' => ['nullable', 'string', 'max:5000'],
            'todo.*.cs_note' => ['nullable', 'string', 'max:5000'],
            'todo.*.dead_category' => ['nullable', 'in:'.implode(',', self::DEAD_CATEGORIES)],
            'todo.*.done_at' => ['nullable', 'string', 'max:20'],
        ]);
        if ($v->fails()) {
            return Response::error(implode("\n", $v->errors()->all()));
        }
        $brand = (string) $request->get('brand');
        if ($msg = McpWrite::brandDenied($brand)) {
            return Response::error($msg);
        }
        $cpItems = (array) ($request->get('cp') ?? []);
        $todoItems = (array) ($request->get('todo') ?? []);
        if (! $cpItems && ! $todoItems) {
            return Response::error('Isi cp dan/atau todo.');
        }

        $changes = [];
        $warnings = [];
        $cpPlans = [];
        foreach ($cpItems as $i => $item) {
            $plan = $this->planCp($brand, $item, $changes, $warnings, $i);
            if ($plan) {
                $cpPlans[] = $plan;
            }
        }
        $todoPlans = [];
        foreach ($todoItems as $i => $item) {
            $plan = $this->planTodo($brand, $item, $changes, $warnings, $i);
            if ($plan) {
                $todoPlans[] = $plan;
            }
        }

        if ($apply && ($cpPlans || $todoPlans)) {
            DB::transaction(function () use ($cpPlans, $todoPlans) {
                $this->writeCp($cpPlans);
                $this->writeTodo($todoPlans);
            });
        }

        return McpWrite::result($apply, $changes, $warnings, [
            'brand' => $brand,
            'cp_ditulis' => count($cpPlans), 'cp_dilewati' => count($cpItems) - count($cpPlans),
            'todo_ditulis' => count($todoPlans), 'todo_dilewati' => count($todoItems) - count($todoPlans),
        ]);
    }

    private function planCp(string $brand, array $item, array &$changes, array &$warnings, int $i): ?array
    {
        $key = trim((string) $item['key']);
        $base = ['jenis' => 'CP', 'key' => $key];
        if (! preg_match('/^(onboarding|follow_ups):(\d+):(\d+)$/', $key, $m)) {
            $warnings[] = "cp[{$i}] key \"{$key}\" bukan format tabel:order_id:stage, dilewati.";

            return null;
        }
        [$table, $orderId, $stage] = [$m[1], (int) $m[2], (int) $m[3]];
        if (! isset(self::STAGES[$stage])) {
            $changes[] = [...$base, 'aksi' => 'lewati', 'alasan' => $stage === ScheduleGenerator::CP3_STAGE ? 'CP3 dikirim lewat broadcast, tidak bisa diubah.' : "Stage {$stage} tidak dikenal."];

            return null;
        }
        $doneAt = $this->parseTime($item['done_at'] ?? null);
        if (! $doneAt) {
            $warnings[] = "cp[{$i}] {$key}: done_at harus YYYY-MM-DD atau YYYY-MM-DD HH:MM (WIB), dilewati.";

            return null;
        }
        $cs = $this->csUser((string) $item['cs']);
        if (! $cs) {
            $warnings[] = "cp[{$i}] {$key}: akun CS \"{$item['cs']}\" tidak ditemukan, dilewati.";

            return null;
        }

        $order = DB::table('orders as o')->leftJoin('customers as c', 'c.id', '=', 'o.customer_id')
            ->where('o.id', $orderId)->first(['o.id', 'o.brand', 'o.customer_id', 'o.cs_retention_name', 'c.customer_name', 'c.customer_phone']);
        if (! $order || $order->brand !== $brand) {
            $changes[] = [...$base, 'aksi' => 'lewati', 'alasan' => "Order {$orderId} tidak ada di brand {$brand}."];

            return null;
        }
        $base = [...$base, 'cp' => self::STAGES[$stage], 'customer' => $order->customer_name, 'phone' => $order->customer_phone, 'cs' => CsScope::name($cs)];

        $rows = DB::table($table)->where('order_id', $orderId)->where('stage', $stage)
            ->get(['status', 'completed_at', 'completed_by', 'skip_reason', 'customer_id', DB::raw("to_char(completed_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS completed_wib")]);
        if ($rows->isEmpty()) {
            $changes[] = [...$base, 'aksi' => 'lewati', 'alasan' => 'Order ini tidak punya jadwal '.self::STAGES[$stage].'.'];

            return null;
        }
        $done = $rows->first(fn ($r) => $r->status !== 'belum');
        if ($done) {
            $why = $done->status === 'skip' ? "sudah skip ({$done->skip_reason})" : ($done->completed_wib ? "sudah ditandai {$done->completed_wib}" : "sudah ditutup ({$done->skip_reason})");
            $changes[] = [...$base, 'aksi' => 'lewati', 'alasan' => "Di FT {$why}."];

            return null;
        }
        if (mb_strtolower(trim((string) $order->cs_retention_name)) !== mb_strtolower(CsScope::name($cs))
            && ! in_array(mb_strtolower(trim((string) $order->cs_retention_name)), array_map('mb_strtolower', CsScope::retentionNames($cs)), true)) {
            $warnings[] = "{$key}: CS retensi order \"{$order->cs_retention_name}\", ditandai atas nama ".CsScope::name($cs).'.';
        }

        $status = $item['status'] ?? 'sudah';
        $plan = [
            'table' => $table, 'order_id' => $orderId, 'stage' => $stage, 'status' => $status,
            'customer_id' => $order->customer_id ?: $rows->first()->customer_id,
            'cs_id' => (int) $cs->id, 'done_at' => $doneAt,
            'channel' => $item['channel'] ?? 'organic_wa', 'contact_status' => $item['contact_status'] ?? 'lain_lain',
            'note' => ($item['note'] ?? null) ?: null,
            'skip_reason' => ($item['skip_reason'] ?? null) ?: 'Dikerjakan di sheet manual',
        ];
        $changes[] = [...$base, 'aksi' => $status === 'skip' ? 'skip' : 'tandai selesai',
            ...($status === 'skip'
                ? ['alasan_skip' => $plan['skip_reason']]
                : ['jam' => $doneAt->format('Y-m-d H:i'), 'channel' => $plan['channel'], 'status_kontak' => $plan['contact_status'], 'catatan' => $plan['note']])];

        return $plan;
    }

    private function planTodo(string $brand, array $item, array &$changes, array &$warnings, int $i): ?array
    {
        $id = (int) $item['id'];
        $row = DB::table('todo_customers as tc')
            ->join('todos as t', 't.id', '=', 'tc.todo_id')
            ->join('todo_programs as p', 'p.id', '=', 't.program_id')
            ->leftJoin('customers as c', 'c.id', '=', 'tc.customer_id')
            ->leftJoin('users as u', 'u.id', '=', 't.user_id')
            ->where('tc.id', $id)
            ->first(['tc.id', 'tc.customer_id', 'tc.flow_status', 'tc.next_step_no', 'tc.next_due_on', 'tc.customer_reply', 'tc.cs_note',
                't.user_id', 't.program_id', 'p.brand', 'p.status as program_status', 'p.name as program_name',
                'c.customer_name', 'c.customer_phone', DB::raw('COALESCE(u.display_name, u.username) AS cs_name')]);
        $base = ['jenis' => 'To Do', 'todo_customer_id' => $id];
        if (! $row || $row->brand !== $brand) {
            $changes[] = [...$base, 'aksi' => 'lewati', 'alasan' => "Baris To Do {$id} tidak ada di brand {$brand}."];

            return null;
        }
        $base = [...$base, 'program' => $row->program_name, 'customer' => $row->customer_name, 'phone' => $row->customer_phone, 'cs' => $row->cs_name];
        if ($row->program_status !== 'aktif') {
            $changes[] = [...$base, 'aksi' => 'lewati', 'alasan' => 'Program sudah ditutup.'];

            return null;
        }
        if (! $row->user_id) {
            $changes[] = [...$base, 'aksi' => 'lewati', 'alasan' => 'To Do ini tidak punya akun CS.'];

            return null;
        }

        $sentAt = $this->parseTime($item['sent_at'] ?? null);
        $doneAt = $this->parseTime($item['done_at'] ?? null) ?? $sentAt ?? Carbon::now('Asia/Jakarta');
        $stepsWanted = array_values(array_unique(array_map('intval', (array) ($item['sent_steps'] ?? []))));
        sort($stepsWanted);
        if ($stepsWanted && ! $sentAt) {
            $warnings[] = "To Do {$id}: sent_steps wajib sent_at, dilewati.";

            return null;
        }

        $steps = DB::table('todo_program_steps')->where('program_id', $row->program_id)->orderBy('step_no')->get(['step_no', 'offset_days']);
        $statuses = DB::table('todo_program_statuses')->where('program_id', $row->program_id)->get(['key', 'is_terminal'])->keyBy('key');
        $terminal = $statuses->filter(fn ($s) => $s->is_terminal)->keys()->all() ?: ['reordered', 'no_response', 'dead'];
        $alreadySent = DB::table('todo_customer_events')->where('todo_customer_id', $id)->where('kind', 'sent')->pluck('step_no')->map(fn ($s) => (int) $s)->all();

        $state = ['flow_status' => $row->flow_status ?: 'belum', 'next_step_no' => $row->next_step_no, 'next_due_on' => $row->next_due_on];
        $before = $state;
        $sends = [];
        $notes = [];
        foreach ($stepsWanted as $stepNo) {
            $current = $steps->firstWhere('step_no', $stepNo);
            if (! $current) {
                $warnings[] = "To Do {$id}: Pesan {$stepNo} tidak ada di program ini.";

                continue;
            }
            if (in_array($stepNo, $alreadySent, true)) {
                $notes[] = "Pesan {$stepNo} sudah tercatat terkirim";

                continue;
            }
            // Sama dengan CsTodoProgramController::markSent, dengan jam = sent_at.
            $isTerminal = in_array($state['flow_status'], $terminal, true);
            if (! $isTerminal && $state['flow_status'] !== 'replied') {
                $state['flow_status'] = 'p'.$stepNo.'_sent';
            }
            $next = $steps->first(fn ($s) => (int) $s->step_no > $stepNo);
            $state['next_step_no'] = null;
            $state['next_due_on'] = null;
            if ($next && ! $isTerminal && $state['flow_status'] !== 'replied') {
                $state['next_step_no'] = (int) $next->step_no;
                $state['next_due_on'] = $sentAt->copy()->addDays(max(0, (int) $next->offset_days - (int) $current->offset_days))->toDateString();
            }
            $sends[] = ['step_no' => $stepNo, 'flow_status' => $state['flow_status']];
        }

        $outcome = null;
        $wantStatus = ($item['flow_status'] ?? null) ?: null;
        $hasReply = array_key_exists('customer_reply', $item) && $item['customer_reply'] !== null && $item['customer_reply'] !== '';
        $hasNote = array_key_exists('cs_note', $item) && $item['cs_note'] !== null && $item['cs_note'] !== '';
        if ($wantStatus && ! $statuses->has($wantStatus)) {
            $warnings[] = "To Do {$id}: status \"{$wantStatus}\" tidak dikenal di program ini (".implode(', ', $statuses->keys()->all()).'), dilewati.';

            return null;
        }
        $reply = $hasReply ? trim((string) $item['customer_reply']) : $row->customer_reply;
        $csNote = $hasNote ? trim((string) $item['cs_note']) : $row->cs_note;
        $statusChanged = $wantStatus !== null && $wantStatus !== $state['flow_status'];
        if ($statusChanged || $reply !== $row->customer_reply || $csNote !== $row->cs_note) {
            // Sama dengan CsTodoProgramController::saveOutcome.
            $effective = $wantStatus ?? $state['flow_status'];
            if ((bool) ($statuses->get($effective)->is_terminal ?? false)) {
                $state['next_step_no'] = null;
                $state['next_due_on'] = null;
            }
            if ($effective === 'replied') {
                $state['next_due_on'] = null;
            }
            $state['flow_status'] = $effective;
            $outcome = ['flow_status' => $effective, 'status_changed' => $statusChanged, 'reply' => $reply, 'cs_note' => $csNote,
                'dead_category' => $item['dead_category'] ?? null];
        }

        if (! $sends && ! $outcome) {
            $changes[] = [...$base, 'aksi' => 'lewati', 'alasan' => ($notes ? implode('; ', $notes).'; ' : '').'tidak ada yang berubah.'];

            return null;
        }

        $changes[] = [...$base, 'aksi' => 'catat',
            'tandai_terkirim' => array_map(fn ($s) => "Pesan {$s['step_no']} ".$sentAt->format('Y-m-d H:i'), $sends) ?: null,
            'status' => $before['flow_status'] === $state['flow_status'] ? $state['flow_status'] : "{$before['flow_status']} -> {$state['flow_status']}",
            'pesan_berikut' => $state['next_step_no'] ? "Pesan {$state['next_step_no']} jatuh tempo {$state['next_due_on']}" : null,
            'balasan' => $outcome && $reply !== $row->customer_reply ? $reply : null,
            'catatan' => $outcome && $csNote !== $row->cs_note ? $csNote : null,
            'info' => $notes ? implode('; ', $notes) : null,
        ];

        return ['row' => $row, 'sends' => $sends, 'sent_at' => $sentAt, 'done_at' => $doneAt, 'outcome' => $outcome, 'state' => $state];
    }

    private function writeCp(array $plans): void
    {
        $by = McpWrite::user()?->id;
        $now = Carbon::now();
        $touched = [];
        foreach ($plans as $p) {
            $q = DB::table($p['table'])->where('order_id', $p['order_id'])->where('stage', $p['stage'])->where('status', 'belum');
            if ($p['status'] === 'skip') {
                $q->update(['status' => 'skip', 'skip_reason' => $p['skip_reason'], 'updated_at' => $now, 'updated_by' => $by]);
            } else {
                $at = $this->ts($p['done_at']);
                $q->update([
                    'status' => 'sudah', 'channel' => $p['channel'], 'contact_status' => $p['contact_status'], 'note' => $p['note'],
                    'completed_at' => $at, 'completed_by' => $p['cs_id'], 'skip_reason' => null, 'updated_at' => $now, 'updated_by' => $by,
                    ...($p['table'] === 'follow_ups' && $p['channel'] === 'organic_wa' ? ['last_organic_contact' => $p['done_at']->format('Y-m-d H:i:s')] : []),
                ]);
                if ($p['customer_id']) {
                    $this->bumpFollowup((int) $p['customer_id'], $at, $p['channel'], $p['contact_status'] === 'closing');
                }
            }
            $touched[$p['table']] = true;
        }
        $generator = app(ScheduleGenerator::class);
        foreach (array_keys($touched) as $table) {
            $generator->closeCp4WhenCp5Done($table);
            $generator->skipCp5AfterCp4Closing($table);
        }
    }

    private function writeTodo(array $plans): void
    {
        $by = McpWrite::user()?->id;
        $now = Carbon::now();
        foreach ($plans as $p) {
            $row = $p['row'];
            $csId = (int) $row->user_id;
            $update = ['flow_status' => $p['state']['flow_status'], 'next_step_no' => $p['state']['next_step_no'],
                'next_due_on' => $p['state']['next_due_on'], 'updated_by' => $by, 'updated_at' => $now];
            if ($p['sends']) {
                $sentAt = $this->ts($p['sent_at']);
                $update = [...$update, 'contacted_at' => $sentAt, 'contacted_by' => $csId, 'channel' => 'wa_cs'];
                foreach ($p['sends'] as $s) {
                    DB::table('todo_customer_events')->insert([
                        'todo_customer_id' => $row->id, 'step_no' => $s['step_no'], 'kind' => 'sent', 'flow_status' => $s['flow_status'],
                        'channel' => 'wa_cs', 'body' => null, 'created_by' => $csId, 'created_at' => $sentAt,
                    ]);
                }
                if ($row->customer_id) {
                    $this->bumpFollowup((int) $row->customer_id, $sentAt, 'wa_cs', false);
                }
            }
            if ($o = $p['outcome']) {
                $update = [...$update, 'customer_reply' => $o['reply'], 'cs_note' => $o['cs_note']];
                $body = implode("\n", array_filter([$o['reply'] ? "Respon: {$o['reply']}" : null, $o['cs_note'] ? "Catatan: {$o['cs_note']}" : null]));
                DB::table('todo_customer_events')->insert([
                    'todo_customer_id' => $row->id, 'step_no' => null, 'kind' => $o['status_changed'] ? 'outcome' : 'note',
                    'flow_status' => $o['flow_status'], 'channel' => 'wa_cs', 'body' => $body ?: null,
                    'created_by' => $csId, 'created_at' => $this->ts($p['done_at']),
                ]);
                if ($o['flow_status'] === 'dead' && $row->customer_id) {
                    $this->flagDead($row, $o, $csId, $now);
                }
            }
            DB::table('todo_customers')->where('id', $row->id)->update($update);
        }
    }

    private function flagDead(object $row, array $o, int $csId, Carbon $now): void
    {
        $reason = trim((string) ($o['cs_note'] ?: ($o['reply'] ?: 'Ditandai dead dari To Do Program')));
        $fields = [
            'category' => $o['dead_category'] ?? 'produk_nggak_cocok', 'custom_reason' => mb_substr($reason, 0, 1000),
            'note' => $o['cs_note'], 'flagged_by' => $row->cs_name, 'updated_at' => $now, 'updated_by' => $csId,
        ];
        if (! DB::table('dead_customers')->where('customer_id', $row->customer_id)->update($fields)) {
            DB::table('dead_customers')->insert([...$fields, 'customer_id' => $row->customer_id, 'status' => 'belum_ditindak', 'flagged_at' => $now]);
        }
    }

    /** last_followup_at hanya maju: kerja lama yang dicatat belakangan tidak menimpa kontak yang lebih baru. */
    private function bumpFollowup(int $customerId, string $at, string $channel, bool $closing): void
    {
        DB::table('customers')->where('id', $customerId)
            ->where(fn ($q) => $q->whereNull('last_followup_at')->orWhere('last_followup_at', '<', $at))
            ->update(['last_followup_at' => $at, 'last_followup_channel' => $channel]);
        if ($closing) {
            DB::table('customers')->where('id', $customerId)
                ->where(fn ($q) => $q->whereNull('last_closing_at')->orWhere('last_closing_at', '<', $at))
                ->update(['last_closing_at' => $at]);
        }
    }

    /** Timestamp dengan offset, supaya tidak dibaca ulang dengan zona waktu sesi DB. */
    private function ts(Carbon $at): string
    {
        return $at->format('Y-m-d H:i:sP');
    }

    /** "YYYY-MM-DD" (dibaca 12:00 WIB) atau "YYYY-MM-DD HH:MM", WIB. */
    private function parseTime(mixed $value): ?Carbon
    {
        $v = trim((string) $value);
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $v)) {
            $v .= ' 12:00';
        }
        if (! preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/', $v)) {
            return null;
        }
        try {
            return Carbon::parse($v, 'Asia/Jakarta');
        } catch (\Throwable) {
            return null;
        }
    }

    private function csUser(string $name): ?User
    {
        $n = mb_strtolower(trim($name));
        if (! array_key_exists($n, $this->csCache)) {
            $try = array_unique([$n, trim((string) preg_replace('/^cs\s+/u', '', $n))]);
            $this->csCache[$n] = User::query()
                ->where(function ($q) use ($try) {
                    foreach ($try as $t) {
                        $q->orWhereRaw('lower(trim(COALESCE(display_name, username))) = ?', [$t])->orWhereRaw('lower(username) = ?', [$t]);
                    }
                })
                ->where('is_active', true)->orderByRaw("role = 'cs' DESC")->first();
        }

        return $this->csCache[$n];
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'brand' => $schema->string()->enum(McpWrite::BRANDS)->required(),
            'cp' => $schema->array()->items($schema->object([
                'key' => $schema->string()->required()->description('tabel:order_id:stage, mis. onboarding:10027:39 (kolom Kunci FT di sheet).'),
                'cs' => $schema->string()->required()->description('Akun CS yang mengerjakan (nama tampilan/username, "CS Indah" juga diterima).'),
                'status' => $schema->string()->enum(['sudah', 'skip'])->description('Default sudah.'),
                'contact_status' => $schema->string()->enum(TrackerController::STATUSES)->description('Hasil chat. Default lain_lain.'),
                'channel' => $schema->string()->enum(TrackerController::CHANNELS)->description('Default organic_wa.'),
                'note' => $schema->string(),
                'skip_reason' => $schema->string()->description('status=skip. Default "Dikerjakan di sheet manual".'),
                'done_at' => $schema->string()->required()->description('Kapan dikerjakan, WIB: YYYY-MM-DD (dibaca 12:00) atau YYYY-MM-DD HH:MM.'),
            ]))->description('Tanda checkpoint Onboarding/Follow Up.'),
            'todo' => $schema->array()->items($schema->object([
                'id' => $schema->integer()->required()->description('todo_customers.id (kolom Kunci FT di sheet To Do).'),
                'sent_steps' => $schema->array()->items($schema->integer())->description('Langkah pesan yang terkirim, mis. [1].'),
                'sent_at' => $schema->string()->description('Wajib kalau sent_steps diisi. WIB YYYY-MM-DD atau YYYY-MM-DD HH:MM.'),
                'flow_status' => $schema->string()->description('Status alur program: replied, reordered, no_response, dead, dst.'),
                'customer_reply' => $schema->string(),
                'cs_note' => $schema->string(),
                'dead_category' => $schema->string()->enum(self::DEAD_CATEGORIES)->description('flow_status=dead. Default produk_nggak_cocok.'),
                'done_at' => $schema->string()->description('Jam hasil dicatat. Default sent_at, lalu sekarang.'),
            ]))->description('Hasil To Do Program. Akun CS = pemilik To Do.'),
            'apply' => $schema->boolean()->description('true = simpan. Default pratinjau.'),
        ];
    }
}
