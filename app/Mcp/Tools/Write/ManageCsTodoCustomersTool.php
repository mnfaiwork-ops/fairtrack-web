<?php

namespace App\Mcp\Tools\Write;

use App\Mcp\Support\McpWrite;
use App\TodoProgram\TodoCustomerEditor;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;

#[Name('manage_cs_todo_customers')]
#[Description('Edit isi customer To Do CS yang sudah tayang. action=add_customers: tambah customer ke program yang ada (program_id atau todo_id), per CS tujuan, dengan klasifikasi sama seperti import (dead, sudah di program, order bermasalah, overlap CP dilewati kecuali bendera include_*). action=move_customers: pindah baris utuh (todo_customer_ids) ke program lain, catatan, status, event, dan atribusi ikut; close_empty_source=true menghapus To Do sumber yang kosong dan menutup program sumber yang kosong. action=update_customers / delete_customers: ubah atau hapus baris. action=delete_todo: hapus satu To Do. Tanpa apply=true hanya pratinjau. Baris yang sudah dihubungi CS tidak dihapus kecuali force_contacted=true; lebih baik tandai flow_status=dead + cs_note lewat update_customers.')]
class ManageCsTodoCustomersTool extends WriteTool
{
    private const ACTIONS = ['add_customers', 'move_customers', 'update_customers', 'delete_customers', 'delete_todo'];

    private const MAX_ITEMS = 1000;

    protected function writeScope(): ?string
    {
        return McpWrite::SCOPE_TODO;
    }

    protected function toolName(): string
    {
        return 'manage_cs_todo_customers';
    }

    protected function run(Request $request, bool $apply): Response
    {
        $action = is_string($request->get('action')) ? strtolower(trim($request->get('action'))) : $request->get('action');
        $forceContacted = filter_var($request->get('force_contacted') ?? false, FILTER_VALIDATE_BOOLEAN);

        $v = Validator::make(['action' => $action], [
            'action' => ['required', 'string', Rule::in(self::ACTIONS)],
        ]);
        if ($v->fails()) {
            return Response::error(implode("\n", $v->errors()->all()));
        }

        if ($brandError = $this->brandGuard($request)) {
            return Response::error($brandError);
        }

        if ($action === 'delete_todo') {
            return $this->handleDeleteTodo($request, $apply, $forceContacted);
        }
        if ($action === 'move_customers') {
            return $this->handleMoveCustomers($request, $apply);
        }
        if ($action === 'add_customers') {
            return $this->handleAddCustomers($request, $apply);
        }

        $items = $request->get('items');
        $iv = Validator::make(['items' => $items], [
            'items' => ['required', 'array', 'min:1', 'max:'.self::MAX_ITEMS],
        ]);
        if ($iv->fails()) {
            return Response::error(implode("\n", $iv->errors()->all()));
        }
        $items = array_values((array) $items);

        if ($action === 'update_customers') {
            return $this->handleUpdateCustomers($items, $apply);
        }

        return $this->handleDeleteCustomers($items, $apply, $forceContacted);
    }

    private function editor(): TodoCustomerEditor
    {
        return app(TodoCustomerEditor::class);
    }

