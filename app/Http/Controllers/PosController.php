<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Katalog POS (posQueries.ts FT CS). Di web satu katalog per brand dipakai bersama semua CS.
 * Pesanannya sendiri tidak disimpan: POS hanya menyusun teks rincian untuk WhatsApp.
 */
class PosController extends Controller
{
    private const PRICE_FIELDS = ['display_price', 'end_user_price', 'level_1', 'level_2', 'level_3', 'level_4', 'level_5'];

    public function catalog(Request $request): JsonResponse
    {
        $brand = $request->validate(['brand' => ['required', 'in:amura,reglow']])['brand'];

        $products = DB::table('products')->where('brand', $brand)->where('is_active', true)
            ->orderBy('name')->get()->map(fn ($p) => $this->productRow($p));

        $bundles = DB::table('bundles')->where('brand', $brand)->where('is_active', true)->orderBy('name')->get();
        $items = DB::table('bundle_items as bi')->join('products as p', 'p.id', '=', 'bi.product_id')
            ->whereIn('bi.bundle_id', $bundles->pluck('id'))->orderBy('bi.id')
            ->get(['bi.id', 'bi.bundle_id', 'bi.product_id', 'p.name as product_name', 'bi.qty', 'p.display_price'])
            ->groupBy('bundle_id');

        return response()->json([
            'products' => $products,
            'bundles' => $bundles->map(fn ($b) => [
                'id' => (int) $b->id,
                'brand' => $b->brand,
                'name' => $b->name,
                'total_price' => (float) $b->total_price,
                'items' => ($items[$b->id] ?? collect())->map(fn ($i) => [
                    'id' => (int) $i->id,
                    'bundle_id' => (int) $i->bundle_id,
                    'product_id' => (int) $i->product_id,
                    'product_name' => $i->product_name,
                    'qty' => (int) $i->qty,
                    'display_price' => $i->display_price === null ? null : (float) $i->display_price,
                ])->values(),
            ])->values(),
        ]);
    }

