<?php

namespace App\Console\Commands;

use App\Lead\FunnelRefresh;
use App\Lead\LeadRowShape;
use App\Lead\SqliteSql;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use PDO;

/**
 * Menghitung ulang data turunan (RFM, CLTV, BTYD) di server. Di desktop ini jalan di aplikasi saat
 * dibuka; di web engine TypeScript yang sama dijalankan lewat Node (frontend/scripts/derived/refresh.ts)
 * dan query-nya dilayani di sini, di koneksi tulis dengan fungsi sqlite_compat.
 */
class DerivedRefresh extends Command
{
    protected $signature = 'fairtrack:derived-refresh
        {--only=rfm,cltv,btyd,funnel : Bagian yang dihitung}
        {--today= : Tanggal WIB YYYY-MM-DD yang dianggap hari ini (hanya bagian funnel, untuk uji angka)}';

    protected $description = 'Hitung ulang RFM, CLTV, BTYD, dan corong drop-off';

    public function handle(): int
    {
        $parts = array_values(array_filter(array_map('trim', explode(',', (string) $this->option('only')))));
        $nodeParts = array_values(array_diff($parts, ['funnel']));
        $status = self::SUCCESS;
        if ($nodeParts) {
            $status = $this->runNode(implode(',', $nodeParts));
        }
        // Corong khusus web, jadi dihitung langsung di SQL, bukan lewat engine desktop di Node.
        if (in_array('funnel', $parts, true)) {
            $today = $this->option('today');
            if ($today !== null && ! preg_match('/^\d{4}-\d{2}-\d{2}$/', (string) $today)) {
                $this->error('--today harus YYYY-MM-DD');

                return self::FAILURE;
            }
            try {
                $started = microtime(true);
                foreach (FunnelRefresh::run($today) as $brand => $rows) {
                    $this->info("funnel {$brand}: {$rows} baris");
                }
                $this->info('funnel selesai '.round(microtime(true) - $started).' dtk');
            } catch (\Throwable $e) {
                $this->error('funnel gagal: '.mb_substr($e->getMessage(), 0, 500));
                $status = self::FAILURE;
            }
        }

        return $status;
    }

    private function runNode(string $only): int
    {
        $pdo = $this->connection();
        $process = proc_open(
            [(string) config('services.node_bin', 'node'), '--import', 'tsx', 'scripts/derived/refresh.ts', $only],
            [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => STDERR],
            $pipes,
            base_path('frontend')
        );
        if (! is_resource($process)) {
            $this->error('Node tidak bisa dijalankan');

            return self::FAILURE;
        }

        $status = self::FAILURE;
        while (($line = fgets($pipes[1])) !== false) {
            $message = json_decode($line, true);
            $op = $message['op'] ?? null;
            if ($op === 'log') {
                $this->info($message['message']);
            } elseif ($op === 'done') {
                $status = self::SUCCESS;
                break;
            } elseif ($op === 'failed') {
                $this->error($message['error']);
                break;
            } elseif ($op === 'select' || $op === 'execute') {
                fwrite($pipes[0], json_encode($this->serve($pdo, $message), JSON_THROW_ON_ERROR)."\n");
            } elseif ($line !== '') {
                $this->line(trim($line));
            }
        }
        fclose($pipes[0]);
        fclose($pipes[1]);
        proc_close($process);

        // customer_cltv dan customer_btyd baru dibuat dari nol, jadi hak bacanya hilang.
        Artisan::call('fairtrack:grant-lead-readonly');

        return $status;
    }

    private function connection(): PDO
    {
        $pdo = DB::connection()->getPdo();
        // Tanpa ini parameter di VALUES (...) dianggap teks oleh Postgres dan UPDATE ke kolom angka ditolak.
        $pdo->setAttribute(PDO::ATTR_EMULATE_PREPARES, true);
        $pdo->exec('SET search_path TO public, sqlite_compat, pg_catalog');
        // Teks 'YYYY-MM-DD HH:MM:SS' dari engine adalah WIB.
        $pdo->exec("SET TIME ZONE 'Asia/Jakarta'");

        return $pdo;
    }

    /** @param  array{id:int, op:string, sql:string, params:list<mixed>}  $message */
    private function serve(PDO $pdo, array $message): array
    {
        try {
            if ($message['op'] === 'select') {
                return ['id' => $message['id'], 'rows' => $this->query($pdo, $message['sql'], $message['params'], true)];
            }
            $affected = 0;
            foreach ($this->statements($message['sql']) as $sql) {
                $affected += $this->query($pdo, $sql, $message['params'], false);
            }

            return ['id' => $message['id'], 'rowsAffected' => $affected];
        } catch (\Throwable $e) {
            return ['id' => $message['id'], 'error' => mb_substr($e->getMessage(), 0, 500)];
        }
    }

    private function query(PDO $pdo, string $raw, array $params, bool $read): array|int
    {
        [$sql, $bound] = SqliteSql::prepare($this->tableTypes($raw), array_values($params));
        [$sql, $bound] = $this->inlineNumbers($sql, $bound);
        $stmt = $pdo->prepare($sql);
        foreach ($bound as $i => $value) {
            $stmt->bindValue($i + 1, $value, match (true) {
                is_bool($value) => PDO::PARAM_BOOL,
                is_int($value) => PDO::PARAM_INT,
                $value === null => PDO::PARAM_NULL,
                default => PDO::PARAM_STR,
            });
        }
        $stmt->execute();
        if (! $read) {
            return $stmt->rowCount();
        }

        return LeadRowShape::all($stmt);
    }

    /**
     * PDO mengutip float sebagai teks, dan VALUES (...) yang mencampur 1 dengan '1.5' ditolak Postgres.
     * Angka ditulis langsung di SQL; nilainya datang dari engine, bukan dari pengguna.
     *
     * @return array{0:string, 1:list<mixed>}
     */
    private function inlineNumbers(string $sql, array $bound): array
    {
        $out = '';
        $rest = [];
        $i = 0;
        $quoted = false;
        foreach (str_split($sql) as $char) {
            if ($char === "'") {
                $quoted = ! $quoted;
            }
            if ($char === '?' && ! $quoted && array_key_exists($i, $bound)) {
                $value = $bound[$i++];
                if (is_int($value) || is_float($value)) {
                    $out .= is_float($value) ? json_encode($value) : (string) $value;
                } else {
                    $out .= '?';
                    $rest[] = $value;
                }
            } else {
                $out .= $char;
            }
        }

        return [$out, $rest];
    }

    /** Plan CLTV dan BTYD menggabungkan beberapa pernyataan DDL dalam satu teks. */
    private function statements(string $sql): array
    {
        return array_values(array_filter(array_map('trim', preg_split('/;\s*\n/', $sql)), fn ($s) => $s !== ''));
    }

    /** REAL di Postgres hanya presisi 4 byte; nilai rupiah dan skor butuh presisi penuh seperti SQLite. */
    private function tableTypes(string $sql): string
    {
        if (! preg_match('/^\s*CREATE\s+TABLE/i', $sql)) {
            return $sql;
        }

        return preg_replace(['/\bREAL\b/', '/\bINTEGER\b/'], ['DOUBLE PRECISION', 'BIGINT'], $sql);
    }
}
