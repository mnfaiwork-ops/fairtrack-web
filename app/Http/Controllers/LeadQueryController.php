<?php

namespace App\Http\Controllers;

use App\Lead\LeadRowShape;
use App\Lead\QueryCache;
use App\Lead\SqliteSql;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use PDO;

/**
 * Gateway SQL baca halaman Lead (keputusan Fai 21 Okt: hybrid). Query SELECT dari kode Lead
 * dijalankan apa adanya di koneksi pgsql_lead_ro: role baca-saja tanpa akses tabel akun/sesi,
 * transaksi READ ONLY, batas waktu 20 detik, dan tercatat di storage/logs/lead-query.log.
 * Hasil di-cache 5 menit lewat QueryCache (dibuang setiap ada tulisan data).
 * Bentuk hasil: LeadRowShape.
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
        $cached = false;
        try {
            [$sql, $params] = SqliteSql::prepare($raw, array_values($data['params'] ?? []));
            [$rows, $cached] = QueryCache::remember($sql, $params, fn () => $this->run($sql, $params));
        } catch (\Throwable $e) {
            $this->audit($request, $raw, $started, null, false, $e->getMessage());

            return response()->json(['error' => $e instanceof \PDOException ? $this->pgMessage($e) : $e->getMessage()], 422);
        }

        $this->audit($request, $raw, $started, count($rows), $cached);

        return response()->json(['rows' => $rows]);
    }

    /** @return list<array<string, mixed>> */
    private function run(string $sql, array $params): array
    {
        $pdo = DB::connection('pgsql_lead_ro')->getPdo();
        try {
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
            $rows = LeadRowShape::all($stmt);
            $pdo->commit();

            return $rows;
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    private function pgMessage(\PDOException $e): string
    {
        $msg = $e->errorInfo[2] ?? $e->getMessage();

        return trim(preg_replace('/^ERROR:\s*/', '', strtok((string) $msg, "\n")));
    }

    private function audit(Request $request, string $sql, float $started, ?int $rows, bool $cached, ?string $error = null): void
    {
        Log::channel('lead_query')->info('lead-query', [
            'user' => $request->user()?->username,
            'ms' => (int) round((microtime(true) - $started) * 1000),
            'rows' => $rows,
            'cached' => $cached,
            'sql' => mb_substr(preg_replace('/\s+/', ' ', $sql), 0, 300),
            'error' => $error ? mb_substr($error, 0, 300) : null,
        ]);
    }
}
