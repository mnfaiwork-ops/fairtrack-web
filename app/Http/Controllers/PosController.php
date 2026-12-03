<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Katalog POS (posQueries.ts FT CS + fitur AmuraPOS/ReglowPOS).
 * Di web satu katalog per brand dipakai bersama semua CS.
 * Pesanannya sendiri tidak disimpan: POS hanya menyusun teks rincian untuk WhatsApp.
 */
class PosController extends Controller
{
    public const PRICE_FIELDS = ['display_price', 'end_user_price', 'level_1', 'level_2', 'level_3', 'level_4', 'level_5'];

    public static function forgetCatalogCache(?string $brand = null): void
    {
        foreach ($brand ? [$brand] : ['amura', 'reglow'] as $b) {
            Cache::forget("pos:catalog:{$b}");
        }
    }

    public function catalog(Request $request): JsonResponse
    {
        $brand = $request->validate(['brand' => ['required', 'in:amura,reglow']])['brand'];
        $this->assertBrand($request, $brand);

        $payload = Cache::remember("pos:catalog:{$brand}", 300, function () use ($brand) {
            $products = DB::table('products')->where('brand', $brand)->where('is_active', true)
                ->orderBy('name')->get()->map(fn ($p) => $this->productRow($p))->values()->all();

            $bundles = DB::table('bundles')->where('brand', $brand)->where('is_active', true)->orderBy('name')->get();
            $items = $bundles->isEmpty()
                ? collect()
                : DB::table('bundle_items as bi')->join('products as p', 'p.id', '=', 'bi.product_id')
                    ->whereIn('bi.bundle_id', $bundles->pluck('id'))->orderBy('bi.id')
                    ->get([
                        'bi.id', 'bi.bundle_id', 'bi.product_id',
                        'p.name as product_name', 'p.sku as product_sku', 'p.image_path as product_image_path',
                        'bi.qty', 'p.display_price',
                    ])
                    ->groupBy('bundle_id');

            return [
                'products' => $products,
                'bundles' => $bundles->map(fn ($b) => $this->bundleRow($b, $items[$b->id] ?? collect()))->values()->all(),
            ];
        });

        return response()->json($payload);
    }

