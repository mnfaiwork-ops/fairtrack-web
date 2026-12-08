<?php

namespace App\Etl\LeadHistory;

/**
 * Langkah A3.7 (everpro_blasts), A3.8 (todos, todo_customers),
 * A3.10 (broadcast_lists, broadcast_list_members),
 * A3.11 (kirimdev_conversations, kirimdev_messages),
 * A3.12 (sku_prices, saved_segments, export_log, blast_list_exports, selisih config).
 */
class MessagingMerger
{
    private const CONFIG_DIFF_TABLES = [
        'cs_new_mappings', 'cs_targets', 'gmv_targets', 'app_config', 'everpro_broadcast_categories',
    ];

    public function mergeEverproBlasts(MergeContext $ctx): void
    {
        if (! $ctx->hasBothTables('everpro_blasts')) {
            return;
        }
        $meta = $ctx->prepareColumns('everpro_blasts', ['id']);
        $columns = $meta['columns'];
        $targetCols = $meta['targetCols'];
        $batchSize = $ctx->batchSize(count($columns));

        $seenKeys = [];
        $seenMsgIds = [];
        foreach (
            $ctx->target->table('everpro_blasts')
                ->select('to_number', 'broadcast_name', 'created_at_wib', 'brand', 'message_status_id')
                ->cursor() as $r
        ) {
            $normTo = MergeContext::normalizePhone($r->to_number);
            $canon = MergeContext::canonicalWib($r->created_at_wib);
            $canonStr = ($canon === false || $canon === null) ? trim((string) $r->created_at_wib) : $canon;
            $seenKeys["{$normTo}|".($r->broadcast_name ?? '')."|{$canonStr}"] = true;
            if ($r->message_status_id !== null && $r->message_status_id !== '') {
                $seenMsgIds[($r->brand ?? '').'|'.$r->message_status_id] = true;
            }
        }

        $total = 0;
        $inserted = 0;
        $skippedDup = 0;
        $badDate = 0;
        $batch = [];

        $flush = function () use ($ctx, &$batch, &$inserted, &$skippedDup): void {
            if (! $batch) {
                return;
            }
            $n = $ctx->insertIgnoreBatch('everpro_blasts', $batch);
            $inserted += $n;
            $skippedDup += count($batch) - $n;
            $batch = [];
        };

        $selectCols = array_values(array_unique(['id', ...$columns]));
        foreach ($ctx->source->table('everpro_blasts')->select($selectCols)->orderBy('id')->cursor() as $record) {
            $total++;
            $canon = MergeContext::canonicalWib($record->created_at_wib ?? null);
            if ($canon === false) {
                $badDate++;

                continue;
            }
            $normTo = MergeContext::normalizePhone($record->to_number ?? null);
            $bName = (string) ($record->broadcast_name ?? '');
            $key = "{$normTo}|{$bName}|".($canon ?? '');
            if (isset($seenKeys[$key])) {
                $skippedDup++;

                continue;
            }

            $msgId = property_exists($record, 'message_status_id') ? ($record->message_status_id ?? null) : null;
            $brand = property_exists($record, 'brand') ? ($record->brand ?? null) : null;
            if ($msgId !== null && $msgId !== '') {
                $mKey = ($brand ?? '').'|'.$msgId;
                if (isset($seenMsgIds[$mKey])) {
                    $skippedDup++;

                    continue;
                }
                $seenMsgIds[$mKey] = true;
            }

            $seenKeys[$key] = true;

            $row = $ctx->castRow($record, 'everpro_blasts', $columns, $targetCols);
            if (in_array('created_at_wib', $columns, true)) {
                $row['created_at_wib'] = $canon;
            }
            if (in_array('to_number', $columns, true)) {
                $row['to_number'] = $normTo !== '' ? $normTo : null;
            }
            if (in_array('customer_id', $columns, true)) {
                $row['customer_id'] = ($record->customer_id !== null && $record->customer_id !== '')
                    ? ($ctx->customerMap[(int) $record->customer_id] ?? null)
                    : null;
            }
            if (in_array('import_batch_id', $columns, true)) {
                $row['import_batch_id'] = ($record->import_batch_id !== null && $record->import_batch_id !== '')
                    ? ($ctx->batchMap[(int) $record->import_batch_id] ?? null)
                    : null;
            }

            $month = $canon !== null ? substr($canon, 6, 4).'-'.substr($canon, 3, 2) : 'tanpa_tanggal';
            $ctx->everproByMonth[$month] = ($ctx->everproByMonth[$month] ?? 0) + 1;

            $batch[] = $row;
            if (count($batch) >= $batchSize) {
                $flush();
            }
        }
        $flush();

        $ctx->everproSkippedDup = $skippedDup;
        $ctx->everproBadDate = $badDate;
        ksort($ctx->everproByMonth);

        $reasons = [];
        if ($skippedDup > 0) {
            $reasons[] = "sudah ada/dobel: {$skippedDup}";
        }
        if ($badDate > 0) {
            $reasons[] = "tanggal tak terbaca: {$badDate}";
        }
        $ctx->recordTable(
            'everpro_blasts',
            $total,
            0,
            $inserted,
            $skippedDup + $badDate,
            implode('; ', $reasons) ?: '-',
            $meta['dropped'],
        );
    }

