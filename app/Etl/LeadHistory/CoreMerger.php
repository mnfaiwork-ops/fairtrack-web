<?php

namespace App\Etl\LeadHistory;

use App\Support\CustomerStats;

/**
 * Langkah A3.1 (peta awal), A3.2 (customers), A3.3 (import_batches),
 * A3.4 (orders), dan A3.13 (CustomerStats::refresh).
 */
class CoreMerger
{
    public function loadInitialMaps(MergeContext $ctx): void
    {
        // A3.1: orders web -> orderKeyMap ("order_id|reference_no") dan refOnlyMap ("reference_no")
        foreach ($ctx->target->table('orders')->select('id', 'order_id', 'reference_no', 'order_at', 'brand')->cursor() as $o) {
            $id = (int) $o->id;
            $oid = (string) ($o->order_id ?? '');
            $ref = (string) ($o->reference_no ?? '');
            $ctx->orderKeyMap["{$oid}|{$ref}"] = $id;
            if (trim($ref) !== '') {
                $ctx->refOnlyMap[$ref] ??= $id;
            }
            if ($o->order_at !== null) {
                $month = substr((string) $o->order_at, 0, 7);
                if ($month >= '2026-10') {
                    $brand = (string) ($o->brand ?? 'unknown');
                    $ctx->webOrdersByMonthBrand[$month][$brand] = ($ctx->webOrdersByMonthBrand[$month][$brand] ?? 0) + 1;
                }
            }
        }

        // A3.1: customers web -> phoneKeyMap (id terkecil menang karena orderBy id ASC)
        foreach ($ctx->target->table('customers')->select('id', 'customer_phone')->orderBy('id')->cursor() as $c) {
            $norm = MergeContext::normalizePhone($c->customer_phone);
            if ($norm !== '') {
                if (! isset($ctx->phoneKeyMap[$norm])) {
                    $ctx->phoneKeyMap[$norm] = (int) $c->id;
                    $ctx->initialWebPhones[$norm] = true;
                }
            }
        }

        // A3.1: users (display_name, username) + cs_alias
        foreach ($ctx->target->table('users')->select('id', 'username', 'display_name')->get() as $u) {
            $uid = (int) $u->id;
            if ($u->display_name !== null && trim($u->display_name) !== '') {
                $ctx->userMap[mb_strtolower(trim($u->display_name))] = $uid;
            }
            if ($u->username !== null && trim($u->username) !== '') {
                $ctx->userMap[mb_strtolower(trim($u->username))] ??= $uid;
            }
        }
        if ($ctx->hasTargetTable('cs_alias')) {
            foreach ($ctx->target->table('cs_alias')->select('cs_name', 'alias')->get() as $a) {
                $ownerId = $ctx->userMap[mb_strtolower(trim((string) $a->cs_name))] ?? null;
                $aliasKey = mb_strtolower(trim((string) $a->alias));
                if ($ownerId !== null && $aliasKey !== '') {
                    $ctx->userMap[$aliasKey] ??= $ownerId;
                }
            }
        }
    }

