<?php

namespace App\Mcp\Tools\Write;

use App\Mcp\Support\McpWrite;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;

#[Name('manage_cs_todo_customers')]
#[Description('Ubah atau hapus baris customer di To Do CS yang sudah tayang (todo_customers), atau hapus satu To Do beserta isinya. Tanpa apply=true hanya pratinjau. Baris yang sudah dihubungi CS tidak dihapus kecuali force_contacted=true.')]
class ManageCsTodoCustomersTool extends WriteTool
{
    private const ACTIONS = ['update_customers', 'delete_customers', 'delete_todo'];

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
            'action' => $schema->string()->enum(self::ACTIONS)->required()->description('update_customers (ubah baris), delete_customers (hapus baris), atau delete_todo (hapus satu To Do).'),
            'todo_id' => $schema->integer()->description('ID To Do (wajib untuk action=delete_todo).'),
            'items' => $schema->array()->items($schema->object([
                'todo_customer_id' => $schema->integer()->description('ID baris todo_customers (alternatif todo_id + customer_id).'),
                'todo_id' => $schema->integer()->description('ID To Do (dipasangkan dengan customer_id).'),
                'customer_id' => $schema->integer()->description('ID customer (dipasangkan dengan todo_id).'),
                'note' => $schema->string()->max(500)->description('Ubah kolom note lama (opsional, untuk update_customers).'),
                'cs_note' => $schema->string()->max(2000)->description('Ubah kolom cs_note program (opsional, untuk update_customers).'),
                'script_code' => $schema->string()->max(50)->description('Ubah kode naskah (opsional, untuk update_customers).'),
                'sort_order' => $schema->integer()->description('Ubah urutan prioritas (opsional, untuk update_customers).'),
                'flow_status' => $schema->string()->max(40)->description('Ubah status alur program (opsional, untuk update_customers).'),
            ]))->max(self::MAX_ITEMS)->description('Daftar baris yang diubah atau dihapus (untuk update_customers / delete_customers).'),
            'force_contacted' => $schema->boolean()->description('Izinkan hapus baris/To Do yang sudah dihubungi CS (default false).'),
            'apply' => $schema->boolean()->description('false/kosong = pratinjau. true = jalankan perubahan.'),
        ];
    }
}