    public function mergeTodos(MergeContext $ctx): void
    {
        if (! $ctx->hasBothTables('todos')) {
            return;
        }
        $meta = $ctx->prepareColumns('todos', ['id']);
        $columns = $meta['columns'];
        $targetCols = $meta['targetCols'];

        $bySourceKey = [];
        /** @var array<string, list<int>> $byTripleQueue */
        $byTripleQueue = [];
        foreach (
            $ctx->target->table('todos')
                ->selectRaw("id, source_key, title, cs_name, to_char(created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS created_wib")
                ->orderBy('id')
                ->cursor() as $t
        ) {
            $id = (int) $t->id;
            if ($t->source_key !== null && $t->source_key !== '') {
                $bySourceKey[$t->source_key] = $id;
            }
            $byTripleQueue[$this->todoTriple($t->title, $t->cs_name, $t->created_wib)][] = $id;
        }

        $total = 0;
        $mapped = 0;
        $inserted = 0;

        $selectCols = array_values(array_unique(['id', ...$columns]));
        foreach ($ctx->source->table('todos')->select($selectCols)->orderBy('id')->cursor() as $record) {
            $total++;
            $leadId = (int) $record->id;
            $row = $ctx->castRow($record, 'todos', $columns, $targetCols);

            $sk = $row['source_key'] ?? null;
            $createdNorm = isset($row['created_at']) ? substr((string) $row['created_at'], 0, 19) : '';
            $triple = $this->todoTriple($row['title'] ?? null, $row['cs_name'] ?? null, $createdNorm);

            $existingId = null;
            if ($sk !== null && $sk !== '' && isset($bySourceKey[$sk])) {
                $existingId = $bySourceKey[$sk];
            } elseif (! empty($byTripleQueue[$triple])) {
                $existingId = array_shift($byTripleQueue[$triple]);
            }

            if ($existingId !== null) {
                $ctx->todoMap[$leadId] = $existingId;
                $mapped++;

                continue;
            }

            $csName = $row['cs_name'] ?? null;
            $userId = $ctx->resolveUserId($csName);
            $row['user_id'] = $userId;
            if (array_key_exists('updated_by', $targetCols)) {
                $row['updated_by'] = null;
            }
            if ($userId === null) {
                $label = trim((string) $csName) !== '' ? trim((string) $csName) : '(kosong)';
                $ctx->todosWithoutUser[$label] = ($ctx->todosWithoutUser[$label] ?? 0) + 1;
            }

            [$newId] = $ctx->insertReturningIds('todos', [$row]);
            $ctx->todoMap[$leadId] = $newId;
            $ctx->insertedTodos[$leadId] = $newId;
            if ($sk !== null && $sk !== '') {
                $bySourceKey[$sk] = $newId;
            }
            $inserted++;
        }

        $reason = $ctx->todosWithoutUser
            ? 'tanpa akun CS: '.array_sum($ctx->todosWithoutUser)
            : '-';
        $ctx->recordTable('todos', $total, $mapped, $inserted, 0, $reason, $meta['dropped']);

        // todo_customers untuk todo yang baru dibuat di run ini
        if (! $ctx->hasBothTables('todo_customers')) {
            return;
        }
        $tcMeta = $ctx->prepareColumns('todo_customers', ['id']);
        $tcColumns = $tcMeta['columns'];
        $tcTargetCols = $tcMeta['targetCols'];
        $tcBatchSize = $ctx->batchSize(count($tcColumns));

        $tcTotal = 0;
        $tcInserted = 0;
        $tcSkippedExistingTodo = 0;
        $tcSkippedOrphan = 0;
        $tcSkippedConflict = 0;
        $batch = [];

        $flush = function () use ($ctx, &$batch, &$tcInserted, &$tcSkippedConflict): void {
            if (! $batch) {
                return;
            }
            $n = $ctx->insertIgnoreBatch('todo_customers', $batch);
            $tcInserted += $n;
            $tcSkippedConflict += count($batch) - $n;
            $batch = [];
        };

        $tcSelect = array_values(array_unique(['id', ...$tcColumns]));
        foreach ($ctx->source->table('todo_customers')->select($tcSelect)->orderBy('id')->cursor() as $record) {
            $tcTotal++;
            $leadTodoId = $record->todo_id !== null ? (int) $record->todo_id : null;
            if ($leadTodoId === null || ! isset($ctx->todoMap[$leadTodoId])) {
                $tcSkippedOrphan++;

                continue;
            }
            if (! isset($ctx->insertedTodos[$leadTodoId])) {
                $tcSkippedExistingTodo++;

                continue;
            }

            $row = $ctx->castRow($record, 'todo_customers', $tcColumns, $tcTargetCols);
            $row['todo_id'] = $ctx->insertedTodos[$leadTodoId];
            if (in_array('customer_id', $tcColumns, true)) {
                $row['customer_id'] = ($record->customer_id !== null && $record->customer_id !== '')
                    ? ($ctx->customerMap[(int) $record->customer_id] ?? null)
                    : null;
            }
            if (array_key_exists('contacted_by', $tcTargetCols)) {
                $row['contacted_by'] = null;
            }

            $batch[] = $row;
            if (count($batch) >= $tcBatchSize) {
                $flush();
            }
        }
        $flush();

        $tcReasons = [];
        if ($tcSkippedExistingTodo > 0) {
            $tcReasons[] = "todo sudah ada di web: {$tcSkippedExistingTodo}";
        }
        if ($tcSkippedOrphan > 0) {
            $tcReasons[] = "todo tak terpetakan: {$tcSkippedOrphan}";
        }
        if ($tcSkippedConflict > 0) {
            $tcReasons[] = "bentrok source_key: {$tcSkippedConflict}";
        }
        $ctx->recordTable(
            'todo_customers',
            $tcTotal,
            0,
            $tcInserted,
            $tcSkippedExistingTodo + $tcSkippedOrphan + $tcSkippedConflict,
            implode('; ', $tcReasons) ?: '-',
            $tcMeta['dropped'],
        );
    }

