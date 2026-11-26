<?php

namespace App\Mcp\Tools\Read;

use App\Mcp\Support\McpAudit;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Support\Facades\DB;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tool;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

/**
 * Daftar akun untuk persiapan setup lewat MCP. Tabel users ditolak untuk role fairtrack_lead_ro,
 * jadi tool ini membaca lewat koneksi utama, hanya SELECT kolom non-rahasia.
 */
#[Name('list_accounts')]
#[Description('Daftar akun FairTrack (username, nama tampilan, role, brand CS, aktif, wajib ganti password, login terakhir) plus jumlah order 90 hari terakhir yang terhubung ke tiap akun CS lewat nama/alias. Tanpa password.')]
#[IsReadOnly]
class ListAccountsTool extends Tool
{
    public function handle(Request $request): Response
    {
        $started = microtime(true);
        $rows = DB::select(
            "SELECT u.username, u.display_name, u.role, u.brand_scope, u.is_active, u.must_change_password,
                    u.last_login_at,
                    CASE WHEN u.role = 'cs' THEN (
                        SELECT count(*) FROM orders o
                         WHERE o.order_at >= now() - interval '90 days'
                           AND lower(trim(o.cs_retention_name)) IN (
                               SELECT lower(trim(COALESCE(u.display_name, u.username)))
                               UNION SELECT lower(trim(a.alias)) FROM cs_alias a
                                WHERE a.cs_name = COALESCE(u.display_name, u.username))
                           AND (u.brand_scope IS NULL OR o.brand = u.brand_scope)
                    ) END AS linked_orders_90d
               FROM users u
              ORDER BY u.role, u.username"
        );
        $aliases = DB::table('cs_alias')->orderBy('cs_name')->get(['id', 'cs_name', 'alias']);
        McpAudit::record('list_accounts', [], $started, count($rows));

        return Response::json([
            'accounts' => array_map(fn ($r) => (array) $r, $rows),
            'cs_alias' => $aliases->map(fn ($a) => (array) $a)->all(),
        ]);
    }

    public function schema(JsonSchema $schema): array
    {
        return [];
    }
}