    public function storeProduct(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['required', 'in:amura,reglow'],
            'name' => ['required', 'string', 'max:500'],
            'sku' => ['nullable', 'string', 'max:120'],
            'category' => ['nullable', 'string', 'max:120'],
            'image_path' => ['nullable', 'string', 'max:500'],
            ...$this->priceRules(''),
        ]);
        $this->assertBrand($request, $data['brand']);
        $name = trim($data['name']);
        $existing = $this->productsByName($data['brand'])[$this->normalize($name)] ?? null;
        if ($existing && $existing->is_active) {
            return response()->json(['error' => 'Produk dengan nama ini sudah ada untuk brand ini'], 422);
        }
        $payload = [
            ...$this->prices($data),
            'name' => $name,
            'sku' => $this->cleanText($data['sku'] ?? null),
            'category' => $this->cleanText($data['category'] ?? null),
            'image_path' => $this->cleanImagePath($data['image_path'] ?? null),
            'updated_at' => now(),
            'updated_by' => $this->actorName($request),
        ];
        if ($existing) {
            // Produk yang pernah dihapus dihidupkan lagi; baris lama masih dirujuk isi bundle.
            DB::table('products')->where('id', $existing->id)->update([...$payload, 'is_active' => true]);
            self::forgetCatalogCache($data['brand']);

            return response()->json(['id' => (int) $existing->id], 201);
        }

        $id = DB::table('products')->insertGetId([...$payload, 'brand' => $data['brand']]);
        self::forgetCatalogCache($data['brand']);

        return response()->json(['id' => $id], 201);
    }

    public function updateProduct(Request $request, int $product): JsonResponse
    {
        $row = DB::table('products')->where('id', $product)->first(['id', 'brand', 'is_active']);
        abort_unless($row && $row->is_active, 404);
        $this->assertBrand($request, (string) $row->brand);

        $data = $request->validate([
            'name' => ['required', 'string', 'max:500'],
            'sku' => ['nullable', 'string', 'max:120'],
            'category' => ['nullable', 'string', 'max:120'],
            'image_path' => ['nullable', 'string', 'max:500'],
            ...$this->priceRules(''),
        ]);
        $name = trim($data['name']);
        $conflict = $this->productsByName((string) $row->brand)[$this->normalize($name)] ?? null;
        if ($conflict && (int) $conflict->id !== $product && $conflict->is_active) {
            return response()->json(['error' => 'Produk lain dengan nama ini sudah ada untuk brand ini'], 422);
        }

        $updates = [
            ...$this->prices($data),
            'name' => $name,
            'sku' => $this->cleanText($data['sku'] ?? null),
            'category' => $this->cleanText($data['category'] ?? null),
            'updated_at' => now(),
            'updated_by' => $this->actorName($request),
        ];
        if (array_key_exists('image_path', $data)) {
            $updates['image_path'] = $this->cleanImagePath($data['image_path']);
        }
        DB::table('products')->where('id', $product)->update($updates);
        self::forgetCatalogCache((string) $row->brand);

        $fresh = DB::table('products')->where('id', $product)->first();

        return response()->json($this->productRow($fresh));
    }

    public function destroyProduct(Request $request, int $product): JsonResponse
    {
        $row = DB::table('products')->where('id', $product)->first(['id', 'brand', 'is_active']);
        abort_unless($row && $row->is_active, 404);
        $this->assertBrand($request, (string) $row->brand);
        DB::table('products')->where('id', $product)->update([
            'is_active' => false,
            'updated_at' => now(),
            'updated_by' => $this->actorName($request),
        ]);
        self::forgetCatalogCache((string) $row->brand);

        return response()->json(['ok' => true]);
    }

    public function storeBundle(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['required', 'in:amura,reglow'],
            'name' => ['required', 'string', 'max:500'],
            'sku' => ['nullable', 'string', 'max:120'],
            'category' => ['nullable', 'string', 'max:120'],
            'image_path' => ['nullable', 'string', 'max:500'],
            'total_price' => ['nullable', 'numeric', 'min:0'],
            ...$this->priceRules(''),
            'items' => ['required', 'array', 'min:1', 'max:200'],
            'items.*.product_id' => ['required', 'integer'],
            'items.*.qty' => ['required', 'integer', 'min:1'],
        ]);
        $this->assertBrand($request, $data['brand']);

        $prices = $this->prices($data);
        $totalPrice = $this->resolveBundleTotalPrice($data, $prices);
        if ($totalPrice <= 0) {
            return response()->json(['error' => 'Isi minimal satu harga bundle lebih dari 0'], 422);
        }
        if ($prices['end_user_price'] === null && isset($data['total_price']) && $data['total_price'] > 0) {
            $prices['end_user_price'] = (float) $data['total_price'];
        }

        $ids = collect($data['items'])->pluck('product_id')->unique();
        $known = DB::table('products')->where('brand', $data['brand'])->whereIn('id', $ids)->count();
        if ($known !== $ids->count()) {
            return response()->json(['error' => 'Ada produk yang bukan milik brand ini'], 422);
        }

        $id = DB::transaction(function () use ($request, $data, $prices, $totalPrice) {
            $id = DB::table('bundles')->insertGetId([
                'brand' => $data['brand'],
                'name' => trim($data['name']),
                'sku' => $this->cleanText($data['sku'] ?? null),
                'category' => $this->cleanText($data['category'] ?? null),
                'image_path' => $this->cleanImagePath($data['image_path'] ?? null),
                'total_price' => $totalPrice,
                ...$prices,
                'updated_at' => now(),
                'updated_by' => $this->actorName($request),
            ]);
            $this->insertItems($id, $data['items']);

            return $id;
        });
        self::forgetCatalogCache($data['brand']);

        return response()->json(['id' => $id], 201);
    }

    public function updateBundle(Request $request, int $bundle): JsonResponse
    {
        $row = DB::table('bundles')->where('id', $bundle)->first(['id', 'brand', 'is_active']);
        abort_unless($row && $row->is_active, 404);
        $this->assertBrand($request, (string) $row->brand);

        $data = $request->validate([
            'name' => ['required', 'string', 'max:500'],
            'sku' => ['nullable', 'string', 'max:120'],
            'category' => ['nullable', 'string', 'max:120'],
            'image_path' => ['nullable', 'string', 'max:500'],
            'total_price' => ['nullable', 'numeric', 'min:0'],
            ...$this->priceRules(''),
            'items' => ['required', 'array', 'min:1', 'max:200'],
            'items.*.product_id' => ['required', 'integer'],
            'items.*.qty' => ['required', 'integer', 'min:1'],
        ]);

        $prices = $this->prices($data);
        $totalPrice = $this->resolveBundleTotalPrice($data, $prices);
        if ($totalPrice <= 0) {
            return response()->json(['error' => 'Isi minimal satu harga bundle lebih dari 0'], 422);
        }
        if ($prices['end_user_price'] === null && isset($data['total_price']) && $data['total_price'] > 0) {
            $prices['end_user_price'] = (float) $data['total_price'];
        }

        $ids = collect($data['items'])->pluck('product_id')->unique();
        $known = DB::table('products')->where('brand', $row->brand)->whereIn('id', $ids)->count();
        if ($known !== $ids->count()) {
            return response()->json(['error' => 'Ada produk yang bukan milik brand ini'], 422);
        }

        DB::transaction(function () use ($request, $bundle, $data, $prices, $totalPrice) {
            $updates = [
                'name' => trim($data['name']),
                'sku' => $this->cleanText($data['sku'] ?? null),
                'category' => $this->cleanText($data['category'] ?? null),
                'total_price' => $totalPrice,
                ...$prices,
                'updated_at' => now(),
                'updated_by' => $this->actorName($request),
            ];
            if (array_key_exists('image_path', $data)) {
                $updates['image_path'] = $this->cleanImagePath($data['image_path']);
            }
            DB::table('bundles')->where('id', $bundle)->update($updates);
            DB::table('bundle_items')->where('bundle_id', $bundle)->delete();
            $this->insertItems($bundle, $data['items']);
        });
        self::forgetCatalogCache((string) $row->brand);

        $fresh = DB::table('bundles')->where('id', $bundle)->first();
        $items = DB::table('bundle_items as bi')->join('products as p', 'p.id', '=', 'bi.product_id')
            ->where('bi.bundle_id', $bundle)->orderBy('bi.id')
            ->get([
                'bi.id', 'bi.bundle_id', 'bi.product_id',
                'p.name as product_name', 'p.sku as product_sku', 'p.image_path as product_image_path',
                'bi.qty', 'p.display_price',
            ]);

        return response()->json($this->bundleRow($fresh, $items));
    }

    public function destroyBundle(Request $request, int $bundle): JsonResponse
    {
        $row = DB::table('bundles')->where('id', $bundle)->first(['id', 'brand', 'is_active']);
        abort_unless($row && $row->is_active, 404);
        $this->assertBrand($request, (string) $row->brand);
        DB::table('bundles')->where('id', $bundle)->update([
            'is_active' => false,
            'updated_at' => now(),
            'updated_by' => $this->actorName($request),
        ]);
        self::forgetCatalogCache((string) $row->brand);

        return response()->json(['ok' => true]);
    }

    /**
     * Unggah gambar produk/bundle, ubah ukuran maksimal 400x400, dan kompres ke WebP transparan (RGBA).
     */
    public function uploadImage(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand' => ['required', 'in:amura,reglow'],
            'slug' => ['nullable', 'string', 'max:80'],
            'image' => ['required', 'file', 'mimes:png,jpg,jpeg,webp', 'max:8192'],
        ]);
        $this->assertBrand($request, $data['brand']);

        $file = $request->file('image');
        $info = @getimagesize($file->getRealPath());
        if (! is_array($info) || ($info[0] ?? 0) < 1 || ($info[1] ?? 0) < 1) {
            return response()->json(['error' => 'File bukan gambar yang valid'], 422);
        }
        if ($info[0] > 8000 || $info[1] > 8000 || ($info[0] * $info[1]) > 25_000_000) {
            return response()->json(['error' => 'Dimensi gambar terlalu besar (maks 25 megapiksel)'], 422);
        }
        $raw = @file_get_contents($file->getRealPath());
        if ($raw === false) {
            return response()->json(['error' => 'Gagal membaca file gambar'], 422);
        }
        $src = @imagecreatefromstring($raw);
        if (! $src) {
            return response()->json(['error' => 'Format gambar tidak dikenali'], 422);
        }

        $w = imagesx($src);
        $h = imagesy($src);
        $max = 400;
        if ($w > $max || $h > $max) {
            $scale = min($max / $w, $max / $h);
            $nw = max(1, (int) round($w * $scale));
            $nh = max(1, (int) round($h * $scale));
        } else {
            $nw = $w;
            $nh = $h;
        }

        $dst = imagecreatetruecolor($nw, $nh);
        imagealphablending($dst, false);
        imagesavealpha($dst, true);
        $transparent = imagecolorallocatealpha($dst, 0, 0, 0, 127);
        imagefilledrectangle($dst, 0, 0, $nw, $nh, $transparent);
        imagecopyresampled($dst, $src, 0, 0, 0, 0, $nw, $nh, $w, $h);
        imagedestroy($src);

        $slug = Str::slug((string) ($data['slug'] ?? pathinfo($file->getClientOriginalName(), PATHINFO_FILENAME)));
        $slug = $slug !== '' ? substr($slug, 0, 50) : 'item';
        $filename = $slug.'-'.Str::lower(Str::random(6)).'.webp';
        $dir = public_path('images/pos/'.$data['brand'].'/uploads');
        if (! is_dir($dir)) {
            mkdir($dir, 0775, true);
        }
        $fullPath = $dir.'/'.$filename;
        $ok = imagewebp($dst, $fullPath, 82);
        imagedestroy($dst);

        if (! $ok) {
            return response()->json(['error' => 'Gagal menyimpan gambar WebP'], 500);
        }

        return response()->json([
            'image_path' => '/images/pos/'.$data['brand'].'/uploads/'.$filename,
            'bytes' => filesize($fullPath),
            'width' => $nw,
            'height' => $nh,
        ], 201);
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
            'products.*.rows.*.sku' => ['nullable', 'string', 'max:120'],
            'products.*.rows.*.category' => ['nullable', 'string', 'max:120'],
            ...$this->priceRules('products.*.rows.*.'),
            'bundles' => ['present', 'array'],
            'bundles.*.brand' => ['required', 'in:amura,reglow'],
            'bundles.*.rows' => ['present', 'array', 'max:5000'],
            'bundles.*.rows.*.name' => ['required', 'string', 'max:500'],
            'bundles.*.rows.*.sku' => ['nullable', 'string', 'max:120'],
            'bundles.*.rows.*.category' => ['nullable', 'string', 'max:120'],
            'bundles.*.rows.*.totalPrice' => ['nullable', 'numeric', 'min:0'],
            ...$this->priceRules('bundles.*.rows.*.'),
            'bundles.*.rows.*.items' => ['required', 'array', 'min:1', 'max:200'],
            'bundles.*.rows.*.items.*.productName' => ['required', 'string', 'max:500'],
            'bundles.*.rows.*.items.*.qty' => ['required', 'integer', 'min:1'],
        ]);

        foreach ($data['products'] as $group) {
            $this->assertBrand($request, $group['brand']);
        }
        foreach ($data['bundles'] as $group) {
            $this->assertBrand($request, $group['brand']);
        }

        $actor = $this->actorName($request);

        $result = DB::transaction(fn () => [
            'products' => array_map(fn ($group) => ['brand' => $group['brand'], ...$this->upsertProducts($group['brand'], $group['rows'], $actor)], $data['products']),
            'bundles' => array_map(fn ($group) => ['brand' => $group['brand'], ...$this->upsertBundles($group['brand'], $group['rows'], $actor)], $data['bundles']),
        ]);
        self::forgetCatalogCache();

        return response()->json($result);
    }

    private function upsertProducts(string $brand, array $rows, ?string $actor): array
    {
        $byName = $this->productsByName($brand)->map(fn ($p) => $p->id);
        $inserted = $updated = 0;
        foreach ($rows as $row) {
            $key = $this->normalize($row['name']);
            $prices = $this->prices($row);
            $meta = [];
            if (array_key_exists('sku', $row) && $this->cleanText($row['sku']) !== null) {
                $meta['sku'] = $this->cleanText($row['sku']);
            }
            if (array_key_exists('category', $row) && $this->cleanText($row['category']) !== null) {
                $meta['category'] = $this->cleanText($row['category']);
            }
            if ($byName->has($key)) {
                DB::table('products')->where('id', $byName[$key])->update([
                    ...$prices, ...$meta, 'is_active' => true, 'updated_at' => now(), 'updated_by' => $actor,
                ]);
                $updated++;
            } else {
                $byName[$key] = DB::table('products')->insertGetId([
                    ...$prices, ...$meta, 'brand' => $brand, 'name' => trim($row['name']), 'updated_at' => now(), 'updated_by' => $actor,
                ]);
                $inserted++;
            }
        }

        return compact('inserted', 'updated');
    }

    private function upsertBundles(string $brand, array $rows, ?string $actor): array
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
            $prices = $this->prices($row);
            $legacyTotal = $row['totalPrice'] ?? null;
            if ($prices['end_user_price'] === null && $legacyTotal !== null && $legacyTotal > 0) {
                $prices['end_user_price'] = (float) $legacyTotal;
            }
            $totalPrice = $this->resolveBundleTotalPrice(['total_price' => $legacyTotal], $prices);
            if ($totalPrice <= 0) {
                $skipped[] = $row['name'].': harga bundle harus lebih dari 0';

                continue;
            }
            $meta = [];
            if (array_key_exists('sku', $row) && $this->cleanText($row['sku']) !== null) {
                $meta['sku'] = $this->cleanText($row['sku']);
            }
            if (array_key_exists('category', $row) && $this->cleanText($row['category']) !== null) {
                $meta['category'] = $this->cleanText($row['category']);
            }

            $key = $this->normalize($row['name']);
            if ($bundleIds->has($key)) {
                $id = $bundleIds[$key];
                DB::table('bundles')->where('id', $id)->update([
                    'name' => trim($row['name']),
                    'total_price' => $totalPrice,
                    ...$prices,
                    ...$meta,
                    'is_active' => true,
                    'updated_at' => now(),
                    'updated_by' => $actor,
                ]);
                DB::table('bundle_items')->where('bundle_id', $id)->delete();
                $updated++;
            } else {
                $id = DB::table('bundles')->insertGetId([
                    'brand' => $brand,
                    'name' => trim($row['name']),
                    'total_price' => $totalPrice,
                    ...$prices,
                    ...$meta,
                    'updated_at' => now(),
                    'updated_by' => $actor,
                ]);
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

    private function cleanText(?string $value): ?string
    {
        if ($value === null) {
            return null;
        }
        $trimmed = trim($value);

        return $trimmed === '' ? null : $trimmed;
    }

    private function cleanImagePath(?string $value): ?string
    {
        $trimmed = $this->cleanText($value);
        if ($trimmed === null) {
            return null;
        }
        // Hanya izinkan path lokal aman di bawah /images/pos/.
        if (! str_starts_with($trimmed, '/images/pos/') || str_contains($trimmed, '..')) {
            return null;
        }

        return $trimmed;
    }

    private function actorName(Request $request): ?string
    {
        $user = $request->user();

        return $user ? ($user->display_name ?: $user->username) : null;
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
            $prices[$field] = isset($row[$field]) && $row[$field] !== '' ? (float) $row[$field] : null;
        }

        return $prices;
    }

    private function resolveBundleTotalPrice(array $data, array $prices): float
    {
        foreach ([$prices['end_user_price'], $data['total_price'] ?? null, $prices['level_1'], $prices['display_price'], $prices['level_2'], $prices['level_3'], $prices['level_4'], $prices['level_5']] as $candidate) {
            if ($candidate !== null && (float) $candidate > 0) {
                return (float) $candidate;
            }
        }

        return 0.0;
    }

    private function productRow(object $p): array
    {
        $out = [
            'id' => (int) $p->id,
            'brand' => $p->brand,
            'name' => $p->name,
            'sku' => $p->sku ?? null,
            'category' => $p->category ?? null,
            'image_path' => $p->image_path ?? null,
        ];
        foreach (self::PRICE_FIELDS as $field) {
            $out[$field] = $p->{$field} === null ? null : (float) $p->{$field};
        }

        return $out;
    }

    private function bundleRow(object $b, $items): array
    {
        $out = [
            'id' => (int) $b->id,
            'brand' => $b->brand,
            'name' => $b->name,
            'sku' => $b->sku ?? null,
            'category' => $b->category ?? null,
            'image_path' => $b->image_path ?? null,
            'total_price' => (float) $b->total_price,
        ];
        foreach (self::PRICE_FIELDS as $field) {
            $val = $b->{$field} ?? null;
            $out[$field] = $val === null ? null : (float) $val;
        }
        if ($out['end_user_price'] === null && $out['total_price'] > 0) {
            $out['end_user_price'] = $out['total_price'];
        }
        $out['items'] = $items->map(fn ($i) => [
            'id' => (int) $i->id,
            'bundle_id' => (int) $i->bundle_id,
            'product_id' => (int) $i->product_id,
            'product_name' => $i->product_name,
            'product_sku' => $i->product_sku ?? null,
            'product_image_path' => $i->product_image_path ?? null,
            'qty' => (int) $i->qty,
            'display_price' => $i->display_price === null ? null : (float) $i->display_price,
        ])->values();

        return $out;
    }
}
