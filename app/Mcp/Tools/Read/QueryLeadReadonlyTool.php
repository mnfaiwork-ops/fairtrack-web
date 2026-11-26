<?php

namespace App\Mcp\Tools\Read;

use App\Lead\SqliteSql;
use App\Mcp\Support\McpAudit;
use App\Mcp\Support\ReadOnlyDb;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\JsonSchema\Types\Type;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tool;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('query_lead_readonly')]
#[Description('Jalankan satu query SQL SELECT/WITH baca-saja langsung di koneksi pgsql_lead_ro (role fairtrack_lead_ro, timeout 20 detik, tanpa akses tabel akun/sesi/token). Mendukung batas hingga 2000 baris per panggilan dan offset pagination.')]
#[IsReadOnly]
class QueryLeadReadonlyTool extends Tool
{
    public const DEFAULT_LIMIT = 200;

    public const MAX_LIMIT = 2000;

    public function handle(Request $request): Response
    {
        $started = microtime(true);
        $args = $request->all();

        try {
            $rawSql = trim((string) ($request->get('sql') ?? ''));
            if ($rawSql === '') {
                return Response::error('Parameter sql wajib diisi.');
            }
            if (mb_strlen($rawSql) > 50000) {
                return Response::error('Query terlalu panjang (maksimal 50.000 karakter).');
            }
            if (! SqliteSql::isRead($rawSql)) {
                McpAudit::record('query_lead_readonly', $args, $started, null, 'rejected: non-SELECT query');

                return Response::error('Hanya satu query SELECT atau WITH baca-saja yang diizinkan.');
            }

            $params = $request->get('params');
            if ($params !== null && ! is_array($params)) {
                return Response::error('Parameter params harus berupa array nilai positional (?).');
            }
            $params = array_values($params ?? []);
            if (count($params) > 5000) {
                return Response::error('Parameter terlalu banyak (maksimal 5.000 nilai).');
            }
            foreach ($params as $p) {
                if ($p !== null && ! is_scalar($p)) {
                    return Response::error('Setiap elemen params harus berupa nilai skalar atau null.');
                }
            }

            $limit = max(1, min(self::MAX_LIMIT, (int) ($request->get('limit') ?? self::DEFAULT_LIMIT)));
            $offset = max(0, (int) ($request->get('offset') ?? 0));

            // Buang titik koma di ujung agar aman dibungkus subquery pagination.
            $cleanRaw = rtrim($rawSql, " \t\n\r\0\x0B;");
            if (! SqliteSql::hasBalancedParentheses($cleanRaw)) {
                McpAudit::record('query_lead_readonly', $args, $started, null, 'rejected: unbalanced parentheses');

                return Response::error('Tanda kurung di query tidak seimbang.');
            }
            [$preparedSql, $preparedParams] = SqliteSql::prepare($cleanRaw, $params);

            // Baris baru sebelum ')' memastikan komentar '--' di akhir query tidak menutup LIMIT/OFFSET.
            $wrappedSql = "SELECT * FROM (\n{$preparedSql}\n) AS _mcp_q LIMIT ? OFFSET ?";
            $rows = ReadOnlyDb::select($wrappedSql, [...$preparedParams, $limit + 1, $offset]);

            $truncated = count($rows) > $limit;
            if ($truncated) {
                $rows = array_slice($rows, 0, $limit);
            }

            McpAudit::record('query_lead_readonly', $args, $started, count($rows));

            return Response::json([
                'row_count' => count($rows),
                'limit' => $limit,
                'offset' => $offset,
                'truncated' => $truncated,
                'next_offset' => $truncated ? $offset + $limit : null,
                'rows' => $rows,
            ]);
        } catch (\Throwable $e) {
            McpAudit::record('query_lead_readonly', $args, $started, null, $e->getMessage());

            return Response::error('Query gagal: '.($e instanceof \PDOException ? ReadOnlyDb::pgMessage($e) : $e->getMessage()));
        }
    }

    /** @return array<string, Type> */
    public function schema(JsonSchema $schema): array
    {
        return [
            'sql' => $schema->string()->description('Satu query SELECT atau WITH (dialek PostgreSQL atau SQLite Lead).')->required(),
            'params' => $schema->array()->description('Parameter opsional untuk placeholder ? di query.'),
            'limit' => $schema->integer()->description('Maksimal baris yang dikembalikan, 1–2000 (default: 200).'),
            'offset' => $schema->integer()->description('Offset baris untuk pagination (default: 0).'),
        ];
    }
}
