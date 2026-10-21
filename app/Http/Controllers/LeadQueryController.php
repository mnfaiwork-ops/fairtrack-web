<?php

namespace App\Http\Controllers;

use App\Lead\SqliteSql;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use PDO;

/**
 * Gateway SQL baca halaman Lead (keputusan Fai 21 Okt: hybrid). Query SELECT dari kode Lead
 * dijalankan apa adanya di koneksi pgsql_lead_ro: role baca-saja tanpa akses tabel akun/sesi,
 * transaksi READ ONLY, batas waktu 20 detik, dan tercatat di storage/logs/lead-query.log.
 * Hasil dibentuk seperti tauri-plugin-sql di desktop: flag 0/1, angka sebagai number, tanggal
 * 'YYYY-MM-DD HH:MM:SS' WIB, supaya kode TypeScript Lead tidak berubah.
 */
class LeadQueryController extends Controller
{
    public function select(Request $request): JsonResponse
    {
        $data = $request->validate([
            'sql' => ['required', 'string', 'max:200000'],
            'params' => ['sometimes', 'array', 'max:5000'],
        ]);
        $raw = $data['sql'];
        if (! SqliteSql::isRead($raw)) {
            return response()->json(['error' => 'Gateway hanya menerima satu query SELECT/WITH'], 422);
        }

        $started = microtime(true);
        $pdo = DB::connection('pgsql_lead_ro')->getPdo();
        try {
            [$sql, $params] = SqliteSql::prepare($raw, array_values($data['params'] ?? []));
            $pdo->beginTransaction();
            $pdo->exec('SET TRANSACTION READ ONLY');
            $pdo->exec("SET LOCAL statement_timeout = '20s'");
            $stmt = $pdo->prepare($sql);
            foreach ($params as $i => $value) {
                $stmt->bindValue($i + 1, $value, match (true) {
                    is_bool($value) => PDO::PARAM_BOOL,
                    is_int($value) => PDO::PARAM_INT,
                    $value === null => PDO::PARAM_NULL,
                    default => PDO::PARAM_STR,
                });
            }
            $stmt->execute();
            $types = [];
            for ($c = 0; $c < $stmt->columnCount(); $c++) {
                $meta = $stmt->getColumnMeta($c);
                $types[$meta['name']] = $meta['native_type'] ?? null;
            }
            $rows = array_map(fn (array $row) => $this->shape($row, $types), $stmt->fetchAll(PDO::FETCH_ASSOC));
            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            $this->audit($request, $raw, $started, null, $e->getMessage());

            return response()->json(['error' => $e instanceof \PDOException ? $this->pgMessage($e) : $e->getMessage()], 422);
        }

        $this->audit($request, $raw, $started, count($rows));

        return response()->json(['rows' => $rows]);
    }

    /** @param  array<string, ?string>  $types */
    private function shape(array $row, array $types): array
    {
        foreach ($row as $col => $value) {
            if ($value === null) {
                continue;
            }
            $row[$col] = match ($types[$col] ?? null) {
                'bool' => $value ? 1 : 0,
                'int2', 'int4', 'int8' => (int) $value,
                'float4', 'float8', 'numeric' => $this->number($value),
                'timestamptz', 'timestamp' => Carbon::parse($value)->setTimezone('Asia/Jakarta')->format('Y-m-d H:i:s'),
                'date' => substr((string) $value, 0, 10),
                default => $value,
            };
        }

        return $row;
    }

    /** Angka bulat tetap bulat di JSON (155000, bukan 155000.0), seperti REAL SQLite di JS. */
    private function number(mixed $value): int|float
    {
        $f = (float) $value;

        return floor($f) === $f && abs($f) < PHP_INT_MAX ? (int) $f : $f;
    }

    private function pgMessage(\PDOException $e): string
    {
        $msg = $e->errorInfo[2] ?? $e->getMessage();

        return trim(preg_replace('/^ERROR:\s*/', '', strtok((string) $msg, "\n")));
    }

    private function audit(Request $request, string $sql, float $started, ?int $rows, ?string $error = null): void
    {
        Log::channel('lead_query')->info('lead-query', [
            'user' => $request->user()?->username,
            'ms' => (int) round((microtime(true) - $started) * 1000),
            'rows' => $rows,
            'sql' => mb_substr(preg_replace('/\s+/', ' ', $sql), 0, 300),
            'error' => $error ? mb_substr($error, 0, 300) : null,
        ]);
    }
}