    public function storeProduct(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['required', 'in:amura,reglow'],
            'name' => ['required', 'string', 'max:500'],
            ...$this->priceRules(''),
        ]);
        $name = trim($data['name']);
        $existing = $this->productsByName($data['brand'])[$this->normalize($name)] ?? null;
        if ($existing && $existing->is_active) {
            return response()->json(['error' => 'Produk dengan nama ini sudah ada untuk brand ini'], 422);
        }
        $prices = $this->prices($data);
        if ($existing) {
            // Produk yang pernah dihapus dihidupkan lagi; baris lama masih dirujuk isi bundle.
            DB::table('products')->where('id', $existing->id)->update([...$prices, 'name' => $name, 'is_active' => true]);

            return response()->json(['id' => (int) $existing->id], 201);
        }

        return response()->json(['id' => DB::table('products')->insertGetId([...$prices, 'brand' => $data['brand'], 'name' => $name])], 201);
    }

    public function destroyProduct(Request $request, int $product): JsonResponse
    {
        $row = DB::table('products')->where('id', $product)->first(['id', 'brand', 'is_active']);
        abort_unless($row && $row->is_active, 404);
        $this->assertBrand($request, (string) $row->brand);
        DB::table('products')->where('id', $product)->update(['is_active' => false]);

        return response()->json(['ok' => true]);
    }

    public function storeBundle(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['required', 'in:amura,reglow'],
            'name' => ['required', 'string', 'max:500'],
            'total_price' => ['required', 'numeric', 'gt:0'],
            'items' => ['required', 'array', 'min:1', 'max:200'],
            'items.*.product_id' => ['required', 'integer'],
            'items.*.qty' => ['required', 'integer', 'min:1'],
        ]);
        $ids = collect($data['items'])->pluck('product_id')->unique();
        $known = DB::table('products')->where('brand', $data['brand'])->whereIn('id', $ids)->count();
        if ($known !== $ids->count()) {
            return response()->json(['error' => 'Ada produk yang bukan milik brand ini'], 422);
        }

        $id = DB::transaction(function () use ($data) {
            $id = DB::table('bundles')->insertGetId([
                'brand' => $data['brand'], 'name' => trim($data['name']), 'total_price' => $data['total_price'],
            ]);
            $this->insertItems($id, $data['items']);

            return $id;
        });

        return response()->json(['id' => $id], 201);
    }

    public function destroyBundle(Request $request, int $bundle): JsonResponse
    {
        $row = DB::table('bundles')->where('id', $bundle)->first(['id', 'brand', 'is_active']);
        abort_unless($row && $row->is_active, 404);
        $this->assertBrand($request, (string) $row->brand);
        DB::table('bundles')->where('id', $bundle)->update(['is_active' => false]);

        return response()->json(['ok' => true]);
    }

    private function assertBrand(Request $request, string $brand): void
    {
        $user = $request->user();
        if ($user && $user->role === 'cs' && $user->brand_scope !== null && $brand !== $user->brand_scope) {
            abort(403, 'Akun CS hanya untuk brand '.ucfirst($user->brand_scope));
        }
    }

    /**
     * Upload workbook katalog (sudah diurai di browser). Produk dulu: bundle mencari isinya lewat
     * nama produk. Bundle yang isinya tidak ketemu dilewati dan dilaporkan, sisanya tetap masuk.
     */
    public function import(Request $request): JsonResponse
    {
        $data = $request->validate([
            'products' => ['present', 'array'],
            'products.*.brand' => ['required', 'in:amura,reglow'],
            'products.*.rows' => ['present', 'array', 'max:5000'],
            'products.*.rows.*.name' => ['required', 'string', 'max:500'],
            ...$this->priceRules('products.*.rows.*.'),
            'bundles' => ['present', 'array'],
            'bundles.*.brand' => ['required', 'in:amura,reglow'],
            'bundles.*.rows' => ['present', 'array', 'max:5000'],
            'bundles.*.rows.*.name' => ['required', 'string', 'max:500'],
            'bundles.*.rows.*.totalPrice' => ['required', 'numeric', 'gt:0'],
            'bundles.*.rows.*.items' => ['required', 'array', 'min:1', 'max:200'],
            'bundles.*.rows.*.items.*.productName' => ['required', 'string', 'max:500'],
            'bundles.*.rows.*.items.*.qty' => ['required', 'integer', 'min:1'],
        ]);

        return response()->json(DB::transaction(fn () => [
            'products' => array_map(fn ($group) => ['brand' => $group['brand'], ...$this->upsertProducts($group['brand'], $group['rows'])], $data['products']),
            'bundles' => array_map(fn ($group) => ['brand' => $group['brand'], ...$this->upsertBundles($group['brand'], $group['rows'])], $data['bundles']),
        ]));
    }

    private function upsertProducts(string $brand, array $rows): array
    {
        $byName = $this->productsByName($brand)->map(fn ($p) => $p->id);
        $inserted = $updated = 0;
        foreach ($rows as $row) {
            $key = $this->normalize($row['name']);
            $prices = $this->prices($row);
            if ($byName->has($key)) {
                DB::table('products')->where('id', $byName[$key])->update([...$prices, 'is_active' => true]);
                $updated++;
            } else {
                $byName[$key] = DB::table('products')->insertGetId([...$prices, 'brand' => $brand, 'name' => trim($row['name'])]);
                $inserted++;
            }
        }

        return compact('inserted', 'updated');
    }

    private function upsertBundles(string $brand, array $rows): array
    {
        $productIds = $this->productsByName($brand)->map(fn ($p) => $p->id);
        $bundleIds = DB::table('bundles')->where('brand', $brand)->orderBy('id')->get(['id', 'name'])
            ->mapWithKeys(fn ($b) => [$this->normalize($b->name) => $b->id]);
        $inserted = $updated = 0;
        $skipped = [];
        foreach ($rows as $row) {
            $missing = [];
            $items = [];
            foreach ($row['items'] as $item) {
                $productId = $productIds[$this->normalize($item['productName'])] ?? null;
                if ($productId === null) {
                    $missing[] = $item['productName'];
                } else {
                    $items[] = ['product_id' => $productId, 'qty' => $item['qty']];
                }
            }
            if ($missing) {
                $skipped[] = $row['name'].': produk tidak ditemukan: '.implode(', ', $missing);

                continue;
            }
            $key = $this->normalize($row['name']);
            if ($bundleIds->has($key)) {
                $id = $bundleIds[$key];
                DB::table('bundles')->where('id', $id)->update(['name' => trim($row['name']), 'total_price' => $row['totalPrice'], 'is_active' => true]);
                DB::table('bundle_items')->where('bundle_id', $id)->delete();
                $updated++;
            } else {
                $id = DB::table('bundles')->insertGetId(['brand' => $brand, 'name' => trim($row['name']), 'total_price' => $row['totalPrice']]);
                $bundleIds[$key] = $id;
                $inserted++;
            }
            $this->insertItems($id, $items);
        }

        return compact('inserted', 'updated', 'skipped');
    }

    private function insertItems(int $bundleId, array $items): void
    {
        DB::table('bundle_items')->insert(array_map(
            fn ($i) => ['bundle_id' => $bundleId, 'product_id' => $i['product_id'], 'qty' => $i['qty']],
            $items,
        ));
    }

    /** Termasuk yang nonaktif: nama yang sama harus menghidupkan baris lama, bukan menggandakannya. */
    private function productsByName(string $brand)
    {
        return DB::table('products')->where('brand', $brand)->orderBy('id')->get(['id', 'name', 'is_active'])
            ->mapWithKeys(fn ($p) => [$this->normalize($p->name) => $p]);
    }

    private function normalize(string $name): string
    {
        return mb_strtolower(trim($name));
    }

    private function priceRules(string $prefix): array
    {
        $rules = [];
        foreach (self::PRICE_FIELDS as $field) {
            $rules[$prefix.$field] = ['nullable', 'numeric', 'min:0'];
        }

        return $rules;
    }

    private function prices(array $row): array
    {
        $prices = [];
        foreach (self::PRICE_FIELDS as $field) {
            $prices[$field] = $row[$field] ?? null;
        }

        return $prices;
    }

    private function productRow(object $p): array
    {
        $row = ['id' => (int) $p->id, 'brand' => $p->brand, 'name' => $p->name];
        foreach (self::PRICE_FIELDS as $field) {
            $row[$field] = $p->{$field} === null ? null : (float) $p->{$field};
        }

        return $row;
    }
}
