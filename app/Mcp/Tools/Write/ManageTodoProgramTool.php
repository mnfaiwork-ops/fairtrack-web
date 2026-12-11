<?php

namespace App\Mcp\Tools\Write;

use App\Http\Controllers\LeadTodoProgramController;
use App\Mcp\Support\McpWrite;
use App\TodoProgram\TodoProgramSupport;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Http\Request as HttpRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\ValidationException;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

/**
 * Kelola To Do Program yang sudah berjalan, sama seperti tombol di To Do Control Room Lead.
 * Penulisan memakai method controller yang sama dengan web, jadi aturan dan event-nya identik.
 */
#[Name('manage_todo_program')]
#[Description('Kelola To Do Program yang sudah ada, sama dengan tombol di To Do Control Room Lead. action: close (tutup program, hilang dari antrean CS), set_deadline (ubah deadline program dan semua To Do CS-nya; isi todo_ids untuk ubah deadline CS tertentu saja, deadline program tetap), update_scripts (tambah/ubah naskah per kode + langkah; pesan yang sudah terkirim tidak berubah), reassign (pindahkan customer ke CS lain: pilih todo_customer_ids, atau N customer terbawah yang belum dichat dari satu CS), set_attribution_days (jendela atribusi omzet). Program yang sudah selesai hanya bisa diubah attribution_days. Baca dulu dengan get_todo_programs. Tanpa apply=true hanya pratinjau.')]
class ManageTodoProgramTool extends WriteTool
{
    private const ACTIONS = ['close', 'set_deadline', 'update_scripts', 'reassign', 'set_attribution_days'];

    protected function writeScope(): ?string
    {
        return McpWrite::SCOPE_TODO;
    }

    protected function toolName(): string
    {
        return 'manage_todo_program';
    }

    protected function run(Request $request, bool $apply): Response
    {
        $v = Validator::make($request->all(), [
            'program_id' => ['required', 'integer', 'min:1'],
            'action' => ['required', 'in:'.implode(',', self::ACTIONS)],
        ]);
        if ($v->fails()) {
            return Response::error(implode("\n", $v->errors()->all()));
        }

        $prog = DB::table('todo_programs')->where('id', (int) $request->get('program_id'))
            ->first(['id', 'brand', 'name', 'status', 'starts_on', 'deadline', 'attribution_days']);
        if (! $prog) {
            return Response::error('Program #'.$request->get('program_id').' tidak ditemukan.');
        }
        if ($msg = McpWrite::brandDenied($prog->brand)) {
            return Response::error($msg);
        }
        $action = (string) $request->get('action');
        if ($prog->status !== 'aktif' && $action !== 'set_attribution_days') {
            return Response::error("Program #{$prog->id} sudah selesai. Yang masih bisa diubah hanya attribution_days.");
        }

        $program = [
            'id' => (int) $prog->id, 'brand' => $prog->brand, 'name' => $prog->name,
            'status' => $prog->status, 'starts_on' => $prog->starts_on, 'deadline' => $prog->deadline,
        ];

        try {
            return match ($action) {
                'close' => $this->close($prog, $apply, $program),
                'set_deadline' => $this->setDeadline($request, $prog, $apply, $program),
                'update_scripts' => $this->updateScripts($request, $prog, $apply, $program),
                'reassign' => $this->reassign($request, $prog, $apply, $program),
                'set_attribution_days' => $this->setAttribution($request, $prog, $apply, $program),
            };
        } catch (ValidationException $e) {
            return Response::error(implode("\n", $e->validator->errors()->all()));
        } catch (HttpExceptionInterface $e) {
            return Response::error($e->getMessage() ?: 'Permintaan ditolak.');
        }
    }

