<?php

namespace App\Etl\LeadHistory;

/**
 * Langkah A3.5 (onboarding, follow_ups) dan A3.6 (return_alerts, return_handling_events).
 * Hanya menyalin baris anak milik order histori BARU ($ctx->insertedOrders).
 * Baris untuk order yang sudah ada di web ditangani `fairtrack:merge-desktop-status`.
 */
class OrderChildMerger
{
    public function mergeSchedules(MergeContext $ctx): void
    {
        foreach (['onboarding', 'follow_ups'] as $table) {
            $this->mergeScheduleTable($ctx, $table);
        }
    }

    private function mergeScheduleTable(MergeContext $ctx, string $table): void
    {
        if (! $ctx->hasBothTables($table)) {
            return;
        }
        $meta = $ctx->prepareColumns($table, ['id']);
        $columns = $meta['columns'];
        $targetCols = $meta['targetCols'];
        $batchSize = $ctx->batchSize(count($columns));

        $total = 0;
        $inserted = 0;
        $skippedExistingOrder = 0;
        $skippedOrphan = 0;
        $batch = [];

        $selectCols = array_values(array_unique(['id', ...$columns]));
        foreach ($ctx->source->table($table)->select($selectCols)->orderBy('id')->cursor() as $record) {
            $total++;
            $leadOrderId = $record->order_id !== null ? (int) $record->order_id : null;
            if ($leadOrderId === null || ! isset($ctx->orderMap[$leadOrderId])) {
                $skippedOrphan++;

                continue;
            }
            if (! isset($ctx->insertedOrders[$leadOrderId])) {
                $skippedExistingOrder++;

                continue;
            }

            $row = $ctx->castRow($record, $table, $columns, $targetCols);
            $row['order_id'] = $ctx->insertedOrders[$leadOrderId];
            if (in_array('customer_id', $columns, true)) {
                $row['customer_id'] = ($record->customer_id !== null && $record->customer_id !== '')
                    ? ($ctx->customerMap[(int) $record->customer_id] ?? null)
                    : null;
            }

            $batch[] = $row;
            if (count($batch) >= $batchSize) {
                $inserted += $ctx->insertBatch($table, $batch);
                $batch = [];
            }
        }
        if ($batch) {
            $inserted += $ctx->insertBatch($table, $batch);
        }

        $reasons = [];
        if ($skippedExistingOrder > 0) {
            $reasons[] = "order sudah ada di web: {$skippedExistingOrder}";
        }
        if ($skippedOrphan > 0) {
            $reasons[] = "order tak terpetakan: {$skippedOrphan}";
        }
        $ctx->recordTable(
            $table,
            $total,
            0,
            $inserted,
            $skippedExistingOrder + $skippedOrphan,
            implode('; ', $reasons) ?: '-',
            $meta['dropped'],
        );
    }

    public function mergeReturnAlerts(MergeContext $ctx): void
    {
        if (! $ctx->hasBothTables('return_alerts')) {
            return;
        }
        $meta = $ctx->prepareColumns('return_alerts', ['id']);
        $columns = $meta['columns'];
        $targetCols = $meta['targetCols'];
        $batchSize = $ctx->batchSize(count($columns));

        $total = 0;
        $inserted = 0;
        $skippedExistingOrder = 0;
        $skippedOrphan = 0;
        $batchRows = [];
        $batchLeadIds = [];

        $flush = function () use ($ctx, &$batchRows, &$batchLeadIds, &$inserted): void {
            if (! $batchRows) {
                return;
            }
            $newIds = $ctx->insertReturningIds('return_alerts', $batchRows);
            foreach ($newIds as $idx => $newId) {
                $ctx->alertMap[$batchLeadIds[$idx]] = $newId;
            }
            $inserted += count($newIds);
            $batchRows = [];
            $batchLeadIds = [];
        };

        $selectCols = array_values(array_unique(['id', ...$columns]));
        foreach ($ctx->source->table('return_alerts')->select($selectCols)->orderBy('id')->cursor() as $record) {
            $total++;
            $leadOrderId = $record->order_id !== null ? (int) $record->order_id : null;
            if ($leadOrderId === null || ! isset($ctx->orderMap[$leadOrderId])) {
                $skippedOrphan++;

                continue;
            }
            if (! isset($ctx->insertedOrders[$leadOrderId])) {
                $skippedExistingOrder++;

                continue;
            }

            $row = $ctx->castRow($record, 'return_alerts', $columns, $targetCols);
            $row['order_id'] = $ctx->insertedOrders[$leadOrderId];
            if (in_array('customer_id', $columns, true)) {
                $row['customer_id'] = ($record->customer_id !== null && $record->customer_id !== '')
                    ? ($ctx->customerMap[(int) $record->customer_id] ?? null)
                    : null;
            }

            $batchRows[] = $row;
            $batchLeadIds[] = (int) $record->id;
            if (count($batchRows) >= $batchSize) {
                $flush();
            }
        }
        $flush();

        $reasons = [];
        if ($skippedExistingOrder > 0) {
            $reasons[] = "order sudah ada di web: {$skippedExistingOrder}";
        }
        if ($skippedOrphan > 0) {
            $reasons[] = "order tak terpetakan: {$skippedOrphan}";
        }
        $ctx->recordTable(
            'return_alerts',
            $total,
            0,
            $inserted,
            $skippedExistingOrder + $skippedOrphan,
            implode('; ', $reasons) ?: '-',
            $meta['dropped'],
        );
    }