    private function handleAddCustomers(Request $request, bool $apply): Response
    {
        $programId = $request->get('program_id');
        $todoId = $request->get('todo_id');
        $items = $request->get('items');
        $v = Validator::make(['program_id' => $programId, 'todo_id' => $todoId, 'items' => $items], [
            'program_id' => ['nullable', 'integer', 'min:1', 'required_without:todo_id'],
            'todo_id' => ['nullable', 'integer', 'min:1'],
            'items' => ['required', 'array', 'min:1', 'max:'.self::MAX_ITEMS],
        ]);
        if ($v->fails()) {
            return Response::error(implode("\n", $v->errors()->all()));
        }
        $items = array_values((array) $items);

        $forcedUserId = null;
        if ($todoId) {
            $todo = DB::table('todos')->where('id', (int) $todoId)->first(['id', 'program_id', 'user_id']);
            if (! $todo) {
                return Response::error("To Do #{$todoId} tidak ditemukan.");
            }
            if ($todo->program_id === null) {
                return Response::error("To Do #{$todoId} belum tertaut ke program. Tautkan dulu lewat link_todos_to_program, atau pakai program_id.");
            }
            if ($programId && (int) $programId !== (int) $todo->program_id) {
                return Response::error("To Do #{$todoId} milik program #{$todo->program_id}, bukan #{$programId}.");
            }
            $programId = (int) $todo->program_id;
            $forcedUserId = $todo->user_id !== null ? (int) $todo->user_id : null;
            if ($forcedUserId === null) {
                return Response::error("To Do #{$todoId} tidak punya akun CS.");
            }
        }

        $prog = DB::table('todo_programs')->where('id', (int) $programId)->first(['id', 'brand', 'name', 'description', 'source', 'deadline', 'status']);
        if (! $prog) {
            return Response::error("Program #{$programId} tidak ditemukan.");
        }
        if ($prog->status !== 'aktif') {
            return Response::error("Program #{$prog->id} sudah ditutup.");
        }
        if ($error = McpWrite::brandDenied((string) $prog->brand)) {
            return Response::error($error);
        }

        $errors = McpWrite::validateItems($items, [
            'customer_id' => ['nullable', 'integer', 'min:1'],
            'customer_phone' => ['nullable', 'string', 'max:50'],
            'user_id' => ['nullable', 'integer', 'min:1'],
            'cs_name' => ['nullable', 'string', 'max:200'],
            'note' => ['nullable', 'string', 'max:500'],
            'cs_note' => ['nullable', 'string', 'max:2000'],
            'script_code' => ['nullable', 'string', 'max:50'],
            'sort_order' => ['nullable', 'integer', 'min:1'],
            'context' => ['nullable', 'array'],
        ]);
        foreach ($items as $i => $it) {
            if (! is_array($it)) {
                continue;
            }
            if (empty($it['customer_id']) && trim((string) ($it['customer_phone'] ?? '')) === '') {
                $errors[] = 'Baris '.($i + 1).': isi customer_id atau customer_phone.';
            }
            if ($forcedUserId === null && empty($it['user_id']) && trim((string) ($it['cs_name'] ?? '')) === '') {
                $errors[] = 'Baris '.($i + 1).': isi user_id atau cs_name (CS tujuan), atau pakai todo_id.';
            }
        }
        if ($errors) {
            return Response::error(implode("\n", array_slice($errors, 0, 20)));
        }

        $editor = $this->editor();
        $sheets = [];
        $warnings = [];
        foreach ($items as $i => $it) {
            $user = $forcedUserId !== null
                ? $editor->findCsUser((string) $prog->brand, $forcedUserId, null)
                : $editor->findCsUser((string) $prog->brand, $it['user_id'] ?? null, $it['cs_name'] ?? null);
            if (! $user) {
                $warnings[] = [
                    'baris' => $i + 1, 'customer_id' => $it['customer_id'] ?? null, 'status' => 'tanpa_cs',
                    'keterangan' => 'CS tujuan tidak ditemukan, tidak aktif, atau beda brand.',
                ];

                continue;
            }
            $uid = (int) $user->id;
            $sheets[$uid] ??= ['tab_name' => (string) $user->display_name, 'cs_user_id' => $uid, 'rows' => []];
            $sheets[$uid]['rows'][] = [
                'customer_id' => $it['customer_id'] ?? null,
                'no_wa' => $it['customer_phone'] ?? null,
                'note' => $it['note'] ?? null,
                'cs_note' => $it['cs_note'] ?? null,
                'script_code' => $it['script_code'] ?? null,
                'sort_order' => $it['sort_order'] ?? null,
                'context' => $it['context'] ?? null,
            ];
        }

        $flags = [];
        foreach (['include_duplicates', 'include_order_problem', 'include_shipping', 'include_repeated', 'include_overlap_cp'] as $f) {
            if ($request->get($f) !== null) {
                $flags[$f] = filter_var($request->get($f), FILTER_VALIDATE_BOOLEAN);
            }
        }

        $result = ['added' => 0, 'todos_baru' => 0, 'per_cs' => [], 'skipped' => []];
        $summary = null;
        if ($sheets) {
            $analysis = $editor->analyze((string) $prog->brand, array_values($sheets), (int) $prog->id);
            $summary = $analysis['summary'];
            $result = $editor->add($prog, $analysis, TodoCustomerEditor::allowedStatuses($flags), McpWrite::user()?->id, $apply);
        }

        return McpWrite::result($apply, $result['per_cs'], [...$warnings, ...$result['skipped']], [
            'action' => 'add_customers',
            'program' => ['id' => (int) $prog->id, 'name' => $prog->name, 'brand' => $prog->brand],
            'totals' => [
                'input_items' => count($items),
                'ditambah' => $result['added'],
                'dilewati' => count($warnings) + count($result['skipped']),
                'todos_baru' => $result['todos_baru'],
            ],
            'klasifikasi' => $summary,
            'status_dilewati' => 'not_found, wrong_brand, dead, duplicate_in_file, already_in_program selalu dilewati; duplicate_active, order_problem, already_repeated, overlap_cp dilewati kecuali include_* = true; order_shipping ikut kecuali include_shipping=false.',
        ]);
    }

