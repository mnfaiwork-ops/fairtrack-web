<?php

namespace App\Mcp\Tools\Write;

use App\Mcp\Support\McpWrite;
use App\Soscom\OrderMapper;
use App\TodoProgram\TodoProgramSupport;
use Carbon\Carbon;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;

#[Name('link_todos_to_program')]
#[Description('Tautkan To Do CS yang belum punya program (To Do lama/desktop/MCP sebelum T14) ke satu program To Do, supaya tampil di halaman To Do CS dan To Do Control Room Lead. Membuat program baru (langkah Pesan 1 + Pesan 2 H+3 dan status bawaan) atau memakai program aktif yang ada, mengisi naskah program, urutan dan kode naskah per customer, lalu memetakan progres lama (status tracker + contacted_at) ke status alur program. Baris yang sudah punya status alur tidak diubah alurnya. Tanpa apply=true hanya pratinjau.')]
class LinkTodosToProgramTool extends WriteTool
{
    private const MAX_TODOS = 50;

    private const MAX_SCRIPTS = 200;

    private const MAX_CUSTOMERS = 5000;

    /** Status tracker lama (todo_customers.status) ke status alur program. Selain ini: ikut contacted_at. */
    public const LEGACY_STATUS_MAP = [
        'closing' => 'reordered',
        'tidak_respon' => 'no_response',
        'konsultasi' => 'replied',
        'follow_up_resi' => 'replied',
        'follow_up_promo' => 'replied',
        'janji_transfer' => 'replied',
        'komplain_retur' => 'replied',
    ];

    protected function writeScope(): ?string
    {
        return McpWrite::SCOPE_TODO;
    }

    protected function toolName(): string
    {
        return 'link_todos_to_program';
    }

