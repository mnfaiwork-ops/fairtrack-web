<?php

namespace App\TodoProgram;

use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Satu-satunya tempat logika ubah isi customer To Do Program: klasifikasi import, tambah, keluarkan, pindah.
 * Dipakai LeadTodoProgramController (web Control Room) dan tool MCP manage_cs_todo_customers / assign_cs_todos.
 * Semua method rencana (plan*) tidak menulis apa pun; method apply* menulis dalam satu transaksi.
 */
class TodoCustomerEditor
{
    /** Status klasifikasi yang tidak pernah ikut ditambahkan. */
    public const ALWAYS_SKIPPED = ['not_found', 'wrong_brand', 'dead', 'duplicate_in_file', 'already_in_program'];

    public const STATUS_LABELS = [
        'ready' => 'Siap',
        'order_shipping' => 'Order terakhir masih dikirim',
        'duplicate_active' => 'Sudah ada di program aktif lain',
        'order_problem' => 'Order terakhir bermasalah (problem/batal/retur)',
        'already_repeated' => 'Sudah order lagi setelah tanggal order di daftar',
        'overlap_cp' => 'Ada antrean CP aktif <= 3 hari atau CP selesai <= 14 hari',
        'not_found' => 'Customer tidak ditemukan',
        'wrong_brand' => 'Customer brand lain',
        'dead' => 'Customer di Dead Customer (belum terselamatkan)',
        'duplicate_in_file' => 'Dobel di daftar input',
        'already_in_program' => 'Sudah ada di program ini',
        'tanpa_cs' => 'CS tujuan tidak ditemukan atau beda brand',
    ];

    /**
     * Status yang boleh masuk sesuai bendera include_* (sama dengan import Buat Program).
     *
     * @param  array<string, mixed>  $flags
     * @return list<string>
     */
    public static function allowedStatuses(array $flags): array
    {
        $allowed = ['ready'];
        if (array_key_exists('include_shipping', $flags) && $flags['include_shipping'] !== null ? (bool) $flags['include_shipping'] : true) {
            $allowed[] = 'order_shipping';
        }
        foreach ([
            'include_duplicates' => 'duplicate_active',
            'include_order_problem' => 'order_problem',
            'include_repeated' => 'already_repeated',
            'include_overlap_cp' => 'overlap_cp',
        ] as $flag => $status) {
            if ((bool) ($flags[$flag] ?? false)) {
                $allowed[] = $status;
            }
        }

        return $allowed;
    }

    /** Akun CS aktif untuk brand (brand_scope kosong atau sama). */
    public function csUsers(string $brand)
    {
        return DB::table('users')
            ->where('is_active', true)
            ->where('role', 'cs')
            ->where(function ($sub) use ($brand) {
                $sub->whereNull('brand_scope')->orWhere('brand_scope', $brand);
            })
            ->orderBy('display_name')
            ->get(['id', 'username', 'display_name', 'brand_scope']);
    }

    /**
     * Cari akun CS aktif sebrand dari user_id, display_name, username, atau alias cs_alias.
     *
     * @return object|null baris users
     */
    public function findCsUser(string $brand, mixed $userId, mixed $name): ?object
    {
        $users = $this->csUsers($brand);
        if ($userId !== null && $userId !== '' && is_numeric($userId)) {
            return $users->firstWhere('id', (int) $userId);
        }
        $key = is_string($name) ? mb_strtolower(trim($name)) : '';
        if ($key === '') {
            return null;
        }
        $byName = $users->first(fn ($u) => mb_strtolower(trim((string) $u->display_name)) === $key);
        if ($byName) {
            return $byName;
        }
        $byUsername = $users->first(fn ($u) => mb_strtolower(trim((string) $u->username)) === $key);
        if ($byUsername) {
            return $byUsername;
        }
        $owner = DB::table('cs_alias')->whereRaw('lower(trim(alias)) = ?', [$key])->value('cs_name');
        if ($owner !== null) {
            $ownerKey = mb_strtolower(trim((string) $owner));

            return $users->first(fn ($u) => mb_strtolower(trim((string) $u->display_name)) === $ownerKey);
        }

        return null;
    }