    private function handleMoveCustomers(Request $request, bool $apply): Response
    {
        $input = [
            'todo_customer_ids' => $request->get('todo_customer_ids'),
            'target_program_id' => $request->get('target_program_id'),
            'target_user_id' => $request->get('target_user_id'),
        ];
        $v = Validator::make($input, [
            'todo_customer_ids' => ['required', 'array', 'min:1', 'max:'.self::MAX_ITEMS],
            'todo_customer_ids.*' => ['integer', 'min:1'],
            'target_program_id' => ['required', 'integer', 'min:1'],
            'target_user_id' => ['nullable', 'integer', 'min:1'],
        ]);
        if ($v->fails()) {
            return Response::error(implode("\n", $v->errors()->all()));
        }

        $result = $this->editor()->move(
            array_map('intval', array_values((array) $input['todo_customer_ids'])),
            (int) $input['target_program_id'],
            $input['target_user_id'] !== null ? (int) $input['target_user_id'] : null,
            filter_var($request->get('close_empty_source') ?? false, FILTER_VALIDATE_BOOLEAN),
            McpWrite::user()?->id,
            $apply
        );
        if (isset($result['error'])) {
            return Response::error($result['error']);
        }

        return McpWrite::result($apply, $result['per_cs'], [...$result['skipped'], ...$result['warnings']], [
            'action' => 'move_customers',
            'program_tujuan' => $result['program_tujuan'],
            'totals' => ['dipindah' => count($result['moved']), 'dilewati' => count($result['skipped'])],
            'todo_sumber_kosong' => $result['todo_sumber_kosong'],
            'program_sumber_kosong' => $result['program_sumber_kosong'],
            'close_empty_source' => $result['close_empty_source'],
            'catatan' => $result['close_empty_source']
                ? 'To Do sumber yang kosong dihapus dan program sumber yang kosong ditutup.'
                : 'To Do dan program sumber dibiarkan walau kosong (kirim close_empty_source=true untuk merapikan).',
        ]);
    }

