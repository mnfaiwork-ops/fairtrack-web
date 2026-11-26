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

#[Name('set_sku_prices')]
#[Description('Isi atau ubah harga end user per SKU (baris dasar, sama dengan Pengaturan > Harga SKU). Maks 500 baris. Tanpa apply=true hanya pratinjau sebelum/sesudah. Gift otomatis harga 0.')]
#[IsIdempotent]
class SetSkuPricesTool extends WriteTool
{
    private const BASE = '2000-01-01';

    protected function toolName(): string
    {
        return 'set_sku_prices';
    }

    protected function run(Request $request, bool $apply): Response
    {
        $items = array_values((array) ($request->get('items') ?? []));
        if ($items === [] || count($items) > 500) {
            return Response::error('items wajib berisi 1 sampai 500 baris.');
        }
        $errors = McpWrite::validateItems($items, [
            'brand' => ['required', Rule::in(McpWrite::BRANDS)],
            'sku' => ['required', 'string', 'max:200'],
            'product_name' => ['nullable', 'string', 'max:500'],
            'price' => ['required', 'numeric', 'min:0'],
            'is_gift' => ['sometimes', 'boolean'],
        ]);
        if ($errors) {
            return Response::error(implode("\n", $errors));
        }

        $changes = [];
        $warnings = [];
        $rows = [];
        $seen = [];
        foreach ($items as $item) {
            $brand = $item['brand'];
            $sku = trim($item['sku']);
            $key = $brand.'|'.mb_strtolower($sku);
            if (isset($seen[$key])) {
                $warnings[] = "SKU {$sku} ({$brand}) muncul lebih dari sekali; baris terakhir yang dipakai.";
            }
            $seen[$key] = true;
            $gift = (bool) ($item['is_gift'] ?? false);
            $after = [
                'product_name' => $item['product_name'] ?? null,
                'end_user_price' => $gift ? 0.0 : (float) $item['price'],
                'is_gift' => $gift,
            ];
            $old = DB::table('sku_prices')->where(['brand' => $brand, 'sku' => $sku, 'valid_from' => self::BASE])
                ->first(['product_name', 'end_user_price', 'is_gift']);
            $before = $old ? ['product_name' => $old->product_name, 'end_user_price' => (float) $old->end_user_price, 'is_gift' => (bool) $old->is_gift] : null;
            $action = $before === null ? 'baru' : ($before == $after ? 'sama' : 'ubah');
            $changes[$key] = compact('brand', 'sku', 'action', 'before', 'after');
            $rows[$key] = ['brand' => $brand, 'sku' => $sku, ...$after, 'valid_from' => self::BASE, 'updated_at' => now()];
        }

        if ($apply) {
            DB::transaction(fn () => DB::table('sku_prices')->upsert(
                array_values($rows), ['brand', 'sku', 'valid_from'], ['product_name', 'end_user_price', 'is_gift', 'updated_at']
            ));
        }

        return McpWrite::result($apply, array_values($changes), $warnings);
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'items' => $schema->array()->items($schema->object([
                'brand' => $schema->string()->enum(McpWrite::BRANDS)->required(),
                'sku' => $schema->string()->required(),
                'product_name' => $schema->string(),
                'price' => $schema->number()->min(0)->required()->description('Harga end user (Rp).'),
                'is_gift' => $schema->boolean()->description('true = gift, harga disimpan 0.'),
            ]))->min(1)->max(500)->required(),
            'apply' => $schema->boolean()->description('false/kosong = pratinjau. true = simpan, hanya setelah pengguna setuju.'),
        ];
    }
}
