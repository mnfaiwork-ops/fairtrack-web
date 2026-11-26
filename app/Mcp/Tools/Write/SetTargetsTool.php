<?php

namespace App\Mcp\Tools\Write;

use App\Mcp\Support\McpWrite;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsIdempotent;

#[Name('set_targets')]
#[Description('Isi, ubah, atau hapus target bulanan: target GMV per brand (kind=gmv) dan target per CS (kind=cs, wajib cs_name sama persis dengan nama CS retensi). amount null = hapus target. Maks 500 baris. Tanpa apply=true hanya pratinjau.')]
#[IsIdempotent]
class SetTargetsTool extends WriteTool
{
    protected function toolName(): string
    {
        return 'set_targets';
    }

    protected function run(Request $request, bool $apply): Response
    {
        $items = array_values((array) ($request->get('items') ?? []));
        if ($items === [] || count($items) > 500) {
            return Response::error('items wajib berisi 1 sampai 500 baris.');
        }
        $errors = McpWrite::validateItems($items, [
            'kind' => ['required', Rule::in(['gmv', 'cs'])],
            'brand' => ['required', Rule::in(McpWrite::BRANDS)],
            'month' => ['required', 'regex:/^\d{4}-(0[1-9]|1[0-2])$/'],
            'cs_name' => ['required_if:kind,cs', 'nullable', 'string', 'max:200'],
            'amount' => ['present', 'nullable', 'numeric', 'min:0'],
        ]);
        if ($errors) {
            return Response::error(implode("\n", $errors));
        }

        $known = null;
        $changes = [];
        $warnings = [];
        $ops = [];
        foreach ($items as $item) {
            $table = $item['kind'] === 'gmv' ? 'gmv_targets' : 'cs_targets';
            $key = ['brand' => $item['brand'], 'month' => $item['month']];
            if ($item['kind'] === 'cs') {
                $key['cs_name'] = trim($item['cs_name']);
                $known ??= McpWrite::knownCsNames();
                if (! in_array(mb_strtolower($key['cs_name']), $known, true)) {
                    $warnings[] = "Nama CS \"{$key['cs_name']}\" tidak cocok dengan akun CS, alias, atau CS retensi di order 180 hari terakhir. Cek ejaan.";
                }
            }
            $amount = $item['amount'] === null ? null : (float) $item['amount'];
            $old = DB::table($table)->where($key)->value('amount');
            $before = $old === null ? null : (float) $old;
            $action = match (true) {
                $amount === null && $before === null => 'sama',
                $amount === null => 'hapus',
                $before === null => 'baru',
                $before === $amount => 'sama',
                default => 'ubah',
            };
            $changes[] = ['kind' => $item['kind'], ...$key, 'action' => $action, 'before' => $before, 'after' => $amount];
            $ops[] = [$table, $key, $amount];
        }

        if ($apply) {
            DB::transaction(function () use ($ops) {
                foreach ($ops as [$table, $key, $amount]) {
                    if ($amount === null) {
                        DB::table($table)->where($key)->delete();
                    } else {
                        DB::table($table)->upsert([[...$key, 'amount' => $amount, 'updated_at' => now()]], array_keys($key), ['amount', 'updated_at']);
                    }
                }
            });
        }

        return McpWrite::result($apply, $changes, array_values(array_unique($warnings)));
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'items' => $schema->array()->items($schema->object([
                'kind' => $schema->string()->enum(['gmv', 'cs'])->required()->description('gmv = target GMV brand; cs = target per CS.'),
                'brand' => $schema->string()->enum(McpWrite::BRANDS)->required(),
                'month' => $schema->string()->required()->description('Format YYYY-MM.'),
                'cs_name' => $schema->string()->description('Wajib untuk kind=cs.'),
                'amount' => $schema->number()->nullable()->required()->description('Target Rp. null = hapus target.'),
            ]))->min(1)->max(500)->required(),
            'apply' => $schema->boolean()->description('false/kosong = pratinjau. true = simpan, hanya setelah pengguna setuju.'),
        ];
    }
}
