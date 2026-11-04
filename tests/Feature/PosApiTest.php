<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class PosApiTest extends TestCase
{
    use RefreshDatabase;

    private function cs(string $username = 'nurul'): User
    {
        return User::create([
            'username' => $username, 'display_name' => $username, 'role' => 'cs',
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
    }

    public function test_tambah_produk_menolak_duplikat_dan_menghidupkan_yang_dihapus(): void
    {
        $this->actingAs($this->cs());
        $id = $this->postJson('/api/pos/products', ['brand' => 'amura', 'name' => ' Serum A ', 'end_user_price' => 100000])->assertCreated()->json('id');
        $this->postJson('/api/pos/products', ['brand' => 'amura', 'name' => 'serum a'])->assertStatus(422);
        $this->postJson('/api/pos/products', ['brand' => 'reglow', 'name' => 'Serum A'])->assertCreated();

        $this->deleteJson("/api/pos/products/$id")->assertOk();
        $this->assertSame([], $this->getJson('/api/pos/catalog?brand=amura')->json('products'));

        $this->assertSame($id, $this->postJson('/api/pos/products', ['brand' => 'amura', 'name' => 'Serum A', 'end_user_price' => 90000])->assertCreated()->json('id'));
        $this->getJson('/api/pos/catalog?brand=amura')->assertJsonPath('products.0.end_user_price', 90000);
    }

    public function test_bundle_tidak_boleh_memakai_produk_brand_lain(): void
    {
        $this->actingAs($this->cs());
        $a = $this->postJson('/api/pos/products', ['brand' => 'amura', 'name' => 'A', 'display_price' => 50000])->json('id');
        $r = $this->postJson('/api/pos/products', ['brand' => 'reglow', 'name' => 'R'])->json('id');

        $this->postJson('/api/pos/bundles', ['brand' => 'amura', 'name' => 'P', 'total_price' => 80000, 'items' => [['product_id' => $r, 'qty' => 1]]])->assertStatus(422);
        $this->postJson('/api/pos/bundles', ['brand' => 'amura', 'name' => 'P', 'total_price' => 80000, 'items' => [['product_id' => $a, 'qty' => 2]]])->assertCreated();

        $this->getJson('/api/pos/catalog?brand=amura')
            ->assertJsonPath('bundles.0.total_price', 80000)
            ->assertJsonPath('bundles.0.items.0.product_name', 'A')
            ->assertJsonPath('bundles.0.items.0.qty', 2)
            ->assertJsonPath('bundles.0.items.0.display_price', 50000);
    }

    public function test_import_upsert_dan_melewati_bundle_yang_produknya_hilang(): void
    {
        $this->actingAs($this->cs());
        $payload = [
            'products' => [['brand' => 'amura', 'rows' => [
                ['name' => 'Serum', 'display_price' => 100, 'end_user_price' => 90, 'level_1' => null],
                ['name' => 'Cream', 'display_price' => 200, 'end_user_price' => null],
            ]]],
            'bundles' => [['brand' => 'amura', 'rows' => [
                ['name' => 'Paket', 'totalPrice' => 250, 'items' => [['productName' => 'serum', 'qty' => 1], ['productName' => 'CREAM', 'qty' => 2]]],
                ['name' => 'Rusak', 'totalPrice' => 10, 'items' => [['productName' => 'Tidak Ada', 'qty' => 1]]],
            ]]],
        ];

        $first = $this->postJson('/api/pos/catalog/import', $payload)->assertOk();
        $first->assertJsonPath('products.0.inserted', 2)->assertJsonPath('bundles.0.inserted', 1);
        $first->assertJsonPath('bundles.0.skipped.0', 'Rusak: produk tidak ditemukan: Tidak Ada');

        $payload['products'][0]['rows'][0]['end_user_price'] = 95;
        $payload['bundles'][0]['rows'][0]['items'] = [['productName' => 'Serum', 'qty' => 3]];
        $second = $this->postJson('/api/pos/catalog/import', $payload)->assertOk();
        $second->assertJsonPath('products.0.updated', 2)->assertJsonPath('bundles.0.updated', 1);

        $this->assertSame(2, DB::table('products')->count());
        $this->assertSame(1, DB::table('bundles')->count());
        $this->assertSame(1, DB::table('bundle_items')->count());
        $this->assertSame(95.0, (float) DB::table('products')->where('name', 'Serum')->value('end_user_price'));
    }

    public function test_template_dan_preset_hanya_terlihat_pemiliknya(): void
    {
        $mine = $this->cs();
        $other = $this->cs('agita');

        $this->actingAs($mine);
        $t = $this->postJson('/api/message-templates', ['name' => 'Salam', 'kind' => 'bubble', 'content' => 'Halo', 'brand' => 'amura'])->assertCreated()->json('id');
        $p = $this->postJson('/api/image-presets', ['name' => 'Katalog', 'content' => '{}', 'brand' => 'amura'])->assertCreated()->json('id');
        $this->putJson("/api/message-templates/$t", ['name' => 'Salam 2'])->assertOk();
        $this->getJson('/api/message-templates')->assertJsonPath('rows.0.name', 'Salam 2');

        $this->flushSession();
        $this->actingAs($other);
        $this->assertSame([], $this->getJson('/api/message-templates')->json('rows'));
        $this->assertSame([], $this->getJson('/api/image-presets')->json('rows'));
        $this->putJson("/api/message-templates/$t", ['name' => 'Curi'])->assertNotFound();
        $this->deleteJson("/api/message-templates/$t")->assertNotFound();
        $this->deleteJson("/api/image-presets/$p")->assertNotFound();

        $this->flushSession();
        $this->actingAs($mine);
        $this->deleteJson("/api/message-templates/$t")->assertOk();
        $this->deleteJson("/api/image-presets/$p")->assertOk();
    }
}