    protected function run(Request $request, bool $apply): Response
    {
        $input = [
            'todo_ids' => $request->get('todo_ids'),
            'program_id' => $request->get('program_id'),
            'name' => $request->get('name'),
            'description' => $request->get('description'),
            'starts_on' => $request->get('starts_on'),
            'deadline' => $request->get('deadline'),
            'attribution_days' => $request->get('attribution_days'),
            'scripts' => $request->get('scripts') ?? [],
            'customers' => $request->get('customers') ?? [],
        ];
        $mapProgress = filter_var($request->get('map_progress') ?? true, FILTER_VALIDATE_BOOLEAN);

        $v = Validator::make($input, [
            'todo_ids' => ['required', 'array', 'min:1', 'max:'.self::MAX_TODOS],
            'todo_ids.*' => ['integer', 'min:1'],
            'program_id' => ['nullable', 'integer', 'min:1'],
            'name' => ['nullable', 'string', 'max:255'],
            'description' => ['nullable', 'string', 'max:5000'],
            'starts_on' => ['nullable', 'date_format:Y-m-d'],
            'deadline' => ['nullable', 'date_format:Y-m-d'],
            'attribution_days' => ['nullable', 'integer', 'min:1', 'max:90'],
            'scripts' => ['array', 'max:'.self::MAX_SCRIPTS],
            'customers' => ['array', 'max:'.self::MAX_CUSTOMERS],
        ]);
        if ($v->fails()) {
            return Response::error(implode("\n", $v->errors()->all()));
        }

        $scripts = array_values((array) $input['scripts']);
        $customerMap = array_values((array) $input['customers']);
        $errors = array_merge(
            McpWrite::validateItems($scripts, [
                'code' => ['required', 'string', 'max:50'],
                'angle' => ['nullable', 'string', 'max:255'],
                'step_no' => ['required', 'integer', 'min:1', 'max:20'],
                'body' => ['required', 'string', 'max:5000'],
            ]),
            McpWrite::validateItems($customerMap, [
                'customer_id' => ['nullable', 'integer', 'min:1'],
                'customer_phone' => ['nullable', 'string', 'max:50'],
                'todo_id' => ['nullable', 'integer', 'min:1'],
                'sort_order' => ['nullable', 'integer', 'min:1'],
                'script_code' => ['nullable', 'string', 'max:50'],
            ]),
        );
        foreach ($customerMap as $i => $it) {
            if (is_array($it) && empty($it['customer_id']) && trim((string) ($it['customer_phone'] ?? '')) === '') {
                $errors[] = 'customers baris '.($i + 1).': isi customer_id atau customer_phone.';
            }
        }
        if ($errors) {
            return Response::error(implode("\n", array_slice($errors, 0, 20)));
        }

        // 1. To Do yang ditautkan
        $todoIds = array_values(array_unique(array_map('intval', $input['todo_ids'])));
        $todos = DB::table('todos')->whereIn('id', $todoIds)->orderBy('id')
            ->get(['id', 'title', 'description', 'brand', 'cs_name', 'user_id', 'deadline', 'status', 'program_id', 'created_at']);
        $missing = array_values(array_diff($todoIds, $todos->pluck('id')->map(fn ($id) => (int) $id)->all()));
        if ($missing) {
            return Response::error('To Do tidak ditemukan: #'.implode(', #', $missing).'.');
        }
        $brands = $todos->pluck('brand')->map(fn ($b) => strtolower(trim((string) $b)))->unique()->values();
        if ($brands->count() !== 1 || $brands->first() === '') {
            return Response::error('Semua To Do harus satu brand dan brand-nya terisi. Ditemukan: '.$brands->implode(', ').'.');
        }
        $brand = $brands->first();
        if ($brandError = McpWrite::brandDenied($brand)) {
            return Response::error($brandError);
        }

        // 2. Program tujuan
        $programId = $input['program_id'] !== null ? (int) $input['program_id'] : null;
        $program = null;
        if ($programId !== null) {
            $program = DB::table('todo_programs')->where('id', $programId)->first(['id', 'brand', 'name', 'status']);
            if (! $program) {
                return Response::error("Program #{$programId} tidak ditemukan.");
            }
            if ($program->status !== 'aktif') {
                return Response::error("Program #{$programId} sudah {$program->status}. Pakai program aktif.");
            }
            if (strtolower((string) $program->brand) !== $brand) {
                return Response::error("Program #{$programId} brand {$program->brand}, To Do brand {$brand}.");
            }
        }
        $linkedElsewhere = $todos->filter(fn ($t) => $t->program_id !== null && (int) $t->program_id !== $programId);
        if ($linkedElsewhere->isNotEmpty()) {
            return Response::error('To Do sudah tertaut ke program lain: '.$linkedElsewhere->map(fn ($t) => "#{$t->id} (program #{$t->program_id})")->implode(', ').'.');
        }

        $warnings = [];
        $titles = $todos->pluck('title')->unique()->values();
        $name = trim((string) ($input['name'] ?? ''));
        if ($program === null && $name === '') {
            if ($titles->count() > 1) {
                return Response::error('Judul To Do berbeda-beda, isi name untuk program baru. Judul: '.$titles->implode(' | '));
            }
            $name = (string) $titles->first();
        }
        $startsOn = $input['starts_on'] ?? Carbon::parse($todos->min('created_at'))->timezone('Asia/Jakarta')->toDateString();
        $deadline = $input['deadline'] ?? $this->maxDate($todos->pluck('deadline')->all());
        $description = $input['description'] ?? $todos->pluck('description')->filter()->first();

        foreach ($todos as $t) {
            if ($t->user_id === null) {
                $warnings[] = ['todo_id' => (int) $t->id, 'alasan' => 'tanpa_user_id', 'keterangan' => "To Do #{$t->id} ({$t->cs_name}) belum punya akun CS (user_id kosong), jadi tidak tampil di To Do CS mana pun."];
            }
        }

        // 3. Langkah program (bawaan untuk program baru)
        $steps = $program
            ? DB::table('todo_program_steps')->where('program_id', $program->id)->orderBy('step_no')->get(['step_no', 'offset_days'])
                ->map(fn ($s) => ['step_no' => (int) $s->step_no, 'offset_days' => (int) $s->offset_days])->all()
            : TodoProgramSupport::DEFAULT_STEPS;
        $step1 = $steps[0] ?? null;
        $step2 = $steps[1] ?? null;
        $p2Delta = ($step1 && $step2) ? max(0, $step2['offset_days'] - $step1['offset_days']) : null;
        $stepNos = array_column($steps, 'step_no');
        foreach ($scripts as $i => $s) {
            if (! in_array((int) $s['step_no'], $stepNos, true)) {
                return Response::error('scripts baris '.($i + 1).": step_no {$s['step_no']} tidak ada di langkah program (".implode(', ', $stepNos).').');
            }
        }

        // 4. Baris customer
        $rows = DB::table('todo_customers as tc')
            ->leftJoin('customers as c', 'c.id', '=', 'tc.customer_id')
            ->whereIn('tc.todo_id', $todoIds)
            ->orderBy('tc.todo_id')->orderBy('tc.id')
            ->get(['tc.id', 'tc.todo_id', 'tc.customer_id', 'tc.status', 'tc.contacted_at', 'tc.contacted_by', 'tc.channel',
                'tc.sort_order', 'tc.script_code', 'tc.flow_status', 'c.customer_phone']);

        // Peta customers[] ke baris: by (todo_id?, customer_id) atau nomor HP ternormalisasi
        $byCustomer = [];
        $byPhone = [];
        foreach ($rows as $r) {
            $byCustomer[(int) $r->customer_id][] = $r;
            $norm = OrderMapper::normalizePhone((string) $r->customer_phone);
            if ($norm !== '') {
                $byPhone[$norm][] = $r;
            }
        }
        $overrides = [];
        $unmatched = 0;
        foreach ($customerMap as $i => $it) {
            $cands = ! empty($it['customer_id'])
                ? ($byCustomer[(int) $it['customer_id']] ?? [])
                : ($byPhone[OrderMapper::normalizePhone((string) $it['customer_phone'])] ?? []);
            if (! empty($it['todo_id'])) {
                $cands = array_values(array_filter($cands, fn ($r) => (int) $r->todo_id === (int) $it['todo_id']));
            }
            if (count($cands) !== 1) {
                $unmatched++;
                if (count($warnings) < 50) {
                    $warnings[] = [
                        'customers_baris' => $i + 1,
                        'alasan' => $cands ? 'lebih_dari_satu' : 'tidak_ketemu',
                        'keterangan' => $cands ? 'Customer ada di lebih dari satu To Do, isi todo_id.' : 'Customer tidak ada di To Do yang ditautkan.',
                    ];
                }

                continue;
            }
            $overrides[(int) $cands[0]->id] = $it;
        }

        $scriptCodes = array_values(array_unique(array_map(fn ($s) => trim((string) $s['code']), $scripts)));
        if ($program) {
            $scriptCodes = array_values(array_unique(array_merge($scriptCodes,
                DB::table('todo_program_scripts')->where('program_id', $program->id)->pluck('code')->all())));
        }

        $plans = [];
        $events = [];
        $perTodo = [];
        $sortCounter = [];
        $codesWithoutScript = [];
        foreach ($rows as $r) {
            $todoId = (int) $r->todo_id;
            $sortCounter[$todoId] = ($sortCounter[$todoId] ?? 0) + 1;
            $ov = $overrides[(int) $r->id] ?? [];

            $patch = [];
            $sort = $ov['sort_order'] ?? ($r->sort_order ?? $sortCounter[$todoId]);
            if ((int) $sort !== (int) $r->sort_order) {
                $patch['sort_order'] = (int) $sort;
            }
            if (array_key_exists('script_code', $ov) && $ov['script_code'] !== $r->script_code) {
                $patch['script_code'] = $ov['script_code'] !== null ? trim((string) $ov['script_code']) : null;
            }
            $code = $patch['script_code'] ?? $r->script_code;
            if ($code !== null && ! in_array($code, $scriptCodes, true)) {
                $codesWithoutScript[$code] = true;
            }

            $flow = $r->flow_status;
            if ($flow === null) {
                [$flow, $nextStep, $nextDue] = $this->mapProgress($r, $mapProgress, $step1, $step2, $p2Delta);
                $patch['flow_status'] = $flow;
                $patch['next_step_no'] = $nextStep;
                $patch['next_due_on'] = $nextDue;
                if ($mapProgress && $r->contacted_at !== null && $step1) {
                    $events[(int) $r->id] = [
                        'todo_customer_id' => (int) $r->id,
                        'step_no' => $step1['step_no'],
                        'kind' => 'sent',
                        'flow_status' => $flow,
                        'channel' => $r->channel ?: 'wa_cs',
                        'body' => 'Dipetakan dari To Do lama (status: '.($r->status ?? '-').')',
                        'created_by' => $r->contacted_by,
                        'created_at' => $r->contacted_at,
                    ];
                }
            }
            if ($patch) {
                $plans[(int) $r->id] = $patch;
            }
            $perTodo[$todoId][$flow] = ($perTodo[$todoId][$flow] ?? 0) + 1;
        }
        if ($codesWithoutScript) {
            $warnings[] = ['alasan' => 'kode_tanpa_naskah', 'keterangan' => 'Kode naskah tanpa isi naskah di program: '.implode(', ', array_keys($codesWithoutScript)).'. Pesan 1 memakai kolom note lama, Pesan 2 kosong.'];
        }
        // Event sent yang sudah ada tidak digandakan
        if ($events) {
            $existing = DB::table('todo_customer_events')->whereIn('todo_customer_id', array_keys($events))->where('kind', 'sent')
                ->pluck('todo_customer_id')->all();
            foreach ($existing as $id) {
                unset($events[(int) $id]);
            }
        }

        $changes = [];
        foreach ($todos as $t) {
            $changes[] = [
                'todo_id' => (int) $t->id,
                'cs_name' => $t->cs_name,
                'title' => $t->title,
                'customers' => array_sum($perTodo[(int) $t->id] ?? []),
                'status_alur' => $perTodo[(int) $t->id] ?? [],
                'aksi' => $t->program_id === null ? 'tautkan' : 'sudah_tertaut',
            ];
        }

        if ($apply) {
            $now = now();
            $programId = DB::transaction(function () use ($program, $brand, $name, $description, $startsOn, $deadline, $input, $todoIds, $scripts, $plans, $events, $now) {
                $pid = $program?->id;
                if ($pid === null) {
                    $pid = DB::table('todo_programs')->insertGetId([
                        'brand' => $brand,
                        'name' => $name,
                        'description' => $description,
                        'source' => 'mcp:link_todos_to_program',
                        'starts_on' => $startsOn,
                        'deadline' => $deadline,
                        'status' => 'aktif',
                        'attribution_days' => (int) ($input['attribution_days'] ?? 14),
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                    DB::table('todo_program_steps')->insert(array_map(fn ($s) => [
                        'program_id' => $pid, 'step_no' => $s['step_no'], 'label' => $s['label'], 'offset_days' => $s['offset_days'],
                        'created_at' => $now, 'updated_at' => $now,
                    ], TodoProgramSupport::DEFAULT_STEPS));
                    DB::table('todo_program_statuses')->insert(array_map(fn ($st) => [
                        'program_id' => $pid, 'key' => $st['key'], 'label' => $st['label'], 'sort' => $st['sort'], 'is_terminal' => $st['is_terminal'],
                    ], TodoProgramSupport::DEFAULT_STATUSES));
                }
                foreach ($scripts as $s) {
                    DB::table('todo_program_scripts')->updateOrInsert(
                        ['program_id' => $pid, 'code' => trim((string) $s['code']), 'step_no' => (int) $s['step_no']],
                        ['angle' => $s['angle'] ?? null, 'body' => $s['body'], 'created_at' => $now, 'updated_at' => $now],
                    );
                }
                DB::table('todos')->whereIn('id', $todoIds)->whereNull('program_id')->update(['program_id' => $pid, 'updated_at' => $now]);
                foreach ($plans as $id => $patch) {
                    DB::table('todo_customers')->where('id', $id)->update([...$patch, 'updated_at' => $now]);
                }
                foreach (array_chunk(array_values($events), 500) as $chunk) {
                    DB::table('todo_customer_events')->insert($chunk);
                }

                return $pid;
            });
        }

        return McpWrite::result($apply, $changes, $warnings, [
            'program' => [
                'id' => $programId,
                'aksi' => $program ? 'pakai_yang_ada' : 'buat_baru',
                'brand' => $brand,
                'name' => $program->name ?? $name,
                'starts_on' => $program ? null : $startsOn,
                'deadline' => $program ? null : $deadline,
            ],
            'totals' => [
                'todos' => $todos->count(),
                'customers' => $rows->count(),
                'baris_diubah' => count($plans),
                'naskah' => count($scripts),
                'event_sent_dibuat' => count($events),
                'customers_map_tidak_cocok' => $unmatched,
            ],
        ]);
    }

    /** @return array{0: string, 1: ?int, 2: ?string} [flow_status, next_step_no, next_due_on] */
    private function mapProgress(object $r, bool $mapProgress, ?array $step1, ?array $step2, ?int $p2Delta): array
    {
        $belum = ['belum', $step1['step_no'] ?? null, null];
        if (! $mapProgress) {
            return $belum;
        }
        $legacy = strtolower(trim((string) $r->status));
        if (isset(self::LEGACY_STATUS_MAP[$legacy])) {
            return [self::LEGACY_STATUS_MAP[$legacy], null, null];
        }
        if ($r->contacted_at === null) {
            return $belum;
        }
        if (! $step2) {
            return ['p1_sent', null, null];
        }
        $due = Carbon::parse($r->contacted_at)->timezone('Asia/Jakarta')->addDays((int) $p2Delta)->toDateString();

        return ['p1_sent', $step2['step_no'], $due];
    }

    private function maxDate(array $values): ?string
    {
        $dates = array_filter(array_map(fn ($d) => is_string($d) && preg_match('/^\d{4}-\d{2}-\d{2}/', $d) ? substr($d, 0, 10) : null, $values));

        return $dates ? max($dates) : null;
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'todo_ids' => $schema->array()->items($schema->integer())->max(self::MAX_TODOS)->required()->description('ID To Do yang ditautkan (satu brand). Biasanya satu To Do per CS dengan judul sama.'),
            'program_id' => $schema->integer()->description('Program aktif tujuan. Kosong = buat program baru.'),
            'name' => $schema->string()->max(255)->description('Nama program baru. Kosong = judul To Do (kalau semua sama).'),
            'description' => $schema->string()->description('Deskripsi program baru. Kosong = deskripsi To Do.'),
            'starts_on' => $schema->string()->description('YYYY-MM-DD. Kosong = tanggal To Do pertama dibuat (WIB).'),
            'deadline' => $schema->string()->description('YYYY-MM-DD. Kosong = deadline To Do paling akhir.'),
            'attribution_days' => $schema->integer()->description('Jendela atribusi omzet (hari), default 14.'),
            'scripts' => $schema->array()->items($schema->object([
                'code' => $schema->string()->max(50)->required()->description('Kode naskah, mis. AM-N1.'),
                'angle' => $schema->string()->max(255)->description('Angle obrolan.'),
                'step_no' => $schema->integer()->required()->description('1 = Pesan 1, 2 = Pesan 2 (H+3).'),
                'body' => $schema->string()->required()->description('Isi naskah. Placeholder [nama] dan [nama CS].'),
            ]))->max(self::MAX_SCRIPTS)->description('Naskah program (ditambah atau ditimpa per kode + langkah).'),
            'customers' => $schema->array()->items($schema->object([
                'customer_id' => $schema->integer()->description('ID customer (alternatif customer_phone).'),
                'customer_phone' => $schema->string()->description('Nomor HP format bebas.'),
                'todo_id' => $schema->integer()->description('Isi kalau customer ada di lebih dari satu To Do.'),
                'sort_order' => $schema->integer()->description('Urutan kerja (1 = paling atas).'),
                'script_code' => $schema->string()->max(50)->description('Kode naskah untuk customer ini.'),
            ]))->max(self::MAX_CUSTOMERS)->description('Opsional: urutan dan kode naskah per customer. Kosong = urutan sesuai urutan masuk.'),
            'map_progress' => $schema->boolean()->description('true (default) = petakan progres lama: closing = reordered, tidak_respon = no_response, konsultasi/follow_up_*/janji_transfer/komplain_retur = replied, sudah dichat = p1_sent (Pesan 2 jatuh tempo H+3 dari tanggal chat). false = semua mulai dari belum.'),
            'apply' => $schema->boolean()->description('false/kosong = pratinjau. true = simpan.'),
        ];
    }
}
