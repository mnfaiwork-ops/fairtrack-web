<?php

namespace App\Mcp\Tools\Write;

use App\Http\Controllers\PosController;
use App\Mcp\Support\McpWrite;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsIdempotent;

#[Name('manage_pos_products')]
#[Description('Tambah, ubah, atau nonaktifkan produk POS (SKU, kategori, gambar, dan 7 tingkat harga: display_price, end_user_price, level_1..level_5). Field yang tidak dikirim saat update mempertahankan nilai lama. Tanpa apply=true hanya pratinjau.')]
#[IsIdempotent]
class ManagePosProductsTool extends WriteTool
{
    protected function toolName(): string
    {
        return 'manage_pos_products';
    }

    protected function run(Request $request, bool $apply): Response
    {
        $items = array_values((array) ($request->get('items') ?? []));
        if ($items === [] || count($items) > 200) {
            return Response::error('items wajib berisi 1 sampai 200 baris.');
        }

        $rules = [
            'brand' => ['required', Rule::in(McpWrite::BRANDS)],
            'name' => ['required', 'string', 'max:500'],
            'sku' => ['nullable', 'string', 'max:120'],
            'category' => ['nullable', 'string', 'max:120'],
            'image_path' => ['nullable', 'string', 'max:500'],
            'is_active' => ['sometimes', 'boolean'],
        ];
        foreach (PosController::PRICE_FIELDS as $f) {
            $rules[$f] = ['nullable', 'numeric', 'min:0'];
        }
        $errors = McpWrite::validateItems($items, $rules);
        if ($errors) {
            return Response::error(implode("\n", $errors));
        }

        $existingByBrand = [];
        foreach (McpWrite::BRANDS as $b) {
            $existingByBrand[$b] = DB::table('products')->where('brand', $b)->orderBy('id')->get()
                ->mapWithKeys(fn ($p) => [mb_strtolower(trim($p->name)) => $p]);
        }

        $changes = [];
        $warnings = [];
        $ops = [];
        $seen = [];

        foreach ($items as $item) {
            $brand = $item['brand'];
            $name = trim($item['name']);
            $norm = mb_strtolower($name);
            $key = $brand.'|'.$norm;
            if (isset($seen[$key])) {
                $warnings[] = "Produk {$name} ({$brand}) muncul lebih dari sekali; baris terakhir yang dipakai.";
            }
            $seen[$key] = true;

            $old = $existingByBrand[$brand][$norm] ?? null;
            $before = $old ? $this->snapshot($old) : null;

            $after = $before ?? [
                'sku' => null,
                'category' => null,
                'image_path' => null,
                'display_price' => null,
                'end_user_price' => null,
                'level_1' => null,
                'level_2' => null,
                'level_3' => null,
                'level_4' => null,
                'level_5' => null,
                'is_active' => true,
            ];

            foreach (['sku', 'category'] as $textField) {
                if (array_key_exists($textField, $item)) {
                    $v = $item[$textField] === null ? null : trim((string) $item[$textField]);
                    $after[$textField] = $v === '' ? null : $v;
                }
            }
            if (array_key_exists('image_path', $item)) {
                $img = $item['image_path'] === null ? null : trim((string) $item['image_path']);
                if ($img !== null && $img !== '' && (! str_starts_with($img, '/images/pos/') || str_contains($img, '..'))) {
                    return Response::error("image_path tidak valid untuk {$name}: harus diawali /images/pos/.");
                }
                $after['image_path'] = ($img === '' || $img === null) ? null : $img;
            }
            foreach (PosController::PRICE_FIELDS as $pf) {
                if (array_key_exists($pf, $item)) {
                    $after[$pf] = $item[$pf] === null ? null : (float) $item[$pf];
                }
            }
            if (array_key_exists('is_active', $item)) {
                $after['is_active'] = (bool) $item['is_active'];
            } elseif ($old && ! $old->is_active) {
                $after['is_active'] = true;
            }

            $action = $before === null ? 'baru' : ($before == $after ? 'sama' : 'ubah');
            $changes[$key] = compact('brand', 'name', 'action', 'before', 'after');
            $ops[$key] = ['id' => $old?->id, 'brand' => $brand, 'name' => $name, 'data' => $after];
        }

        if ($apply) {
            DB::transaction(function () use ($ops) {
                foreach ($ops as $op) {
                    $payload = [
                        ...$op['data'],
                        'name' => $op['name'],
                        'updated_at' => now(),
                        'updated_by' => 'mcp:owner',
                    ];
                    if ($op['id'] !== null) {
                        DB::table('products')->where('id', $op['id'])->update($payload);
                    } else {
                        DB::table('products')->insert([...$payload, 'brand' => $op['brand']]);
                    }
                }
            });
            PosController::forgetCatalogCache();
        }

        return McpWrite::result($apply, array_values($changes), $warnings);
    }

    private function snapshot(object $p): array
    {
        $out = [
            'sku' => $p->sku ?? null,
            'category' => $p->category ?? null,
            'image_path' => $p->image_path ?? null,
        ];
        foreach (PosController::PRICE_FIELDS as $pf) {
            $out[$pf] = $p->{$pf} === null ? null : (float) $p->{$pf};
        }
        $out['is_active'] = (bool) $p->is_active;

        return $out;
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'items' => $schema->array()->items($schema->object([
                'brand' => $schema->string()->enum(McpWrite::BRANDS)->required(),
                'name' => $schema->string()->required()->description('Nama produk (kunci unik per brand).'),
                'sku' => $schema->string()->description('Kode SKU produk, misal AM-NGS-20.'),
                'category' => $schema->string()->description('Kategori produk, misal Serum, Moisturizer, Sunscreen.'),
                'image_path' => $schema->string()->description('Path lokal gambar WebP di bawah /images/pos/.'),
                'display_price' => $schema->number()->min(0),
                'end_user_price' => $schema->number()->min(0),
                'level_1' => $schema->number()->min(0),
                'level_2' => $schema->number()->min(0),
                'level_3' => $schema->number()->min(0),
                'level_4' => $schema->number()->min(0),
                'level_5' => $schema->number()->min(0),
                'is_active' => $schema->boolean()->description('false untuk menonaktifkan produk dari POS.'),
            ]))->min(1)->max(200)->required(),
            'apply' => $schema->boolean()->description('false/kosong = pratinjau. true = simpan, hanya setelah pengguna setuju.'),
        ];
    }
}