    private function close(object $prog, bool $apply, array $program): Response
    {
        $rows = DB::select(
            "SELECT COALESCE(u.display_name, t.cs_name, 'CS') AS cs_name,
                    count(tc.id) AS total,
                    count(tc.id) FILTER (WHERE COALESCE(tc.flow_status, 'belum') NOT IN (
                        SELECT s.key FROM todo_program_statuses s WHERE s.program_id = t.program_id AND s.is_terminal
                    )) AS open
               FROM todos t
               LEFT JOIN users u ON u.id = t.user_id
               LEFT JOIN todo_customers tc ON tc.todo_id = t.id
              WHERE t.program_id = ?
              GROUP BY t.id, u.display_name, t.cs_name
              ORDER BY cs_name",
            [$prog->id]
        );
        $changes = array_map(fn ($r) => [
            'cs' => $r->cs_name, 'customer' => (int) $r->total, 'belum_selesai' => (int) $r->open,
        ], $rows);
        $open = array_sum(array_column($changes, 'belum_selesai'));
        $warnings = $open > 0
            ? ["{$open} customer belum selesai (belum dichat, menunggu, atau dibalas) akan hilang dari antrean CS."]
            : [];

        if ($apply) {
            $this->controller()->close($this->http(), (int) $prog->id);
        }

        return McpWrite::result($apply, $changes, $warnings, ['action' => 'close', 'program' => $program]);
    }

    private function setDeadline(Request $request, object $prog, bool $apply, array $program): Response
    {
        $deadline = (string) $request->get('deadline');
        $v = Validator::make(['deadline' => $deadline], ['deadline' => ['required', 'date_format:Y-m-d']]);
        if ($v->fails()) {
            return Response::error('deadline wajib YYYY-MM-DD.');
        }
        if ($prog->starts_on && $deadline < (string) $prog->starts_on) {
            return Response::error("deadline tidak boleh sebelum tanggal mulai program ({$prog->starts_on}).");
        }

        $todoIds = array_values(array_unique(array_map('intval', (array) ($request->get('todo_ids') ?? []))));
        if ($todoIds) {
            return $this->setCsDeadline($todoIds, $deadline, $prog, $apply, $program);
        }

        $todoCount = DB::table('todos')->where('program_id', $prog->id)->count();
        $warnings = $deadline < TodoProgramSupport::todayWib() ? ['deadline baru sudah lewat dari hari ini.'] : [];
        $overrides = DB::table('todos')->where('program_id', $prog->id)
            ->whereNotNull('deadline')->where('deadline', '<>', $prog->deadline)->count();
        if ($prog->deadline !== null && $overrides > 0) {
            $warnings[] = "{$overrides} To Do CS punya deadline sendiri dan ikut ditimpa ke deadline baru.";
        }
        if ($apply) {
            $now = Carbon::now();
            $userId = McpWrite::user()?->id;
            DB::transaction(function () use ($prog, $deadline, $now, $userId) {
                DB::table('todo_programs')->where('id', $prog->id)
                    ->update(['deadline' => $deadline, 'updated_by' => $userId, 'updated_at' => $now]);
                DB::table('todos')->where('program_id', $prog->id)
                    ->update(['deadline' => $deadline, 'updated_by' => $userId, 'updated_at' => $now]);
            });
        }

        return McpWrite::result($apply, [[
            'deadline_lama' => $prog->deadline, 'deadline_baru' => $deadline, 'todo_cs_ikut_berubah' => $todoCount,
        ]], $warnings, ['action' => 'set_deadline', 'program' => $program]);
    }

