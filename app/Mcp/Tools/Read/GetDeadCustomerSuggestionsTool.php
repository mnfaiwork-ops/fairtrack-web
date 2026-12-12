<?php

namespace App\Mcp\Tools\Read;

use App\DeadCustomer\UnreadStreak;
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

#[Name('get_dead_customer_suggestions')]
#[Description('Saran Dead Customer: customer dengan minimal 8 broadcast berturut-turut tidak dibaca (Everpro + template Kirimdev), tanpa order sah atau balasan Kirimdev sejak rentetan dimulai, tanpa order sah 60 hari, dan belum di dead_customers. Panggil saat menyusun broadcast harian atau To Do, tunjukkan ringkasan ke pengguna, dan tandai lewat flag_dead_customers hanya setelah pengguna setuju.')]
#[IsReadOnly]
class GetDeadCustomerSuggestionsTool extends Tool
{
    private const MAX_LIMIT = 2000;

    public function handle(Request $request): Response
    {
        $started = microtime(true);
        $args = $request->all();

        try {
            $brand = mb_strtolower(trim((string) ($request->get('brand') ?: 'all')));
            if (! in_array($brand, ['amura', 'reglow', 'all'], true)) {
                return Response::error("Parameter brand harus 'amura', 'reglow', atau 'all'.");
            }
            $min = (int) ($request->get('min_unread') ?? UnreadStreak::MIN_UNREAD);
            if ($min < UnreadStreak::MIN_UNREAD) {
                return Response::error('min_unread minimal '.UnreadStreak::MIN_UNREAD.'.');
            }
            $limit = max(1, min(self::MAX_LIMIT, (int) ($request->get('limit') ?? 500)));

            [$sql, $params] = UnreadStreak::sql($brand, $min);
            $rows = ReadOnlyDb::select($sql, $params);

            $candidates = [];
            $perSegment = [];
            $gugur = array_fill_keys(UnreadStreak::REASONS, 0);
            foreach ($rows as $row) {
                if ($row['gugur'] !== null) {
                    $gugur[$row['gugur']]++;

                    continue;
                }
                $segment = $row['rfm_segment'] ?? '(kosong)';
                $perSegment[$segment] = ($perSegment[$segment] ?? 0) + 1;
                unset($row['gugur']);
                $candidates[] = $row;
            }
            arsort($perSegment);

            McpAudit::record('get_dead_customer_suggestions', $args, $started, count($candidates));

            return Response::json([
                'brand' => $brand,
                'min_unread' => $min,
                'summary' => [
                    'total_kandidat' => count($candidates),
                    'per_segmen' => $perSegment,
                    'gugur' => $gugur,
                ],
                'returned' => min($limit, count($candidates)),
                'candidates' => array_slice($candidates, 0, $limit),
                'next_step' => 'Tunjukkan ringkasan dan beberapa contoh ke pengguna. Kalau setuju, panggil flag_dead_customers dengan customer_ids (pratinjau dulu, lalu apply=true).',
            ]);
        } catch (\Throwable $e) {
            McpAudit::record('get_dead_customer_suggestions', $args, $started, null, $e->getMessage());

            return Response::error('Gagal mengambil saran dead customer: '.($e instanceof \PDOException ? ReadOnlyDb::pgMessage($e) : $e->getMessage()));
        }
    }

    /** @return array<string, Type> */
    public function schema(JsonSchema $schema): array
    {
        return [
            'brand' => $schema->string()->enum(['amura', 'reglow', 'all'])->description('Filter brand: amura, reglow, atau all (default: all).'),
            'min_unread' => $schema->integer()->min(UnreadStreak::MIN_UNREAD)->description('Minimal broadcast berturut-turut tidak dibaca (default dan minimal 8).'),
            'limit' => $schema->integer()->min(1)->max(self::MAX_LIMIT)->description('Maks kandidat yang dikembalikan (default 500, maks 2000). Ringkasan tetap menghitung semua.'),
        ];
    }
}
