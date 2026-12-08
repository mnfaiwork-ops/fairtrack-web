<?php

/**
 * Skrip simulasi DB produksi untuk gladi transisi histori Lead (D2b).
 * Mengisi DB target (wajib fairtrack_web_rehearsal) dengan data >= 2026-09-30 dari snapshot SQLite Lead
 * memakai ID baru berurutan mulai 1, sehingga terjadi bentrok PK persis seperti kondisi produksi.
 *
 * Cara pakai:
 *   env DB_DATABASE=fairtrack_web_rehearsal php -d memory_limit=3G scripts/etl/seed-rehearsal-prod-sim.php /path/to/lead.db
 */

declare(strict_types=1);

require __DIR__.'/../../vendor/autoload.php';
$app = require __DIR__.'/../../bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();

use App\Soscom\OrderMapper;
use App\Support\CustomerStats;
use App\Support\LeadValueCaster;
use Illuminate\Support\Facades\DB;

$dbName = (string) config('database.connections.pgsql.database');
if ($dbName !== 'fairtrack_web_rehearsal') {
    fwrite(STDERR, "DITOLAK: DB aktif adalah '{$dbName}'. Skrip ini hanya boleh jalan di 'fairtrack_web_rehearsal'.\n");
    exit(1);
}

$leadPath = $argv[1] ?? '';
if ($leadPath === '' || ! is_file($leadPath)) {
    fwrite(STDERR, "Pakai: php scripts/etl/seed-rehearsal-prod-sim.php <path/to/lead.db>\n");
    exit(1);
}

config(['database.connections.lead_sim' => [
    'driver' => 'sqlite',
    'database' => realpath($leadPath),
    'prefix' => '',
    'foreign_key_constraints' => false,
]]);
$src = DB::connection('lead_sim');
$tgt = DB::connection();
$caster = new LeadValueCaster;
$cutoff = '2026-09-30';

$t0 = microtime(true);
echo "Memulai simulasi produksi dari {$leadPath} (cutoff >= {$cutoff})...\n";

// Helper batch insert returning id
$insertReturning = function (string $table, array $rows) use ($tgt): array {
    if (! $rows) {
        return [];
    }
    $cols = array_keys($rows[0]);
    $colSql = implode(', ', array_map(fn ($c) => "\"{$c}\"", $cols));
    $ph = '('.implode(', ', array_fill(0, count($cols), '?')).')';
    $valSql = implode(', ', array_fill(0, count($rows), $ph));
    $bind = [];
    foreach ($rows as $r) {
        foreach ($cols as $c) {
            $bind[] = $r[$c];
        }
    }
    $res = $tgt->select("INSERT INTO \"{$table}\" ({$colSql}) VALUES {$valSql} RETURNING id", $bind);

    return array_map(fn ($o) => (int) $o->id, $res);
};

$prep = function (string $table) use ($src, $tgt, $caster): array {
    $targetCols = $caster->targetColumns($tgt, $table);
    $sourceCols = collect($src->select("PRAGMA table_info(\"{$table}\")"))->pluck('name')->all();
    $cols = array_values(array_diff(array_intersect($sourceCols, array_keys($targetCols)), ['id']));

    return [$cols, $targetCols];
};

