<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class WinbackCltvApiTest extends TestCase
{
    use RefreshDatabase;

    private function cs(): User
    {
        return User::create([
            'username' => 'nurul', 'display_name' => 'Nurul Khadijah', 'role' => 'cs',
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
    }

    private function customerWithOrder(int $daysAgo, string $cs = 'Nurul Khadijah', array $order = []): array
    {
        static $n = 0;
        $n++;
        $customer = DB::table('customers')->insertGetId(['customer_name' => "C{$n}", 'customer_phone' => "08{$n}", 'brand' => 'amura']);
        $orderId = DB::table('orders')->insertGetId([
            'order_id' => "O{$n}", 'reference_no' => "R{$n}", 'customer_id' => $customer, 'brand' => 'amura', 'total' => 100000,
            'order_at' => now('Asia/Jakarta')->subDays($daysAgo)->toDateTimeString().'+07', 'cs_retention_name' => $cs, ...$order,
        ]);

        return [$customer, $orderId];
    }

    public function test_winback_hanya_order_terakhir_lewat_90_hari_milik_cs(): void
    {
        [$lapsed] = $this->customerWithOrder(100);
        $this->customerWithOrder(30);
        $this->customerWithOrder(120, 'Agita');
        [$returned, $old] = $this->customerWithOrder(120);
        DB::table('orders')->insert(['order_id' => 'X', 'reference_no' => 'X', 'customer_id' => $returned, 'brand' => 'amura', 'order_at' => now()->subDays(5), 'cs_retention_name' => 'Nurul Khadijah']);
        $this->actingAs($this->cs());

        $rows = $this->getJson('/api/winback?brand=amura')->assertOk()->json('rows');

        $this->assertSame([$lapsed], array_column($rows, 'customer_id'));
        $this->assertSame(100, $rows[0]['days_since_order']);
        $this->assertNotNull($old);
    }

    public function test_winback_selesai_masuk_feed_dan_status_terikat_order(): void
    {
        [$customer, $order] = $this->customerWithOrder(100);
        $cs = $this->cs();
        $this->actingAs($cs);

        $this->postJson('/api/winback/done', ['keys' => [['customer_id' => $customer, 'last_order_id' => $order]], 'channel' => 'organic_wa', 'status' => 'closing', 'note' => null])->assertOk();

        $this->assertSame('sudah', $this->getJson('/api/winback?brand=amura')->json('rows.0.status'));
        $this->assertNotNull(DB::table('customers')->find($customer)->last_closing_at);
        $feed = $this->getJson('/api/tracker/entries?date='.now('Asia/Jakarta')->toDateString())->assertOk()->json('entries');
        $this->assertSame(['winback'], array_column($feed, 'source'));
    }

    public function test_winback_cs_lain_ditolak(): void
    {
        [$customer, $order] = $this->customerWithOrder(100, 'Agita');
        $this->actingAs($this->cs());

        $this->postJson('/api/winback/skip', ['keys' => [['customer_id' => $customer, 'last_order_id' => $order]], 'reason' => 'x'])->assertNotFound();
    }

    private function cltv(int $customer, array $fields): void
    {
        DB::table('customer_cltv')->insert([
            'customer_id' => $customer, 'brand' => 'amura', 'as_of' => now('Asia/Jakarta')->format('Y-m-d').' 23:59:59',
            'first_order_at' => now()->subDays(40), 'last_order_at' => '2026-10-01 10:00:00+07', 'status' => 'telat',
            'purchase_count' => 3, 'cltv_to_date' => 500000, 'first_order_value' => 100000, 'days_since_last' => 34, ...$fields,
        ]);
    }

    public function test_daftar_cltv_hanya_pelanggan_milik_cs_dan_kontak_mengubah_status(): void
    {
        [$mine] = $this->customerWithOrder(30);
        [$other] = $this->customerWithOrder(30, 'Agita');
        $this->cltv($mine, []);
        $this->cltv($other, []);
        $this->actingAs($this->cs());

        $lists = $this->getJson('/api/cltv-lists?brand=amura')->assertOk()->json('lists');

        $this->assertSame([$mine], array_column($lists['telat_repeat'], 'customer_id'));
        $this->assertSame(0, $lists['telat_repeat'][0]['contacted_recently']);
        $this->assertSame('2026-10-01 10:00:00', $lists['telat_repeat'][0]['anchor_at']);

        $key = ['customer_id' => $mine, 'brand' => 'amura', 'list_kind' => 'telat_repeat', 'anchor_at' => '2026-10-01 10:00:00'];
        $this->postJson('/api/cltv-lists/done', ['keys' => [$key], 'channel' => 'organic_wa', 'status' => 'konsultasi', 'note' => null])->assertOk();

        $row = $this->getJson('/api/cltv-lists?brand=amura')->json('lists.telat_repeat.0');
        $this->assertSame('sudah', $row['status']);
        $this->assertSame(1, $row['contacted_recently']);

        $this->postJson('/api/cltv-lists/skip', ['keys' => [[...$key, 'customer_id' => $other]], 'reason' => 'x'])->assertNotFound();
    }

    public function test_peringkat_nilai_relatif_ke_pelanggan_cs_sendiri(): void
    {
        [$top] = $this->customerWithOrder(30);
        [$low] = $this->customerWithOrder(30);
        [$bigger] = $this->customerWithOrder(30, 'Agita');
        $base = ['status' => 'aktif', 'value_rank_pct' => 0.9];
        $this->cltv($top, [...$base, 'cltv_to_date' => 900000]);
        $this->cltv($low, [...$base, 'cltv_to_date' => 100000]);
        $this->cltv($bigger, [...$base, 'cltv_to_date' => 9000000]);
        $this->actingAs($this->cs());

        $this->assertSame([$top], array_column($this->getJson('/api/cltv-lists?brand=amura')->json('lists.pelanggan_setia'), 'customer_id'));
    }
}