    public function mergeBroadcastLists(MergeContext $ctx): void
    {
        if (! $ctx->hasBothTables('broadcast_lists')) {
            return;
        }
        $meta = $ctx->prepareColumns('broadcast_lists', ['id']);
        $columns = $meta['columns'];
        $targetCols = $meta['targetCols'];

        $existing = [];
        foreach ($ctx->target->table('broadcast_lists')->select('id', 'brand', 'name', 'broadcast_date')->cursor() as $r) {
            $k = "{$r->brand}|{$r->name}|{$r->broadcast_date}";
            $existing[$k] = (int) $r->id;
        }

        $total = 0;
        $mapped = 0;
        $inserted = 0;
        $selectCols = array_values(array_unique(['id', ...$columns]));
        foreach ($ctx->source->table('broadcast_lists')->select($selectCols)->orderBy('id')->cursor() as $record) {
            $total++;
            $leadId = (int) $record->id;
            $row = $ctx->castRow($record, 'broadcast_lists', $columns, $targetCols);
            $k = ($row['brand'] ?? '').'|'.($row['name'] ?? '').'|'.($row['broadcast_date'] ?? '');
            if (isset($existing[$k])) {
                $ctx->listMap[$leadId] = $existing[$k];
                $mapped++;

                continue;
            }
            [$newId] = $ctx->insertReturningIds('broadcast_lists', [$row]);
            $ctx->listMap[$leadId] = $newId;
            $ctx->insertedLists[$leadId] = $newId;
            $existing[$k] = $newId;
            $inserted++;
        }
        $ctx->recordTable('broadcast_lists', $total, $mapped, $inserted, 0, '-', $meta['dropped']);

        if (! $ctx->hasBothTables('broadcast_list_members')) {
            return;
        }
        $mMeta = $ctx->prepareColumns('broadcast_list_members', []);
        $mCols = $mMeta['columns'];
        $mTargetCols = $mMeta['targetCols'];
        $mBatchSize = $ctx->batchSize(count($mCols));

        $mTotal = 0;
        $mInserted = 0;
        $mSkippedExisting = 0;
        $mSkippedOrphan = 0;
        $mSkippedConflict = 0;
        $batch = [];

        $flush = function () use ($ctx, &$batch, &$mInserted, &$mSkippedConflict): void {
            if (! $batch) {
                return;
            }
            $n = $ctx->insertIgnoreBatch('broadcast_list_members', $batch);
            $mInserted += $n;
            $mSkippedConflict += count($batch) - $n;
            $batch = [];
        };

        foreach ($ctx->source->table('broadcast_list_members')->select($mCols)->orderByRaw('rowid')->cursor() as $record) {
            $mTotal++;
            $leadListId = $record->list_id !== null ? (int) $record->list_id : null;
            if ($leadListId === null || ! isset($ctx->listMap[$leadListId])) {
                $mSkippedOrphan++;

                continue;
            }
            if (! isset($ctx->insertedLists[$leadListId])) {
                $mSkippedExisting++;

                continue;
            }
            $row = $ctx->castRow($record, 'broadcast_list_members', $mCols, $mTargetCols);
            $row['list_id'] = $ctx->insertedLists[$leadListId];
            $batch[] = $row;
            if (count($batch) >= $mBatchSize) {
                $flush();
            }
        }
        $flush();

        $mReasons = [];
        if ($mSkippedExisting > 0) {
            $mReasons[] = "list sudah ada di web: {$mSkippedExisting}";
        }
        if ($mSkippedOrphan > 0) {
            $mReasons[] = "list tak terpetakan: {$mSkippedOrphan}";
        }
        if ($mSkippedConflict > 0) {
            $mReasons[] = "dobel (list_id,phone): {$mSkippedConflict}";
        }
        $ctx->recordTable(
            'broadcast_list_members',
            $mTotal,
            0,
            $mInserted,
            $mSkippedExisting + $mSkippedOrphan + $mSkippedConflict,
            implode('; ', $mReasons) ?: '-',
            $mMeta['dropped'],
        );
    }