    public function mergeCustomers(MergeContext $ctx): void
    {
        if (! $ctx->hasBothTables('customers')) {
            return;
        }
        $meta = $ctx->prepareColumns('customers', ['id']);
        $columns = $meta['columns'];
        $targetCols = $meta['targetCols'];
        $batchSize = $ctx->batchSize(count($columns));

        // Peta customer web tanpa nomor HP supaya run ulang tetap idempoten (0 baris baru).
        $emptyPhoneExisting = [];
        foreach (
            $ctx->target->table('customers')
                ->selectRaw("id, customer_name, customer_address, customer_district, total_orders,
                    to_char(first_order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS first_at")
                ->whereRaw("COALESCE(regexp_replace(customer_phone, '\\D', '', 'g'), '') = ''")
                ->orderBy('id')
                ->cursor() as $c
        ) {
            $k = $this->emptyPhoneKey($c->customer_name, $c->customer_address, $c->customer_district, $c->first_at, $c->total_orders);
            $emptyPhoneExisting[$k][] = (int) $c->id;
        }

        $total = 0;
        $mappedExisting = 0;
        $inserted = 0;
        $dedupedLead = 0;
        $noPhoneInserted = 0;
        $noPhoneMapped = 0;

        $batchRows = [];
        /** @var list<list<int>> $batchLeadIds */
        $batchLeadIds = [];
        /** @var list<?string> $batchNormPhones */
        $batchNormPhones = [];
        /** @var array<string, int> $pendingPhoneIdx */
        $pendingPhoneIdx = [];

        $flush = function () use ($ctx, &$batchRows, &$batchLeadIds, &$batchNormPhones, &$pendingPhoneIdx, &$inserted): void {
            if (! $batchRows) {
                return;
            }
            $newIds = $ctx->insertReturningIds('customers', $batchRows);
            foreach ($newIds as $idx => $newId) {
                foreach ($batchLeadIds[$idx] as $leadId) {
                    $ctx->customerMap[$leadId] = $newId;
                }
                $norm = $batchNormPhones[$idx];
                if ($norm !== null) {
                    $ctx->phoneKeyMap[$norm] = $newId;
                }
            }
            $inserted += count($newIds);
            $batchRows = [];
            $batchLeadIds = [];
            $batchNormPhones = [];
            $pendingPhoneIdx = [];
        };

        $selectCols = array_values(array_unique(['id', ...$columns]));
        foreach ($ctx->source->table('customers')->select($selectCols)->orderBy('id')->cursor() as $record) {
            $total++;
            $leadId = (int) $record->id;
            $norm = MergeContext::normalizePhone($record->customer_phone ?? null);

            if ($norm !== '') {
                if (isset($ctx->phoneKeyMap[$norm])) {
                    $ctx->customerMap[$leadId] = $ctx->phoneKeyMap[$norm];
                    if (isset($ctx->initialWebPhones[$norm])) {
                        $mappedExisting++;
                    } else {
                        $dedupedLead++;
                    }

                    continue;
                }
                if (isset($pendingPhoneIdx[$norm])) {
                    $batchLeadIds[$pendingPhoneIdx[$norm]][] = $leadId;
                    $dedupedLead++;

                    continue;
                }
                $row = $ctx->castRow($record, 'customers', $columns, $targetCols);
                $row['customer_phone'] = $norm;
                $idx = count($batchRows);
                $batchRows[] = $row;
                $batchLeadIds[] = [$leadId];
                $batchNormPhones[] = $norm;
                $pendingPhoneIdx[$norm] = $idx;
            } else {
                $row = $ctx->castRow($record, 'customers', $columns, $targetCols);
                $firstAt = isset($row['first_order_at']) ? substr((string) $row['first_order_at'], 0, 19) : '';
                $k = $this->emptyPhoneKey(
                    $row['customer_name'] ?? null,
                    $row['customer_address'] ?? null,
                    $row['customer_district'] ?? null,
                    $firstAt,
                    $row['total_orders'] ?? 0,
                );
                if (! empty($emptyPhoneExisting[$k])) {
                    $ctx->customerMap[$leadId] = array_shift($emptyPhoneExisting[$k]);
                    $mappedExisting++;
                    $noPhoneMapped++;

                    continue;
                }
                $batchRows[] = $row;
                $batchLeadIds[] = [$leadId];
                $batchNormPhones[] = null;
                $noPhoneInserted++;
            }

            if (count($batchRows) >= $batchSize) {
                $flush();
            }
        }
        $flush();

        $reasonParts = [];
        if ($dedupedLead > 0) {
            $reasonParts[] = "nomor kembar Lead digabung: {$dedupedLead}";
        }
        if ($noPhoneInserted > 0 || $noPhoneMapped > 0) {
            $reasonParts[] = "tanpa nomor: baru {$noPhoneInserted}, cocok {$noPhoneMapped}";
        }
        $ctx->recordTable(
            'customers',
            $total,
            $mappedExisting,
            $inserted,
            $dedupedLead,
            implode('; ', $reasonParts) ?: '-',
            $meta['dropped'],
        );
    }

    public function mergeImportBatches(MergeContext $ctx): void
    {
        if (! $ctx->hasBothTables('import_batches')) {
            return;
        }
        $meta = $ctx->prepareColumns('import_batches', ['id']);
        $columns = $meta['columns'];
        $targetCols = $meta['targetCols'];
        $batchSize = $ctx->batchSize(count($columns));

        $existing = [];
        foreach (
            $ctx->target->table('import_batches')
                ->selectRaw("id, import_type, filename, brand, to_char(imported_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS imp_at")
                ->orderBy('id')
                ->cursor() as $b
        ) {
            $k = $this->batchKey($b->import_type, $b->filename, $b->imp_at, $b->brand);
            $existing[$k] ??= (int) $b->id;
        }

        $total = 0;
        $mapped = 0;
        $inserted = 0;
        $batchRows = [];
        $batchLeadIds = [];
        $batchKeys = [];
        $pendingKeyIdx = [];

        $flush = function () use ($ctx, &$batchRows, &$batchLeadIds, &$batchKeys, &$pendingKeyIdx, &$existing, &$inserted): void {
            if (! $batchRows) {
                return;
            }
            $newIds = $ctx->insertReturningIds('import_batches', $batchRows);
            foreach ($newIds as $idx => $newId) {
                foreach ($batchLeadIds[$idx] as $leadId) {
                    $ctx->batchMap[$leadId] = $newId;
                }
                $existing[$batchKeys[$idx]] = $newId;
            }
            $inserted += count($newIds);
            $batchRows = [];
            $batchLeadIds = [];
            $batchKeys = [];
            $pendingKeyIdx = [];
        };

        $selectCols = array_values(array_unique(['id', ...$columns]));
        foreach ($ctx->source->table('import_batches')->select($selectCols)->orderBy('id')->cursor() as $record) {
            $total++;
            $leadId = (int) $record->id;
            $row = $ctx->castRow($record, 'import_batches', $columns, $targetCols);
            $impAt = isset($row['imported_at']) ? substr((string) $row['imported_at'], 0, 19) : '';
            $k = $this->batchKey($row['import_type'] ?? null, $row['filename'] ?? null, $impAt, $row['brand'] ?? null);

            if (isset($existing[$k])) {
                $ctx->batchMap[$leadId] = $existing[$k];
                $mapped++;

                continue;
            }
            if (isset($pendingKeyIdx[$k])) {
                $batchLeadIds[$pendingKeyIdx[$k]][] = $leadId;
                $mapped++;

                continue;
            }
            $idx = count($batchRows);
            $batchRows[] = $row;
            $batchLeadIds[] = [$leadId];
            $batchKeys[] = $k;
            $pendingKeyIdx[$k] = $idx;

            if (count($batchRows) >= $batchSize) {
                $flush();
            }
        }
        $flush();

        $ctx->recordTable('import_batches', $total, $mapped, $inserted, 0, '-', $meta['dropped']);
    }

    public function mergeOrders(MergeContext $ctx): void
    {
        if (! $ctx->hasBothTables('orders')) {
            return;
        }
        $meta = $ctx->prepareColumns('orders', ['id']);
        $columns = $meta['columns'];
        $targetCols = $meta['targetCols'];
        $batchSize = $ctx->batchSize(count($columns));

        $total = 0;
        $mapped = 0;
        $inserted = 0;
        $skippedDupInLead = 0;
        $unmappedCustomer = 0;

        $batchRows = [];
        $batchLeadIds = [];
        $batchKeys = [];
        $pendingKeySet = [];

        $flush = function () use ($ctx, &$batchRows, &$batchLeadIds, &$batchKeys, &$pendingKeySet, &$inserted): void {
            if (! $batchRows) {
                return;
            }
            $newIds = $ctx->insertReturningIds('orders', $batchRows);
            foreach ($newIds as $idx => $newId) {
                $leadId = $batchLeadIds[$idx];
                $ctx->orderMap[$leadId] = $newId;
                $ctx->insertedOrders[$leadId] = $newId;
                $ctx->orderKeyMap[$batchKeys[$idx]] = $newId;
            }
            $inserted += count($newIds);
            $batchRows = [];
            $batchLeadIds = [];
            $batchKeys = [];
            $pendingKeySet = [];
        };

        $selectCols = array_values(array_unique(['id', ...$columns]));
        foreach ($ctx->source->table('orders')->select($selectCols)->orderBy('id')->cursor() as $record) {
            $total++;
            $leadId = (int) $record->id;
            $oid = (string) ($record->order_id ?? '');
            $ref = (string) ($record->reference_no ?? '');
            $compositeKey = "{$oid}|{$ref}";

            $existingId = $ctx->orderKeyMap[$compositeKey]
                ?? (trim($ref) !== '' ? ($ctx->refOnlyMap[$ref] ?? null) : null);

            if ($existingId !== null) {
                $ctx->orderMap[$leadId] = $existingId;
                $mapped++;

                continue;
            }
            if (isset($pendingKeySet[$compositeKey])) {
                $skippedDupInLead++;

                continue;
            }

            $row = $ctx->castRow($record, 'orders', $columns, $targetCols);

            // Peta customer_id
            if (in_array('customer_id', $columns, true)) {
                if ($record->customer_id !== null && $record->customer_id !== '') {
                    $mappedCust = $ctx->customerMap[(int) $record->customer_id] ?? null;
                    if ($mappedCust === null) {
                        $unmappedCustomer++;
                    } else {
                        $ctx->affectedCustomerIds[$mappedCust] = true;
                    }
                    $row['customer_id'] = $mappedCust;
                } else {
                    $row['customer_id'] = null;
                }
            }

            // Peta import_batch_id
            if (in_array('import_batch_id', $columns, true)) {
                $row['import_batch_id'] = ($record->import_batch_id !== null && $record->import_batch_id !== '')
                    ? ($ctx->batchMap[(int) $record->import_batch_id] ?? null)
                    : null;
            }

            $month = isset($row['order_at']) && $row['order_at'] !== null
                ? substr((string) $row['order_at'], 0, 7)
                : 'tanpa_tanggal';
            $brand = (string) ($row['brand'] ?? 'unknown');
            $ctx->newOrdersByMonthBrand[$month][$brand] = ($ctx->newOrdersByMonthBrand[$month][$brand] ?? 0) + 1;

            $batchRows[] = $row;
            $batchLeadIds[] = $leadId;
            $batchKeys[] = $compositeKey;
            $pendingKeySet[$compositeKey] = true;

            if (count($batchRows) >= $batchSize) {
                $flush();
            }
        }
        $flush();

        // Cek pengaman A3.4: baris baru dengan order_at >= 2026-10-01 > 0,5% order web di bulan itu.
        ksort($ctx->newOrdersByMonthBrand);
        foreach ($ctx->newOrdersByMonthBrand as $month => $brands) {
            if ($month < '2026-10' || $month === 'tanpa_tanggal') {
                continue;
            }
            foreach ($brands as $brand => $newCnt) {
                $webCnt = $ctx->webOrdersByMonthBrand[$month][$brand] ?? 0;
                if ($webCnt > 0 && $newCnt > $webCnt * 0.005) {
                    $pct = round(($newCnt / $webCnt) * 100, 2);
                    $ctx->warnings[] = "PERINGATAN orders {$month} ({$brand}): {$newCnt} order baru melebihi 0,5% dari {$webCnt} order web ({$pct}%).";
                }
            }
        }

        $reasonParts = [];
        if ($skippedDupInLead > 0) {
            $reasonParts[] = "dobel (order_id,reference_no) di Lead: {$skippedDupInLead}";
        }
        if ($unmappedCustomer > 0) {
            $reasonParts[] = "customer_id tak terpetakan (jadi NULL): {$unmappedCustomer}";
        }
        $ctx->recordTable(
            'orders',
            $total,
            $mapped,
            $inserted,
            $skippedDupInLead,
            implode('; ', $reasonParts) ?: '-',
            $meta['dropped'],
        );
    }

    public function refreshCustomerStats(MergeContext $ctx): void
    {
        $ids = array_keys($ctx->affectedCustomerIds);
        if (! $ids) {
            return;
        }
        foreach (array_chunk($ids, 1000) as $chunk) {
            CustomerStats::refresh($chunk);
        }
    }

    private function emptyPhoneKey(?string $name, ?string $addr, ?string $dist, ?string $firstAt, mixed $totalOrders): string
    {
        return implode('|', [
            mb_strtolower(trim((string) $name)),
            mb_strtolower(trim((string) $addr)),
            mb_strtolower(trim((string) $dist)),
            (string) $firstAt,
            (string) ($totalOrders ?? 0),
        ]);
    }

    private function batchKey(?string $type, ?string $filename, ?string $impAt, ?string $brand): string
    {
        return implode('|', [(string) $type, (string) $filename, (string) $impAt, (string) $brand]);
    }
}
