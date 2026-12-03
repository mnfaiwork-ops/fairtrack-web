<?php

namespace Tests\Feature;

use App\Mcp\Servers\FairTrackServer;
use App\Mcp\Tools\Write\ManagePosBundlesTool;
use App\Mcp\Tools\Write\ManagePosProductsTool;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class PosCatalogAndMcpTest extends TestCase
{
    use RefreshDatabase;

    private function owner(): User
    {
        return User::create([
            'username' => 'owner_pos',
            'display_name' => 'Owner POS',
            'role' => 'owner',
            'password_hash' => bcrypt('Secret123!'),
            'must_change_password' => false,
            'is_active' => true,
        ]);
    }

    public function test_pos_product_and_bundle_crud_with_7_pricing_tiers(): void
    {
        $owner = $this->owner();
        $this->actingAs($owner);

        // 1. Tambah produk dengan SKU, kategori, dan 7 tier harga
        $p1 = $this->postJson('/api/pos/products', [
            'brand' => 'amura',
            'name' => 'Amura Test Serum',
            'sku' => 'AM-TST-20',
            'category' => 'Serum',
            'image_path' => '/images/pos/amura/am-ngs-20.webp',
            'display_price' => 169000,
            'end_user_price' => 99000,
            'level_1' => 89000,
            'level_2' => 92000,
            'level_3' => 94000,
            'level_4' => 96000,
            'level_5' => 98000,
        ])->assertCreated()->json('id');

        // 2. Edit manual produk
        $this->putJson("/api/pos/products/{$p1}", [
            'name' => 'Amura Test Serum Updated',
            'sku' => 'AM-TST-20B',
            'category' => 'Serum',
            'display_price' => 175000,
            'end_user_price' => 105000,
            'level_1' => 90000,
            'level_2' => 93000,
            'level_3' => 95000,
            'level_4' => 97000,
            'level_5' => 99000,
        ])->assertOk()->assertJsonPath('sku', 'AM-TST-20B')->assertJsonPath('end_user_price', 105000);

        // 3. Tambah bundle dengan semua 7 kolom harga (End User + Level 1-5)
        $b1 = $this->postJson('/api/pos/bundles', [
            'brand' => 'amura',
            'name' => 'Paket Test Campaign',
            'sku' => 'BND-TST-1',
            'category' => 'Gebyar Test',
            'display_price' => 350000,
            'end_user_price' => 240000,
            'level_1' => 200000,
            'level_2' => 208000,
            'level_3' => 216000,
            'level_4' => 224000,
            'level_5' => 232000,
            'items' => [['product_id' => $p1, 'qty' => 2]],
        ])->assertCreated()->json('id');

        // 4. Edit manual bundle
        $this->putJson("/api/pos/bundles/{$b1}", [
            'name' => 'Paket Test Campaign V2',
            'sku' => 'BND-TST-1',
            'category' => 'Gebyar Test',
            'display_price' => 350000,
            'end_user_price' => 249000,
            'level_1' => 205000,
            'level_2' => 212000,
            'level_3' => 219000,
            'level_4' => 226000,
            'level_5' => 235000,
            'items' => [['product_id' => $p1, 'qty' => 2]],
        ])->assertOk()->assertJsonPath('level_1', 205000)->assertJsonPath('level_5', 235000);

        // 5. Cek catalog response mencakup product_image_path pada bundle items untuk kolase otomatis
        $this->getJson('/api/pos/catalog?brand=amura')
            ->assertOk()
            ->assertJsonPath('products.0.sku', 'AM-TST-20B')
            ->assertJsonPath('bundles.0.category', 'Gebyar Test')
            ->assertJsonPath('bundles.0.level_1', 205000)
            ->assertJsonPath('bundles.0.level_5', 235000)
            ->assertJsonPath('bundles.0.items.0.product_image_path', '/images/pos/amura/am-ngs-20.webp');
    }

    public function test_pos_upload_image_converts_to_webp(): void
    {
        $this->actingAs($this->owner());

        $png = UploadedFile::fake()->image('produk-test.png', 600, 600);
        $res = $this->post('/api/pos/upload-image', [
            'brand' => 'reglow',
            'slug' => 'test-upload',
            'image' => $png,
        ])->assertCreated();

        $path = $res->json('image_path');
        $this->assertStringStartsWith('/images/pos/reglow/uploads/test-upload-', $path);
        $this->assertStringEndsWith('.webp', $path);
        $full = public_path(ltrim($path, '/'));
        $this->assertFileExists($full);
        @unlink($full);
    }

    public function test_mcp_owner_can_preview_and_apply_pos_products_and_bundles(): void
    {
        $owner = $this->owner();
        $this->actingAs($owner);
        // Set kemampuan tulis MCP pada request saat ini seperti middleware MCP token.
        request()->attributes->set('mcp_can_write', true);

        // Preview produk (apply=false) tidak boleh menulis ke DB
        FairTrackServer::actingAs($owner)->tool(ManagePosProductsTool::class, [
            'items' => [[
                'brand' => 'reglow',
                'name' => 'Reglow MCP Serum',
                'sku' => 'RG-MCP-20',
                'category' => 'Serum',
                'display_price' => 120000,
                'end_user_price' => 90000,
                'level_1' => 75000,
                'level_5' => 88000,
            ]],
        ])->assertOk()->assertSee('Pratinjau saja');

        $this->assertDatabaseMissing('products', ['name' => 'Reglow MCP Serum']);

        // Apply produk (apply=true)
        FairTrackServer::actingAs($owner)->tool(ManagePosProductsTool::class, [
            'apply' => true,
            'items' => [[
                'brand' => 'reglow',
                'name' => 'Reglow MCP Serum',
                'sku' => 'RG-MCP-20',
                'category' => 'Serum',
                'display_price' => 120000,
                'end_user_price' => 90000,
                'level_1' => 75000,
                'level_5' => 88000,
            ]],
        ])->assertOk();

        $this->assertDatabaseHas('products', [
            'brand' => 'reglow',
            'name' => 'Reglow MCP Serum',
            'sku' => 'RG-MCP-20',
            'level_1' => 75000,
        ]);

        // Apply bundle baru dengan 7 tier harga
        FairTrackServer::actingAs($owner)->tool(ManagePosBundlesTool::class, [
            'apply' => true,
            'items' => [[
                'brand' => 'reglow',
                'name' => 'Bundle MCP Campaign',
                'sku' => 'BND-MCP-1',
                'category' => 'Campaign Des',
                'display_price' => 240000,
                'end_user_price' => 175000,
                'level_1' => 145000,
                'level_2' => 150000,
                'level_3' => 155000,
                'level_4' => 160000,
                'level_5' => 168000,
                'products' => [['product_name' => 'Reglow MCP Serum', 'qty' => 2]],
            ]],
        ])->assertOk();

        $bundle = DB::table('bundles')->where('name', 'Bundle MCP Campaign')->first();
        $this->assertNotNull($bundle);
        $this->assertSame('Campaign Des', $bundle->category);
        $this->assertEquals(145000.0, (float) $bundle->level_1);
        $this->assertEquals(168000.0, (float) $bundle->level_5);

        // Partial update harga bundle via MCP tanpa mengirim products -> items lama tetap terjaga
        FairTrackServer::actingAs($owner)->tool(ManagePosBundlesTool::class, [
            'apply' => true,
            'items' => [[
                'brand' => 'reglow',
                'name' => 'Bundle MCP Campaign',
                'end_user_price' => 169000,
                'level_1' => 139000,
            ]],
        ])->assertOk();

        $updated = DB::table('bundles')->where('id', $bundle->id)->first();
        $this->assertEquals(169000.0, (float) $updated->end_user_price);
        $this->assertEquals(139000.0, (float) $updated->level_1);
        $this->assertEquals(168000.0, (float) $updated->level_5);
        $this->assertSame(1, DB::table('bundle_items')->where('bundle_id', $bundle->id)->count());
    }

    public function test_cs_cannot_read_or_import_other_brand_pos_catalog(): void
    {
        $csReglow = User::create([
            'username' => 'cs_reglow_sec',
            'display_name' => 'CS Reglow',
            'role' => 'cs',
            'brand_scope' => 'reglow',
            'password_hash' => bcrypt('Secret123!'),
            'must_change_password' => false,
            'is_active' => true,
        ]);

        $this->actingAs($csReglow)
            ->getJson('/api/pos/catalog?brand=amura')
            ->assertStatus(403);

        $this->actingAs($csReglow)
            ->postJson('/api/pos/catalog/import', [
                'products' => [[
                    'brand' => 'amura',
                    'rows' => [['name' => 'Amura Hijacked', 'end_user_price' => 1]],
                ]],
                'bundles' => [],
            ])
            ->assertStatus(403);
    }
}