    /**
     * A3.11: kirimdev_conversations & kirimdev_messages memakai PK teks alami dari Kirimdev (cnv_..., msg_...).
     * Di-insert dengan id asli lewat insertOrIgnore, customer_id dipetakan.
     */
    public function mergeKirimdevChat(MergeContext $ctx): void
    {
        foreach (['kirimdev_conversations', 'kirimdev_messages'] as $table) {
            if (! $ctx->hasBothTables($table)) {
                continue;
            }
            $meta = $ctx->prepareColumns($table, []); // pertahankan id alami dari Kirimdev
            $columns = $meta['columns'];
            $targetCols = $meta['targetCols'];
            $batchSize = $ctx->batchSize(count($columns));

            $total = 0;
            $inserted = 0;
            $skipped = 0;
            $batch = [];

            $flush = function () use ($ctx, $table, &$batch, &$inserted, &$skipped): void {
                if (! $batch) {
                    return;
                }
                $n = $ctx->insertIgnoreBatch($table, $batch);
                $inserted += $n;
                $skipped += count($batch) - $n;
                $batch = [];
            };

            foreach ($ctx->source->table($table)->select($columns)->orderByRaw('rowid')->cursor() as $record) {
                $total++;
                if ($record->id === null || trim((string) $record->id) === '') {
                    $skipped++;

                    continue;
                }
                $row = $ctx->castRow($record, $table, $columns, $targetCols);
                if (in_array('customer_id', $columns, true)) {
                    $row['customer_id'] = ($record->customer_id !== null && $record->customer_id !== '')
                        ? ($ctx->customerMap[(int) $record->customer_id] ?? null)
                        : null;
                }
                $batch[] = $row;
                if (count($batch) >= $batchSize) {
                    $flush();
                }
            }
            $flush();

            $ctx->recordTable(
                $table,
                $total,
                0,
                $inserted,
                $skipped,
                $skipped > 0 ? "sudah ada/id kosong: {$skipped}" : '-',
                $meta['dropped'],
            );
        }
    }

