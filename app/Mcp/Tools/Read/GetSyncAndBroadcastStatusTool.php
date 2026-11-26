<?php

namespace App\Mcp\Tools\Read;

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

#[Name('get_sync_and_broadcast_status')]
#[Description('Cek status sinkronisasi Soscom terakhir (sync_runs) serta ringkasan broadcast terbaru dari Kirimdev dan Everpro per brand.')]
#[IsReadOnly]
class GetSyncAndBroadcastStatusTool extends Tool
{
    public function handle(Request $request): Response
    {
        $started = microtime(true);
        $args = $request->all();

        try {
            $brand = mb_strtolower(trim((string) ($request->get('brand') ?: 'all')));
            if (! in_array($brand, ['amura', 'reglow', 'all'], true)) {
                return Response::error("Parameter brand harus 'amura', 'reglow', atau 'all'.");
            }

            $params = [];
            $brandWhere = '';
            if ($brand !== 'all') {
                $brandWhere = ' WHERE brand = ?';
                $params[] = $brand;
            }

            $syncRuns = ReadOnlyDb::select(
                "SELECT id, brand, layer, start_date, end_date, status, rows_fetched, rows_upserted, error, started_at, finished_at
                   FROM sync_runs{$brandWhere}
                  ORDER BY id DESC
                  LIMIT 10",
                $params
            );

            $kirimdev = ReadOnlyDb::select(
                "SELECT id, brand, name, status, phone_number, template_name, total_count, sent_count, failed_count, scheduled_at, created_at
                   FROM kirimdev_broadcasts{$brandWhere}
                  ORDER BY created_at DESC NULLS LAST, id DESC
                  LIMIT 10",
                $params
            );

            $everpro = ReadOnlyDb::select(
                "SELECT brand,
                        COALESCE(NULLIF(trim(blast_status), ''), '(unknown)') AS blast_status,
                        COUNT(*)::int AS total_rows,
                        MAX(created_at_wib) AS latest_at_wib
                   FROM everpro_blasts{$brandWhere}
                  GROUP BY brand, 2
                  ORDER BY brand, total_rows DESC",
                $params
            );

            McpAudit::record('get_sync_and_broadcast_status', $args, $started, count($syncRuns) + count($kirimdev) + count($everpro));

            return Response::json([
                'brand' => $brand,
                'recent_sync_runs' => $syncRuns,
                'recent_kirimdev_broadcasts' => $kirimdev,
                'everpro_blast_summary' => $everpro,
            ]);
        } catch (\Throwable $e) {
            McpAudit::record('get_sync_and_broadcast_status', $args, $started, null, $e->getMessage());

            return Response::error('Gagal mengambil status sync & broadcast: '.($e instanceof \PDOException ? ReadOnlyDb::pgMessage($e) : $e->getMessage()));
        }
    }

    /** @return array<string, Type> */
    public function schema(JsonSchema $schema): array
    {
        return [
            'brand' => $schema->string()->enum(['amura', 'reglow', 'all'])->description('Filter brand: amura, reglow, atau all (default: all).'),
        ];
    }
}