    private function handleUpdateCustomers(array $items, bool $apply): Response
    {
        $errors = McpWrite::validateItems($items, [
            'todo_customer_id' => ['nullable', 'integer', 'min:1'],
            'todo_id' => ['nullable', 'integer', 'min:1'],
            'customer_id' => ['nullable', 'integer', 'min:1'],
            'note' => ['sometimes', 'nullable', 'string', 'max:500'],
            'cs_note' => ['sometimes', 'nullable', 'string', 'max:2000'],
            'script_code' => ['sometimes', 'nullable', 'string', 'max:50'],
            'sort_order' => ['sometimes', 'nullable', 'integer', 'min:1'],
            'flow_status' => ['sometimes', 'nullable', 'string', 'max:40'],
        ]);

        foreach ($items as $i => $it) {
            if (! is_array($it)) {
                continue;
            }
            $hasRowId = ! empty($it['todo_customer_id']);
            $hasPair = ! empty($it['todo_id']) && ! empty($it['customer_id']);
            if (! $hasRowId && ! $hasPair) {
                $errors[] = 'Baris '.($i + 1).': isi todo_customer_id atau pasangan (todo_id + customer_id).';
            }
            $hasField = array_intersect(array_keys($it), ['note', 'cs_note', 'script_code', 'sort_order', 'flow_status']);
            if (! $hasField) {
                $errors[] = 'Baris '.($i + 1).': minimal satu kolom yang diubah harus diisi (note, cs_note, script_code, sort_order, flow_status).';
            }
        }
        if ($errors) {
            return Response::error(implode("\n", array_slice($errors, 0, 20)));
        }

        $plans = [];
        $changes = [];
        $warnings = [];

        foreach ($items as $idx => $it) {
            $row = $this->findTodoCustomer($it);
            if (! $row) {
                $warnings[] = ['baris' => $idx + 1, 'alasan' => 'tidak_ketemu', 'keterangan' => 'Baris todo_customers tidak ditemukan.'];
                continue;
            }

            $patch = [];
            foreach (['note', 'cs_note', 'script_code', 'sort_order', 'flow_status'] as $field) {
                if (array_key_exists($field, $it)) {
                    $patch[$field] = $it[$field];
                }
            }
            $plans[] = ['id' => (int) $row->id, 'patch' => $patch];
            $changes[] = [
                'todo_customer_id' => (int) $row->id,
                'todo_id' => (int) $row->todo_id,
                'customer_id' => (int) $row->customer_id,
                'aksi' => 'ubah',
                'kolom' => array_keys($patch),
            ];
        }

        if ($apply && $plans) {
            $now = now();
            DB::transaction(function () use ($plans, $now) {
                foreach ($plans as $plan) {
                    DB::table('todo_customers')->where('id', $plan['id'])->update([
                        ...$plan['patch'],
                        'updated_at' => $now,
                    ]);
                }
            });
        }

        return McpWrite::result($apply, $changes, $warnings, [
            'totals' => ['diubah' => count($plans), 'tidak_ketemu' => count($warnings)],
        ]);
    }

    private function handleDeleteCustomers(array $items, bool $apply, bool $forceContacted): Response
    {
        $errors = McpWrite::validateItems($items, [
            'todo_customer_id' => ['nullable', 'integer', 'min:1'],
            'todo_id' => ['nullable', 'integer', 'min:1'],
            'customer_id' => ['nullable', 'integer', 'min:1'],
        ]);
        foreach ($items as $i => $it) {
            if (! is_array($it)) {
                continue;
            }
            if (empty($it['todo_customer_id']) && (empty($it['todo_id']) || empty($it['customer_id']))) {
                $errors[] = 'Baris '.($i + 1).': isi todo_customer_id atau pasangan (todo_id + customer_id).';
            }
        }
        if ($errors) {
            return Response::error(implode("\n", array_slice($errors, 0, 20)));
        }

        $idsToDelete = [];
        $changes = [];
        $warnings = [];

        foreach ($items as $idx => $it) {
            $row = $this->findTodoCustomer($it);
            if (! $row) {
                $warnings[] = ['baris' => $idx + 1, 'alasan' => 'tidak_ketemu', 'keterangan' => 'Baris todo_customers tidak ditemukan.'];
                continue;
            }
            if ($row->contacted_at !== null && ! $forceContacted) {
                $warnings[] = [
                    'baris' => $idx + 1,
                    'todo_customer_id' => (int) $row->id,
                    'alasan' => 'sudah_dihubungi',
                    'keterangan' => 'Baris sudah dihubungi CS; lewati (kirim force_contacted=true untuk tetap hapus).',
                ];
                continue;
            }
            if (isset($idsToDelete[(int) $row->id])) {
                continue;
            }
            $idsToDelete[(int) $row->id] = true;
            $changes[] = [
                'todo_customer_id' => (int) $row->id,
                'todo_id' => (int) $row->todo_id,
                'customer_id' => (int) $row->customer_id,
                'aksi' => 'hapus',
            ];
        }

        if ($apply && $idsToDelete) {
            $ids = array_keys($idsToDelete);
            DB::transaction(function () use ($ids) {
                foreach (array_chunk($ids, 500) as $chunk) {
                    DB::table('todo_customers')->whereIn('id', $chunk)->delete();
                }
            });
        }

        return McpWrite::result($apply, $changes, $warnings, [
            'totals' => ['dihapus' => count($idsToDelete), 'peringatan' => count($warnings)],
        ]);
    }