    public function mergeReturnHandlingEvents(MergeContext $ctx): void
    {
        if (! $ctx->hasBothTables('return_handling_events')) {
            return;
        }
        $meta = $ctx->prepareColumns('return_handling_events', ['id']);
        $columns = $meta['columns'];
        $targetCols = $meta['targetCols'];
        $batchSize = $ctx->batchSize(count($columns));

        $total = 0;
        $inserted = 0;
        $skippedExistingOrder = 0;
        $skippedOrphan = 0;
        $skippedConflict = 0;
        $batch = [];

        $flush = function () use ($ctx, &$batch, &$inserted, &$skippedConflict): void {
            if (! $batch) {
                return;
            }
            $n = $ctx->insertIgnoreBatch('return_handling_events', $batch);
            $inserted += $n;
            $skippedConflict += count($batch) - $n;
            $batch = [];
        };

        $selectCols = array_values(array_unique(['id', ...$columns]));
        foreach ($ctx->source->table('return_handling_events')->select($selectCols)->orderBy('id')->cursor() as $record) {
            $total++;
            $leadOrderId = $record->order_id !== null ? (int) $record->order_id : null;
            if ($leadOrderId === null || ! isset($ctx->orderMap[$leadOrderId])) {
                $skippedOrphan++;

                continue;
            }
            if (! isset($ctx->insertedOrders[$leadOrderId])) {
                $skippedExistingOrder++;

                continue;
            }

            $row = $ctx->castRow($record, 'return_handling_events', $columns, $targetCols);
            $row['order_id'] = $ctx->insertedOrders[$leadOrderId];
            if (in_array('customer_id', $columns, true)) {
                $row['customer_id'] = ($record->customer_id !== null && $record->customer_id !== '')
                    ? ($ctx->customerMap[(int) $record->customer_id] ?? null)
                    : null;
            }
            if (in_array('alert_id', $columns, true)) {
                $row['alert_id'] = ($record->alert_id !== null && $record->alert_id !== '')
                    ? ($ctx->alertMap[(int) $record->alert_id] ?? null)
                    : null;
            }

            $batch[] = $row;
            if (count($batch) >= $batchSize) {
                $flush();
            }
        }
        $flush();

        $reasons = [];
        if ($skippedExistingOrder > 0) {
            $reasons[] = "order sudah ada di web: {$skippedExistingOrder}";
        }
        if ($skippedOrphan > 0) {
            $reasons[] = "order tak terpetakan: {$skippedOrphan}";
        }
        if ($skippedConflict > 0) {
            $reasons[] = "bentrok unique: {$skippedConflict}";
        }
        $ctx->recordTable(
            'return_handling_events',
            $total,
            0,
            $inserted,
            $skippedExistingOrder + $skippedOrphan + $skippedConflict,
            implode('; ', $reasons) ?: '-',
            $meta['dropped'],
        );
    }
}
