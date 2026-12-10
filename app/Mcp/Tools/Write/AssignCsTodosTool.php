<?php

namespace App\Mcp\Tools\Write;

use App\Cs\CsScope;
use App\Mcp\Support\McpWrite;
use App\Models\User;
use App\Soscom\OrderMapper;
use App\TodoProgram\TodoProgramSupport;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;

#[Name('assign_cs_todos')]
#[Description('Bagikan daftar customer ke To Do masing-masing akun CS (muncul langsung di halaman To Do CS). Mendukung assign_mode=explicit (cs_name per item) atau last_cs (otomatis ke CS retensi order sah terakhir di brand tersebut). Idempoten per (brand, title, user_id, hari WIB). Tanpa apply=true hanya pratinjau.')]
class AssignCsTodosTool extends WriteTool
{
    private const PRIORITIES = ['rendah', 'sedang', 'tinggi'];

    private const ASSIGN_MODES = ['explicit', 'last_cs'];

    private const MAX_CUSTOMERS = 5000;

    private const MAX_SAMPLE_IDS = 20;

    protected function writeScope(): ?string
    {
        return McpWrite::SCOPE_TODO;
    }

    protected function toolName(): string
    {
        return 'assign_cs_todos';
    }

    protected function run(Request $request, bool $apply): Response
    {
        $input = [
            'brand' => is_string($request->get('brand')) ? strtolower(trim($request->get('brand'))) : $request->get('brand'),
            'title' => is_string($request->get('title')) ? trim($request->get('title')) : $request->get('title'),
            'description' => $request->get('description'),
            'deadline' => $request->get('deadline'),
            'priority' => $request->get('priority') ?? 'sedang',
            'source_segment' => $request->get('source_segment'),
            'assign_mode' => $request->get('assign_mode') ?? 'explicit',
            'skip_dead' => $request->get('skip_dead') ?? true,
            'customers' => $request->get('customers'),
        ];

        $v = Validator::make($input, [
            'brand' => ['required', 'string', Rule::in(McpWrite::BRANDS)],
            'title' => ['required', 'string', 'max:200'],
            'description' => ['nullable', 'string', 'max:2000'],
            'deadline' => ['nullable', 'date_format:Y-m-d'],
            'priority' => ['required', 'string', Rule::in(self::PRIORITIES)],
            'source_segment' => ['nullable', 'string', 'max:100'],
            'assign_mode' => ['required', 'string', Rule::in(self::ASSIGN_MODES)],
            'skip_dead' => ['boolean'],
            'customers' => ['required', 'array', 'min:1', 'max:'.self::MAX_CUSTOMERS],
        ]);
        if ($v->fails()) {
            return Response::error(implode("\n", $v->errors()->all()));
        }

        $brand = (string) $input['brand'];
        if ($brandError = McpWrite::brandDenied($brand)) {
            return Response::error($brandError);
        }
        $title = (string) $input['title'];
        $description = isset($input['description']) && trim((string) $input['description']) !== ''
            ? trim((string) $input['description'])
            : null;
        $deadline = isset($input['deadline']) && trim((string) $input['deadline']) !== ''
            ? trim((string) $input['deadline'])
            : null;
        $priority = (string) $input['priority'];
        $sourceSegment = isset($input['source_segment']) && trim((string) $input['source_segment']) !== ''
            ? trim((string) $input['source_segment'])
            : null;
        $assignMode = (string) $input['assign_mode'];
        $skipDead = filter_var($input['skip_dead'], FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE) ?? true;
        $items = array_values((array) $input['customers']);

        $itemErrors = McpWrite::validateItems($items, [
            'customer_id' => ['nullable', 'integer', 'min:1'],
            'customer_phone' => ['nullable', 'string', 'max:50'],
            'cs_name' => $assignMode === 'explicit' ? ['required', 'string', 'max:200'] : ['nullable', 'string', 'max:200'],
            'note' => ['nullable', 'string', 'max:500'],
        ]);
        foreach ($items as $i => $item) {
            if (! is_array($item)) {
                continue;
            }
            $hasId = isset($item['customer_id']) && $item['customer_id'] !== '' && $item['customer_id'] !== null;
            $hasPhone = isset($item['customer_phone']) && trim((string) $item['customer_phone']) !== '';
            if (! $hasId && ! $hasPhone) {
                $itemErrors[] = 'Baris '.($i + 1).': isi customer_id atau customer_phone.';
            }
        }
        if ($itemErrors) {
            return Response::error(implode("\n", array_slice($itemErrors, 0, 20)));
        }

        // 1. Resolve customer_id dan customer_phone secara batch (tidak membuat customer baru)
        $resolved = $this->resolveCustomers($items);

        $warningCounts = [
            'tidak_ketemu' => ['count' => 0, 'sample_customer_ids' => []],
            'dobel' => ['count' => 0, 'sample_customer_ids' => []],
            'dead' => ['count' => 0, 'sample_customer_ids' => []],
            'tanpa_cs' => ['count' => 0, 'sample_customer_ids' => []],
            'beda_brand' => ['count' => 0, 'sample_customer_ids' => []],
            'order_bermasalah' => ['count' => 0, 'sample_customer_ids' => []],
            'overlap_cp' => ['count' => 0, 'sample_customer_ids' => []],
        ];
        $addWarning = function (string $reason, ?int $customerId = null) use (&$warningCounts): void {
            $warningCounts[$reason]['count']++;
            if ($customerId !== null
                && count($warningCounts[$reason]['sample_customer_ids']) < self::MAX_SAMPLE_IDS
                && ! in_array($customerId, $warningCounts[$reason]['sample_customer_ids'], true)) {
                $warningCounts[$reason]['sample_customer_ids'][] = $customerId;
            }
        };

        // 2. Dedupe input per customer_id (pakai yang pertama)
        /** @var array<int, array{customer_id:int, cs_name:?string, note:?string}> $uniqueItems */
        $uniqueItems = [];
        foreach ($items as $idx => $item) {
            $custId = $resolved[$idx] ?? null;
            if ($custId === null) {
                $addWarning('tidak_ketemu', null);

                continue;
            }
            if (isset($uniqueItems[$custId])) {
                $addWarning('dobel', $custId);

                continue;
            }
            $note = isset($item['note']) && trim((string) $item['note']) !== '' ? trim((string) $item['note']) : null;
            $csName = isset($item['cs_name']) && trim((string) $item['cs_name']) !== '' ? trim((string) $item['cs_name']) : null;
            $uniqueItems[$custId] = [
                'customer_id' => $custId,
                'cs_name' => $csName,
                'note' => $note,
            ];
        }

        // 3. Buang dead_customers (status <> 'resolved') bila skip_dead=true
        if ($skipDead && $uniqueItems) {
            $deadIds = $this->findDeadCustomerIds(array_keys($uniqueItems));
            foreach ($deadIds as $deadId) {
                unset($uniqueItems[$deadId]);
                $addWarning('dead', $deadId);
            }
        }

        // 3b. Peringatan informatif saat pratinjau: order terakhir bermasalah atau overlap CP (tidak memblokir)
        if (! $apply && $uniqueItems) {
            $cids = array_keys($uniqueItems);
            foreach ($this->findProblemOrderCustomerIds($cids) as $pid) {
                $addWarning('order_bermasalah', $pid);
            }
            foreach ($this->findOverlapCpCustomerIds($cids) as $cid) {
                $addWarning('overlap_cp', $cid);
            }
        }

        // 4. Muat peta akun CS (display_name, username, cs_alias)
        $csUsersByKey = $this->loadCsUserMap();

        // 5. Untuk mode last_cs, cari CS retensi dari order sah terakhir di brand tersebut
        $lastCsByCustomer = ($assignMode === 'last_cs' && $uniqueItems)
            ? $this->findLastCsPerCustomer(array_keys($uniqueItems), $brand)
            : [];

        // 6. Tentukan CS per customer dan kelompokkan per user_id
        /** @var array<int, array{user:User, items:list<array{customer_id:int, note:?string}>}> $grouped */
        $grouped = [];
        foreach ($uniqueItems as $custId => $entry) {
            $rawCs = $assignMode === 'explicit' ? $entry['cs_name'] : ($lastCsByCustomer[$custId] ?? null);
            $csKey = $rawCs !== null ? mb_strtolower(trim($rawCs)) : '';
            /** @var ?User $csUser */
            $csUser = $csKey !== '' ? ($csUsersByKey[$csKey] ?? null) : null;
            if (! $csUser) {
                $addWarning('tanpa_cs', $custId);

                continue;
            }
            if ($csUser->brand_scope !== null && $csUser->brand_scope !== $brand) {
                $addWarning('beda_brand', $custId);

                continue;
            }
            if (! isset($grouped[$csUser->id])) {
                $grouped[$csUser->id] = ['user' => $csUser, 'items' => []];
            }
            $grouped[$csUser->id]['items'][] = [
                'customer_id' => $custId,
                'note' => $entry['note'],
            ];
        }

        // 7. Siapkan rencana per CS (cek idempotensi source_key)
        $todayWib = now('Asia/Jakarta')->toDateString();
        $plans = [];
        $changes = [];
        $totalNewTodos = 0;
        $totalExistingTodos = 0;
        $totalNewCustomers = 0;
        $totalExistingCustomers = 0;

        foreach ($grouped as $userId => $group) {
            /** @var User $csUser */
            $csUser = $group['user'];
            $csDisplay = CsScope::name($csUser);
            $sourceKey = 'mcp:'.sha1("{$brand}|{$title}|{$userId}|{$todayWib}");

            $existingTodo = DB::table('todos')->where('source_key', $sourceKey)->first(['id']);
            $existingCustomerSet = [];
            if ($existingTodo) {
                $existingCustomerSet = array_fill_keys(
                    DB::table('todo_customers')->where('todo_id', $existingTodo->id)->pluck('customer_id')->map(fn ($v) => (int) $v)->all(),
                    true,
                );
            }

            $toAdd = [];
            $alreadyInTodo = 0;
            foreach ($group['items'] as $it) {
                if (isset($existingCustomerSet[$it['customer_id']])) {
                    $alreadyInTodo++;
                } else {
                    $toAdd[] = $it;
                }
            }

            $isNew = $existingTodo === null;
            if ($isNew) {
                $totalNewTodos++;
            } else {
                $totalExistingTodos++;
            }
            $totalNewCustomers += count($toAdd);
            $totalExistingCustomers += $alreadyInTodo;

            $plans[] = [
                'user_id' => $userId,
                'cs_name' => $csDisplay,
                'source_key' => $sourceKey,
                'existing_todo_id' => $existingTodo ? (int) $existingTodo->id : null,
                'items' => $toAdd,
            ];
            $changes[] = [
                'cs_name' => $csDisplay,
                'user_id' => $userId,
                'todo' => $isNew ? 'baru' : 'sudah ada',
                'customers_baru' => count($toAdd),
                'customers_sudah_ada' => $alreadyInTodo,
            ];
        }

        // 8. Eksekusi insert dalam 1 transaksi bila apply=true
        if ($apply && $plans) {
            $now = now();
            DB::transaction(function () use ($plans, $brand, $title, $description, $deadline, $priority, $sourceSegment, $todayWib, $now) {
                // Pastikan ada induk todo_programs agar To Do dari MCP langsung tampil di halaman To Do CS (ProgramTodo) & Control Room Lead.
                $programId = DB::table('todo_programs')
                    ->where('brand', $brand)
                    ->where('name', $title)
                    ->where('starts_on', $todayWib)
                    ->value('id');

                if ($programId === null) {
                    $programId = DB::table('todo_programs')->insertGetId([
                        'brand' => $brand,
                        'name' => $title,
                        'description' => $description,
                        'source' => $sourceSegment ?: 'mcp:assign_cs_todos',
                        'starts_on' => $todayWib,
                        'deadline' => $deadline,
                        'status' => 'aktif',
                        'attribution_days' => 14,
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                    DB::table('todo_program_steps')->insert(array_map(fn ($s) => [
                        'program_id' => $programId,
                        'step_no' => $s['step_no'],
                        'label' => $s['label'],
                        'offset_days' => $s['offset_days'],
                        'created_at' => $now,
                        'updated_at' => $now,
                    ], TodoProgramSupport::DEFAULT_STEPS));
                    DB::table('todo_program_statuses')->insert(array_map(fn ($st) => [
                        'program_id' => $programId,
                        'key' => $st['key'],
                        'label' => $st['label'],
                        'sort' => $st['sort'],
                        'is_terminal' => $st['is_terminal'],
                    ], TodoProgramSupport::DEFAULT_STATUSES));
                }

                foreach ($plans as $plan) {
                    $todoId = $plan['existing_todo_id'];
                    if ($todoId === null) {
                        $todoId = DB::table('todos')->insertGetId([
                            'program_id' => $programId,
                            'title' => $title,
                            'description' => $description,
                            'source_segment' => $sourceSegment,
                            'deadline' => $deadline,
                            'priority' => $priority,
                            'status' => 'belum',
                            'brand' => $brand,
                            'cs_name' => $plan['cs_name'],
                            'source_key' => $plan['source_key'],
                            'import_uid' => $plan['source_key'],
                            'user_id' => $plan['user_id'],
                            'updated_by' => null,
                            'created_at' => $now,
                            'updated_at' => $now,
                        ]);
                    }
                    if ($plan['items']) {
                        $maxSort = (int) (DB::table('todo_customers')->where('todo_id', $todoId)->max('sort_order') ?? 0);
                        $rows = [];
                        foreach ($plan['items'] as $it) {
                            $maxSort++;
                            $rows[] = [
                                'todo_id' => $todoId,
                                'customer_id' => $it['customer_id'],
                                'note' => $it['note'],
                                'cs_name' => $plan['cs_name'],
                                'source_key' => $plan['source_key'].':'.$it['customer_id'],
                                'contacted_by' => null,
                                'sort_order' => $maxSort,
                                'flow_status' => 'belum',
                                'next_step_no' => 1,
                                'updated_at' => $now,
                            ];
                        }
                        foreach (array_chunk($rows, 500) as $chunk) {
                            DB::table('todo_customers')->insertOrIgnore($chunk);
                        }
                    }
                }
            });
        }

        // 9. Susun warnings tanpa nomor HP (hanya jumlah + maks 20 contoh customer_id per alasan)
        $warnings = [];
        $labels = [
            'tidak_ketemu' => 'Customer tidak ditemukan di database',
            'dobel' => 'Customer dobel di input (hanya yang pertama dipakai)',
            'dead' => 'Customer berstatus dead_customers dilewati (skip_dead=true)',
            'tanpa_cs' => 'Customer tanpa akun CS yang cocok',
            'beda_brand' => 'Customer ditolak karena brand_scope akun CS berbeda',
            'order_bermasalah' => 'Peringatan: order terakhir berstatus problem/cancelled/request_return (tetap masuk jika apply=true)',
            'overlap_cp' => 'Peringatan: customer punya antrean CP aktif <= 3 hari atau baru selesai <= 14 hari (tetap masuk jika apply=true)',
        ];
        foreach ($warningCounts as $reason => $info) {
            if ($info['count'] > 0) {
                $w = [
                    'alasan' => $reason,
                    'keterangan' => $labels[$reason],
                    'jumlah' => $info['count'],
                ];
                if ($info['sample_customer_ids']) {
                    $w['contoh_customer_id'] = $info['sample_customer_ids'];
                }
                $warnings[] = $w;
            }
        }

        return McpWrite::result($apply, $changes, $warnings, [
            'totals' => [
                'input_items' => count($items),
                'cs_count' => count($changes),
                'todos_baru' => $totalNewTodos,
                'todos_sudah_ada' => $totalExistingTodos,
                'customers_baru' => $totalNewCustomers,
                'customers_sudah_ada' => $totalExistingCustomers,
            ],
        ]);
    }

    /**
     * Resolve semua item input ke customer_id yang sudah ada di DB.
     *
     * @param  list<array<string, mixed>>  $items
     * @return array<int, ?int> index item -> customer_id
     */
    private function resolveCustomers(array $items): array
    {
        $requestedIds = [];
        $requestedPhoneKeys = [];

        foreach ($items as $idx => $item) {
            if (isset($item['customer_id']) && $item['customer_id'] !== '' && $item['customer_id'] !== null) {
                $requestedIds[$idx] = (int) $item['customer_id'];
            } else {
                $norm = OrderMapper::normalizePhone((string) ($item['customer_phone'] ?? ''));
                if ($norm !== '') {
                    $requestedPhoneKeys[$idx] = $norm;
                }
            }
        }

        $validIds = [];
        if ($requestedIds) {
            foreach (array_chunk(array_values(array_unique($requestedIds)), 1000) as $chunk) {
                foreach (DB::table('customers')->whereIn('id', $chunk)->pluck('id') as $id) {
                    $validIds[(int) $id] = true;
                }
            }
        }

        $phoneToId = [];
        if ($requestedPhoneKeys) {
            $uniqueNorms = array_values(array_unique(array_values($requestedPhoneKeys)));
            foreach (array_chunk($uniqueNorms, 500) as $chunk) {
                $variants = [];
                foreach ($chunk as $norm) {
                    $tail = preg_replace('/^(62|0)/', '', $norm);
                    $variants[] = $norm;
                    if ($tail !== '') {
                        $variants[] = '0'.$tail;
                        $variants[] = '62'.$tail;
                        $variants[] = '+62'.$tail;
                        $variants[] = $tail;
                    }
                }
                $variants = array_values(array_unique($variants));
                $rows = DB::table('customers')
                    ->whereIn('customer_phone', $variants)
                    ->orderBy('id')
                    ->get(['id', 'customer_phone']);
                foreach ($rows as $row) {
                    $norm = OrderMapper::normalizePhone((string) $row->customer_phone);
                    if ($norm !== '' && ! isset($phoneToId[$norm])) {
                        $phoneToId[$norm] = (int) $row->id;
                    }
                }
            }
        }

        $resolved = [];
        foreach ($items as $idx => $_) {
            if (isset($requestedIds[$idx])) {
                $cid = $requestedIds[$idx];
                $resolved[$idx] = isset($validIds[$cid]) ? $cid : null;
            } elseif (isset($requestedPhoneKeys[$idx])) {
                $resolved[$idx] = $phoneToId[$requestedPhoneKeys[$idx]] ?? null;
            } else {
                $resolved[$idx] = null;
            }
        }

        return $resolved;
    }

    /**
     * @param  list<int>  $customerIds
     * @return list<int>
     */
    private function findDeadCustomerIds(array $customerIds): array
    {
        $dead = [];
        foreach (array_chunk($customerIds, 1000) as $chunk) {
            $rows = DB::table('dead_customers')
                ->whereIn('customer_id', $chunk)
                ->whereRaw("COALESCE(status, '') <> 'resolved'")
                ->pluck('customer_id');
            foreach ($rows as $id) {
                $dead[] = (int) $id;
            }
        }

        return array_values(array_unique($dead));
    }

    /** @param list<int> $customerIds @return list<int> */
    private function findProblemOrderCustomerIds(array $customerIds): array
    {
        $out = [];
        foreach (array_chunk($customerIds, 1000) as $chunk) {
            $marks = implode(',', array_fill(0, count($chunk), '?'));
            $rows = DB::select(
                "SELECT DISTINCT ON (customer_id) customer_id, status_order, status_fulfillment
                 FROM orders
                 WHERE customer_id IN ({$marks})
                 ORDER BY customer_id, order_at DESC NULLS LAST, id DESC",
                $chunk,
            );
            foreach ($rows as $r) {
                if (in_array($r->status_fulfillment, ['problem', 'cancelled', 'request_return'], true)
                    || $r->status_order === 'request_return') {
                    $out[] = (int) $r->customer_id;
                }
            }
        }

        return $out;
    }

    /** @param list<int> $customerIds @return list<int> */
    private function findOverlapCpCustomerIds(array $customerIds): array
    {
        $dueCutoff = now('Asia/Jakarta')->addDays(3)->toDateString();
        $recentCutoff = now()->subDays(14);
        $out = [];
        foreach (array_chunk($customerIds, 1000) as $chunk) {
            $rows = DB::table('follow_ups')
                ->whereIn('customer_id', $chunk)
                ->where(function ($sub) use ($dueCutoff, $recentCutoff) {
                    $sub->where(function ($s1) use ($dueCutoff) {
                        $s1->where(function ($s2) {
                            $s2->whereNull('completed_at')->orWhereIn('status', ['pending', 'belum']);
                        })->whereNotNull('scheduled_date')->where('scheduled_date', '<=', $dueCutoff);
                    })->orWhere(function ($s3) use ($recentCutoff) {
                        $s3->whereNotNull('completed_at')->where('completed_at', '>=', $recentCutoff);
                    });
                })
                ->distinct()
                ->pluck('customer_id');
            foreach ($rows as $id) {
                $out[] = (int) $id;
            }
        }

        return array_values(array_unique($out));
    }

    /** @return array<string, User> */
    private function loadCsUserMap(): array
    {
        $users = User::query()->where('role', 'cs')->where('is_active', true)->orderBy('id')->get();
        $map = [];
        foreach ($users as $u) {
            if ($u->display_name !== null && trim($u->display_name) !== '') {
                $map[mb_strtolower(trim($u->display_name))] = $u;
            }
            if ($u->username !== null && trim($u->username) !== '') {
                $map[mb_strtolower(trim($u->username))] ??= $u;
            }
        }
        foreach (DB::table('cs_alias')->select('cs_name', 'alias')->get() as $a) {
            $owner = $map[mb_strtolower(trim((string) $a->cs_name))] ?? null;
            $aliasKey = mb_strtolower(trim((string) $a->alias));
            if ($owner !== null && $aliasKey !== '') {
                $map[$aliasKey] ??= $owner;
            }
        }

        return $map;
    }

    /**
     * Ambil cs_retention_name dari order sah terakhir customer di brand tersebut.
     *
     * @param  list<int>  $customerIds
     * @return array<int, string>
     */
    private function findLastCsPerCustomer(array $customerIds, string $brand): array
    {
        $out = [];
        foreach (array_chunk($customerIds, 1000) as $chunk) {
            $marks = implode(',', array_fill(0, count($chunk), '?'));
            $rows = DB::select(
                "SELECT DISTINCT ON (customer_id) customer_id, cs_retention_name
                 FROM orders
                 WHERE customer_id IN ({$marks})
                   AND brand = ?
                   AND cs_retention_name IS NOT NULL
                   AND trim(cs_retention_name) <> ''
                   AND COALESCE(status_order, '') NOT IN ('cancelled', 'returned')
                   AND COALESCE(status_fulfillment, '') NOT IN ('cancelled', 'request_cancel', 'request_return')
                 ORDER BY customer_id, order_at DESC NULLS LAST, id DESC",
                [...$chunk, $brand],
            );
            foreach ($rows as $r) {
                $out[(int) $r->customer_id] = (string) $r->cs_retention_name;
            }
        }

        return $out;
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'brand' => $schema->string()->enum(McpWrite::BRANDS)->required()->description('Brand target: amura atau reglow.'),
            'title' => $schema->string()->max(200)->required()->description('Judul To Do (maks 200 karakter).'),
            'description' => $schema->string()->max(2000)->description('Deskripsi atau arahan untuk CS (opsional, maks 2000 karakter).'),
            'deadline' => $schema->string()->description('Batas waktu format YYYY-MM-DD (opsional).'),
            'priority' => $schema->string()->enum(self::PRIORITIES)->description('Prioritas: rendah, sedang (default), atau tinggi.'),
            'source_segment' => $schema->string()->max(100)->description('Label segmen sumber (opsional, maks 100 karakter).'),
            'assign_mode' => $schema->string()->enum(self::ASSIGN_MODES)->description('explicit (default, pakai cs_name per item) atau last_cs (otomatis ke CS retensi order sah terakhir).'),
            'customers' => $schema->array()->items($schema->object([
                'customer_id' => $schema->integer()->description('ID customer di FairTrack Web (alternatif customer_phone).'),
                'customer_phone' => $schema->string()->description('Nomor HP customer format bebas (alternatif customer_id).'),
                'cs_name' => $schema->string()->description('Nama CS tujuan (wajib bila assign_mode=explicit, diabaikan bila last_cs).'),
                'note' => $schema->string()->max(500)->description('Catatan per customer (opsional, maks 500 karakter).'),
            ]))->min(1)->max(self::MAX_CUSTOMERS)->required()->description('Daftar customer (maks 5000 item).'),
            'skip_dead' => $schema->boolean()->description('Lewati customer di dead_customers yang belum resolved (default true).'),
            'apply' => $schema->boolean()->description('false/kosong = pratinjau. true = simpan, hanya setelah pengguna setuju.'),
        ];
    }
}
