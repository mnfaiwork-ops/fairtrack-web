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

#[Name('manage_pos_bundles')]
#[Description('Tambah, ubah, atau nonaktifkan paket bundle POS (SKU, kategori/campaign, gambar opsional, 7 tingkat harga display/end_user/level_1..level_5, dan daftar produk penyusun). Field opsional yang tidak dikirim saat update mempertahankan nilai lama. Tanpa apply=true hanya pratinjau.')]
#[IsIdempotent]
class ManagePosBundlesTool extends WriteTool
{
    protected function toolName(): string
    {
        return 'manage_pos_bundles';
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
            'products' => ['sometimes', 'array', 'min:1', 'max:50'],
            'products.*.product_name' => ['required_with:products', 'string', 'max:500'],
            'products.*.qty' => ['required_with:products', 'integer', 'min:1'],
        ];
        foreach (PosController::PRICE_FIELDS as $f) {
            $rules[$f] = ['nullable', 'numeric', 'min:0'];
        }
        $errors = McpWrite::validateItems($items, $rules);
        if ($errors) {
            return Response::error(implode("\n", $errors));
        }

        $productsByBrand = [];
        $bundlesByBrand = [];
        $existingBundleItems = [];
        foreach (McpWrite::BRANDS as $b) {
            $productsByBrand[$b] = DB::table('products')->where('brand', $b)->orderBy('id')->get(['id', 'name'])
                ->mapWithKeys(fn ($p) => [mb_strtolower(trim($p->name)) => $p]);
            $bundles = DB::table('bundles')->where('brand', $b)->orderBy('id')->get();
            $bundlesByBrand[$b] = $bundles->mapWithKeys(fn ($x) => [mb_strtolower(trim($x->name)) => $x]);
            if ($bundles->isNotEmpty()) {
                $bi = DB::table('bundle_items as bi')->join('products as p', 'p.id', '=', 'bi.product_id')
                    ->whereIn('bi.bundle_id', $bundles->pluck('id'))->orderBy('bi.id')
                    ->get(['bi.bundle_id', 'bi.product_id', 'p.name as product_name', 'bi.qty'])
                    ->groupBy('bundle_id');
                foreach ($bi as $bid => $rows) {
                    $existingBundleItems[$bid] = $rows->map(fn ($r) => [
                        'product_id' => (int) $r->product_id,
                        'product_name' => $r->product_name,
                        'qty' => (int) $r->qty,
                    ])->values()->all();
                }
            }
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
                $warnings[] = "Bundle {$name} ({$brand}) muncul lebih dari sekali; baris terakhir yang dipakai.";
            }
            $seen[$key] = true;

            $old = $bundlesByBrand[$brand][$norm] ?? null;
            $oldItems = $old ? ($existingBundleItems[$old->id] ?? []) : [];
            $before = $old ? $this->snapshot($old, $oldItems) : null;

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
                'products' => [],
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

            $resolvedItems = null;
            if (array_key_exists('products', $item)) {
                $resolvedItems = [];
                $missing = [];
                foreach ($item['products'] as $pi) {
                    $pNorm = mb_strtolower(trim($pi['product_name']));
                    $found = $productsByBrand[$brand][$pNorm] ?? null;
                    if (! $found) {
                        $missing[] = $pi['product_name'];
                    } else {
                        $resolvedItems[] = ['product_id' => (int) $found->id, 'product_name' => $found->name, 'qty' => (int) $pi['qty']];
                    }
                }
                if ($missing) {
                    return Response::error("Bundle {$name} ({$brand}): produk tidak ditemukan di katalog: ".implode(', ', $missing));
                }
                $after['products'] = array_map(fn ($r) => ['product_name' => $r['product_name'], 'qty' => $r['qty']], $resolvedItems);
            } elseif ($old === null) {
                return Response::error("Bundle baru {$name} ({$brand}) wajib menyertakan daftar products.");
            }

            $totalPrice = $this->resolveTotal($after);
            if ($after['is_active'] && $totalPrice <= 0) {
                return Response::error("Bundle {$name} ({$brand}) wajib memiliki minimal satu harga > 0.");
            }