    private function updateScripts(Request $request, object $prog, bool $apply, array $program): Response
    {
        $scripts = array_values((array) ($request->get('scripts') ?? []));
        if ($scripts === []) {
            return Response::error('scripts wajib diisi untuk update_scripts.');
        }
        $errors = McpWrite::validateItems($scripts, [
            'code' => ['required', 'string', 'max:50'],
            'angle' => ['nullable', 'string', 'max:255'],
            'step_no' => ['required', 'integer', 'min:1', 'max:20'],
            'body' => ['required', 'string', 'max:5000'],
        ]);
        if ($errors !== [] || count($scripts) > 200) {
            return Response::error(implode("\n", $errors ?: ['Maksimal 200 naskah per panggilan.']));
        }

        $existing = DB::table('todo_program_scripts')->where('program_id', $prog->id)
            ->get(['code', 'step_no', 'angle', 'body'])
            ->keyBy(fn ($r) => $r->code.'#'.$r->step_no);
        $usedCodes = DB::table('todo_customers as tc')->join('todos as t', 't.id', '=', 'tc.todo_id')
            ->where('t.program_id', $prog->id)->whereNotNull('tc.script_code')
            ->distinct()->pluck('tc.script_code')->all();
        $maxStep = (int) DB::table('todo_program_steps')->where('program_id', $prog->id)->max('step_no');

        $changes = [];
        $warnings = [];
        foreach ($scripts as $sc) {
            $code = trim((string) $sc['code']);
            $step = (int) $sc['step_no'];
            $old = $existing->get($code.'#'.$step);
            $aksi = $old === null ? 'baru' : (($old->body === $sc['body'] && $old->angle === ($sc['angle'] ?? null)) ? 'sama' : 'ubah');
            $changes[] = array_filter([
                'code' => $code, 'step_no' => $step, 'aksi' => $aksi,
                'body_lama' => $aksi === 'ubah' ? $old->body : null,
                'body_baru' => $aksi === 'sama' ? null : $sc['body'],
            ], fn ($x) => $x !== null);
            if (! in_array($code, $usedCodes, true)) {
                $warnings[] = "Kode {$code} belum dipakai customer mana pun di program ini.";
            }
            if ($maxStep > 0 && $step > $maxStep) {
                $warnings[] = "Langkah {$step} untuk {$code} tidak ada di alur program (langkah terakhir {$maxStep}).";
            }
        }
        $warnings = array_values(array_unique($warnings));

        if ($apply) {
            $payload = array_map(fn ($sc) => [
                'code' => trim((string) $sc['code']), 'angle' => $sc['angle'] ?? null,
                'step_no' => (int) $sc['step_no'], 'body' => $sc['body'],
            ], $scripts);
            $this->controller()->updateScripts($this->http(['scripts' => $payload]), (int) $prog->id);
        }

        return McpWrite::result($apply, $changes, $warnings, [
            'action' => 'update_scripts', 'program' => $program,
            'catatan' => 'Pesan yang sudah terkirim tidak berubah. Naskah baru dipakai untuk langkah yang belum dikirim.',
        ]);
    }

    private function reassign(Request $request, object $prog, bool $apply, array $program): Response
    {
        $target = $this->findCs($request->get('target_user_id'), $request->get('target_cs'), $prog->brand);
        if (is_string($target)) {
            return Response::error('Target: '.$target);
        }
        $targetTodoId = DB::table('todos')->where('program_id', $prog->id)->where('user_id', $target->id)->value('id');

        $ids = array_values(array_filter(array_map('intval', (array) ($request->get('todo_customer_ids') ?? []))));
        $q = DB::table('todo_customers as tc')->join('todos as t', 't.id', '=', 'tc.todo_id')
            ->leftJoin('users as u', 'u.id', '=', 't.user_id')
            ->join('customers as c', 'c.id', '=', 'tc.customer_id')
            ->where('t.program_id', $prog->id);
        if ($targetTodoId) {
            $q->where('tc.todo_id', '<>', $targetTodoId);
        }

        if ($ids !== []) {
            if (count($ids) > 500) {
                return Response::error('Maksimal 500 todo_customer_ids per panggilan.');
            }
            $payload = ['mode' => 'selected', 'todo_customer_ids' => $ids];
            $q->whereIn('tc.id', $ids);
        } else {
            $count = (int) $request->get('count');
            if ($count < 1 || $count > 500) {
                return Response::error('Isi todo_customer_ids, atau count (1-500) bersama source_todo_id / source_cs.');
            }
            $sourceTodoId = $this->findSourceTodo($request->get('source_todo_id'), $request->get('source_cs'), (int) $prog->id);
            if (is_string($sourceTodoId)) {
                return Response::error('Sumber: '.$sourceTodoId);
            }
            if ($sourceTodoId === (int) $targetTodoId) {
                return Response::error('CS sumber dan CS tujuan sama.');
            }
            $payload = ['mode' => 'bottom_uncontacted', 'source_todo_id' => $sourceTodoId, 'count' => $count];
            $q->where('tc.todo_id', $sourceTodoId)
                ->whereRaw("COALESCE(tc.flow_status, 'belum') = 'belum'")
                ->orderByRaw('tc.sort_order DESC NULLS LAST, tc.id DESC')
                ->limit($count);
        }

        $rows = $q->get([
            'tc.id', 'tc.sort_order', 'c.customer_name',
            DB::raw("COALESCE(tc.flow_status, 'belum') AS flow_status"),
            DB::raw("COALESCE(u.display_name, t.cs_name, 'CS') AS from_cs"),
        ]);
        if ($rows->isEmpty()) {
            return Response::error('Tidak ada customer yang bisa dipindah (id bukan milik program ini, sudah milik CS tujuan, atau CS sumber tidak punya customer yang belum dichat).');
        }

        $warnings = [];
        if ($ids !== [] && ($missing = count($ids) - $rows->count()) > 0) {
            $warnings[] = "{$missing} todo_customer_id dilewati: bukan milik program ini atau sudah milik CS tujuan.";
        }
        $inProgress = $rows->where('flow_status', '<>', 'belum')->count();
        if ($inProgress > 0) {
            $warnings[] = "{$inProgress} customer sudah dichat. Progres dan riwayatnya ikut pindah ke CS tujuan.";
        }
        if (isset($payload['count']) && $rows->count() < $payload['count']) {
            $warnings[] = "Hanya {$rows->count()} customer belum dichat di CS sumber, kurang dari count {$payload['count']}.";
        }

        $targetName = $target->display_name ?: $target->username;
        $changes = $rows->groupBy('from_cs')->map(fn ($g, $from) => [
            'dari' => $from, 'ke' => $targetName, 'jumlah' => $g->count(),
            'status' => $g->countBy('flow_status')->all(),
            'contoh' => $g->take(5)->pluck('customer_name')->all(),
        ])->values()->all();

        if ($apply) {
            $res = $this->controller()->reassign(
                $this->http(['target_user_id' => $target->id, ...$payload]), (int) $prog->id
            )->getData(true);
            $changes[] = ['dipindah' => $res['moved_count']];
        }

        return McpWrite::result($apply, $changes, $warnings, ['action' => 'reassign', 'program' => $program, 'total_pindah' => $rows->count()]);
    }