    private function handleDeleteTodo(Request $request, bool $apply, bool $forceContacted): Response
    {
        $todoId = $request->get('todo_id');
        $v = Validator::make(['todo_id' => $todoId], [
            'todo_id' => ['required', 'integer', 'min:1'],
        ]);
        if ($v->fails()) {
            return Response::error(implode("\n", $v->errors()->all()));
        }

        $todo = DB::table('todos')->where('id', (int) $todoId)->first(['id', 'title', 'cs_name', 'brand']);
        if (! $todo) {
            return Response::error("To Do #{$todoId} tidak ditemukan.");
        }

        $totalRows = DB::table('todo_customers')->where('todo_id', $todo->id)->count();
        $contactedRows = DB::table('todo_customers')->where('todo_id', $todo->id)->whereNotNull('contacted_at')->count();

        if ($contactedRows > 0 && ! $forceContacted) {
            return Response::error("To Do #{$todo->id} sudah memiliki {$contactedRows} customer yang dihubungi CS. Kirim force_contacted=true jika tetap ingin menghapus.");
        }

        if ($apply) {
            DB::transaction(function () use ($todo) {
                DB::table('todo_customers')->where('todo_id', $todo->id)->delete();
                DB::table('todos')->where('id', $todo->id)->delete();
            });
        }

        return McpWrite::result($apply, [[
            'todo_id' => (int) $todo->id,
            'title' => $todo->title,
            'cs_name' => $todo->cs_name,
            'brand' => $todo->brand,
            'aksi' => 'hapus_todo',
            'customers_ikut_dihapus' => $totalRows,
        ]], [], [
            'totals' => ['todos_dihapus' => 1, 'customers_dihapus' => $totalRows],
        ]);
    }

    /** Admin dengan brand_scope tidak boleh menyentuh To Do brand lain. */
    private function brandGuard(Request $request): ?string
    {
        $todoIds = [];
        $rowIds = [];
        if (is_numeric($request->get('todo_id'))) {
            $todoIds[] = (int) $request->get('todo_id');
        }
        foreach ((array) ($request->get('items') ?? []) as $it) {
            if (! is_array($it)) {
                continue;
            }
            if (! empty($it['todo_id']) && is_numeric($it['todo_id'])) {
                $todoIds[] = (int) $it['todo_id'];
            }
            if (! empty($it['todo_customer_id']) && is_numeric($it['todo_customer_id'])) {
                $rowIds[] = (int) $it['todo_customer_id'];
            }
        }
        foreach ((array) ($request->get('todo_customer_ids') ?? []) as $rid) {
            if (is_numeric($rid)) {
                $rowIds[] = (int) $rid;
            }
        }
        $programIds = array_values(array_filter([$request->get('program_id'), $request->get('target_program_id')], 'is_numeric'));
        foreach ($programIds as $pid) {
            $pb = DB::table('todo_programs')->where('id', (int) $pid)->value('brand');
            if ($pb !== null && ($error = McpWrite::brandDenied(strtolower(trim((string) $pb))))) {
                return $error;
            }
        }
        if ($rowIds !== []) {
            foreach (array_chunk(array_values(array_unique($rowIds)), 1000) as $chunk) {
                $todoIds = [...$todoIds, ...DB::table('todo_customers')->whereIn('id', $chunk)->pluck('todo_id')->all()];
            }
        }
        $brands = $todoIds === [] ? [] : DB::table('todos')->whereIn('id', array_values(array_unique($todoIds)))
            ->distinct()->pluck('brand')->map(fn ($b) => strtolower(trim((string) $b)))->all();
        foreach ($brands as $brand) {
            if ($error = McpWrite::brandDenied($brand)) {
                return $error;
            }
        }

        return null;
    }