            $action = $before === null ? 'baru' : ($before == $after ? 'sama' : 'ubah');
            $changes[$key] = compact('brand', 'name', 'action', 'before', 'after');
            $ops[$key] = [
                'id' => $old?->id,
                'brand' => $brand,
                'name' => $name,
                'total_price' => $totalPrice,
                'data' => collect($after)->except('products')->all(),
                'items' => $resolvedItems,
            ];
        }

        if ($apply) {
            DB::transaction(function () use ($ops) {
                foreach ($ops as $op) {
                    $payload = [
                        ...$op['data'],
                        'name' => $op['name'],
                        'total_price' => $op['total_price'],
                        'updated_at' => now(),
                        'updated_by' => 'mcp:owner',
                    ];
                    if ($op['id'] !== null) {
                        $id = $op['id'];
                        DB::table('bundles')->where('id', $id)->update($payload);
                    } else {
                        $id = DB::table('bundles')->insertGetId([...$payload, 'brand' => $op['brand']]);
                    }
                    if ($op['items'] !== null) {
                        DB::table('bundle_items')->where('bundle_id', $id)->delete();
                        DB::table('bundle_items')->insert(array_map(
                            fn ($i) => ['bundle_id' => $id, 'product_id' => $i['product_id'], 'qty' => $i['qty']],
                            $op['items'],
                        ));
                    }
                }
            });
            PosController::forgetCatalogCache();
        }

        return McpWrite::result($apply, array_values($changes), $warnings);
    }

    private function snapshot(object $b, array $items): array
    {
        $out = [
            'sku' => $b->sku ?? null,
            'category' => $b->category ?? null,
            'image_path' => $b->image_path ?? null,
        ];
        foreach (PosController::PRICE_FIELDS as $pf) {
            $v = $b->{$pf} ?? null;
            $out[$pf] = $v === null ? null : (float) $v;
        }
        if ($out['end_user_price'] === null && $b->total_price > 0) {
            $out['end_user_price'] = (float) $b->total_price;
        }
        $out['is_active'] = (bool) $b->is_active;
        $out['products'] = array_map(fn ($r) => ['product_name' => $r['product_name'], 'qty' => $r['qty']], $items);

        return $out;
    }

    private function resolveTotal(array $after): float
    {
        foreach (['end_user_price', 'level_1', 'display_price', 'level_2', 'level_3', 'level_4', 'level_5'] as $k) {
            if (($after[$k] ?? null) !== null && (float) $after[$k] > 0) {
                return (float) $after[$k];
            }
        }

        return 0.0;
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'items' => $schema->array()->items($schema->object([
                'brand' => $schema->string()->enum(McpWrite::BRANDS)->required(),
                'name' => $schema->string()->required()->description('Nama paket bundle (kunci unik per brand).'),
                'sku' => $schema->string()->description('Kode SKU bundle, misal BND-RC-1.'),
                'category' => $schema->string()->description('Nama campaign atau kategori bundle, misal Reglow Cuantik, Gebyar Des.'),
                'image_path' => $schema->string()->description('Path lokal gambar WebP custom di bawah /images/pos/ (opsional; jika kosong UI otomatis membuat kolase dari foto SKU).'),
                'display_price' => $schema->number()->min(0),
                'end_user_price' => $schema->number()->min(0),
                'level_1' => $schema->number()->min(0),
                'level_2' => $schema->number()->min(0),
                'level_3' => $schema->number()->min(0),
                'level_4' => $schema->number()->min(0),
                'level_5' => $schema->number()->min(0),
                'is_active' => $schema->boolean()->description('false untuk menonaktifkan bundle dari POS.'),
                'products' => $schema->array()->items($schema->object([
                    'product_name' => $schema->string()->required(),
                    'qty' => $schema->integer()->min(1)->required(),
                ]))->description('Isi produk penyusun bundle (wajib saat membuat bundle baru; opsional saat hanya ubah harga/campaign).'),
            ]))->min(1)->max(200)->required(),
            'apply' => $schema->boolean()->description('false/kosong = pratinjau. true = simpan, hanya setelah pengguna setuju.'),
        ];
    }
}