    private function setAttribution(Request $request, object $prog, bool $apply, array $program): Response
    {
        $days = (int) $request->get('attribution_days');
        if ($days < 1 || $days > 90) {
            return Response::error('attribution_days wajib 1-90.');
        }
        if ($apply) {
            $this->controller()->updateAttribution($this->http(['attribution_days' => $days]), (int) $prog->id);
        }

        return McpWrite::result($apply, [[
            'attribution_days_lama' => (int) ($prog->attribution_days ?? 14), 'attribution_days_baru' => $days,
        ]], [], ['action' => 'set_attribution_days', 'program' => $program]);
    }

    /** @return object|string akun CS aktif sebrand, atau pesan galat */
    private function findCs(mixed $userId, mixed $name, string $brand): object|string
    {
        $q = DB::table('users')->where('role', 'cs')->where('is_active', true)
            ->where(fn ($s) => $s->whereNull('brand_scope')->orWhere('brand_scope', $brand));
        if ($userId) {
            $q->where('id', (int) $userId);
        } elseif (is_string($name) && trim($name) !== '') {
            $n = mb_strtolower(trim($name));
            $q->where(fn ($s) => $s->whereRaw('lower(display_name) = ?', [$n])->orWhereRaw('lower(username) = ?', [$n]));
        } else {
            return 'isi target_user_id atau target_cs.';
        }
        $found = $q->get(['id', 'username', 'display_name']);

        return match ($found->count()) {
            1 => $found->first(),
            0 => "akun CS aktif brand {$brand} tidak ditemukan.",
            default => 'nama cocok dengan lebih dari satu akun, pakai target_user_id.',
        };
    }

    private function findSourceTodo(mixed $todoId, mixed $name, int $programId): int|string
    {
        if ($todoId) {
            return DB::table('todos')->where('id', (int) $todoId)->where('program_id', $programId)->exists()
                ? (int) $todoId : "To Do #{$todoId} bukan bagian program ini.";
        }
        if (! is_string($name) || trim($name) === '') {
            return 'isi source_todo_id atau source_cs.';
        }
        $n = mb_strtolower(trim($name));
        $ids = DB::table('todos as t')->leftJoin('users as u', 'u.id', '=', 't.user_id')
            ->where('t.program_id', $programId)
            ->where(fn ($s) => $s->whereRaw('lower(u.display_name) = ?', [$n])
                ->orWhereRaw('lower(u.username) = ?', [$n])
                ->orWhereRaw('lower(t.cs_name) = ?', [$n]))
            ->distinct()->pluck('t.id');

        return match ($ids->count()) {
            1 => (int) $ids->first(),
            0 => "CS {$name} tidak punya To Do di program ini.",
            default => 'nama cocok dengan lebih dari satu To Do, pakai source_todo_id.',
        };
    }