$tgt->beginTransaction();
try {
    // 1. Kumpulkan order_id & customer_id Lead sejak 2026-09-30
    $leadCustomerIds = [];
    $leadOrders = [];
    foreach ($src->table('orders')->where('order_at', '>=', $cutoff)->orderBy('order_at')->orderBy('id')->cursor() as $o) {
        $leadOrders[] = $o;
        if ($o->customer_id !== null) {
            $leadCustomerIds[(int) $o->customer_id] = true;
        }
    }
    echo 'Order >= '.$cutoff.': '.count($leadOrders).' baris, customer unik: '.count($leadCustomerIds)."\n";

    // 2. Insert customers dengan id baru mulai 1 (nomor dinormalisasi, unik per nomor HP)
    [$cCols, $cTarget] = $prep('customers');
    $custMap = [];
    $phoneMap = [];
    $batch = [];
    $batchLeadIds = [];
    $batchPhones = [];
    $pendingPhoneIdx = [];
    $flushCust = function () use (&$batch, &$batchLeadIds, &$batchPhones, &$pendingPhoneIdx, &$custMap, &$phoneMap, $insertReturning) {
        if (! $batch) {
            return;
        }
        $ids = $insertReturning('customers', $batch);
        foreach ($ids as $i => $newId) {
            foreach ($batchLeadIds[$i] as $lid) {
                $custMap[$lid] = $newId;
            }
            if ($batchPhones[$i] !== null) {
                $phoneMap[$batchPhones[$i]] = $newId;
            }
        }
        $batch = [];
        $batchLeadIds = [];
        $batchPhones = [];
        $pendingPhoneIdx = [];
    };

    foreach (array_chunk(array_keys($leadCustomerIds), 500) as $idChunk) {
        $rows = $src->table('customers')->whereIn('id', $idChunk)->orderBy('id')->get();
        foreach ($rows as $r) {
            $lid = (int) $r->id;
            $norm = OrderMapper::normalizePhone((string) ($r->customer_phone ?? ''));
            if ($norm !== '' && isset($phoneMap[$norm])) {
                $custMap[$lid] = $phoneMap[$norm];
                continue;
            }
            if ($norm !== '' && isset($pendingPhoneIdx[$norm])) {
                $batchLeadIds[$pendingPhoneIdx[$norm]][] = $lid;
                continue;
            }
            $row = [];
            foreach ($cCols as $col) {
                $row[$col] = in_array($col, ['created_by', 'updated_by'], true)
                    ? null
                    : $caster->cast($r->{$col} ?? null, $cTarget[$col], "customers.{$col}");
            }
            if ($norm !== '') {
                $row['customer_phone'] = $norm;
                $pendingPhoneIdx[$norm] = count($batch);
            }
            $batch[] = $row;
            $batchLeadIds[] = [$lid];
            $batchPhones[] = $norm !== '' ? $norm : null;
            if (count($batch) >= 500) {
                $flushCust();
            }
        }
    }
    $flushCust();
    echo 'Customers disisipkan: '.count($custMap)." terpetakan\n";

    // 3. Insert orders dengan id baru mulai 1
    [$oCols, $oTarget] = $prep('orders');
    $orderMap = [];
    $seenOrderKey = [];
    $oBatch = [];
    $oLeadIds = [];
    $flushOrders = function () use (&$oBatch, &$oLeadIds, &$orderMap, $insertReturning) {
        if (! $oBatch) {
            return;
        }
        $ids = $insertReturning('orders', $oBatch);
        foreach ($ids as $i => $newId) {
            $orderMap[$oLeadIds[$i]] = $newId;
        }
        $oBatch = [];
        $oLeadIds = [];
    };
    $oBatchSize = max(1, min(800, intdiv(60000, max(1, count($oCols)))));
    foreach ($leadOrders as $r) {
        $k = ($r->order_id ?? '').'|'.($r->reference_no ?? '');
        if (isset($seenOrderKey[$k])) {
            continue;
        }
        $seenOrderKey[$k] = true;
        $row = [];
        foreach ($oCols as $col) {
            $row[$col] = $caster->cast($r->{$col} ?? null, $oTarget[$col], "orders.{$col}");
        }
        $row['customer_id'] = $r->customer_id !== null ? ($custMap[(int) $r->customer_id] ?? null) : null;
        $row['import_batch_id'] = null;
        $oBatch[] = $row;
        $oLeadIds[] = (int) $r->id;
        if (count($oBatch) >= $oBatchSize) {
            $flushOrders();
        }
    }
    $flushOrders();
    echo 'Orders disisipkan: '.count($orderMap)."\n";

    // 4. Tabel anak (onboarding, follow_ups, return_alerts, return_handling_events) untuk order simulasi
    foreach (['onboarding', 'follow_ups'] as $tbl) {
        [$cols, $tCols] = $prep($tbl);
        $b = [];
        $cnt = 0;
        $bs = max(1, min(1000, intdiv(60000, max(1, count($cols)))));
        foreach ($src->table($tbl)->orderBy('id')->cursor() as $r) {
            $lid = (int) ($r->order_id ?? 0);
            if (! isset($orderMap[$lid])) {
                continue;
            }
            $row = [];
            foreach ($cols as $col) {
                $row[$col] = in_array($col, ['updated_by', 'completed_by'], true)
                    ? null
                    : $caster->cast($r->{$col} ?? null, $tCols[$col], "{$tbl}.{$col}");
            }
            $row['order_id'] = $orderMap[$lid];
            $row['customer_id'] = $r->customer_id !== null ? ($custMap[(int) $r->customer_id] ?? null) : null;
            $b[] = $row;
            if (count($b) >= $bs) {
                $tgt->table($tbl)->insert($b);
                $cnt += count($b);
                $b = [];
            }
        }
        if ($b) {
            $tgt->table($tbl)->insert($b);
            $cnt += count($b);
        }
        echo "{$tbl} disisipkan: {$cnt}\n";
    }

    [$raCols, $raTarget] = $prep('return_alerts');
    $alertMap = [];
    $raBatch = [];
    $raLeadIds = [];
    $flushRa = function () use (&$raBatch, &$raLeadIds, &$alertMap, $insertReturning) {
        if (! $raBatch) {
            return;
        }
        $ids = $insertReturning('return_alerts', $raBatch);
        foreach ($ids as $i => $newId) {
            $alertMap[$raLeadIds[$i]] = $newId;
        }
        $raBatch = [];
        $raLeadIds = [];
    };
    foreach ($src->table('return_alerts')->orderBy('id')->cursor() as $r) {
        $lid = (int) ($r->order_id ?? 0);
        if (! isset($orderMap[$lid])) {
            continue;
        }
        $row = [];
        foreach ($raCols as $col) {
            $row[$col] = in_array($col, ['handled_by', 'updated_by'], true)
                ? null
                : $caster->cast($r->{$col} ?? null, $raTarget[$col], "return_alerts.{$col}");
        }
        $row['order_id'] = $orderMap[$lid];
        $row['customer_id'] = $r->customer_id !== null ? ($custMap[(int) $r->customer_id] ?? null) : null;
        $raBatch[] = $row;
        $raLeadIds[] = (int) $r->id;
        if (count($raBatch) >= 500) {
            $flushRa();
        }
    }
    $flushRa();
    echo 'return_alerts disisipkan: '.count($alertMap)."\n";

    [$reCols, $reTarget] = $prep('return_handling_events');
    $reBatch = [];
    $reCnt = 0;
    foreach ($src->table('return_handling_events')->orderBy('id')->cursor() as $r) {
        $lid = (int) ($r->order_id ?? 0);
        if (! isset($orderMap[$lid])) {
            continue;
        }
        $row = [];
        foreach ($reCols as $col) {
            $row[$col] = $col === 'handled_by' ? null : $caster->cast($r->{$col} ?? null, $reTarget[$col], "return_handling_events.{$col}");
        }
        $row['order_id'] = $orderMap[$lid];
        $row['customer_id'] = $r->customer_id !== null ? ($custMap[(int) $r->customer_id] ?? null) : null;
        $row['alert_id'] = $r->alert_id !== null ? ($alertMap[(int) $r->alert_id] ?? null) : null;
        $reBatch[] = $row;
        if (count($reBatch) >= 500) {
            $reCnt += $tgt->table('return_handling_events')->insertOrIgnore($reBatch);
            $reBatch = [];
        }
    }
    if ($reBatch) {
        $reCnt += $tgt->table('return_handling_events')->insertOrIgnore($reBatch);
    }
    echo "return_handling_events disisipkan: {$reCnt}\n";

    // 5. Everpro sejak Oktober 2026 dalam format kanonik DD-MM-YYYY HH:MM:SS (meniru callback produksi)
    [$epCols, $epTarget] = $prep('everpro_blasts');
    $epBatch = [];
    $epCnt = 0;
    $epBs = max(1, min(1000, intdiv(60000, max(1, count($epCols)))));
    foreach ($src->table('everpro_blasts')->orderBy('id')->cursor() as $r) {
        $canon = App\Etl\LeadHistory\MergeContext::canonicalWib($r->created_at_wib ?? null);
        if (! is_string($canon)) {
            continue;
        }
        $isoDate = substr($canon, 6, 4).'-'.substr($canon, 3, 2).'-'.substr($canon, 0, 2);
        if ($isoDate < $cutoff) {
            continue;
        }
        $row = [];
        foreach ($epCols as $col) {
            $row[$col] = $caster->cast($r->{$col} ?? null, $epTarget[$col], "everpro_blasts.{$col}");
        }
        $row['created_at_wib'] = $canon;
        $normTo = OrderMapper::normalizePhone((string) ($r->to_number ?? ''));
        $row['to_number'] = $normTo !== '' ? $normTo : null;
        $row['customer_id'] = $r->customer_id !== null ? ($custMap[(int) $r->customer_id] ?? null) : null;
        $row['import_batch_id'] = null;
        $epBatch[] = $row;
        if (count($epBatch) >= $epBs) {
            $epCnt += $tgt->table('everpro_blasts')->insertOrIgnore($epBatch);
            $epBatch = [];
        }
    }
    if ($epBatch) {
        $epCnt += $tgt->table('everpro_blasts')->insertOrIgnore($epBatch);
    }
    echo "everpro_blasts (>= {$cutoff}) disisipkan: {$epCnt}\n";

    // 6. Refresh CustomerStats untuk customer simulasi (first_order_at jadi >= 2026-09-30 seperti produksi)
    $allWebCustIds = array_values(array_unique(array_values($custMap)));
    foreach (array_chunk($allWebCustIds, 1000) as $chunk) {
        CustomerStats::refresh($chunk);
    }

    $tgt->commit();
    $caster->resetSequences($tgt, ['customers', 'orders', 'onboarding', 'follow_ups', 'return_alerts', 'return_handling_events', 'everpro_blasts']);
} catch (Throwable $e) {
    $tgt->rollBack();
    fwrite(STDERR, 'Gagal simulasi: '.$e->getMessage()."\n");
    exit(1);
}

$elapsed = round(microtime(true) - $t0, 2);
echo "Simulasi produksi selesai dalam {$elapsed} detik.\n";