    private function findTodoCustomer(array $it): ?object
    {
        $q = DB::table('todo_customers');
        if (! empty($it['todo_customer_id'])) {
            $q->where('id', (int) $it['todo_customer_id']);
        } else {
            $q->where('todo_id', (int) $it['todo_id'])->where('customer_id', (int) $it['customer_id']);
        }

        return $q->first(['id', 'todo_id', 'customer_id', 'contacted_at']);
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'action' => $schema->string()->enum(self::ACTIONS)->required()->description('add_customers (tambah ke program), move_customers (pindah ke program lain), update_customers (ubah baris), delete_customers (hapus baris), atau delete_todo (hapus satu To Do).'),
            'program_id' => $schema->integer()->description('add_customers: ID program tujuan (lihat get_todo_programs). Alternatif todo_id.'),
            'todo_id' => $schema->integer()->description('ID To Do. Wajib untuk delete_todo. Untuk add_customers: semua item masuk ke To Do ini (CS mengikuti To Do).'),
            'todo_customer_ids' => $schema->array()->items($schema->integer())->max(self::MAX_ITEMS)->description('move_customers: ID baris todo_customers yang dipindah.'),
            'target_program_id' => $schema->integer()->description('move_customers: ID program tujuan (aktif, brand sama).'),
            'target_user_id' => $schema->integer()->description('move_customers: opsional, sekalian pindah ke akun CS ini. Kosong = CS yang sama.'),
            'close_empty_source' => $schema->boolean()->description('move_customers: hapus To Do sumber yang jadi kosong dan tutup program sumber yang tidak punya customer lagi (default false).'),
            'include_duplicates' => $schema->boolean()->description('add_customers: ikutkan customer yang ada di program aktif lain (default false).'),
            'include_order_problem' => $schema->boolean()->description('add_customers: ikutkan order terakhir bermasalah (default false).'),
            'include_shipping' => $schema->boolean()->description('add_customers: ikutkan order terakhir masih dikirim (default true).'),
            'include_repeated' => $schema->boolean()->description('add_customers: ikutkan yang sudah order lagi (default false).'),
            'include_overlap_cp' => $schema->boolean()->description('add_customers: ikutkan yang bentrok antrean CP (default false). Sumber CP tampil di pratinjau.'),
            'items' => $schema->array()->items($schema->object([
                'todo_customer_id' => $schema->integer()->description('ID baris todo_customers (alternatif todo_id + customer_id).'),
                'customer_phone' => $schema->string()->description('add_customers: HP customer (alternatif customer_id).'),
                'user_id' => $schema->integer()->description('add_customers: ID akun CS tujuan (alternatif cs_name).'),
                'cs_name' => $schema->string()->description('add_customers: nama, username, atau alias CS tujuan.'),
                'context' => $schema->object()->description('add_customers: konteks tambahan (tgl_order, produk, nilai_order, kota, ...).'),
                'todo_id' => $schema->integer()->description('ID To Do (dipasangkan dengan customer_id).'),
                'customer_id' => $schema->integer()->description('ID customer (dipasangkan dengan todo_id; untuk add_customers: customer yang ditambah).'),
                'note' => $schema->string()->max(500)->description('Kolom note (Pesan 1 per customer). Untuk add_customers dan update_customers.'),
                'cs_note' => $schema->string()->max(2000)->description('Ubah kolom cs_note program (opsional, untuk update_customers).'),
                'script_code' => $schema->string()->max(50)->description('Ubah kode naskah (opsional, untuk update_customers).'),
                'sort_order' => $schema->integer()->description('Ubah urutan prioritas (opsional, untuk update_customers).'),
                'flow_status' => $schema->string()->max(40)->description('Ubah status alur program (opsional, untuk update_customers).'),
            ]))->max(self::MAX_ITEMS)->description('add_customers: customer yang ditambah. update_customers / delete_customers: baris yang diubah atau dihapus.'),
            'force_contacted' => $schema->boolean()->description('Izinkan hapus baris/To Do yang sudah dihubungi CS (default false).'),
            'apply' => $schema->boolean()->description('false/kosong = pratinjau. true = jalankan perubahan.'),
        ];
    }
}