    private function controller(): LeadTodoProgramController
    {
        return app(LeadTodoProgramController::class);
    }

    private function http(array $payload = []): HttpRequest
    {
        $http = HttpRequest::create('/', 'POST', $payload);
        $user = McpWrite::user();
        $http->setUserResolver(fn () => $user);

        return $http;
    }

    /** Deadline untuk To Do CS tertentu saja. Deadline program tidak berubah; CS melihat deadline To Do-nya. */
    private function setCsDeadline(array $todoIds, string $deadline, object $prog, bool $apply, array $program): Response
    {
        $todos = DB::table('todos as t')
            ->leftJoin('users as u', 'u.id', '=', 't.user_id')
            ->where('t.program_id', $prog->id)
            ->whereIn('t.id', $todoIds)
            ->get(['t.id', 't.deadline', DB::raw("COALESCE(u.display_name, t.cs_name, 'CS') AS cs_name")]);
        $missing = array_diff($todoIds, $todos->pluck('id')->map(fn ($v) => (int) $v)->all());
        if ($missing) {
            return Response::error('todo_id bukan milik program #'.$prog->id.': '.implode(', ', $missing).'. Lihat by_cs di get_todo_programs.');
        }

        $warnings = $deadline < TodoProgramSupport::todayWib() ? ['deadline baru sudah lewat dari hari ini.'] : [];
        if ($apply) {
            DB::table('todos')->whereIn('id', $todoIds)->update([
                'deadline' => $deadline, 'updated_by' => McpWrite::user()?->id, 'updated_at' => Carbon::now(),
            ]);
        }

        $changes = $todos->map(fn ($t) => [
            'todo_id' => (int) $t->id, 'cs' => $t->cs_name,
            'deadline_lama' => $t->deadline ?? $prog->deadline, 'deadline_baru' => $deadline,
        ])->values()->all();

        return McpWrite::result($apply, $changes, $warnings, [
            'action' => 'set_deadline', 'scope' => 'per_cs', 'deadline_program_tetap' => $prog->deadline, 'program' => $program,
        ]);
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'program_id' => $schema->integer()->required()->description('ID program (lihat get_todo_programs).'),
            'action' => $schema->string()->enum(self::ACTIONS)->required(),
            'deadline' => $schema->string()->description('set_deadline: YYYY-MM-DD, tidak boleh sebelum tanggal mulai.'),
            'todo_ids' => $schema->array()->items($schema->integer())->max(50)->description('set_deadline: hanya To Do CS ini (todo_id dari by_cs). Kosong = seluruh program.'),
            'scripts' => $schema->array()->items($schema->object([
                'code' => $schema->string()->max(50)->required()->description('Kode naskah, mis. AM-N1.'),
                'angle' => $schema->string()->max(255),
                'step_no' => $schema->integer()->required()->description('1 = Pesan 1, 2 = Pesan 2.'),
                'body' => $schema->string()->required()->description('Isi naskah. Placeholder [nama] dan [nama CS].'),
            ]))->max(200)->description('update_scripts: naskah yang ditambah atau ditimpa per kode + langkah.'),
            'target_user_id' => $schema->integer()->description('reassign: akun CS tujuan (atau target_cs).'),
            'target_cs' => $schema->string()->description('reassign: nama tampilan atau username CS tujuan.'),
            'todo_customer_ids' => $schema->array()->items($schema->integer())->max(500)->description('reassign: baris customer yang dipindah (id dari get_todo_programs customer_filter).'),
            'source_todo_id' => $schema->integer()->description('reassign tanpa todo_customer_ids: To Do CS sumber (todo_id dari by_cs).'),
            'source_cs' => $schema->string()->description('reassign tanpa todo_customer_ids: nama CS sumber.'),
            'count' => $schema->integer()->description('reassign tanpa todo_customer_ids: jumlah customer terbawah yang belum dichat (1-500).'),
            'attribution_days' => $schema->integer()->description('set_attribution_days: 1-90.'),
            'apply' => $schema->boolean()->description('false/kosong = pratinjau. true = simpan.'),
        ];
    }
}
