<?php

namespace App\Mcp\Tools\Write;

use App\DeadCustomer\UnreadStreak;
use App\Mcp\Support\McpWrite;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;

#[Name('flag_dead_customers')]
#[Description('Tandai banyak customer sekaligus sebagai Dead Customer (kategori nggak_ada_respon, status belum_ditindak) dari saran get_dead_customer_suggestions. Setiap ID dicek ulang: yang tidak lagi memenuhi aturan 8+ broadcast tidak dibaca ditolak dan dilaporkan. Customer yang sudah dead tidak diubah. Tanpa apply=true hanya pratinjau.')]
class FlagDeadCustomersTool extends WriteTool
{
    private const MAX_IDS = 2000;

    private const MAX_SAMPLE_IDS = 20;

    protected function writeScope(): ?string
    {
        return McpWrite::SCOPE_TODO;
    }

    protected function toolName(): string
    {
        return 'flag_dead_customers';
    }

    protected function run(Request $request, bool $apply): Response
    {
        $input = ['customer_ids' => $request->get('customer_ids')];
        $v = Validator::make($input, [
            'customer_ids' => ['required', 'array', 'min:1', 'max:'.self::MAX_IDS],
            'customer_ids.*' => ['integer', 'min:1'],
        ]);
        if ($v->fails()) {
            return Response::error(implode("\n", array_slice($v->errors()->all(), 0, 20)));
        }
        $ids = array_values(array_unique(array_map('intval', $input['customer_ids'])));

        [$sql, $params] = UnreadStreak::sql('all', UnreadStreak::MIN_UNREAD, $ids);
        $rows = collect(DB::select($sql, $params))->keyBy('customer_id');

        $user = McpWrite::user();
        $rejected = [];
        $reject = function (string $reason, int $id) use (&$rejected): void {
            $rejected[$reason] ??= ['count' => 0, 'sample_customer_ids' => []];
            $rejected[$reason]['count']++;
            if (count($rejected[$reason]['sample_customer_ids']) < self::MAX_SAMPLE_IDS) {
                $rejected[$reason]['sample_customer_ids'][] = $id;
            }
        };

        $toFlag = [];
        foreach ($ids as $id) {
            $row = $rows->get($id);
            if ($row === null) {
                $reject('tidak_memenuhi', $id);
            } elseif ($row->gugur !== null) {
                $reject($row->gugur, $id);
            } elseif (McpWrite::brandDenied((string) $row->brand) !== null) {
                $reject('beda_brand', $id);
            } else {
                $toFlag[] = $row;
            }
        }

        $result = [
            'apply' => $apply,
            'diminta' => count($ids),
            $apply ? 'ditandai' : 'akan_ditandai' => count($toFlag),
            'ditolak' => $rejected,
            'contoh' => array_map(fn ($r) => [
                'customer_id' => (int) $r->customer_id,
                'customer_name' => $r->customer_name,
                'brand' => $r->brand,
                'rfm_segment' => $r->rfm_segment,
                'note' => UnreadStreak::note((int) $r->unread_run, (string) $r->run_start),
            ], array_slice($toFlag, 0, 5)),
        ];

        if ($apply && $toFlag) {
            $now = now();
            $flaggedBy = 'MCP: '.($user?->display_name ?: $user?->username ?: 'agent');
            $inserted = 0;
            DB::transaction(function () use ($toFlag, $now, $flaggedBy, $user, &$inserted) {
                foreach (array_chunk($toFlag, 500) as $chunk) {
                    $inserted += DB::table('dead_customers')->insertOrIgnore(array_map(fn ($r) => [
                        'customer_id' => (int) $r->customer_id,
                        'category' => UnreadStreak::CATEGORY,
                        'custom_reason' => null,
                        'note' => UnreadStreak::note((int) $r->unread_run, (string) $r->run_start),
                        'status' => 'belum_ditindak',
                        'flagged_by' => $flaggedBy,
                        'flagged_at' => $now,
                        'updated_at' => $now,
                        'updated_by' => $user?->id,
                    ], $chunk));
                }
            });
            $result['ditandai'] = $inserted;
        }

        return Response::json($result);
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'customer_ids' => $schema->array()->items($schema->integer())->min(1)->max(self::MAX_IDS)->required()
                ->description('ID customer dari get_dead_customer_suggestions (maks 2000).'),
            'apply' => $schema->boolean()->description('false/kosong = pratinjau. true = simpan, hanya setelah pengguna setuju.'),
        ];
    }
}