    /**
     * A3.12: sku_prices, saved_segments, export_log, blast_list_exports, dan laporan selisih config.
     */
    public function mergeConfigAndLogs(MergeContext $ctx): void
    {
        // 1. sku_prices — unique (brand, sku, valid_from)
        if ($ctx->hasBothTables('sku_prices')) {
            $meta = $ctx->prepareColumns('sku_prices', ['id']);
            $columns = $meta['columns'];
            $targetCols = $meta['targetCols'];

            $existing = [];
            foreach ($ctx->target->table('sku_prices')->select('brand', 'sku', 'valid_from')->get() as $r) {
                $existing[mb_strtolower("{$r->brand}|{$r->sku}|{$r->valid_from}")] = true;
            }

            $total = 0;
            $inserted = 0;
            $skipped = 0;
            $batch = [];
            foreach ($ctx->source->table('sku_prices')->select($columns)->orderBy('id')->cursor() as $record) {
                $total++;
                $row = $ctx->castRow($record, 'sku_prices', $columns, $targetCols);
                $k = mb_strtolower(($row['brand'] ?? '').'|'.($row['sku'] ?? '').'|'.($row['valid_from'] ?? ''));
                if (isset($existing[$k])) {
                    $skipped++;

                    continue;
                }
                $existing[$k] = true;
                $batch[] = $row;
            }
            if ($batch) {
                $n = $ctx->insertIgnoreBatch('sku_prices', $batch);
                $inserted += $n;
                $skipped += count($batch) - $n;
            }
            $ctx->recordTable('sku_prices', $total, 0, $inserted, $skipped, $skipped > 0 ? "sudah ada di web: {$skipped}" : '-', $meta['dropped']);
        }

        // 2. saved_segments — kunci (brand, name)
        if ($ctx->hasBothTables('saved_segments')) {
            $meta = $ctx->prepareColumns('saved_segments', ['id']);
            $columns = $meta['columns'];
            $targetCols = $meta['targetCols'];

            $existing = [];
            foreach ($ctx->target->table('saved_segments')->select('brand', 'name')->get() as $r) {
                $existing[mb_strtolower(($r->brand ?? '').'|'.$r->name)] = true;
            }

            $total = 0;
            $inserted = 0;
            $skipped = 0;
            $batch = [];
            foreach ($ctx->source->table('saved_segments')->select($columns)->orderBy('id')->cursor() as $record) {
                $total++;
                $row = $ctx->castRow($record, 'saved_segments', $columns, $targetCols);
                $k = mb_strtolower(($row['brand'] ?? '').'|'.($row['name'] ?? ''));
                if (isset($existing[$k])) {
                    $skipped++;

                    continue;
                }
                $existing[$k] = true;
                $batch[] = $row;
            }
            if ($batch) {
                $inserted += $ctx->insertBatch('saved_segments', $batch);
            }
            $ctx->recordTable('saved_segments', $total, 0, $inserted, $skipped, $skipped > 0 ? "sudah ada di web: {$skipped}" : '-', $meta['dropped']);
        }

        // 3. export_log — kunci (export_type, filename, exported_at)
        if ($ctx->hasBothTables('export_log')) {
            $meta = $ctx->prepareColumns('export_log', ['id']);
            $columns = $meta['columns'];
            $targetCols = $meta['targetCols'];
            $existing = [];
            foreach (
                $ctx->target->table('export_log')
                    ->selectRaw("export_type, filename, to_char(exported_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS exp_at")
                    ->cursor() as $r
            ) {
                $existing["{$r->export_type}|{$r->filename}|{$r->exp_at}"] = true;
            }
            $total = 0;
            $inserted = 0;
            $skipped = 0;
            $batch = [];
            foreach ($ctx->source->table('export_log')->select($columns)->orderBy('id')->cursor() as $record) {
                $total++;
                $row = $ctx->castRow($record, 'export_log', $columns, $targetCols);
                $expAt = isset($row['exported_at']) ? substr((string) $row['exported_at'], 0, 19) : '';
                $k = ($row['export_type'] ?? '').'|'.($row['filename'] ?? '')."|{$expAt}";
                if (isset($existing[$k])) {
                    $skipped++;

                    continue;
                }
                $existing[$k] = true;
                $batch[] = $row;
            }
            if ($batch) {
                foreach (array_chunk($batch, $ctx->batchSize(count($columns))) as $chunk) {
                    $inserted += $ctx->insertBatch('export_log', $chunk);
                }
            }
            $ctx->recordTable('export_log', $total, 0, $inserted, $skipped, $skipped > 0 ? "sudah ada: {$skipped}" : '-', $meta['dropped']);
        }

        // 4. blast_list_exports — kunci (filename, segment_name, brand, exported_at)
        if ($ctx->hasBothTables('blast_list_exports')) {
            $meta = $ctx->prepareColumns('blast_list_exports', ['id']);
            $columns = $meta['columns'];
            $targetCols = $meta['targetCols'];
            $existing = [];
            foreach (
                $ctx->target->table('blast_list_exports')
                    ->selectRaw("filename, segment_name, brand, to_char(exported_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS exp_at")
                    ->cursor() as $r
            ) {
                $existing["{$r->filename}|{$r->segment_name}|{$r->brand}|{$r->exp_at}"] = true;
            }
            $total = 0;
            $inserted = 0;
            $skipped = 0;
            $batch = [];
            foreach ($ctx->source->table('blast_list_exports')->select($columns)->orderBy('id')->cursor() as $record) {
                $total++;
                $row = $ctx->castRow($record, 'blast_list_exports', $columns, $targetCols);
                $expAt = isset($row['exported_at']) ? substr((string) $row['exported_at'], 0, 19) : '';
                $k = ($row['filename'] ?? '').'|'.($row['segment_name'] ?? '').'|'.($row['brand'] ?? '')."|{$expAt}";
                if (isset($existing[$k])) {
                    $skipped++;

                    continue;
                }
                $existing[$k] = true;
                $batch[] = $row;
            }
            if ($batch) {
                foreach (array_chunk($batch, $ctx->batchSize(count($columns))) as $chunk) {
                    $inserted += $ctx->insertBatch('blast_list_exports', $chunk);
                }
            }
            $ctx->recordTable('blast_list_exports', $total, 0, $inserted, $skipped, $skipped > 0 ? "sudah ada: {$skipped}" : '-', $meta['dropped']);
        }

        // 5. Laporkan selisih tabel konfigurasi yang tidak dibawa
        foreach (self::CONFIG_DIFF_TABLES as $table) {
            $webCnt = $ctx->hasTargetTable($table) ? (int) $ctx->target->table($table)->count() : 0;
            $leadCnt = $ctx->hasSourceTable($table) ? (int) $ctx->source->table($table)->count() : 0;
            $ctx->configDiffs[$table] = ['web' => $webCnt, 'lead' => $leadCnt];
        }
    }

    private function todoTriple(?string $title, ?string $csName, ?string $createdWib): string
    {
        return implode('|', [
            mb_strtolower(trim((string) $title)),
            mb_strtolower(trim((string) $csName)),
            (string) $createdWib,
        ]);
    }
}
