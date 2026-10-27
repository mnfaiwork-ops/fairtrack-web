<?php

// Mengukur waktu tiap query yang direkam capture.mjs langsung ke Postgres (tanpa HTTP), lewat
// SqliteSql::prepare dan koneksi pgsql_lead_ro yang sama dengan gateway. Query kembar diuji sekali.
// Timeout 90 detik (gateway 20 detik), supaya query yang kena timeout di web tetap terukur.
//
//   sudo -u crm-sinergi env DB_DATABASE=fairtrack_web_verify \
//     php frontend/scripts/parity/time-queries.php <rekaman.jsonl> ['/monitor-cs|kpi-watch/']

$root = dirname(__DIR__, 3);
require $root.'/vendor/autoload.php';
$app = require $root.'/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();

use App\Lead\SqliteSql;
use Illuminate\Support\Facades\DB;

$pageFilter = $argv[2] ?? '/./';
$seen = [];
$out = [];
$pdo = DB::connection('pgsql_lead_ro')->getPdo();

foreach (file($argv[1]) as $line) {
    $r = json_decode($line, true);
    if (! preg_match($pageFilter, $r['page'])) {
        continue;
    }
    $key = $r['sql'].json_encode($r['params'] ?? []);
    if (isset($seen[$key])) {
        continue;
    }
    $seen[$key] = true;

    [$sql, $params] = SqliteSql::prepare($r['sql'], array_values($r['params'] ?? []));
    $pdo->beginTransaction();
    $pdo->exec("SET LOCAL statement_timeout = '90s'");
    $started = microtime(true);
    $rows = null;
    $error = null;
    try {
        $stmt = $pdo->prepare($sql);
        foreach ($params as $i => $value) {
            $stmt->bindValue($i + 1, $value, match (true) {
                $value === null => PDO::PARAM_NULL,
                is_int($value) => PDO::PARAM_INT,
                default => PDO::PARAM_STR,
            });
        }
        $stmt->execute();
        $rows = count($stmt->fetchAll());
    } catch (Throwable $e) {
        $error = substr($e->getMessage(), 0, 120);
    }
    $pdo->rollBack();

    $out[] = [(microtime(true) - $started) * 1000, $r['page'], $rows, $error, preg_replace('/\s+/', ' ', substr(trim($r['sql']), 0, 140))];
    fwrite(STDERR, '.');
}

usort($out, fn ($a, $b) => $b[0] <=> $a[0]);
printf("\n%d query unik, total %.1f detik\n", count($out), array_sum(array_column($out, 0)) / 1000);
foreach (array_slice($out, 0, 15) as [$ms, $page, $rows, $error, $sql]) {
    printf("%8.0fms %-10s rows=%s %s\n    %s\n", $ms, $page, $rows ?? '-', $error ?? '', $sql);
}
