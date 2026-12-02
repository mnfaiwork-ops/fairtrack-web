<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class PengajuanApiTest extends TestCase
{
    use RefreshDatabase;

    private function makeUser(string $username, string $name, string $role = 'cs', ?string $brandScope = 'amura'): User
    {
        return User::create([
            'username' => $username,
            'display_name' => $name,
            'role' => $role,
            'brand_scope' => $role === 'cs' ? $brandScope : null,
            'password_hash' => Hash::make('rahasia123'),
            'is_active' => true,
        ]);
    }

    private function makeCustomer(string $name, string $phone, string $brand, ?int $createdBy = null): int
    {
        return DB::table('customers')->insertGetId([
            'customer_name' => $name,
            'customer_phone' => $phone,
            'brand' => $brand,
            'created_by' => $createdBy,
        ]);
    }

    public function test_tanpa_login_dan_role_salah_ditolak(): void
    {
        $this->getJson('/api/cs/pengajuan')->assertUnauthorized();
        $this->getJson('/api/lead/pengajuan')->assertUnauthorized();

        $cs = $this->makeUser('cs_rina', 'Rina');
        $this->actingAs($cs)->getJson('/api/lead/pengajuan')->assertForbidden();
        $this->actingAs($cs)->postJson('/api/lead/pengajuan/1/review', ['decision' => 'approved'])->assertForbidden();
    }

    public function test_cs_buat_pengajuan_terlink_customer_dan_hanya_dalam_scopenya(): void
    {
        $cs1 = $this->makeUser('cs_ani', 'Ani', 'cs', 'amura');
        $cs2 = $this->makeUser('cs_budi', 'Budi', 'cs', 'amura');

        $cust1 = $this->makeCustomer('Ibu Sari', '628123456789', 'amura', $cs1->id);
        $cust2 = $this->makeCustomer('Ibu Dewi', '628987654321', 'amura', $cs2->id);

        $today = Carbon::now('Asia/Jakarta')->toDateString();
        $orderId = DB::table('orders')->insertGetId([
            'order_id' => 'ORD-1001',
            'brand' => 'amura',
            'customer_id' => $cust1,
            'customer_name' => 'Ibu Sari',
            'customer_phone' => '628123456789',
            'cs_retention_name' => 'Ani',
            'order_at' => Carbon::now('Asia/Jakarta'),
            'product_summary' => '1 AM-TS-20',
            'total' => 250000,
        ]);

        // Search hanya mengembalikan customer milik cs1
        $this->actingAs($cs1)
            ->getJson('/api/cs/pengajuan/customers?q=Ibu&brand=amura')
            ->assertOk()
            ->assertJsonCount(1, 'customers')
            ->assertJsonPath('customers.0.id', $cust1);

        // Order customer milik cs1 dapat diambil
        $this->actingAs($cs1)
            ->getJson("/api/cs/pengajuan/customers/{$cust1}/orders")
            ->assertOk()
            ->assertJsonPath('orders.0.order_no', 'ORD-1001');

        // Pengajuan untuk customer milik CS lain ditolak
        $this->actingAs($cs1)
            ->postJson('/api/cs/pengajuan', [
                'customer_id' => $cust2,
                'purchase_date' => $today,
                'category' => 'diskon_ongkir',
                'amount' => 15000,
                'reason' => 'Ongkir mahal',
            ])
            ->assertStatus(422);

        // Pengajuan sah berhasil dibuat
        $res = $this->actingAs($cs1)
            ->postJson('/api/cs/pengajuan', [
                'customer_id' => $cust1,
                'order_id' => $orderId,
                'purchase_date' => $today,
                'category' => 'diskon_ongkir',
                'amount' => 20000,
                'reason' => 'Customer loyal minta potongan ongkir',
            ])
            ->assertCreated();

        $pengajuanId = $res->json('item.id');
        $res->assertJsonPath('item.customer_name', 'Ibu Sari')
            ->assertJsonPath('item.order_no', 'ORD-1001')
            ->assertJsonPath('item.cs_name', 'Ani')
            ->assertJsonPath('item.status', 'pending');

        // CS lain tidak melihat pengajuan cs1 dan tidak bisa menghapusnya
        $this->flushSession();
        $this->actingAs($cs2)
            ->getJson('/api/cs/pengajuan?period=all')
            ->assertOk()
            ->assertJsonCount(0, 'items');

        $this->actingAs($cs2)
            ->deleteJson("/api/cs/pengajuan/{$pengajuanId}")
            ->assertNotFound();
    }

    public function test_lead_review_filter_periode_dan_rekap_per_kategori(): void
    {
        $cs1 = $this->makeUser('cs_ani', 'Ani', 'cs', 'amura');
        $admin = $this->makeUser('lead_fai', 'Fai Lead', 'admin', null);
        $cust1 = $this->makeCustomer('Ibu Sari', '628123456789', 'amura', $cs1->id);

        $today = Carbon::now('Asia/Jakarta');
        $thisMonthDate = $today->toDateString();
        $lastMonthDate = $today->copy()->subMonthNoOverflow()->startOfMonth()->toDateString();

        // 3 pengajuan di bulan ini + 1 di bulan lalu
        $p1 = $this->actingAs($cs1)->postJson('/api/cs/pengajuan', [
            'customer_id' => $cust1,
            'purchase_date' => $thisMonthDate,
            'category' => 'diskon_ongkir',
            'amount' => 15000,
            'reason' => 'Diskon ongkir A',
        ])->assertCreated()->json('item.id');

        $p2 = $this->actingAs($cs1)->postJson('/api/cs/pengajuan', [
            'customer_id' => $cust1,
            'purchase_date' => $thisMonthDate,
            'category' => 'diskon_produk',
            'amount' => 50000,
            'product_detail' => 'AM-TS-20',
            'reason' => 'Diskon produk loyal',
        ])->assertCreated()->json('item.id');

        $p3 = $this->actingAs($cs1)->postJson('/api/cs/pengajuan', [
            'customer_id' => $cust1,
            'purchase_date' => $thisMonthDate,
            'category' => 'diskon_ongkir',
            'amount' => 10000,
            'reason' => 'Diskon ongkir B',
        ])->assertCreated()->json('item.id');

        $this->actingAs($cs1)->postJson('/api/cs/pengajuan', [
            'customer_id' => $cust1,
            'purchase_date' => $lastMonthDate,
            'category' => 'gratis_produk',
            'amount' => 75000,
            'product_detail' => 'Sample Cream',
            'reason' => 'Bulan lalu',
        ])->assertCreated();

        // Shell counts Lead menampilkan 4 pending
        $this->flushSession();
        $this->actingAs($admin)
            ->getJson('/api/lead/shell-counts?brand=amura')
            ->assertOk()
            ->assertJsonPath('pending_pengajuan', 4);

        // Lead menyetujui p1 dan menolak p2
        $this->actingAs($admin)
            ->postJson("/api/lead/pengajuan/{$p1}/review", [
                'decision' => 'approved',
                'review_note' => 'ACC, pakai voucher ongkir',
            ])
            ->assertOk()
            ->assertJsonPath('item.status', 'approved')
            ->assertJsonPath('item.reviewed_by_name', 'Fai Lead')
            ->assertJsonPath('item.review_note', 'ACC, pakai voucher ongkir');

        $this->actingAs($admin)
            ->postJson("/api/lead/pengajuan/{$p2}/review", [
                'decision' => 'rejected',
                'review_note' => 'Margin tidak mencukupi',
            ])
            ->assertOk()
            ->assertJsonPath('item.status', 'rejected');

        // CS tidak boleh menghapus pengajuan yang sudah direview
        $this->flushSession();
        $this->actingAs($cs1)
            ->deleteJson("/api/cs/pengajuan/{$p1}")
            ->assertStatus(422);

        // CS masih boleh menghapus p3 yang masih pending? Cek dulu rekap sebelum hapus
        $this->flushSession();
        $leadThisMonth = $this->actingAs($admin)
            ->getJson('/api/lead/pengajuan?brand=amura&period=this_month')
            ->assertOk();

        $leadThisMonth
            ->assertJsonPath('summary.total_count', 3)
            ->assertJsonPath('summary.approved_count', 1)
            ->assertJsonPath('summary.approved_amount', 15000)
            ->assertJsonPath('summary.rejected_count', 1)
            ->assertJsonPath('summary.rejected_amount', 50000)
            ->assertJsonPath('summary.pending_count', 1)
            ->assertJsonPath('summary.pending_amount', 10000)
            ->assertJsonPath('summary.not_approved_amount', 60000);

        $byCat = collect($leadThisMonth->json('by_category'))->keyBy('category');
        $this->assertEquals(15000, $byCat['diskon_ongkir']['approved_amount']);
        $this->assertEquals(10000, $byCat['diskon_ongkir']['pending_amount']);
        $this->assertEquals(50000, $byCat['diskon_produk']['rejected_amount']);

        // Filter bulan lalu hanya mengembalikan 1 pengajuan gratis_produk
        $this->actingAs($admin)
            ->getJson('/api/lead/pengajuan?brand=amura&period=last_month')
            ->assertOk()
            ->assertJsonCount(1, 'items')
            ->assertJsonPath('items.0.category', 'gratis_produk');

        // Filter per tanggal spesifik
        $this->actingAs($admin)
            ->getJson('/api/lead/pengajuan?brand=amura&period=date&date='.$lastMonthDate)
            ->assertOk()
            ->assertJsonCount(1, 'items');

        // CS dapat menghapus p3 karena masih pending
        $this->flushSession();
        $this->actingAs($cs1)
            ->deleteJson("/api/cs/pengajuan/{$p3}")
            ->assertOk()
            ->assertJsonPath('deleted', true);
    }

    public function test_cs_tidak_bisa_tautkan_order_milik_cs_lain_atau_lintas_brand(): void
    {
        $cs1 = $this->makeUser('cs_ani', 'Ani', 'cs', 'amura');
        $csReglow = $this->makeUser('cs_reglow', 'Rara', 'cs', 'reglow');
        $cust1 = $this->makeCustomer('Ibu Sari', '628123456789', 'amura', $cs1->id);
        $today = Carbon::now('Asia/Jakarta')->toDateString();

        // Order pada customer yang sama tetapi ditangani CS lain (Budi)
        $otherCsOrderId = DB::table('orders')->insertGetId([
            'order_id' => 'ORD-RAHASIA-BUDI',
            'brand' => 'amura',
            'customer_id' => $cust1,
            'customer_name' => 'Ibu Sari',
            'customer_phone' => '628123456789',
            'cs_retention_name' => 'Budi',
            'order_at' => Carbon::now('Asia/Jakarta'),
            'product_summary' => '1 AM-TS-20',
            'total' => 250000,
        ]);

        // CS1 ditolak saat mencoba menautkan order milik Budi pada customer yang sama
        $this->actingAs($cs1)
            ->postJson('/api/cs/pengajuan', [
                'customer_id' => $cust1,
                'order_id' => $otherCsOrderId,
                'purchase_date' => $today,
                'category' => 'diskon_ongkir',
                'amount' => 10000,
                'reason' => 'Coba tautkan order CS lain',
            ])
            ->assertStatus(422);

        // CS Reglow ditolak oleh brand.scope saat mencoba akses brand Amura
        $this->flushSession();
        $this->actingAs($csReglow)
            ->getJson('/api/cs/pengajuan?brand=amura')
            ->assertForbidden();
    }
}