    /**
     * Klasifikasi baris import atau daftar customer secara read-only.
     * Baris boleh berisi no_wa (format xlsx) atau customer_id. Dengan $programId, customer yang sudah ada
     * di program itu ditandai already_in_program (selalu dilewati) dan tidak dihitung dobel program aktif.
     *
     * @param  list<array{tab_name:string, cs_user_id?:int|null, rows:list<array<string,mixed>>}>  $sheets
     */
    public function analyze(string $brand, array $sheets, ?int $programId = null): array
    {
        $csUsers = $this->csUsers($brand);
        $usersById = $csUsers->keyBy('id');

        // Kumpulkan phone key dan customer_id yang diminta.
        $allPhoneKeys = [];
        $requestedIds = [];
        foreach ($sheets as $sheet) {
            foreach ($sheet['rows'] as $row) {
                if (! empty($row['customer_id']) && is_numeric($row['customer_id'])) {
                    $requestedIds[(int) $row['customer_id']] = true;

                    continue;
                }
                $k = TodoProgramSupport::phoneKey($row['no_wa'] ?? '');
                if ($k !== '') {
                    $allPhoneKeys[$k] = true;
                }
            }
        }

        $customersByKey = [];
        foreach (array_chunk(array_keys($allPhoneKeys), 500) as $keys) {
            $variants = array_merge(...array_map(fn ($k) => TodoProgramSupport::phoneVariants($k), $keys));
            $rows = DB::table('customers')
                ->whereIn('customer_phone', $variants)
                ->orderByRaw('CASE WHEN brand = ? THEN 0 WHEN brand IS NULL THEN 1 ELSE 2 END, id DESC', [$brand])
                ->get(['id', 'customer_phone', 'customer_name', 'brand']);

            foreach ($rows as $c) {
                $k = TodoProgramSupport::phoneKey($c->customer_phone);
                if ($k !== '' && ! isset($customersByKey[$k])) {
                    $customersByKey[$k] = $c;
                }
            }
        }

        $customersById = [];
        foreach (array_chunk(array_keys($requestedIds), 1000) as $ids) {
            foreach (DB::table('customers')->whereIn('id', $ids)->get(['id', 'customer_phone', 'customer_name', 'brand']) as $c) {
                $customersById[(int) $c->id] = $c;
            }
        }

        $matchedCustomerIds = array_values(array_unique([
            ...array_map(fn ($c) => (int) $c->id, $customersByKey),
            ...array_keys($customersById),
        ]));

        // Customer yang sudah ada di program tujuan.
        $inThisProgram = [];
        if ($programId !== null) {
            foreach (array_chunk($matchedCustomerIds, 1000) as $chunk) {
                $rows = DB::table('todo_customers as tc')
                    ->join('todos as t', 't.id', '=', 'tc.todo_id')
                    ->where('t.program_id', $programId)
                    ->whereIn('tc.customer_id', $chunk)
                    ->get(['tc.customer_id', 't.cs_name']);
                foreach ($rows as $r) {
                    $inThisProgram[(int) $r->customer_id] = (string) $r->cs_name;
                }
            }
        }

        // 1. Dead Customer (kecuali terselamatkan).
        $deadIds = [];
        foreach (array_chunk($matchedCustomerIds, 1000) as $chunk) {
            $ids = DB::table('dead_customers')
                ->whereIn('customer_id', $chunk)
                ->where('status', '<>', 'terselamatkan')
                ->pluck('customer_id')
                ->all();
            foreach ($ids as $id) {
                $deadIds[(int) $id] = true;
            }
        }

        // 2. Dobel di program aktif lain.
        $activeProgramByCustomer = [];
        foreach (array_chunk($matchedCustomerIds, 1000) as $chunk) {
            $q = DB::table('todo_customers as tc')
                ->join('todos as t', 't.id', '=', 'tc.todo_id')
                ->join('todo_programs as p', 'p.id', '=', 't.program_id')
                ->where('p.status', 'aktif')
                ->whereIn('tc.customer_id', $chunk);
            if ($programId !== null) {
                $q->where('p.id', '<>', $programId);
            }
            foreach ($q->get(['tc.customer_id', 'p.id as program_id', 'p.name as program_name']) as $r) {
                $activeProgramByCustomer[(int) $r->customer_id] = "#{$r->program_id} {$r->program_name}";
            }
        }

        // 3. Status order terakhir & tanggal order sah terbaru per customer.
        $latestOrderByCustomer = [];
        $latestValidOrderDateByCustomer = [];
        foreach (array_chunk($matchedCustomerIds, 1000) as $chunk) {
            $marks = implode(',', array_fill(0, count($chunk), '?'));
            $latestRows = DB::select(
                "SELECT DISTINCT ON (customer_id)
                    customer_id, status_order, status_fulfillment,
                    to_char(order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS order_date
                 FROM orders
                 WHERE customer_id IN ({$marks})
                 ORDER BY customer_id, order_at DESC NULLS LAST, id DESC",
                $chunk
            );
            foreach ($latestRows as $r) {
                $latestOrderByCustomer[(int) $r->customer_id] = $r;
            }

            $validRows = DB::select(
                "SELECT customer_id,
                    max(to_char(order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD')) AS max_valid_date
                 FROM orders
                 WHERE customer_id IN ({$marks})
                   AND COALESCE(status_order, '') NOT IN ('cancelled', 'returned', 'request_return')
                   AND COALESCE(status_fulfillment, '') NOT IN ('cancelled', 'request_cancel', 'request_return', 'problem')
                 GROUP BY customer_id",
                $chunk
            );
            foreach ($validRows as $r) {
                if ($r->max_valid_date) {
                    $latestValidOrderDateByCustomer[(int) $r->customer_id] = (string) $r->max_valid_date;
                }
            }
        }

        // 4. Overlap dengan antrean CP (tabel follow_ups). Sumber disimpan lengkap agar Lead bisa memeriksa.
        $overlapCpByCustomer = $this->overlapCp($matchedCustomerIds);

        $summary = array_fill_keys([
            'total_rows', 'ready', 'order_shipping', 'order_problem', 'already_repeated', 'overlap_cp',
            'not_found', 'duplicate_active', 'dead', 'wrong_brand', 'duplicate_in_file', 'already_in_program',
        ], 0);
        $issues = array_fill_keys([
            'not_found', 'duplicate_active', 'duplicate_in_file', 'dead', 'wrong_brand', 'order_problem',
            'order_shipping', 'already_repeated', 'overlap_cp', 'already_in_program',
        ], []);
        $seenPhoneKeys = [];
        $seenCustomerIds = [];
        $sheetSummaries = [];
        $resolvedSheets = [];

        foreach ($sheets as $sheet) {
            $matchedUser = $this->matchCsUser($sheet['tab_name'], $sheet['cs_user_id'] ?? null, $csUsers, $usersById);
            $sCounts = array_fill_keys([
                'ready', 'order_shipping', 'order_problem', 'already_repeated', 'overlap_cp', 'not_found',
                'duplicate_active', 'dead', 'wrong_brand', 'duplicate_in_file', 'already_in_program',
            ], 0);
            $classifiedRows = [];

            $mark = function (string $status, array $row, ?object $cust, array $issue = [], ?string $reason = null) use (
                &$summary, &$sCounts, &$issues, &$classifiedRows, $sheet
            ): void {
                $summary[$status]++;
                $sCounts[$status]++;
                $name = (string) (($cust->customer_name ?? null) ?: ($row['nama'] ?? ''));
                if ($status !== 'ready' && count($issues[$status]) < 50) {
                    $issues[$status][] = [
                        'tab' => $sheet['tab_name'],
                        'no' => $row['no'] ?? null,
                        'nama' => $name,
                        'no_wa' => $row['no_wa'] ?? ($cust->customer_phone ?? ''),
                        'customer_id' => $cust ? (int) $cust->id : null,
                        ...$issue,
                    ];
                }
                $classifiedRows[] = [
                    'status' => $status,
                    'reason' => $reason,
                    'customer_id' => $cust ? (int) $cust->id : null,
                    'customer_name' => $name,
                    'raw' => $row,
                ];
            };

            foreach ($sheet['rows'] as $row) {
                $summary['total_rows']++;
                $byId = ! empty($row['customer_id']) && is_numeric($row['customer_id']);
                $cust = $byId ? ($customersById[(int) $row['customer_id']] ?? null) : null;
                $key = $byId
                    ? TodoProgramSupport::phoneKey($cust->customer_phone ?? '')
                    : TodoProgramSupport::phoneKey($row['no_wa'] ?? '');

                if ($key !== '' && isset($seenPhoneKeys[$key])) {
                    $mark('duplicate_in_file', $row, $cust, ['first_tab' => $seenPhoneKeys[$key]], 'Dobel dengan baris di '.$seenPhoneKeys[$key]);

                    continue;
                }
                if ($key !== '') {
                    $seenPhoneKeys[$key] = $sheet['tab_name'];
                }

                if (! $byId) {
                    $cust = $key !== '' ? ($customersByKey[$key] ?? null) : null;
                }
                if (! $cust) {
                    $mark('not_found', $row, null);

                    continue;
                }

                $custId = (int) $cust->id;

                if ($cust->brand !== null && $cust->brand !== '' && $cust->brand !== $brand) {
                    $mark('wrong_brand', $row, $cust, ['brand' => $cust->brand], "Brand {$cust->brand}");

                    continue;
                }

                if (isset($inThisProgram[$custId])) {
                    $mark('already_in_program', $row, $cust, ['cs_name' => $inThisProgram[$custId]], 'Sudah di To Do '.$inThisProgram[$custId]);

                    continue;
                }

                if (isset($deadIds[$custId])) {
                    $mark('dead', $row, $cust);

                    continue;
                }

                if (isset($seenCustomerIds[$custId])) {
                    $mark('duplicate_in_file', $row, $cust);

                    continue;
                }
                $seenCustomerIds[$custId] = true;

                $latest = $latestOrderByCustomer[$custId] ?? null;
                if ($latest && (
                    in_array($latest->status_fulfillment, ['problem', 'cancelled', 'request_return'], true)
                    || in_array($latest->status_order, ['request_return', 'cancelled', 'returned'], true)
                )) {
                    $st = $latest->status_fulfillment ?: $latest->status_order;
                    $mark('order_problem', $row, $cust, ['status' => $st], "Order {$latest->order_date} status {$st}");

                    continue;
                }

                if (isset($overlapCpByCustomer[$custId])) {
                    $cp = $overlapCpByCustomer[$custId];
                    $mark('overlap_cp', $row, $cust, ['reason' => $cp['reason'], 'sumber' => $cp['sumber']], $cp['reason']);

                    continue;
                }

                $fileOrderDate = trim((string) ($row['tgl_order'] ?? ''));
                $maxValidDate = $latestValidOrderDateByCustomer[$custId] ?? null;
                if ($fileOrderDate !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $fileOrderDate) && $maxValidDate && $maxValidDate > $fileOrderDate) {
                    $mark('already_repeated', $row, $cust, ['file_date' => $fileOrderDate, 'latest_date' => $maxValidDate], "Order lagi {$maxValidDate}");

                    continue;
                }

                if (isset($activeProgramByCustomer[$custId])) {
                    $mark('duplicate_active', $row, $cust, ['program_name' => $activeProgramByCustomer[$custId]], 'Program '.$activeProgramByCustomer[$custId]);

                    continue;
                }

                if ($latest && $latest->status_fulfillment === 'shipping') {
                    $mark('order_shipping', $row, $cust, ['order_date' => $latest->order_date], "Order {$latest->order_date} masih dikirim");

                    continue;
                }

                $mark('ready', $row, $cust);
            }

            $userPayload = $matchedUser ? [
                'id' => (int) $matchedUser->id,
                'username' => $matchedUser->username,
                'display_name' => $matchedUser->display_name,
            ] : null;

            $sheetSummaries[] = [
                'tab_name' => $sheet['tab_name'],
                'row_count' => count($sheet['rows']),
                'matched_user' => $userPayload,
                ...$sCounts,
            ];
            $resolvedSheets[] = [
                'tab_name' => $sheet['tab_name'],
                'matched_user' => $userPayload,
                'classified_rows' => $classifiedRows,
            ];
        }

        return [
            'summary' => $summary,
            'sheets' => $sheetSummaries,
            'resolved_sheets' => $resolvedSheets,
            'cs_users' => $csUsers->map(fn ($u) => [
                'id' => (int) $u->id,
                'username' => $u->username,
                'display_name' => $u->display_name,
                'brand_scope' => $u->brand_scope,
            ])->values()->all(),
            'issues' => $issues,
        ];
    }

    /**
     * Antrean CP yang bentrok: jadwal belum selesai <= 3 hari ke depan, atau selesai <= 14 hari terakhir.
     * Hasil per customer: alasan singkat + sumber (tabel follow_ups, id, stage, status, tanggal, order_id).
     *
     * @param  list<int>  $customerIds
     * @return array<int, array{reason:string, sumber:array<string,mixed>}>
     */
    public function overlapCp(array $customerIds): array
    {
        $dueCutoff = Carbon::now('Asia/Jakarta')->addDays(3)->toDateString();
        $recentCutoff = Carbon::now()->subDays(14);
        $out = [];
        foreach (array_chunk($customerIds, 1000) as $chunk) {
            $rows = DB::table('follow_ups')
                ->whereIn('customer_id', $chunk)
                ->where(function ($sub) use ($dueCutoff, $recentCutoff) {
                    $sub->where(function ($s1) use ($dueCutoff) {
                        $s1->where(function ($s2) {
                            $s2->whereNull('completed_at')
                                ->orWhereIn('status', ['pending', 'belum']);
                        })
                            ->whereNotNull('scheduled_date')
                            ->where('scheduled_date', '<=', $dueCutoff);
                    })->orWhere(function ($s3) use ($recentCutoff) {
                        $s3->whereNotNull('completed_at')
                            ->where('completed_at', '>=', $recentCutoff);
                    });
                })
                ->orderByDesc('id')
                ->get(['id', 'customer_id', 'order_id', 'stage', 'status', 'scheduled_date', 'completed_at']);

            foreach ($rows as $r) {
                $cid = (int) $r->customer_id;
                if (isset($out[$cid])) {
                    continue;
                }
                $completed = $r->completed_at
                    ? Carbon::parse($r->completed_at)->setTimezone('Asia/Jakarta')->toDateString()
                    : null;
                $out[$cid] = [
                    'reason' => $completed
                        ? "CP{$r->stage} selesai {$completed} (follow_ups #{$r->id}, status {$r->status})"
                        : "CP{$r->stage} jadwal {$r->scheduled_date} (follow_ups #{$r->id}, status {$r->status})",
                    'sumber' => [
                        'tabel' => 'follow_ups',
                        'follow_up_id' => (int) $r->id,
                        'order_id' => $r->order_id !== null ? (int) $r->order_id : null,
                        'stage' => $r->stage !== null ? (int) $r->stage : null,
                        'status' => $r->status,
                        'scheduled_date' => $r->scheduled_date,
                        'completed_at' => $completed,
                    ],
                ];
            }
        }

        return $out;
    }

    public function matchCsUser(string $tabName, ?int $overrideUserId, $csUsers, $usersById): ?object
    {
        if ($overrideUserId !== null) {
            return $usersById->has($overrideUserId) ? $usersById->get($overrideUserId) : null;
        }

        $clean = trim((string) preg_replace('/^cs\s+/i', '', trim($tabName)));
        $lower = mb_strtolower($clean);
        if ($lower === '') {
            return null;
        }

        $targetName = TodoProgramSupport::TAB_NAME_ALIASES[$lower] ?? null;
        if ($targetName) {
            $found = $csUsers->first(fn ($u) => mb_strtolower(trim((string) $u->display_name)) === mb_strtolower($targetName));
            if ($found) {
                return $found;
            }
        }

        $exact = $csUsers->first(fn ($u) => mb_strtolower(trim((string) $u->display_name)) === $lower
            || mb_strtolower(trim((string) $u->username)) === $lower);
        if ($exact) {
            return $exact;
        }

        $partial = $csUsers->filter(fn ($u) => str_contains(mb_strtolower((string) $u->display_name), $lower));

        return $partial->count() === 1 ? $partial->first() : null;
    }

    /**
     * Tambah customer ke program, per CS tujuan (sheet = satu CS). Baris yang tidak lolos klasifikasi dilewati.
     * Dengan $onlyTodoId semua baris masuk ke To Do itu (CS-nya mengikuti To Do).
     *
     * @param  list<string>  $allowedStatuses
     * @return array{added:int, todos_baru:int, per_cs:list<array<string,mixed>>, skipped:list<array<string,mixed>>}
     */
    public function add(object $prog, array $analysis, array $allowedStatuses, ?int $actorId, bool $apply): array
    {
        $firstStepNo = (int) (DB::table('todo_program_steps')->where('program_id', $prog->id)->min('step_no') ?? 1);
        $now = Carbon::now();

        $plans = [];
        $skipped = [];
        foreach ($analysis['resolved_sheets'] as $sheet) {
            $csUser = $sheet['matched_user'];
            $eligible = [];
            $skipCount = 0;
            foreach ($sheet['classified_rows'] as $r) {
                $ok = $csUser !== null
                    && in_array($r['status'], $allowedStatuses, true)
                    && ! in_array($r['status'], self::ALWAYS_SKIPPED, true);
                if ($ok) {
                    $eligible[] = $r;

                    continue;
                }
                $skipCount++;
                $status = $csUser === null ? 'tanpa_cs' : $r['status'];
                $skipped[] = [
                    'cs' => $csUser['display_name'] ?? $sheet['tab_name'],
                    'customer_id' => $r['customer_id'],
                    'nama' => $r['customer_name'],
                    'no_wa' => $r['raw']['no_wa'] ?? null,
                    'status' => $status,
                    'keterangan' => $r['reason'] ?? (self::STATUS_LABELS[$status] ?? $status),
                ];
            }

            $existingTodoId = $csUser
                ? DB::table('todos')->where('program_id', $prog->id)->where('user_id', $csUser['id'])->orderBy('id')->value('id')
                : null;

            $plans[] = [
                'user' => $csUser,
                'tab' => $sheet['tab_name'],
                'todo_id' => $existingTodoId !== null ? (int) $existingTodoId : null,
                'eligible' => $eligible,
                'skip_count' => $skipCount,
            ];
        }

        $perCs = array_map(fn ($p) => [
            'cs' => $p['user']['display_name'] ?? $p['tab'],
            'user_id' => $p['user']['id'] ?? null,
            'todo_id' => $p['todo_id'],
            'todo' => $p['user'] === null ? '-' : ($p['todo_id'] !== null ? 'sudah ada' : ($p['eligible'] ? 'baru' : '-')),
            'ditambah' => count($p['eligible']),
            'dilewati' => $p['skip_count'],
        ], $plans);

        $added = array_sum(array_map(fn ($p) => count($p['eligible']), $plans));
        $todosBaru = count(array_filter($plans, fn ($p) => $p['user'] !== null && $p['todo_id'] === null && $p['eligible']));

        if ($apply && $added > 0) {
            DB::transaction(function () use ($prog, &$plans, &$perCs, $firstStepNo, $actorId, $now) {
                foreach ($plans as $i => $plan) {
                    if (! $plan['eligible']) {
                        continue;
                    }
                    $todoId = $plan['todo_id'] ?? $this->createTodo($prog, (int) $plan['user']['id'], (string) $plan['user']['display_name'], $actorId, $now);
                    $perCs[$i]['todo_id'] = $todoId;

                    $maxSort = (int) (DB::table('todo_customers')->where('todo_id', $todoId)->max('sort_order') ?? 0);
                    $inserts = [];
                    foreach ($plan['eligible'] as $item) {
                        $row = $item['raw'];
                        $sort = isset($row['sort_order']) && is_numeric($row['sort_order']) ? (int) $row['sort_order'] : ++$maxSort;
                        $maxSort = max($maxSort, $sort);
                        $inserts[] = [
                            'todo_id' => $todoId,
                            'customer_id' => $item['customer_id'],
                            'cs_name' => $plan['user']['display_name'],
                            'sort_order' => $sort,
                            'note' => self::str($row['note'] ?? null),
                            'cs_note' => self::str($row['cs_note'] ?? null),
                            'context' => json_encode($this->context($row, $item['customer_name']), JSON_UNESCAPED_UNICODE),
                            'script_code' => self::str($row['script_code'] ?? ($row['kode_naskah'] ?? null)),
                            'flow_status' => 'belum',
                            'next_step_no' => $firstStepNo,
                            'next_due_on' => null,
                            'updated_by' => $actorId,
                            'updated_at' => $now,
                        ];
                    }
                    foreach (array_chunk($inserts, 500) as $chunk) {
                        DB::table('todo_customers')->insert($chunk);
                    }
                }
            });
        }

        return ['added' => $added, 'todos_baru' => $todosBaru, 'per_cs' => $perCs, 'skipped' => $skipped];
    }

    /**
     * Rencana keluarkan baris To Do. Baris yang sudah dihubungi (contacted_at terisi atau flow_status bukan belum)
     * dilewati kecuali $forceContacted.
     *
     * @param  list<int>  $todoCustomerIds
     * @return array{removed:list<array<string,mixed>>, skipped:list<array<string,mixed>>}
     */
    public function remove(array $todoCustomerIds, bool $forceContacted, bool $apply, ?array $onlyProgramIds = null): array
    {
        $rows = $this->loadRows($todoCustomerIds);
        $removed = [];
        $skipped = [];
        foreach ($todoCustomerIds as $id) {
            $r = $rows[$id] ?? null;
            if (! $r) {
                $skipped[] = ['todo_customer_id' => $id, 'status' => 'tidak_ketemu', 'keterangan' => 'Baris tidak ditemukan.'];

                continue;
            }
            if ($onlyProgramIds !== null && ! in_array((int) $r->program_id, $onlyProgramIds, true)) {
                $skipped[] = ['todo_customer_id' => $id, 'status' => 'beda_program', 'keterangan' => 'Baris bukan bagian program ini.'];

                continue;
            }
            $base = [
                'todo_customer_id' => (int) $r->id, 'todo_id' => (int) $r->todo_id, 'customer_id' => (int) $r->customer_id,
                'nama' => $r->customer_name, 'cs' => $r->cs_name, 'flow_status' => $r->flow_status,
            ];
            if (self::isContacted($r) && ! $forceContacted) {
                $skipped[] = [...$base, 'status' => 'sudah_dihubungi',
                    'keterangan' => 'Sudah dihubungi CS. Sarankan tandai flow_status=dead + cs_note (riwayat dan atribusi tetap ada), atau kirim force_contacted=true untuk tetap hapus.'];

                continue;
            }
            $removed[] = $base;
        }

        if ($apply && $removed) {
            $ids = array_column($removed, 'todo_customer_id');
            DB::transaction(function () use ($ids) {
                foreach (array_chunk($ids, 500) as $chunk) {
                    DB::table('todo_customers')->whereIn('id', $chunk)->delete();
                }
            });
        }

        return ['removed' => $removed, 'skipped' => $skipped];
    }

    /**
     * Tandai baris sebagai dead (pilihan utama untuk baris yang sudah dihubungi): riwayat dan atribusi tetap.
     *
     * @param  list<int>  $todoCustomerIds
     */
    public function markDead(array $todoCustomerIds, ?string $note, ?int $actorId, array $onlyProgramIds): int
    {
        $now = Carbon::now();
        $ids = DB::table('todo_customers as tc')
            ->join('todos as t', 't.id', '=', 'tc.todo_id')
            ->whereIn('tc.id', $todoCustomerIds)
            ->whereIn('t.program_id', $onlyProgramIds)
            ->pluck('tc.id')->map(fn ($v) => (int) $v)->all();
        if (! $ids) {
            return 0;
        }
        $body = 'Ditandai dead oleh Lead'.($note !== null && trim($note) !== '' ? ': '.trim($note) : '');
        DB::transaction(function () use ($ids, $note, $actorId, $now, $body) {
            DB::table('todo_customers')->whereIn('id', $ids)->update([
                'flow_status' => 'dead',
                'next_due_on' => null,
                'updated_by' => $actorId,
                'updated_at' => $now,
                ...($note !== null && trim($note) !== '' ? ['cs_note' => trim($note)] : []),
            ]);
            DB::table('todo_customer_events')->insert(array_map(fn ($id) => [
                'todo_customer_id' => $id, 'step_no' => null, 'kind' => 'outcome', 'flow_status' => 'dead',
                'channel' => null, 'body' => $body, 'created_by' => $actorId, 'created_at' => $now,
            ], $ids));
        });

        return count($ids);
    }

    /**
     * Pindahkan baris utuh (update todo_id) ke program lain. Target To Do = milik CS yang sama
     * (atau $targetUserId) di program tujuan, dibuat bila belum ada.
     *
     * @param  list<int>  $todoCustomerIds
     * @return array<string, mixed>
     */
    public function move(array $todoCustomerIds, int $targetProgramId, ?int $targetUserId, bool $closeEmptySource, ?int $actorId, bool $apply): array
    {
        $prog = DB::table('todo_programs')->where('id', $targetProgramId)->first(['id', 'brand', 'name', 'description', 'source', 'deadline', 'status']);
        if (! $prog) {
            return ['error' => "Program tujuan #{$targetProgramId} tidak ditemukan."];
        }
        if ($prog->status !== 'aktif') {
            return ['error' => "Program tujuan #{$targetProgramId} sudah ditutup."];
        }
        $targetUser = null;
        if ($targetUserId !== null) {
            $targetUser = $this->findCsUser((string) $prog->brand, $targetUserId, null);
            if (! $targetUser) {
                return ['error' => "Akun CS #{$targetUserId} tidak aktif atau bukan brand {$prog->brand}."];
            }
        }

        $rows = $this->loadRows($todoCustomerIds);
        $inTarget = array_fill_keys(
            DB::table('todo_customers as tc')->join('todos as t', 't.id', '=', 'tc.todo_id')
                ->where('t.program_id', $prog->id)->pluck('tc.customer_id')->map(fn ($v) => (int) $v)->all(),
            true
        );
        $targetScripts = array_fill_keys(DB::table('todo_program_scripts')->where('program_id', $prog->id)->distinct()->pluck('code')->all(), true);
        $existingTodos = DB::table('todos')->where('program_id', $prog->id)->whereNotNull('user_id')
            ->orderBy('id')->get(['id', 'user_id'])->unique('user_id')->keyBy('user_id');
        $csUsers = $this->csUsers((string) $prog->brand)->keyBy('id');

        $moves = [];
        $skipped = [];
        $warnings = [];
        foreach ($todoCustomerIds as $id) {
            $r = $rows[$id] ?? null;
            if (! $r) {
                $skipped[] = ['todo_customer_id' => $id, 'status' => 'tidak_ketemu', 'keterangan' => 'Baris tidak ditemukan.'];

                continue;
            }
            $base = ['todo_customer_id' => (int) $r->id, 'customer_id' => (int) $r->customer_id, 'nama' => $r->customer_name, 'cs_asal' => $r->cs_name];
            if ((int) $r->program_id === (int) $prog->id) {
                $skipped[] = [...$base, 'status' => 'already_in_program', 'keterangan' => 'Baris sudah di program tujuan.'];

                continue;
            }
            if (strtolower((string) $r->brand) !== strtolower((string) $prog->brand)) {
                $skipped[] = [...$base, 'status' => 'wrong_brand', 'keterangan' => "To Do asal brand {$r->brand}, program tujuan brand {$prog->brand}."];

                continue;
            }
            if (isset($inTarget[(int) $r->customer_id])) {
                $skipped[] = [...$base, 'status' => 'already_in_program', 'keterangan' => 'Customer sudah ada di program tujuan.'];

                continue;
            }
            $user = $targetUser ?? ($r->user_id !== null ? $csUsers->get((int) $r->user_id) : null);
            if (! $user) {
                $skipped[] = [...$base, 'status' => 'tanpa_cs', 'keterangan' => 'CS To Do asal tidak aktif atau beda brand; isi target_user_id.'];

                continue;
            }
            $inTarget[(int) $r->customer_id] = true;
            if ($r->script_code !== null && $r->script_code !== '' && ! isset($targetScripts[$r->script_code])) {
                $warnings[] = ['todo_customer_id' => (int) $r->id, 'alasan' => 'naskah_tidak_ada', 'keterangan' => "Kode naskah {$r->script_code} tidak ada di program tujuan."];
            }
            $moves[] = [
                ...$base,
                'from_todo_id' => (int) $r->todo_id,
                'from_program_id' => $r->program_id !== null ? (int) $r->program_id : null,
                'user_id' => (int) $user->id,
                'cs_tujuan' => (string) $user->display_name,
                'target_todo_id' => isset($existingTodos[(int) $user->id]) ? (int) $existingTodos[(int) $user->id]->id : null,
            ];
        }

        // Ringkasan per CS tujuan.
        $perCs = [];
        foreach ($moves as $m) {
            $k = $m['user_id'];
            $perCs[$k] ??= ['cs' => $m['cs_tujuan'], 'user_id' => $k, 'todo_tujuan' => $m['target_todo_id'] ?? 'baru', 'dipindah' => 0];
            $perCs[$k]['dipindah']++;
        }

        // Sumber yang akan kosong setelah pindah.
        $sourceTodoIds = array_values(array_unique(array_column($moves, 'from_todo_id')));
        $movingByTodo = array_count_values(array_column($moves, 'from_todo_id'));
        $emptyTodos = [];
        foreach ($sourceTodoIds as $tid) {
            $total = DB::table('todo_customers')->where('todo_id', $tid)->count();
            if ($total <= ($movingByTodo[$tid] ?? 0)) {
                $emptyTodos[] = $tid;
            }
        }
        $sourceProgramIds = array_values(array_unique(array_filter(array_column($moves, 'from_program_id'))));
        $emptyPrograms = [];
        foreach ($sourceProgramIds as $pid) {
            $total = DB::table('todo_customers as tc')->join('todos as t', 't.id', '=', 'tc.todo_id')->where('t.program_id', $pid)->count();
            $moving = count(array_filter($moves, fn ($m) => $m['from_program_id'] === $pid));
            if ($total <= $moving) {
                $emptyPrograms[] = $pid;
            }
        }

        if ($apply && $moves) {
            $now = Carbon::now();
            DB::transaction(function () use (&$moves, $prog, $actorId, $now, $closeEmptySource, $emptyTodos, $emptyPrograms) {
                $todoByUser = [];
                $sortByTodo = [];
                $events = [];
                foreach ($moves as &$m) {
                    $todoId = $todoByUser[$m['user_id']] ??= ($m['target_todo_id'] ?? $this->createTodo($prog, $m['user_id'], $m['cs_tujuan'], $actorId, $now));
                    $m['target_todo_id'] = $todoId;
                    $sortByTodo[$todoId] ??= (int) (DB::table('todo_customers')->where('todo_id', $todoId)->max('sort_order') ?? 0);
                    $sortByTodo[$todoId]++;
                    DB::table('todo_customers')->where('id', $m['todo_customer_id'])->update([
                        'todo_id' => $todoId,
                        'cs_name' => $m['cs_tujuan'],
                        'sort_order' => $sortByTodo[$todoId],
                        'updated_by' => $actorId,
                        'updated_at' => $now,
                    ]);
                    $from = $m['from_program_id'] !== null ? "program #{$m['from_program_id']}" : "To Do #{$m['from_todo_id']}";
                    $events[] = [
                        'todo_customer_id' => $m['todo_customer_id'], 'step_no' => null, 'kind' => 'reassign', 'flow_status' => null,
                        'channel' => null, 'body' => "Dipindahkan dari {$from} ({$m['cs_asal']}) ke program #{$prog->id} ({$m['cs_tujuan']})",
                        'created_by' => $actorId, 'created_at' => $now,
                    ];
                }
                unset($m);
                foreach (array_chunk($events, 500) as $chunk) {
                    DB::table('todo_customer_events')->insert($chunk);
                }

                if ($closeEmptySource) {
                    foreach ($emptyTodos as $tid) {
                        if (! DB::table('todo_customers')->where('todo_id', $tid)->exists()) {
                            DB::table('todos')->where('id', $tid)->delete();
                        }
                    }
                    foreach ($emptyPrograms as $pid) {
                        $left = DB::table('todo_customers as tc')->join('todos as t', 't.id', '=', 'tc.todo_id')->where('t.program_id', $pid)->exists();
                        if (! $left) {
                            DB::table('todo_programs')->where('id', $pid)->where('status', 'aktif')->update([
                                'status' => 'selesai', 'closed_at' => $now, 'updated_by' => $actorId, 'updated_at' => $now,
                            ]);
                            DB::table('todos')->where('program_id', $pid)->update(['status' => 'selesai', 'updated_by' => $actorId, 'updated_at' => $now]);
                        }
                    }
                }
            });
        }

        return [
            'program_tujuan' => ['id' => (int) $prog->id, 'name' => $prog->name, 'brand' => $prog->brand],
            'moved' => $moves,
            'per_cs' => array_values($perCs),
            'skipped' => $skipped,
            'warnings' => $warnings,
            'todo_sumber_kosong' => $emptyTodos,
            'program_sumber_kosong' => $emptyPrograms,
            'close_empty_source' => $closeEmptySource,
        ];
    }

    public static function isContacted(object $row): bool
    {
        return $row->contacted_at !== null || ($row->flow_status !== null && $row->flow_status !== 'belum');
    }

    private function createTodo(object $prog, int $userId, string $csName, ?int $actorId, Carbon $now): int
    {
        return (int) DB::table('todos')->insertGetId([
            'program_id' => $prog->id,
            'user_id' => $userId,
            'cs_name' => $csName,
            'title' => $prog->name,
            'description' => $prog->description,
            'source_segment' => $prog->source,
            'deadline' => $prog->deadline,
            'priority' => 'tinggi',
            'status' => 'belum',
            'brand' => $prog->brand,
            'updated_by' => $actorId,
            'created_at' => $now,
            'updated_at' => $now,
        ]);
    }

    /** @return array<int, object> */
    private function loadRows(array $ids): array
    {
        $out = [];
        foreach (array_chunk(array_values(array_unique($ids)), 1000) as $chunk) {
            $rows = DB::table('todo_customers as tc')
                ->join('todos as t', 't.id', '=', 'tc.todo_id')
                ->leftJoin('customers as c', 'c.id', '=', 'tc.customer_id')
                ->whereIn('tc.id', $chunk)
                ->get([
                    'tc.id', 'tc.todo_id', 'tc.customer_id', 'tc.contacted_at', 'tc.script_code',
                    DB::raw("COALESCE(tc.flow_status, 'belum') AS flow_status"),
                    't.program_id', 't.user_id', 't.brand', DB::raw('COALESCE(tc.cs_name, t.cs_name) AS cs_name'),
                    'c.customer_name',
                ]);
            foreach ($rows as $r) {
                $out[(int) $r->id] = $r;
            }
        }

        return $out;
    }

    private function context(array $row, ?string $customerName): array
    {
        $flag = $row['flag'] ?? CustomerGreetingFormatter::format($customerName ?? ($row['nama'] ?? ''))['flag'];
        $base = is_array($row['context'] ?? null) ? $row['context'] : [];

        return array_filter([
            ...$base,
            'tgl_order' => $row['tgl_order'] ?? ($base['tgl_order'] ?? null),
            'hari_sejak_order' => isset($row['hari_sejak_order']) ? (int) $row['hari_sejak_order'] : ($base['hari_sejak_order'] ?? null),
            'produk' => $row['produk'] ?? ($base['produk'] ?? null),
            'nilai_order' => isset($row['nilai_order']) ? (float) $row['nilai_order'] : ($base['nilai_order'] ?? null),
            'kota' => $row['kota'] ?? ($base['kota'] ?? null),
            'cs_asal' => $row['cs_asal'] ?? ($base['cs_asal'] ?? null),
            'segmen_rfm' => $row['segmen_rfm'] ?? ($base['segmen_rfm'] ?? null),
            'flag' => $flag,
        ], fn ($v) => $v !== null && $v !== '');
    }

    private static function str(mixed $v): ?string
    {
        return $v !== null && trim((string) $v) !== '' ? trim((string) $v) : null;
    }
}
