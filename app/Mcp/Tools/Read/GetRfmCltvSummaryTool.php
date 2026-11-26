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

#[Name('get_rfm_cltv_summary')]
#[Description('Ringkasan distribusi segmen RFM (customers.rfm_segment) dan status CLTV (customer_cltv.status, rata-rata CLTV 12 bulan & total spend) per brand.')]
#[IsReadOnly]
class GetRfmCltvSummaryTool extends Tool
{
    public function handle(Request $request): Response
    {
        $started = microtime(true);
        $args = $request->all();

        try {
            $brand = mb_strtolower(trim((string) $request->get('brand')));
            if (! in_array($brand, ['amura', 'reglow'], true)) {
                return Response::error("Parameter brand wajib 'amura' atau 'reglow'.");
            }

            $rfmRows = ReadOnlyDb::select(
                "SELECT COALESCE(NULLIF(trim(rfm_segment), ''), '(unclassified)') AS segment,
                        COUNT(*)::int AS customer_count,
                        COALESCE(SUM(total_spend), 0)::float AS total_spend,
                        COALESCE(AVG(total_orders), 0)::float AS avg_orders
                   FROM customers
                  WHERE brand = ?
                  GROUP BY 1
                  ORDER BY customer_count DESC",
                [$brand]
            );

            $cltvRows = ReadOnlyDb::select(
                "SELECT COALESCE(NULLIF(trim(status), ''), '(unknown)') AS status,
                        COUNT(*)::int AS customer_count,
                        COALESCE(AVG(cltv_12m), 0)::float AS avg_cltv_12m,
                        COALESCE(SUM(cltv_to_date), 0)::float AS sum_cltv_to_date,
                        COALESCE(AVG(aov), 0)::float AS avg_aov,
                        MAX(as_of) AS as_of
                   FROM customer_cltv
                  WHERE brand = ?
                  GROUP BY 1
                  ORDER BY customer_count DESC",
                [$brand]
            );

            $rfm = array_map(fn (array $r) => [
                'segment' => $r['segment'],
                'customer_count' => (int) $r['customer_count'],
                'total_spend' => round((float) $r['total_spend'], 2),
                'avg_orders' => round((float) $r['avg_orders'], 2),
            ], $rfmRows);

            $cltv = array_map(fn (array $r) => [
                'status' => $r['status'],
                'customer_count' => (int) $r['customer_count'],
                'avg_cltv_12m' => round((float) $r['avg_cltv_12m'], 2),
                'sum_cltv_to_date' => round((float) $r['sum_cltv_to_date'], 2),
                'avg_aov' => round((float) $r['avg_aov'], 2),
                'as_of' => $r['as_of'],
            ], $cltvRows);

            McpAudit::record('get_rfm_cltv_summary', $args, $started, count($rfm) + count($cltv));

            return Response::json([
                'brand' => $brand,
                'rfm_segments' => $rfm,
                'cltv_statuses' => $cltv,
            ]);
        } catch (\Throwable $e) {
            McpAudit::record('get_rfm_cltv_summary', $args, $started, null, $e->getMessage());

            return Response::error('Gagal mengambil ringkasan RFM/CLTV: '.($e instanceof \PDOException ? ReadOnlyDb::pgMessage($e) : $e->getMessage()));
        }
    }

    /** @return array<string, Type> */
    public function schema(JsonSchema $schema): array
    {
        return [
            'brand' => $schema->string()->enum(['amura', 'reglow'])->description('Brand wajib: amura atau reglow.')->required(),
        ];
    }
}
