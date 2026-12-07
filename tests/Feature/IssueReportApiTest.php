<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class IssueReportApiTest extends TestCase
{
    use RefreshDatabase;

    private function makeUser(string $username, string $name, string $role = 'cs'): User
    {
        return User::create([
            'username' => $username,
            'display_name' => $name,
            'role' => $role,
            'brand_scope' => $role === 'cs' ? 'amura' : null,
            'password_hash' => Hash::make('rahasia123'),
            'is_active' => true,
        ]);
    }

    private function makeOrder(string $orderNo, string $customer, string $csName): int
    {
        $custId = DB::table('customers')->insertGetId([
            'customer_name' => $customer, 'customer_phone' => '62812'.random_int(1000000, 9999999), 'brand' => 'amura',
        ]);

        return DB::table('orders')->insertGetId([
            'order_id' => $orderNo,
            'brand' => 'amura',
            'customer_id' => $custId,
            'customer_name' => $customer,
            'customer_phone' => '628111222333',
            'cs_retention_name' => $csName,
            'order_at' => Carbon::now('Asia/Jakarta')->subDays(3),
            'courier' => 'JNE Express',
            'awb' => 'JNE'.$orderNo,
            'product_summary' => '1 AM-SS50,1 AM-NG-20',
            'total' => 200000,
        ]);
    }

    /** Ganti user di tengah test: sesi lama dibuang dulu, kalau tidak middleware sesi menolak (401). */
    private function as(User $user): static
    {
        $this->flushSession();
        $this->app['auth']->forgetGuards();

        return $this->actingAs($user);
    }

    private function payload(int $orderId, array $override = []): array
    {
        return array_merge([
            'order_id' => $orderId,
            'issue_type' => 'produk',
            'category' => 'isi_terpisah',
            'sku' => 'AM-SS50',
            'batch_code' => 'b2411a',
            'batch_unknown' => false,
            'detail' => 'Sunscreen keluar minyak saja, krimnya terpisah.',
            'evidence_url' => 'https://drive.google.com/file/d/abc/view',
        ], $override);
    }

    public function test_role_dan_login_dicek(): void
    {
        $this->getJson('/api/cs/issues')->assertUnauthorized();
        $cs = $this->makeUser('cs_ani', 'Ani');
        $this->as($cs)->getJson('/api/lead/issues')->assertForbidden();
        $this->as($cs)->putJson('/api/lead/issues/1', ['status' => 'selesai'])->assertForbidden();
    }

    public function test_cs_cari_order_hanya_dalam_scope(): void
    {
        $ani = $this->makeUser('cs_ani', 'Ani');
        $this->makeOrder('ORD-7001', 'Ibu Sari', 'Ani');
        $this->makeOrder('ORD-7002', 'Ibu Sinta', 'Budi');

        $this->as($ani)->getJson('/api/cs/issues/orders?q=ORD-70')
            ->assertOk()->assertJsonCount(1, 'orders')->assertJsonPath('orders.0.order_no', 'ORD-7001');
        $this->as($ani)->getJson('/api/cs/issues/orders?q=Ibu S')
            ->assertOk()->assertJsonCount(1, 'orders');
    }

    public function test_batch_wajib_kecuali_ditandai_belum_tahu(): void
    {
        $ani = $this->makeUser('cs_ani', 'Ani');
        $orderId = $this->makeOrder('ORD-7001', 'Ibu Sari', 'Ani');

        $this->as($ani)->postJson('/api/cs/issues', $this->payload($orderId, ['batch_code' => '']))
            ->assertStatus(422)->assertJsonValidationErrors('batch_code');

        $this->as($ani)->postJson('/api/cs/issues', $this->payload($orderId, ['batch_code' => '', 'batch_unknown' => true]))
            ->assertCreated()->assertJsonPath('item.batch_unknown', true)->assertJsonPath('item.batch_code', null);
    }

    public function test_validasi_kategori_sku_dan_link(): void
    {
        $ani = $this->makeUser('cs_ani', 'Ani');
        $orderId = $this->makeOrder('ORD-7001', 'Ibu Sari', 'Ani');

        $this->as($ani)->postJson('/api/cs/issues', $this->payload($orderId, ['category' => 'bocor']))
            ->assertStatus(422)->assertJsonValidationErrors('category');
        $this->as($ani)->postJson('/api/cs/issues', $this->payload($orderId, ['sku' => '']))
            ->assertStatus(422)->assertJsonValidationErrors('sku');
        $this->as($ani)->postJson('/api/cs/issues', $this->payload($orderId, ['evidence_url' => 'drive google']))
            ->assertStatus(422)->assertJsonValidationErrors('evidence_url');
        // Issue pengiriman boleh tanpa SKU (mis. seluruh paket penyok).
        $this->as($ani)->postJson('/api/cs/issues', $this->payload($orderId, [
            'issue_type' => 'pengiriman', 'category' => 'penyok', 'sku' => '',
        ]))->assertCreated();
    }

    public function test_order_cs_lain_ditolak(): void
    {
        $ani = $this->makeUser('cs_ani', 'Ani');
        $other = $this->makeOrder('ORD-7002', 'Ibu Sinta', 'Budi');

        $this->as($ani)->postJson('/api/cs/issues', $this->payload($other))->assertStatus(422);
        $this->assertSame(0, DB::table('issue_reports')->count());
    }

    public function test_alur_lead_notifikasi_rekap_dan_tanggapan(): void
    {
        $ani = $this->makeUser('cs_ani', 'Ani');
        $lead = $this->makeUser('lead_fai', 'Fai', 'admin');
        $orderId = $this->makeOrder('ORD-7001', 'Ibu Sari', 'Ani');

        $id = $this->as($ani)->postJson('/api/cs/issues', $this->payload($orderId))
            ->assertCreated()
            ->assertJsonPath('item.order_no', 'ORD-7001')
            ->assertJsonPath('item.courier', 'JNE Express')
            ->assertJsonPath('item.cs_name', 'Ani')
            ->json('item.id');
        $this->as($ani)->postJson('/api/cs/issues', $this->payload($orderId, ['batch_code' => 'B2411A ']))->assertCreated();

        $this->as($lead)->getJson('/api/notifications?scope=lead&brand=amura')
            ->assertOk()->assertJsonFragment(['kind' => 'issue_new']);
        $this->as($lead)->getJson('/api/lead/shell-counts?brand=amura')
            ->assertOk()->assertJsonPath('new_issues', 2);

        $res = $this->as($lead)->getJson('/api/lead/issues?brand=amura&period=all')->assertOk();
        $res->assertJsonPath('summary.total', 2)->assertJsonPath('summary.baru', 2);
        // Batch ditulis beda huruf/spasi tetap satu kelompok.
        $res->assertJsonPath('by_batch.0.batch_code', 'B2411A')->assertJsonPath('by_batch.0.cnt', 2);
        $res->assertJsonPath('by_sku.0.sku', 'AM-SS50');

        $this->as($lead)->putJson("/api/lead/issues/{$id}", ['status' => 'ditinjau', 'lead_note' => 'Cek ke QC batch ini'])
            ->assertOk()->assertJsonPath('item.status', 'ditinjau')->assertJsonPath('item.handled_by_name', 'Fai');

        $this->as($ani)->getJson('/api/notifications')
            ->assertOk()->assertJsonFragment(['kind' => 'issue_update']);

        // Laporan yang sudah ditinjau tidak bisa dihapus CS; yang masih baru bisa.
        $this->as($ani)->deleteJson("/api/cs/issues/{$id}")->assertStatus(422);
        $this->as($ani)->getJson('/api/cs/issues?period=all')->assertOk()->assertJsonCount(2, 'items');
    }
}
